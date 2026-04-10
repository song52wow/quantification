const cron = require('node-cron');
const { v4: uuidv4 } = require('uuid');
const dbModule = require('../models/db');
const OKXService = require('./okx');
const IndicatorService = require('./indicator');
const telegramService = require('./telegram');
const CryptoJS = require('crypto-js');

// 全局指标服务实例
const indicatorService = new IndicatorService();

// 指标数据缓存（用于 sync-indicator 故障时的降级模式）
let indicatorCache = {
  data: null,
  timestamp: null,
  symbol: null,
  interval: null,
};

// 熔断器状态
let circuitBreaker = {
  consecutiveFailures: 0,
  lastFailure: null,
  mode: 'normal', // 'normal', 'degraded'
};

// 获取缓存的指标数据
function getCachedIndicators(symbol, interval) {
  const cacheAge = indicatorCache.timestamp ? Date.now() - indicatorCache.timestamp : Infinity;
  const maxCacheAge = 5 * 60 * 1000; // 5 分钟缓存

  if (indicatorCache.data && indicatorCache.symbol === symbol && indicatorCache.interval === interval && cacheAge < maxCacheAge) {
    return indicatorCache.data;
  }
  return null;
}

// 更新指标缓存
function updateIndicatorCache(symbol, interval, data) {
  indicatorCache = {
    data,
    timestamp: Date.now(),
    symbol,
    interval,
  };
  // 重置熔断器
  circuitBreaker.consecutiveFailures = 0;
  circuitBreaker.mode = 'normal';
}

// 记录指标服务失败
function recordIndicatorFailure() {
  circuitBreaker.consecutiveFailures++;
  circuitBreaker.lastFailure = Date.now();

  if (circuitBreaker.consecutiveFailures >= 3) {
    circuitBreaker.mode = 'degraded';
    console.warn('[CircuitBreaker] Entered degraded mode - indicator service unavailable');
  }
}

// 检查是否处于降级模式
function isDegradedMode() {
  if (circuitBreaker.mode !== 'degraded') return false;

  // 降级模式 10 分钟后自动恢复尝试
  const timeSinceFailure = Date.now() - circuitBreaker.lastFailure;
  if (timeSinceFailure > 10 * 60 * 1000) {
    circuitBreaker.mode = 'normal';
    circuitBreaker.consecutiveFailures = 0;
    console.log('[CircuitBreaker] Degraded mode auto-recovery check');
  }

  return circuitBreaker.mode === 'degraded';
}

// 获取加密密钥
function getEncryptionKey() {
  const key = process.env.ENCRYPTION_KEY;
  if (!key) {
    throw new Error('ENCRYPTION_KEY environment variable is required but not set');
  }
  return key;
}

// 解密 API Key
function decrypt(ciphertext) {
  const key = getEncryptionKey();
  try {
    const bytes = CryptoJS.AES.decrypt(ciphertext, key);
    return bytes.toString(CryptoJS.enc.Utf8);
  } catch (e) {
    return null;
  }
}

// 获取激活的 API Key
function getActiveApiKey() {
  const row = dbModule.db.prepare('SELECT * FROM api_keys WHERE is_active = 1 ORDER BY created_at DESC LIMIT 1').get();
  if (!row) return null;

  return {
    apiKey: decrypt(row.api_key),
    secretKey: decrypt(row.secret_key),
    passphrase: row.passphrase ? decrypt(row.passphrase) : null,
    exchange: row.exchange,
    simulated: row.simulated === 1,
  };
}

// 记录日志
function logTask(taskId, level, eventType, content, data = null) {
  const id = uuidv4();
  dbModule.db.prepare(`
    INSERT INTO task_logs (id, task_id, level, event_type, content, data)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, taskId, level, eventType, content, data ? JSON.stringify(data) : null);
}

// ========== 风控辅助函数 ==========

// 获取系统配置
function getSystemConfig() {
  let config = dbModule.db.prepare('SELECT * FROM system_config WHERE id = 1').get();
  if (!config) {
    // 初始化默认配置
    dbModule.db.prepare(`
      INSERT OR IGNORE INTO system_config (id, max_global_exposure_usdt, max_daily_loss_usdt, emergency_stop)
      VALUES (1, 0, 0, 0)
    `).run();
    config = dbModule.db.prepare('SELECT * FROM system_config WHERE id = 1').get();
  }
  return config;
}

// 记录审计日志
function logAudit(action, payload, actorId = 'system') {
  const id = uuidv4();
  dbModule.db.prepare(`
    INSERT INTO audit_logs (id, actor_id, action, payload)
    VALUES (?, ?, ?, ?)
  `).run(id, actorId, action, JSON.stringify(payload));
}

// 获取任务当前敞口（USD）
function getTaskExposure(taskId, symbol) {
  const orders = dbModule.db.prepare(`
    SELECT * FROM orders WHERE task_id = ? AND symbol = ? AND status IN ('pending', 'filled')
  `).all(taskId, symbol);

  let exposure = 0;
  for (const order of orders) {
    const filledQty = order.filled_qty || order.quantity || 0;
    const price = order.avg_fill_price || order.price || 0;
    exposure += filledQty * price;
  }
  return exposure;
}

// 获取全局敞口（USD）
function getGlobalExposure() {
  const orders = dbModule.db.prepare(`
    SELECT * FROM orders WHERE status IN ('pending', 'filled')
  `).all();

  let exposure = 0;
  for (const order of orders) {
    const filledQty = order.filled_qty || order.quantity || 0;
    const price = order.avg_fill_price || order.price || 0;
    exposure += filledQty * price;
  }
  return exposure;
}

// 获取当日已实现亏损
function getTodayRealizedPnl() {
  const result = dbModule.db.prepare(`
    SELECT COALESCE(SUM(realized_pnl), 0) as total_pnl
    FROM orders
    WHERE closed_at >= date('now', 'start of day')
      AND realized_pnl IS NOT NULL
  `).get();

  return result.total_pnl || 0;
}

// 检查紧急停止
function isEmergencyStop() {
  const config = getSystemConfig();
  return config.emergency_stop === 1;
}

// 风控检查：下单前校验
async function riskCheck(task, orderAmount, okxService) {
  const config = getSystemConfig();
  const checks = [];

  // 1. 检查紧急停止
  const isEmergency = isEmergencyStop();
  checks.push({ name: 'emergency_stop', passed: !isEmergency, detail: isEmergency ? '紧急停止已激活' : '正常' });
  if (isEmergency) {
    logTask(task.id, 'warn', 'risk_check', `风控检查详情: ${JSON.stringify(checks)}`, { checks, orderAmount });
    throw new Error('Emergency stop is active. All trading is halted.');
  }

  // 2. 检查每日亏损熔断
  if (config.max_daily_loss_usdt > 0) {
    const todayPnl = getTodayRealizedPnl();
    const pnlPassed = todayPnl > -config.max_daily_loss_usdt;
    checks.push({ name: 'daily_loss', passed: pnlPassed, detail: `今日PnL: ${todayPnl.toFixed(2)}, 阈值: -${config.max_daily_loss_usdt}` });
    if (!pnlPassed) {
      dbModule.db.prepare(`
        UPDATE tasks SET status = 'paused_risk', updated_at = datetime('now')
        WHERE status = 'running'
      `).run();
      logAudit('daily_loss_circuit_breaker', { todayPnl, threshold: config.max_daily_loss_usdt });
      logTask(task.id, 'warn', 'risk_check', `风控检查详情: ${JSON.stringify(checks)}`, { checks, orderAmount });
      throw new Error(`Daily loss circuit breaker triggered: ${todayPnl} <= -${config.max_daily_loss_usdt}`);
    }
  } else {
    checks.push({ name: 'daily_loss', passed: true, detail: '未配置日亏损限制' });
  }

  // 3. 检查任务仓位上限
  if (task.risk_config) {
    const riskConfig = typeof task.risk_config === 'string'
      ? JSON.parse(task.risk_config)
      : task.risk_config;

    const maxTaskPosition = Number(riskConfig.max_task_position_usdt || 0);
    if (maxTaskPosition > 0) {
      const currentExposure = getTaskExposure(task.id, task.symbol);
      const positionPassed = currentExposure + orderAmount <= maxTaskPosition;
      checks.push({ name: 'task_position', passed: positionPassed, detail: `当前敞口: ${currentExposure.toFixed(2)}, 下单: ${orderAmount.toFixed(2)}, 上限: ${maxTaskPosition}` });
      if (!positionPassed) {
        logTask(task.id, 'warn', 'risk_check', `风控检查详情: ${JSON.stringify(checks)}`, { checks, orderAmount });
        throw new Error(`Task position limit exceeded: ${currentExposure + orderAmount} > ${maxTaskPosition}`);
      }
    } else {
      checks.push({ name: 'task_position', passed: true, detail: '未配置任务仓位限制' });
    }
  } else {
    checks.push({ name: 'task_position', passed: true, detail: '无风控配置' });
  }

  // 4. 检查全局仓位上限
  if (config.max_global_exposure_usdt > 0) {
    const globalExposure = getGlobalExposure();
    const globalPassed = globalExposure + orderAmount <= config.max_global_exposure_usdt;
    checks.push({ name: 'global_exposure', passed: globalPassed, detail: `全局敞口: ${globalExposure.toFixed(2)}, 下单: ${orderAmount.toFixed(2)}, 上限: ${config.max_global_exposure_usdt}` });
    if (!globalPassed) {
      logTask(task.id, 'warn', 'risk_check', `风控检查详情: ${JSON.stringify(checks)}`, { checks, orderAmount });
      throw new Error(`Global exposure limit exceeded: ${globalExposure + orderAmount} > ${config.max_global_exposure_usdt}`);
    }
  } else {
    checks.push({ name: 'global_exposure', passed: true, detail: '未配置全局仓位限制' });
  }

  // 5. 检查余额
  const balance = await okxService.getBalance();
  const minBalanceBuffer = 10;
  const balancePassed = task.side !== 'buy' || Number(balance.available) >= orderAmount + minBalanceBuffer;
  checks.push({ name: 'balance', passed: balancePassed, detail: `可用: ${balance.available} USDT, 需要: ${(orderAmount + minBalanceBuffer).toFixed(2)} USDT (含10缓冲)` });
  if (!balancePassed) {
    logTask(task.id, 'warn', 'risk_check', `风控检查详情: ${JSON.stringify(checks)}`, { checks, orderAmount });
    throw new Error(`Insufficient balance: available ${balance.available}, required ${orderAmount}`);
  }

  // 6. 检查真实持仓（防止重复买入）
  const baseCcy = task.symbol.split('-')[0];
  if (task.side === 'buy') {
    const baseBalance = await okxService.getAssetBalance(baseCcy);
    const positionEmpty = Number(baseBalance.all) <= 0;
    checks.push({ name: 'existing_position', passed: positionEmpty, detail: `${baseCcy} 余额: ${baseBalance.all}` });
    if (!positionEmpty) {
      logTask(task.id, 'warn', 'risk_check', `风控检查详情: ${JSON.stringify(checks)}`, { checks, orderAmount });
      throw new Error(`Existing spot position detected: ${baseCcy} balance is ${baseBalance.all}`);
    }
  } else {
    checks.push({ name: 'existing_position', passed: true, detail: '卖出方向跳过持仓检查' });
  }

  // 全部通过
  logTask(task.id, 'info', 'risk_check', `风控检查全部通过 (${checks.length} 项)`, { checks, orderAmount });
}

// 轮询等待订单确认
async function waitForOrderFill(okxService, symbol, orderId, maxRetries = 5) {
  for (let i = 0; i < maxRetries; i++) {
    await new Promise(resolve => setTimeout(resolve, 1500));
    try {
      const order = await okxService.getOrder(symbol, orderId);
      if (['filled', 'canceled', 'expired'].includes(order.status)) {
        return order;
      }
    } catch (e) {
      console.error(`[WaitForFill] Error checking order ${orderId}:`, e.message);
    }
  }
  // 最后一次尝试
  try {
    return await okxService.getOrder(symbol, orderId);
  } catch (e) {
    return null;
  }
}

// 计算止盈止损价格
function calculateTPSLPrices(task, currentPrice, entryBarLow = null, atrValue = null) {
  let takeProfitPrice = null;
  let stopLossPrice = null;
  const mode = task.tp_sl_mode || 'mode_a';

  // 模式 A: 0.2% 止损 + 2ATR 动态止盈
  // 模式 B: 0.3% 止损 + 3ATR 动态止盈
  if (entryBarLow && atrValue) {
    // 止损：入场 K 线最低点下方百分比
    const stopLossPercent = mode === 'mode_a' ? 0.2 : 0.3;
    stopLossPrice = entryBarLow * (1 - stopLossPercent / 100);

    // 动态止盈使用 ATR，不设置固定价格（后续动态更新）
    takeProfitPrice = null; // 通过 trailing_stop_price 字段动态管理
  } else {
    // 兼容旧的百分比模式
    // 止盈计算
    if (task.take_profit_enabled && task.take_profit_value) {
      if (task.take_profit_type === 'percentage') {
        const multiplier = task.side === 'buy' ? (1 + task.take_profit_value / 100) : (1 - task.take_profit_value / 100);
        takeProfitPrice = currentPrice * multiplier;
      } else {
        takeProfitPrice = task.take_profit_value;
      }
    }

    // 止损计算
    if (task.stop_loss_enabled && task.stop_loss_value) {
      if (task.stop_loss_type === 'percentage') {
        const multiplier = task.side === 'buy' ? (1 - task.stop_loss_value / 100) : (1 + task.stop_loss_value / 100);
        stopLossPrice = currentPrice * multiplier;
      } else {
        stopLossPrice = task.stop_loss_value;
      }
    }
  }

  return { takeProfitPrice, stopLossPrice };
}

// 评估单个条件
function evaluateCondition(condition, indicators, currentPrice) {
  const { indicator, operator, value, params } = condition;
  const latest = indicators[indicators.length - 1];
  const prev = indicators.length > 1 ? indicators[indicators.length - 2] : null;

  const period = params?.period || 14;
  const multiplier = params?.multiplier || 2.0;
  const lookback = params?.lookback || 5;
  const avgPeriod = params?.avgPeriod || 50;

  let indicatorValue = null;
  let displayValue = '';

  switch (indicator) {
    // RSI 基础比较
    case 'RSI': {
      const rsiKey = `rsi_${period}`;
      indicatorValue = latest[rsiKey];
      displayValue = indicatorValue?.toFixed(2);
      break;
    }
    // RSI 上穿确认
    case 'RSI_CROSS': {
      const rsiKey = `rsi_${period}`;
      const currentRSI = latest[rsiKey];
      const prevRSI = prev ? prev[rsiKey] : null;

      if (currentRSI === undefined || prevRSI === undefined) {
        return { valid: false, reason: 'RSI data not available' };
      }

      const threshold = value === 'golden_cross' ? 30 : 70;
      const crossAbove = prevRSI < threshold && currentRSI >= threshold;
      const crossBelow = prevRSI > threshold && currentRSI <= threshold;

      if (value === 'golden_cross') {
        return { valid: true, result: crossAbove, indicatorValue: currentRSI, display: `RSI 上穿 ${threshold} (当前:${currentRSI.toFixed(2)},之前:${prevRSI.toFixed(2)})` };
      }
      if (value === 'cross_below') {
        return { valid: true, result: crossBelow, indicatorValue: currentRSI, display: `RSI 下穿 ${threshold} (当前:${currentRSI.toFixed(2)},之前:${prevRSI.toFixed(2)})` };
      }
      return { valid: false, reason: 'Invalid RSI cross type' };
    }
    // EMA
    case 'EMA': {
      const emaKey = `ema_${period}`;
      indicatorValue = latest[emaKey];
      displayValue = indicatorValue?.toFixed(2);
      break;
    }
    // 价格对比 EMA
    case 'PRICE_VS_EMA': {
      const emaKey = `ema_${period}`;
      const emaValue = latest[emaKey];
      if (emaValue === undefined) return { valid: false, reason: 'EMA data not available' };
      indicatorValue = currentPrice - emaValue;
      displayValue = indicatorValue?.toFixed(2);
      break;
    }
    // MACD
    case 'MACD': {
      indicatorValue = latest.macd_histogram !== undefined ? latest.macd_histogram : (latest.macd - latest.macd_signal);
      displayValue = indicatorValue?.toFixed(4);
      break;
    }
    // MACD 金叉/死叉
    case 'MACD_CROSS': {
      const macd = latest.macd;
      const signal = latest.macd_signal;
      const prevMacd = prev?.macd;
      const prevSignal = prev?.macd_signal;

      if (macd === undefined || signal === undefined || prevMacd === undefined || prevSignal === undefined
          || Number.isNaN(macd) || Number.isNaN(signal) || Number.isNaN(prevMacd) || Number.isNaN(prevSignal)) {
        return { valid: false, reason: 'MACD data not available' };
      }

      const crossAbove = prevMacd <= prevSignal && macd > signal;
      const crossBelow = prevMacd >= prevSignal && macd < signal;

      if (value === 'golden_cross') return { valid: true, result: crossAbove, indicatorValue: macd - signal, display: crossAbove ? 'MACD 金叉' : 'MACD 未金叉' };
      if (value === 'cross_below') return { valid: true, result: crossBelow, indicatorValue: macd - signal, display: crossBelow ? 'MACD 死叉' : 'MACD 未死叉' };
      return { valid: false, reason: 'Invalid MACD cross type' };
    }
    // 成交量
    case 'VOLUME': {
      indicatorValue = latest.volume;
      displayValue = indicatorValue?.toFixed(2);
      break;
    }
    // 成交量倍数
    case 'VOLUME_RATIO': {
      if (indicators.length < lookback) {
        return { valid: false, reason: `Need at least ${lookback} bars` };
      }
      let sum = 0;
      for (let i = 1; i <= lookback; i++) {
        if (indicators[indicators.length - i]) {
          sum += indicators[indicators.length - i].volume || 0;
        }
      }
      const avgVolume = sum / lookback;
      indicatorValue = avgVolume > 0 ? latest.volume / avgVolume : null;
      displayValue = `${indicatorValue?.toFixed(2)}x (当前:${latest.volume?.toFixed(0)},平均:${avgVolume?.toFixed(0)})`;
      break;
    }
    // ATR
    case 'ATR': {
      const atrKey = `atr_${period}`;
      indicatorValue = latest[atrKey];
      displayValue = indicatorValue?.toFixed(2);
      break;
    }
    // ATR 条件
    case 'ATR_CONDITION': {
      const atrKey = `atr_${period}`;
      const currentATR = latest[atrKey];

      if (currentATR === undefined) {
        return { valid: false, reason: 'ATR data not available' };
      }

      if (indicators.length < avgPeriod) {
        return { valid: false, reason: `Need at least ${avgPeriod} bars` };
      }

      let sum = 0;
      for (let i = 1; i <= avgPeriod; i++) {
        const atrVal = indicators[indicators.length - i]?.[atrKey];
        if (atrVal !== undefined) sum += atrVal;
      }
      const avgATR = sum / avgPeriod;
      const atrRatio = avgATR > 0 ? currentATR / avgATR : 0;
      const threshold = value || 1.2;

      const result = atrRatio < threshold;
      return {
        valid: true,
        result,
        indicatorValue: atrRatio,
        display: `ATR比值 ${atrRatio?.toFixed(4)} (当前${currentATR?.toFixed(2)}/均值${avgATR?.toFixed(2)}) ${result ? '<' : '>='} ${threshold}`
      };
    }
    // 布林带
    case 'BB': {
      const emaKey = `ema_${period}`;
      const ema = latest[emaKey];
      if (ema === undefined) return { valid: false, reason: 'EMA data not available' };

      if (indicators.length < period) {
        return { valid: false, reason: `Need at least ${period} bars` };
      }

      let sum = 0;
      for (let i = 0; i < period; i++) {
        const close = indicators[indicators.length - 1 - i]?.close;
        if (close !== undefined) sum += close;
      }
      const mean = sum / period;

      let sumSq = 0;
      for (let i = 0; i < period; i++) {
        const close = indicators[indicators.length - 1 - i]?.close;
        if (close !== undefined) sumSq += Math.pow(close - mean, 2);
      }
      const stdDev = Math.sqrt(sumSq / period);

      const upperBB = ema + stdDev * multiplier;
      const lowerBB = ema - stdDev * multiplier;
      const bbPosition = upperBB !== lowerBB ? (currentPrice - lowerBB) / (upperBB - lowerBB) : 0.5;
      const bbWidth = (upperBB - lowerBB) / ema * 100;

      // BB 的 value 可以是 'upper'/'lower'/'middle'/'position'/'width'（选择型）
      // 也可以是数值阈值，配合 operator 做位置比较（如 BB position < 0.3）
      const bbSelectValues = ['upper', 'lower', 'middle', 'position', 'width'];
      if (bbSelectValues.includes(value)) {
        // 选择型：value 指定返回哪个 BB 值，operator 用 '=' 表示直接返回
        switch (value) {
          case 'upper': indicatorValue = upperBB; displayValue = upperBB?.toFixed(2); break;
          case 'lower': indicatorValue = lowerBB; displayValue = lowerBB?.toFixed(2); break;
          case 'middle': indicatorValue = ema; displayValue = ema?.toFixed(2); break;
          case 'position': indicatorValue = bbPosition; displayValue = `位置: ${bbPosition?.toFixed(4)} (0=下轨,1=上轨)`; break;
          case 'width': indicatorValue = bbWidth; displayValue = `带宽: ${bbWidth?.toFixed(2)}%`; break;
        }
        // 选择型不走通用比较，直接返回 true
        return {
          valid: true,
          result: true,
          indicatorValue,
          display: `BB ${displayValue}`
        };
      } else {
        // 数值比较型：用 position 作为指标值，与 value 做 operator 比较
        indicatorValue = bbPosition;
        displayValue = `位置: ${bbPosition?.toFixed(4)}`;
      }
      break;
    }
    // ADX
    case 'ADX': {
      // ADX 需要 sync-indicator 支持，如果数据不可用则跳过此条件
      const adxKey = `adx_${period}`;
      const plusDIKey = `plus_di_${period}`;

      const adx = latest[adxKey];
      const plusDI = latest[plusDIKey];

      // 如果 ADX 数据不可用，跳过该条件（返回 valid: true, result: false）
      if (adx === undefined && plusDI === undefined) {
        return { valid: true, result: false, indicatorValue: null, display: `ADX 数据不可用 (sync-indicator 未提供)` };
      }

      // 用外部传入的 operator 和 value 做 ADX 比较
      // 同时检查 +DI > -DI（趋势方向确认）
      const diThreshold = params?.diThreshold || 25;
      const plusDIOk = plusDI !== undefined && plusDI > diThreshold;

      let adxResult = false;
      switch (operator) {
        case '>': adxResult = adx > value; break;
        case '<': adxResult = adx < value; break;
        case '>=': adxResult = adx >= value; break;
        case '<=': adxResult = adx <= value; break;
        default: adxResult = adx > (params?.adxThreshold || 20); break;
      }

      const result = adxResult && plusDIOk;
      return {
        valid: true,
        result,
        indicatorValue: adx,
        display: `ADX ${adx?.toFixed(2)} ${operator} ${value} ${adxResult ? '✓' : '✗'} 且 +DI ${plusDI?.toFixed(2)} > ${diThreshold} ${plusDIOk ? '✓' : '✗'}`
      };
    }
    default:
      return { valid: false, reason: `Unknown indicator: ${indicator}` };
  }

  if (indicatorValue === null || indicatorValue === undefined || Number.isNaN(indicatorValue)) {
    return { valid: false, reason: `${indicator} data not available` };
  }

  let result = false;
  switch (operator) {
    case '>': result = indicatorValue > value; break;
    case '<': result = indicatorValue < value; break;
    case '>=': result = indicatorValue >= value; break;
    case '<=': result = indicatorValue <= value; break;
    case '=': result = indicatorValue === value; break;
    case '!=': result = indicatorValue !== value; break;
    default: return { valid: false, reason: `Invalid operator: ${operator}` };
  }

  return {
    valid: true,
    result,
    indicatorValue,
    display: displayValue ? `${indicator} ${operator} ${value} (${displayValue})` : `${indicator} ${operator} ${value}`
  };
}

// 判断是否触发信号
function evaluateStrategy(task, indicators, currentPrice) {
  if (!task.strategy_config) {
    return { triggered: false, reason: 'No strategy configured' };
  }

  const config = typeof task.strategy_config === 'string'
    ? JSON.parse(task.strategy_config)
    : task.strategy_config;
  const latest = indicators[indicators.length - 1];
  const prev = indicators.length > 1 ? indicators[indicators.length - 2] : null;

  if (!latest) {
    return { triggered: false, reason: 'No indicator data' };
  }

  // 支持新格式：conditions 数组 + logic (AND/OR)
  if (config.conditions && Array.isArray(config.conditions)) {
    const results = [];
    const logic = config.logic || 'AND';

    for (const condition of config.conditions) {
      const evalResult = evaluateCondition(condition, indicators, currentPrice);

      if (!evalResult.valid) {
        return { triggered: false, reason: evalResult.reason, conditionDetails: [] };
      }

      results.push(evalResult);
    }

    let triggered = false;
    if (logic === 'AND') {
      triggered = results.every(r => r.result);
    } else {
      triggered = results.some(r => r.result);
    }

    const reason = results.map(r => r.display).join(` ${logic} `);

    // 构建结构化条件详情
    const conditionDetails = config.conditions.map((condition, i) => ({
      indicator: condition.indicator,
      operator: condition.operator || '=',
      threshold: condition.value,
      actualValue: results[i]?.indicatorValue ?? null,
      matched: results[i]?.result ?? false,
    }));

    return { triggered, reason: triggered ? reason : 'Conditions not met', conditionDetails, logic };
  }

  // 兼容旧格式
  if (config.indicator === 'RSI') {
    const period = config.period || 14;
    const rsiKey = `rsi_${period}`;
    const rsi = latest[rsiKey];

    if (rsi === undefined) {
      return { triggered: false, reason: 'RSI data not available' };
    }

    const threshold = config.threshold || 30;
    const condition = config.condition || 'below';

    if (task.side === 'buy') {
      if (condition === 'below' && rsi < threshold) {
        return { triggered: true, reason: `RSI ${rsi.toFixed(2)} < ${threshold}` };
      }
    } else {
      if (condition === 'above' && rsi > (100 - threshold)) {
        return { triggered: true, reason: `RSI ${rsi.toFixed(2)} > ${100 - threshold}` };
      }
    }
  }

  // EMA 策略
  if (config.indicator === 'EMA') {
    const period = config.period || 20;
    const emaKey = `ema_${period}`;
    const ema = latest[emaKey];

    if (ema === undefined) {
      return { triggered: false, reason: 'EMA data not available' };
    }

    if (task.side === 'buy') {
      if (currentPrice < ema) {
        return { triggered: true, reason: `Price ${currentPrice.toFixed(2)} < EMA${period} ${ema.toFixed(2)}` };
      }
    } else {
      if (currentPrice > ema) {
        return { triggered: true, reason: `Price ${currentPrice.toFixed(2)} > EMA${period} ${ema.toFixed(2)}` };
      }
    }
  }

  // MACD 策略
  if (config.indicator === 'MACD') {
    const macd = latest.macd;
    const signal = latest.macd_signal;
    const prevMacd = prev?.macd;
    const prevSignal = prev?.macd_signal;

    if (macd === undefined || signal === undefined || prevMacd === undefined || prevSignal === undefined) {
      return { triggered: false, reason: 'MACD data not available' };
    }

    // 金叉：MACD 线从下往上穿过信号线
    // 死叉：MACD 线从上往下穿过信号线
    const crossAbove = prevMacd <= prevSignal && macd > signal;
    const crossBelow = prevMacd >= prevSignal && macd < signal;

    if (task.side === 'buy' && crossAbove) {
      return { triggered: true, reason: 'MACD Golden Cross' };
    }
    if (task.side === 'sell' && crossBelow) {
      return { triggered: true, reason: 'MACD Death Cross' };
    }
  }

  return { triggered: false, reason: 'Conditions not met', conditionDetails: [] };
}

// 计算订单数量
function calculateQuantity(task, currentPrice) {
  // 如果配置了数量，直接返回
  if (task.quantity) {
    return task.quantity;
  }

  // 如果配置了金额，计算数量
  if (task.amount && currentPrice) {
    return task.amount / currentPrice;
  }

  return null;
}

// 执行单个任务
async function executeTask(task) {
  const apiKey = getActiveApiKey();
  if (!apiKey) {
    logTask(task.id, 'error', 'execute', 'No API Key configured');
    return;
  }

  const okxService = new OKXService(apiKey);

  try {
    // 1. 获取指标数据
    logTask(task.id, 'info', 'fetch', `Fetching indicators for ${task.symbol} ${task.interval}`);

    const strategyConfig = task.strategy_config ? JSON.parse(task.strategy_config) : {};

    // 根据条件构建需要请求的指标参数
    let indicatorParams = {};
    if (strategyConfig.conditions && Array.isArray(strategyConfig.conditions)) {
      indicatorParams = indicatorService.buildIndicatorParams(strategyConfig.conditions);
    } else {
      // 兼容旧格式
      if (strategyConfig.indicator === 'RSI') indicatorParams.rsi = true;
      if (strategyConfig.indicator === 'EMA') indicatorParams[`ema_${strategyConfig.period || 20}`] = true;
      if (strategyConfig.indicator === 'MACD') indicatorParams.macd = true;
    }

    const result = await indicatorService.getIndicators(
      task.exchange,
      task.symbol,
      task.interval,
      100,
      indicatorParams
    );

    if (!result.success || !result.data || result.data.length === 0) {
      // 指标服务失败，尝试使用缓存
      const cachedData = getCachedIndicators(task.symbol, task.interval);
      if (cachedData && cachedData.length > 0) {
        recordIndicatorFailure();
        console.warn(`[CircuitBreaker] Using cached indicators for ${task.symbol} - service may be down`);

        if (isDegradedMode()) {
          // 降级模式：不允许开新仓，只能平仓
          logTask(task.id, 'warn', 'degraded_mode', 'Indicator service unavailable, degraded mode active - only closing allowed');
          // 标记任务需要特殊处理：跳过开仓，仅处理现有持仓的止盈止损
          return; // 暂时跳过，等后续止盈止损逻辑处理
        }
      }
      throw new Error(result.error || 'Failed to fetch indicators');
    }

    // 更新缓存
    updateIndicatorCache(task.symbol, task.interval, result.data);

    const indicatorData = result.data;
    const latest = indicatorData[indicatorData.length - 1];
    const currentPrice = latest.close;
    const entryBarLow = latest.low; // 入场 K 线最低点
    const atrPeriod = strategyConfig.atrPeriod || 14;
    const atrValue = latest[`atr_${atrPeriod}`]; // 获取 ATR 值

    logTask(task.id, 'info', 'data', `当前价格: ${currentPrice}, K线最低: ${entryBarLow}, ATR(${atrPeriod}): ${atrValue}`, {
      currentPrice,
      entryBarLow,
      atrValue,
      atrPeriod,
      open: latest.open,
      high: latest.high,
      low: latest.low,
      close: latest.close,
      volume: latest.volume,
      ema_20: latest.ema_20,
      ema_50: latest.ema_50,
      rsi_14: latest.rsi_14,
      macd: latest.macd,
      macd_signal: latest.macd_signal,
      macd_histogram: latest.macd_histogram,
      adx_14: latest.adx_14,
      plus_di_14: latest.plus_di_14,
      minus_di_14: latest.minus_di_14,
      bb_upper: latest.bb_upper,
      bb_lower: latest.bb_lower,
    });

    // 2. 检查防抖：避免重复下单
    const recentOrders = dbModule.db.prepare(`
      SELECT * FROM orders WHERE task_id = ? AND status IN ('pending', 'filled')
      AND created_at > datetime('now', '-5 minutes')
    `).all(task.id);

    if (recentOrders.length > 0) {
      const debounceInfo = recentOrders.map(o => `${o.symbol} ${o.side} ${o.status} @ ${o.created_at}`).join(', ');
      logTask(task.id, 'info', 'debounce', `防抖跳过: 5分钟内存在活跃订单 [${debounceInfo}]`, {
        recentOrderCount: recentOrders.length,
        orders: recentOrders.map(o => ({ id: o.id, symbol: o.symbol, side: o.side, status: o.status, created_at: o.created_at }))
      });
      return;
    }

    // 3. 评估策略
    const signal = evaluateStrategy(task, indicatorData, currentPrice);
    const conditionDetails = signal.conditionDetails || [];
    const logic = signal.logic || 'AND';

    // 逐项条件评估详情日志
    if (conditionDetails.length > 0) {
      const conditionSummary = conditionDetails.map((c, i) => {
        const status = c.matched ? '✓' : '✗';
        return `  ${status} [${i+1}] ${c.indicator} ${c.operator} ${c.threshold} → 实际值: ${c.actualValue !== null && c.actualValue !== undefined ? Number(c.actualValue).toFixed(4) : 'N/A'}`;
      }).join('\n');
      logTask(task.id, 'info', 'condition_eval', `条件评估 (${logic}):\n${conditionSummary}`, {
        conditions: conditionDetails,
        logic,
        triggered: signal.triggered,
      });
    }

    logTask(task.id, 'info', 'signal', signal.reason, {
      triggered: signal.triggered,
      conditions: conditionDetails,
      logic,
      currentPrice,
      entryBarLow,
      atrValue,
      indicatorCount: indicatorData.length,
    });

    // 获取通知级别
    const notifyConfig = telegramService.loadConfig();
    const notifyLevel = notifyConfig.notifyLevel || 'signal';

    // always 级别：每次评估都发 Telegram 通知
    if (notifyLevel === 'always') {
      await telegramService.sendLogNotification(task, {
        conditions: conditionDetails,
        triggered: signal.triggered,
        logic,
        currentPrice,
      });
    }

    if (!signal.triggered) {
      // 更新任务状态
      dbModule.db.prepare(`
        UPDATE tasks SET last_run_at = datetime('now'), last_signal = ?, consecutive_failures = 0
        WHERE id = ?
      `).run(signal.reason, task.id);

      // 记录未触发原因的详细日志
      const failedConditions = conditionDetails.filter(c => !c.matched);
      if (failedConditions.length > 0) {
        logTask(task.id, 'info', 'signal_not_met', `信号未触发，不满足条件: ${failedConditions.map(c => `${c.indicator} ${c.operator} ${c.threshold} (实际: ${c.actualValue !== null && c.actualValue !== undefined ? Number(c.actualValue).toFixed(4) : 'N/A'})`).join(', ')}`, {
          failedConditions,
          allConditions: conditionDetails,
          logic,
          currentPrice,
        });
      }
      return;
    }

    // signal 级别：信号触发时发 Telegram 通知（always 已在上面发过）
    if (notifyLevel === 'signal') {
      await telegramService.sendLogNotification(task, {
        conditions: conditionDetails,
        triggered: true,
        logic,
        currentPrice,
      });
    }

    // 4. 计算止盈止损价格
    const { takeProfitPrice, stopLossPrice } = calculateTPSLPrices(task, currentPrice, entryBarLow, atrValue);
    const tpSlMode = task.tp_sl_mode || 'mode_a';
    const atrMult = tpSlMode === 'mode_a' ? 2 : 3;
    logTask(task.id, 'info', 'tp_sl', `止盈止损计算 [${tpSlMode}]: 止损=${stopLossPrice?.toFixed(2) || '无'} (K线最低${entryBarLow?.toFixed(2)} × ${(1 - (tpSlMode === 'mode_a' ? 0.2 : 0.3)/100).toFixed(4)}), ATR=${atrValue?.toFixed(2)}, 动态止盈=ATR×${atrMult}`, {
      mode: tpSlMode,
      stopLossPrice,
      takeProfitPrice,
      entryBarLow,
      atrValue,
      atrMultiplier: atrMult,
    });

    // 5. 计算订单数量
    const quantity = calculateQuantity(task, currentPrice);
    if (!quantity || quantity <= 0) {
      throw new Error('Invalid quantity');
    }

    // 6. 计算价格
    let orderPrice = currentPrice;
    if (task.order_type === 'limit') {
      if (task.price_type === 'fixed' && task.price_value) {
        orderPrice = task.price_value;
      } else if (task.price_type === 'percentage') {
        const discount = task.side === 'buy' ? (1 - task.price_value / 100) : (1 + task.price_value / 100);
        orderPrice = currentPrice * discount;
      }
    }

    // 7. 风控检查（下单前）
    const orderAmount = orderPrice * quantity;
    await riskCheck(task, orderAmount, okxService);

    logTask(task.id, 'info', 'order', `下单: ${task.side} ${quantity} @ ${orderPrice} (${task.order_type}), 金额: ${(orderPrice * quantity).toFixed(2)} USDT`, {
      side: task.side,
      orderType: task.order_type,
      price: orderPrice,
      quantity,
      amount: orderPrice * quantity,
      takeProfitPrice,
      stopLossPrice,
      priceType: task.price_type,
      priceValue: task.price_value,
    });

    // 8. 下单（分主单和 TP/SL 两阶段）
    let orderResult;
    let filledQty = quantity;
    let avgFillPrice = orderPrice;
    let algoOrderId = null;

    if (task.order_type === 'market') {
      // 8a. 市价主单（不带 TP/SL）
      if (task.side === 'buy') {
        orderResult = await okxService.placeOrderOnly(task.symbol, 'buy', 'market', null, quantity);
      } else {
        orderResult = await okxService.placeOrderOnly(task.symbol, 'sell', 'market', null, quantity);
      }

      // 8b. 等待主单成交确认
      const filledOrder = await waitForOrderFill(okxService, task.symbol, orderResult.orderId);

      if (!filledOrder) {
        throw new Error('Failed to confirm order fill');
      }

      if (filledOrder.status !== 'filled') {
        throw new Error(`Order not filled: status=${filledOrder.status}`);
      }

      // 更新成交信息
      filledQty = Number(filledOrder.filledQty) || quantity;
      avgFillPrice = Number(filledOrder.avgPrice) || orderPrice;

      // 8c. 主单成交后再提交 TP/SL 条件单
      if (stopLossPrice || takeProfitPrice) {
        try {
          const algoResult = await okxService.placeAlgoTpSl(
            task.symbol,
            task.side,
            filledQty,
            takeProfitPrice, // 动态止盈由本地跟踪，这里传 null
            stopLossPrice
          );
          algoOrderId = algoResult.algoOrderId;
          logTask(task.id, 'info', 'tp_sl_algo', `TP/SL algo order placed: ${algoOrderId}`);
        } catch (algoError) {
          // TP/SL 失败告警（主单已成交，需要人工介入）
          logTask(task.id, 'error', 'tp_sl_failed', `TP/SL failed: ${algoError.message} - ORDER RISK UNPROTECTED`);
        }
      }
    } else {
      // 限价单：TP/SL 附加在主单上
      if (task.side === 'buy') {
        orderResult = await okxService.limitBuy(task.symbol, orderPrice, quantity, takeProfitPrice, stopLossPrice);
      } else {
        orderResult = await okxService.limitSell(task.symbol, orderPrice, quantity, takeProfitPrice, stopLossPrice);
      }
    }

    // 9. 记录订单
    const orderId = uuidv4();
    const mode = task.tp_sl_mode || 'mode_a';
    const atrMultiplier = mode === 'mode_a' ? 2 : 3; // 动态止盈 ATR 倍数

    dbModule.db.prepare(`
      INSERT INTO orders (
        id, task_id, exchange, symbol, side, order_type, price, quantity, amount,
        take_profit_price, stop_loss_price, tp_sl_mode, entry_bar_low,
        initial_stop_loss, atr_value, trailing_stop_price, exchange_order_id,
        algo_order_id, filled_qty, avg_fill_price, entry_price, status, exchange_state
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `).run(
      orderId, task.id, task.exchange, task.symbol, task.side, task.order_type,
      orderPrice, quantity, orderPrice * quantity, takeProfitPrice, stopLossPrice, mode,
      entryBarLow, stopLossPrice, atrValue, null, orderResult.orderId,
      algoOrderId, filledQty, avgFillPrice, avgFillPrice, task.order_type === 'market' ? 'filled' : 'pending',
      task.order_type === 'market' ? 'filled' : 'pending'
    );

    logTask(task.id, 'success', 'order_placed', `Order placed: ${orderResult.orderId}, TP/SL Mode: ${mode}, ATR×${atrMultiplier}`);

    // 10. 市价单立即同步状态
    if (task.order_type === 'market') {
      dbModule.db.prepare(`
        UPDATE orders SET status = 'filled', last_synced_at = datetime('now'), updated_at = datetime('now')
        WHERE id = ?
      `).run(orderId);
    }

    // 发送 Telegram 通知
    await telegramService.sendTaskNotification(task, {
      success: true,
      orderId: orderResult.orderId,
    });

    // 下单详情日志通知（order 级别及以上的通知）
    if (notifyLevel === 'order' || notifyLevel === 'always') {
      await telegramService.sendLogNotification(task, {
        conditions: conditionDetails,
        triggered: true,
        logic,
        currentPrice,
        stopLossPrice,
        takeProfitPrice,
        atrValue,
        tpSlMode: mode,
        orderId: orderResult.orderId,
      });
    }

    // 9. 更新任务状态
    dbModule.db.prepare(`
      UPDATE tasks SET
        last_run_at = datetime('now'),
        last_signal = ?,
        consecutive_failures = 0
      WHERE id = ?
    `).run(signal.reason, task.id);

  } catch (error) {
    console.error(`Task ${task.id} error:`, error.message);
    logTask(task.id, 'error', 'execute', error.message);

    // 发送 Telegram 通知（失败）
    await telegramService.sendTaskNotification(task, {
      success: false,
      error: error.message,
    });

    // 增加连续失败计数
    const currentFailures = (task.consecutive_failures || 0) + 1;
    const newStatus = currentFailures >= 5 ? 'error' : 'running';

    dbModule.db.prepare(`
      UPDATE tasks SET
        last_run_at = datetime('now'),
        consecutive_failures = ?,
        status = ?
      WHERE id = ?
    `).run(currentFailures, newStatus, task.id);

    // 连续失败 5 次自动暂停
    if (currentFailures >= 5) {
      logTask(task.id, 'error', 'paused', 'Task paused due to consecutive failures');
    }
  }
}

// 任务调度器
let schedulerRunning = false;

function startTaskScheduler() {
  if (schedulerRunning) {
    console.log('Task scheduler already running');
    return;
  }

  schedulerRunning = true;
  console.log('Task scheduler started');

  // 每分钟执行一次所有运行中的任务
  cron.schedule('* * * * *', async () => {
    const cycleStart = Date.now();
    console.log(`[Scheduler] ===== 调度周期开始 ${new Date().toISOString()} =====`);

    // 1. 检查并执行运行中的任务信号
    const runningTasks = dbModule.db.prepare(`
      SELECT * FROM tasks WHERE status = 'running'
    `).all();

    console.log(`[Scheduler] 发现 ${runningTasks.length} 个运行中任务`);

    for (const task of runningTasks) {
      try {
        console.log(`[Scheduler] 执行任务: ${task.name} (${task.symbol} ${task.side} ${task.interval})`);
        await executeTask(task);
      } catch (error) {
        console.error(`[Scheduler] 任务 ${task.name} 执行异常:`, error.message);
      }
    }

    // 2. 检查持仓订单的止盈止损
    await checkPendingOrders();

    const elapsed = Date.now() - cycleStart;
    console.log(`[Scheduler] ===== 调度周期完成, 耗时: ${elapsed}ms =====`);
  });
}

// 检查持仓订单的止盈止损
async function checkPendingOrders() {
  // Fix #2: 只对已成交订单做止盈止损检查；pending 订单单独处理成交状态
  const filledOrders = dbModule.db.prepare(`
    SELECT * FROM orders WHERE status = 'filled'
  `).all();

  const pendingOrders = dbModule.db.prepare(`
    SELECT * FROM orders WHERE status = 'pending'
  `).all();

  if (filledOrders.length === 0 && pendingOrders.length === 0) return;

  console.log(`[CheckOrders] Checking ${filledOrders.length} filled + ${pendingOrders.length} pending orders`);

  // 获取 API Key 用于平仓操作
  const apiKey = getActiveApiKey();
  const okxService = apiKey ? new OKXService(apiKey) : null;

  // 处理 pending 订单：查询交易所确认是否已成交
  for (const order of pendingOrders) {
    try {
      if (!okxService) continue;
      const task = dbModule.db.prepare('SELECT * FROM tasks WHERE id = ?').get(order.task_id);
      if (!task) continue;

      const orderInfo = await okxService.getOrder(order.symbol, order.exchange_order_id);
      if (orderInfo && orderInfo.status === 'filled') {
        dbModule.db.prepare(`
          UPDATE orders SET status = 'filled', updated_at = datetime('now') WHERE id = ?
        `).run(order.id);
        logTask(order.task_id, 'info', 'order_filled', `挂单 ${order.exchange_order_id} 已成交`);
      } else if (orderInfo && (orderInfo.status === 'canceled' || orderInfo.status === 'expired')) {
        dbModule.db.prepare(`
          UPDATE orders SET status = ?, updated_at = datetime('now') WHERE id = ?
        `).run(orderInfo.status, order.id);
        logTask(order.task_id, 'info', 'order_canceled', `挂单 ${order.exchange_order_id} 已${orderInfo.status === 'canceled' ? '撤销' : '过期'}`);
      }
    } catch (error) {
      console.error(`[CheckOrders] Error checking pending order ${order.id}:`, error.message);
    }
  }

  // 处理 filled 订单：止盈止损检查
  for (const order of filledOrders) {
    try {
      const task = dbModule.db.prepare('SELECT * FROM tasks WHERE id = ?').get(order.task_id);
      if (!task) continue;

      // Fix #7: 正确解析 strategy_config 获取 ATR 周期
      const strategyConfig = task.strategy_config ? JSON.parse(task.strategy_config) : {};
      const atrPeriod = strategyConfig.atrPeriod || 14;

      const result = await indicatorService.getIndicators(
        order.exchange,
        order.symbol,
        task.interval || '1H',
        1,
        { atr: atrPeriod }
      );

      if (!result.success || !result.data || result.data.length === 0) continue;

      const latest = result.data[0];
      const currentPrice = latest.close;
      const atrValue = latest[`atr_${atrPeriod}`];
      const mode = order.tp_sl_mode || 'mode_a';

      let closeReason = null;

      // 检查止损
      if (order.initial_stop_loss && currentPrice <= order.initial_stop_loss) {
        closeReason = 'stop_loss';
      }
      // 检查动态止盈
      else if (order.trailing_stop_price && currentPrice <= order.trailing_stop_price) {
        closeReason = 'trailing_profit';
      }
      // 更新动态止盈线
      else if (atrValue && order.entry_bar_low) {
        const atrMultiplier = mode === 'mode_a' ? 2 : 3;
        // Fix #5: 先取当前最高价再计算止盈线
        const highestPrice = Math.max(order.highest_price || 0, currentPrice);
        const newTrailingStop = highestPrice - atrValue * atrMultiplier;

        // 只更新更高的止盈线（向有利方向移动）
        if (!order.trailing_stop_price || newTrailingStop > order.trailing_stop_price) {
          dbModule.db.prepare(`
            UPDATE orders SET trailing_stop_price = ?, highest_price = ?
            WHERE id = ?
          `).run(newTrailingStop, highestPrice, order.id);

          console.log(`[CheckOrders] Order ${order.id} 止盈线更新: ${order.trailing_stop_price?.toFixed(2) || '无'} → ${newTrailingStop.toFixed(2)} (最高价: ${highestPrice.toFixed(2)}, ATR×${atrMultiplier})`);
        }
      }

      // 如果触发止盈或止损，执行平仓
      if (closeReason) {
        console.log(`[CheckOrders] Order ${order.id} triggered ${closeReason}, closing at ${currentPrice}`);

        // Fix #1: 调用交易所执行真实平仓
        let closeSuccess = true;
        if (okxService) {
          try {
            if (order.side === 'buy') {
              await okxService.marketSell(order.symbol, order.quantity);
            } else {
              await okxService.marketBuy(order.symbol, order.quantity);
            }
            logTask(order.task_id, 'info', 'exchange_close', `交易所平仓成功: ${order.side === 'buy' ? '卖出' : '买入'} ${order.quantity}`);
          } catch (closeError) {
            closeSuccess = false;
            console.error(`[CheckOrders] Exchange close failed for order ${order.id}:`, closeError.message);
            logTask(order.task_id, 'error', 'exchange_close_fail', `交易所平仓失败: ${closeError.message}`);
          }
        } else {
          closeSuccess = false;
          logTask(order.task_id, 'error', 'no_api_key', '无可用 API Key，无法执行交易所平仓');
        }

        // 仅在交易所平仓成功后才更新本地状态
        if (closeSuccess) {
          dbModule.db.prepare(`
            UPDATE orders SET status = ?, close_reason = ?, updated_at = datetime('now')
            WHERE id = ?
          `).run('closed', closeReason, order.id);
        }

        // 记录日志
        logTask(order.task_id, 'info', 'close_order', `触发${closeReason === 'stop_loss' ? '止损' : '动态止盈'}, 价格: ${currentPrice}`);

        // 平仓 Telegram 通知
        const notifyConfig = telegramService.loadConfig();
        const notifyLevel = notifyConfig.notifyLevel || 'signal';
        if (notifyLevel === 'order' || notifyLevel === 'always') {
          await telegramService.sendLogNotification(task, {
            conditions: [],
            triggered: false,
            logic: '',
            currentPrice,
            closeReason,
            closePrice: currentPrice,
            stopLossPrice: order.initial_stop_loss,
            tpSlMode: mode,
          });
        }
      }
    } catch (error) {
      console.error(`[CheckOrders] Error checking order ${order.id}:`, error.message);
    }
  }
}

function stopTaskScheduler() {
  schedulerRunning = false;
  console.log('Task scheduler stopped');
}

module.exports = {
  startTaskScheduler,
  stopTaskScheduler,
  executeTask,
  evaluateCondition,
  evaluateStrategy,
  calculateTPSLPrices,
  calculateQuantity,
  checkPendingOrders,
};