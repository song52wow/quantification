const cron = require('node-cron');
const { v4: uuidv4 } = require('uuid');
const dbModule = require('../models/db');
const OKXService = require('./okx');
const IndicatorService = require('./indicator');
const telegramService = require('./telegram');
const crypto = require('crypto');
const riskEngine = require('./riskEngine');
const { createAlert } = require('./alerts');
const { logAudit } = require('./audit');
const { getActiveApiKey } = require('./apiKeyStore');

// 全局指标服务实例
const indicatorService = new IndicatorService();
let okxServiceCache = null;

function getOkxService(apiKey) {
  if (!apiKey) return null;
  const cacheKey = `${apiKey.exchange}:${apiKey.apiKey}:${apiKey.simulated ? 'sim' : 'real'}:${apiKey.offlineSimulated ? 'offline' : 'online'}`;
  if (!okxServiceCache || okxServiceCache.cacheKey !== cacheKey) {
    okxServiceCache = { cacheKey, service: new OKXService(apiKey) };
  }
  return okxServiceCache.service;
}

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

function hashSignal(input) {
  return crypto.createHash('sha256').update(JSON.stringify(input)).digest('hex').slice(0, 12);
}

function getBarTime(latest) {
  return latest.time || latest.ts || latest.timestamp || latest.datetime || new Date().toISOString().slice(0, 16);
}

function buildClientOrderId(task, latest, signal) {
  const raw = `${task.id}-${task.symbol}-${task.side}-${getBarTime(latest)}-${hashSignal({
    strategy: task.strategy_config,
    reason: signal.reason,
    price: latest.close,
  })}`;
  return raw.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
}

// 记录日志
function logTask(taskId, level, eventType, content, data = null) {
  const id = uuidv4();
  dbModule.db.prepare(`
    INSERT INTO task_logs (id, task_id, level, event_type, content, data)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, taskId, level, eventType, content, data ? JSON.stringify(data) : null);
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

async function ensureExchangeProtection({ okxService, task, filledQty, takeProfitPrice, stopLossPrice, clientOrderId, avgFillPrice, orderId = null }) {
  let lastError = null;
  if (orderId) {
    dbModule.db.prepare(`
      UPDATE orders SET status = 'protecting', protection_status = 'submitting', updated_at = datetime('now')
      WHERE id = ?
    `).run(orderId);
  }
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const algoResult = await okxService.placeAlgoTpSl(
        task.symbol,
        task.side,
        filledQty,
        takeProfitPrice,
        stopLossPrice,
        '-1',
        '-1',
        clientOrderId
      );
      logTask(task.id, 'info', 'tp_sl_algo', `TP/SL algo order placed: ${algoResult.algoOrderId}`);
      if (orderId) {
        dbModule.db.prepare(`
          UPDATE orders SET status = 'protected', protected_qty = ?, protection_order_id = ?,
            protection_status = 'protected', updated_at = datetime('now')
          WHERE id = ?
        `).run(Number(filledQty || 0), algoResult.algoOrderId, orderId);
      }
      return { algoOrderId: algoResult.algoOrderId, flattened: false };
    } catch (error) {
      lastError = error;
      logTask(task.id, 'error', 'tp_sl_failed', `TP/SL attempt ${attempt}/3 failed: ${error.message}`);
      await new Promise(resolve => setTimeout(resolve, Math.pow(2, attempt - 1) * 1000));
    }
  }

  await createAlert('critical', 'taskRunner', 'Exchange stop-loss protection failed', lastError?.message || 'unknown', {
    taskId: task.id,
    symbol: task.symbol,
    side: task.side,
    filledQty,
    clientOrderId,
  });

  try {
    const closeResult = task.side === 'buy'
      ? await okxService.marketSell(task.symbol, filledQty)
      : await okxService.marketBuy(task.symbol, filledQty);
    const closeInfo = await waitForOrderFill(okxService, task.symbol, closeResult.orderId, 5);
    const closePrice = Number(closeInfo?.avgPrice) || Number(avgFillPrice);
    const realizedPnl = (closePrice - Number(avgFillPrice)) * Number(filledQty) * (task.side === 'sell' ? -1 : 1);
    logAudit('protection_failed_flattened', { taskId: task.id, clientOrderId, closeOrderId: closeResult.orderId, realizedPnl });
    await createAlert('critical', 'taskRunner', 'Protection failed and position flattened', `Close order ${closeResult.orderId}`, {
      taskId: task.id,
      symbol: task.symbol,
      closePrice,
      realizedPnl,
    });
    return {
      algoOrderId: null,
      flattened: true,
      closeExchangeOrderId: closeResult.orderId,
      closePrice,
      realizedPnl,
      fee: Number(closeInfo?.fee || 0),
    };
  } catch (closeError) {
    logAudit('protection_failed_orphaned', { taskId: task.id, clientOrderId, error: closeError.message });
    await createAlert('critical', 'taskRunner', 'Protection failed and flatten failed', closeError.message, {
      taskId: task.id,
      symbol: task.symbol,
      clientOrderId,
    });
    return { algoOrderId: null, flattened: false, orphaned: true, orphanReason: closeError.message };
  }
}

async function syncBalancesToPositions(okxService) {
  if (!okxService) return;
  const result = await okxService._request('GET', '/api/v5/account/balance');
  if (result.code !== '0') throw new Error(result.msg || '获取余额失败');
  const balances = result.data[0]?.details || [];
  const upsert = dbModule.db.prepare(`
    INSERT INTO positions (id, symbol, side, quantity, avg_cost, market_price, unrealized_pnl, asset, last_synced_at, updated_at)
    VALUES (?, ?, ?, ?, 0, NULL, NULL, ?, datetime('now'), datetime('now'))
    ON CONFLICT(id) DO UPDATE SET
      quantity = excluded.quantity,
      asset = excluded.asset,
      last_synced_at = datetime('now'),
      updated_at = datetime('now')
  `);
  for (const balance of balances) {
    const total = Number(balance.totalBal || balance.eq || 0);
    if (!Number.isFinite(total)) continue;
    const asset = balance.ccy;
    upsert.run(`asset-${asset}`, asset === 'USDT' ? 'USDT' : `${asset}-USDT`, asset === 'USDT' ? 'cash' : 'spot', total, asset);
  }
}

async function closeOrderOnExchange({ okxService, order, currentPrice, closeReason }) {
  if (order.exchange_order_id && !okxService) {
    throw new Error('无可用 API Key，无法执行交易所平仓');
  }

  dbModule.db.prepare(`
    UPDATE orders SET status = 'closing', close_reason = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(closeReason, order.id);

  const qty = Number(order.filled_qty || order.quantity || 0);
  let closeExchangeOrderId = null;
  let closePrice = Number(currentPrice || order.price || 0);
  let fee = 0;

  if (okxService && order.exchange_order_id) {
    const closeResult = order.side === 'buy'
      ? await okxService.marketSell(order.symbol, qty)
      : await okxService.marketBuy(order.symbol, qty);
    closeExchangeOrderId = closeResult.orderId;
    const closeInfo = await waitForOrderFill(okxService, order.symbol, closeResult.orderId, 5);
    closePrice = Number(closeInfo?.avgPrice) || closePrice;
    fee = Number(closeInfo?.fee || 0);
    logTask(order.task_id, 'info', 'exchange_close', `交易所平仓成功: ${order.side === 'buy' ? '卖出' : '买入'} ${qty}`);
  }

  const entryPrice = Number(order.avg_fill_price || order.entry_price || order.price || 0);
  const realizedPnl = (closePrice - entryPrice) * qty * (order.side === 'sell' ? -1 : 1) - fee;
  dbModule.db.prepare(`
    UPDATE orders SET status = 'closed', close_price = ?, close_exchange_order_id = ?,
      realized_pnl = ?, fee = COALESCE(fee, 0) + ?, closed_at = datetime('now'), updated_at = datetime('now')
    WHERE id = ?
  `).run(closePrice, closeExchangeOrderId, realizedPnl, fee, order.id);
  return { closePrice, closeExchangeOrderId, realizedPnl, fee };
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
    stopLossPrice = task.side === 'buy'
      ? entryBarLow * (1 - stopLossPercent / 100)
      : currentPrice * (1 + stopLossPercent / 100);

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

  if (task.live_confirmed !== undefined && Number(task.live_confirmed) !== 1) {
    logTask(task.id, 'warn', 'live_confirmed', 'Task is not live-confirmed; refusing to trade real funds');
    return;
  }

  const okxService = getOkxService(apiKey);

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

    const clientOrderId = buildClientOrderId(task, latest, signal);
    const existingClientOrder = dbModule.db.prepare(`
      SELECT * FROM orders WHERE client_order_id = ?
    `).get(clientOrderId);
    if (existingClientOrder) {
      logTask(task.id, 'info', 'idempotency', `幂等跳过: 已存在 client_order_id=${clientOrderId}`, {
        clientOrderId,
        orderId: existingClientOrder.id,
        status: existingClientOrder.status,
      });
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
    let quantity = calculateQuantity(task, currentPrice);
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

    // 7. 交易所规则规范化 + 风控检查（下单前）
    quantity = await okxService.normalizeSize(task.symbol, quantity);
    orderPrice = await okxService.normalizePrice(task.symbol, orderPrice);
    const normalizedStopLossPrice = stopLossPrice ? await okxService.normalizePrice(task.symbol, stopLossPrice) : null;
    const normalizedTakeProfitPrice = takeProfitPrice ? await okxService.normalizePrice(task.symbol, takeProfitPrice) : null;
    const orderAmount = orderPrice * quantity;
    const riskResult = await riskEngine.checkBeforeOrder({ task, orderAmount, quantity, orderPrice, okxService, currentPrice });
    logTask(task.id, 'info', 'risk_check', `风控检查全部通过 (${riskResult.checks.length} 项)`, { checks: riskResult.checks, orderAmount });

    logTask(task.id, 'info', 'order', `下单: ${task.side} ${quantity} @ ${orderPrice} (${task.order_type}), 金额: ${(orderPrice * quantity).toFixed(2)} USDT`, {
      side: task.side,
      orderType: task.order_type,
      price: orderPrice,
      quantity,
      amount: orderPrice * quantity,
      takeProfitPrice: normalizedTakeProfitPrice,
      stopLossPrice: normalizedStopLossPrice,
      priceType: task.price_type,
      priceValue: task.price_value,
    });

    // 8. 下单（分主单和 TP/SL 两阶段）
    let orderResult;
    let filledQty = quantity;
    let avgFillPrice = orderPrice;
    let algoOrderId = null;
    let protectionResult = null;

    if (task.order_type === 'market') {
      // 8a. 市价主单（不带 TP/SL）
      if (task.side === 'buy') {
        orderResult = await okxService.placeOrderOnly(task.symbol, 'buy', 'market', null, quantity, clientOrderId);
      } else {
        orderResult = await okxService.placeOrderOnly(task.symbol, 'sell', 'market', null, quantity, clientOrderId);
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
      if (normalizedStopLossPrice || normalizedTakeProfitPrice) {
        protectionResult = await ensureExchangeProtection({
          okxService,
          task,
          filledQty,
          takeProfitPrice: normalizedTakeProfitPrice,
          stopLossPrice: normalizedStopLossPrice,
          clientOrderId,
          avgFillPrice,
        });
        algoOrderId = protectionResult.algoOrderId;
        if (protectionResult.flattened) logTask(task.id, 'error', 'protection_flattened', '止损保护失败，已执行保护性平仓');
        if (protectionResult.orphaned) logTask(task.id, 'error', 'orphaned', `止损保护和平仓均失败: ${protectionResult.orphanReason}`);
      }
    } else {
      // 限价单：TP/SL 附加在主单上
      if (task.side === 'buy') {
        orderResult = await okxService.placeOrder(task.symbol, 'buy', 'limit', orderPrice, quantity, normalizedTakeProfitPrice, normalizedStopLossPrice, clientOrderId);
      } else {
        orderResult = await okxService.placeOrder(task.symbol, 'sell', 'limit', orderPrice, quantity, normalizedTakeProfitPrice, normalizedStopLossPrice, clientOrderId);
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
        algo_order_id, client_order_id, filled_qty, remaining_qty, avg_fill_price, entry_price,
        protected_qty, protection_order_id, protection_status, status, exchange_state, expire_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      orderId, task.id, task.exchange, task.symbol, task.side, task.order_type,
      orderPrice, quantity, orderPrice * quantity, normalizedTakeProfitPrice, normalizedStopLossPrice, mode,
      entryBarLow, normalizedStopLossPrice, atrValue, null, orderResult.orderId,
      algoOrderId, clientOrderId, filledQty, Math.max(quantity - filledQty, 0), avgFillPrice, avgFillPrice,
      algoOrderId ? filledQty : 0, algoOrderId, algoOrderId ? 'protected' : null,
      protectionResult?.flattened ? 'closed' : (protectionResult?.orphaned ? 'orphaned' : (task.order_type === 'market' ? (algoOrderId ? 'protected' : 'filled') : 'pending')),
      task.order_type === 'market' ? 'filled' : 'pending',
      task.order_type === 'limit' ? new Date(Date.now() + Number(task.limit_order_timeout_minutes || 30) * 60 * 1000).toISOString() : null
    );

    if (protectionResult?.flattened) {
      dbModule.db.prepare(`
        UPDATE orders SET close_reason = 'protection_failed_flattened', close_exchange_order_id = ?,
          close_price = ?, realized_pnl = ?, fee = ?, closed_at = datetime('now'), updated_at = datetime('now')
        WHERE id = ?
      `).run(protectionResult.closeExchangeOrderId, protectionResult.closePrice, protectionResult.realizedPnl, protectionResult.fee || 0, orderId);
    }

    if (protectionResult?.orphaned) {
      dbModule.db.prepare(`
        UPDATE orders SET orphan_reason = ?, protection_status = 'failed', updated_at = datetime('now')
        WHERE id = ?
      `).run(protectionResult.orphanReason, orderId);
    }

    logTask(task.id, 'success', 'order_placed', `Order placed: ${orderResult.orderId}, TP/SL Mode: ${mode}, ATR×${atrMultiplier}`);
    riskEngine.incrementTaskTradeCount(task.id);
    riskEngine.setSymbolCooldown(task, task.cooldown_minutes || 5);
    logAudit('order_placed', { taskId: task.id, orderId, exchangeOrderId: orderResult.orderId, clientOrderId });

    // 10. 市价单立即同步状态
    if (task.order_type === 'market' && !protectionResult?.flattened && !protectionResult?.orphaned && !algoOrderId) {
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

    // 11. 更新任务状态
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
let reconciliationTimer = null;

function startTaskScheduler() {
  if (schedulerRunning) {
    console.log('Task scheduler already running');
    return;
  }

  schedulerRunning = true;
  console.log('Task scheduler started');

  if (!reconciliationTimer) {
    reconciliationTimer = setInterval(async () => {
      try {
        await checkPendingOrders();
        dbModule.db.prepare(`
          INSERT OR IGNORE INTO system_config (id) VALUES (1)
        `).run();
        dbModule.db.prepare(`
          UPDATE system_config SET last_reconcile_at = datetime('now'), reconcile_failures = 0, degraded_mode = 0, degraded_reason = NULL
          WHERE id = 1
        `).run();
      } catch (error) {
        const config = riskEngine.getSystemConfig();
        const failures = Number(config.reconcile_failures || 0) + 1;
        dbModule.db.prepare(`
          UPDATE system_config SET reconcile_failures = ?, degraded_mode = ?, degraded_reason = ?, updated_at = datetime('now')
          WHERE id = 1
        `).run(failures, failures >= 3 ? 1 : 0, error.message);
        if (failures >= 3) {
          await createAlert('critical', 'reconciliation', 'Reconciliation degraded', error.message, { failures });
        }
      }
    }, 30000);
  }

  // 每分钟执行一次所有运行中的任务
  cron.schedule('* * * * *', async () => {
    const cycleStart = Date.now();
    dbModule.db.prepare('INSERT OR IGNORE INTO system_config (id) VALUES (1)').run();
    dbModule.db.prepare("UPDATE system_config SET last_scheduler_at = datetime('now') WHERE id = 1").run();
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
  // 已成交订单做本地止盈止损检查；未完成/异常订单按交易所状态对账恢复
  const filledOrders = dbModule.db.prepare(`
    SELECT * FROM orders
    WHERE status IN ('filled', 'protected', 'partially_filled', 'orphaned')
       OR (status = 'pending' AND exchange_order_id IS NULL)
  `).all();

  const pendingOrders = dbModule.db.prepare(`
    SELECT * FROM orders WHERE status IN ('created', 'submitted', 'pending', 'protecting', 'partially_filled', 'orphaned')
  `).all();

  if (filledOrders.length === 0 && pendingOrders.length === 0) return;

  console.log(`[CheckOrders] Checking ${filledOrders.length} filled + ${pendingOrders.length} pending orders`);

  // 获取 API Key 用于平仓操作
  const apiKey = getActiveApiKey();
  const okxService = apiKey ? getOkxService(apiKey) : null;
  if (okxService) {
    await syncBalancesToPositions(okxService);
  }

  // 处理 pending 订单：查询交易所确认是否已成交
  for (const order of pendingOrders) {
    try {
      if (!okxService) continue;
      const task = dbModule.db.prepare('SELECT * FROM tasks WHERE id = ?').get(order.task_id);
      if (!task) continue;

      if (order.expire_at && new Date(order.expire_at).getTime() <= Date.now()) {
        dbModule.db.prepare("UPDATE orders SET status = 'canceling', updated_at = datetime('now') WHERE id = ?").run(order.id);
        await okxService.cancelOrder(order.symbol, order.exchange_order_id);
        dbModule.db.prepare(`
          UPDATE orders SET status = 'canceled', close_reason = 'limit_timeout', updated_at = datetime('now'), last_reconciled_at = datetime('now')
          WHERE id = ?
        `).run(order.id);
        logTask(order.task_id, 'warn', 'limit_timeout_cancel', `限价单 ${order.exchange_order_id} 超时已撤销`);
        await createAlert('warning', 'taskRunner', 'Limit order canceled after timeout', `Order ${order.exchange_order_id}`, { orderId: order.id });
        continue;
      }

      const orderInfo = order.client_order_id
        ? await okxService.getOrderByClientOrderId(order.symbol, order.client_order_id)
        : await okxService.getOrder(order.symbol, order.exchange_order_id);
      if (orderInfo && orderInfo.status === 'filled') {
        const filledQty = Number(orderInfo.filledQty || order.quantity);
        const avgFillPrice = Number(orderInfo.avgPrice || order.price);
        dbModule.db.prepare(`
          UPDATE orders SET status = 'filled', filled_qty = ?, remaining_qty = ?, avg_fill_price = ?,
            fee = ?, exchange_state = ?, last_reconciled_at = datetime('now'), updated_at = datetime('now')
          WHERE id = ?
        `).run(filledQty, 0, avgFillPrice, Number(orderInfo.fee || 0), orderInfo.status, order.id);
        if ((order.stop_loss_price || order.take_profit_price) && Number(order.protected_qty || 0) < filledQty) {
          const protectionResult = await ensureExchangeProtection({
            okxService,
            task,
            filledQty,
            takeProfitPrice: order.take_profit_price,
            stopLossPrice: order.stop_loss_price,
            clientOrderId: order.client_order_id,
            avgFillPrice,
            orderId: order.id,
          });
          if (protectionResult.flattened) {
            dbModule.db.prepare(`
              UPDATE orders SET status = 'closed', close_reason = 'protection_failed_flattened',
                close_exchange_order_id = ?, close_price = ?, realized_pnl = ?, fee = COALESCE(fee, 0) + ?,
                closed_at = datetime('now'), updated_at = datetime('now')
              WHERE id = ?
            `).run(protectionResult.closeExchangeOrderId, protectionResult.closePrice, protectionResult.realizedPnl, protectionResult.fee || 0, order.id);
          } else if (protectionResult.orphaned) {
            dbModule.db.prepare(`
              UPDATE orders SET status = 'orphaned', orphan_reason = ?, protection_status = 'failed', updated_at = datetime('now')
              WHERE id = ?
            `).run(protectionResult.orphanReason, order.id);
          }
        }
        logTask(order.task_id, 'info', 'order_filled', `挂单 ${order.exchange_order_id} 已成交`);
      } else if (orderInfo && orderInfo.status === 'partially_filled') {
        const filledQty = Number(orderInfo.filledQty || 0);
        const avgFillPrice = Number(orderInfo.avgPrice || order.price);
        dbModule.db.prepare(`
          UPDATE orders SET status = 'partially_filled', filled_qty = ?, remaining_qty = ?, avg_fill_price = ?,
            fee = ?, exchange_state = ?, last_reconciled_at = datetime('now'), updated_at = datetime('now')
          WHERE id = ?
        `).run(filledQty, Number(orderInfo.remainingQty || 0), avgFillPrice, Number(orderInfo.fee || 0), orderInfo.status, order.id);
        if ((order.stop_loss_price || order.take_profit_price) && Number(order.protected_qty || 0) < filledQty) {
          const protectionResult = await ensureExchangeProtection({
            okxService,
            task,
            filledQty,
            takeProfitPrice: order.take_profit_price,
            stopLossPrice: order.stop_loss_price,
            clientOrderId: order.client_order_id,
            avgFillPrice,
            orderId: order.id,
          });
          if (protectionResult.flattened) {
            dbModule.db.prepare(`
              UPDATE orders SET status = 'closed', close_reason = 'protection_failed_flattened',
                close_exchange_order_id = ?, close_price = ?, realized_pnl = ?, fee = COALESCE(fee, 0) + ?,
                closed_at = datetime('now'), updated_at = datetime('now')
              WHERE id = ?
            `).run(protectionResult.closeExchangeOrderId, protectionResult.closePrice, protectionResult.realizedPnl, protectionResult.fee || 0, order.id);
          } else if (protectionResult.orphaned) {
            dbModule.db.prepare(`
              UPDATE orders SET status = 'orphaned', orphan_reason = ?, protection_status = 'failed', updated_at = datetime('now')
              WHERE id = ?
            `).run(protectionResult.orphanReason, order.id);
          }
        }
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
      if (order.initial_stop_loss && order.side === 'buy' && currentPrice <= order.initial_stop_loss) {
        closeReason = 'stop_loss';
      }
      else if (order.initial_stop_loss && order.side === 'sell' && currentPrice >= order.initial_stop_loss) {
        closeReason = 'stop_loss';
      }
      // 检查动态止盈
      else if (order.trailing_stop_price && order.side === 'buy' && currentPrice <= order.trailing_stop_price) {
        closeReason = 'trailing_profit';
      }
      else if (order.trailing_stop_price && order.side === 'sell' && currentPrice >= order.trailing_stop_price) {
        closeReason = 'trailing_profit';
      }
      // 更新动态止盈线
      else if (atrValue && order.entry_bar_low) {
        const atrMultiplier = mode === 'mode_a' ? 2 : 3;
        // Fix #5: 先取当前最高价再计算止盈线
        const existingExtreme = order.highest_price || currentPrice;
        const extremePrice = order.side === 'buy'
          ? Math.max(existingExtreme, currentPrice)
          : Math.min(existingExtreme, currentPrice);
        const newTrailingStop = order.side === 'buy'
          ? extremePrice - atrValue * atrMultiplier
          : extremePrice + atrValue * atrMultiplier;

        // 只更新更高的止盈线（向有利方向移动）
        const shouldUpdate = order.side === 'buy'
          ? (!order.trailing_stop_price || newTrailingStop > order.trailing_stop_price)
          : (!order.trailing_stop_price || newTrailingStop < order.trailing_stop_price);
        if (shouldUpdate) {
          dbModule.db.prepare(`
            UPDATE orders SET trailing_stop_price = ?, highest_price = ?
            WHERE id = ?
          `).run(newTrailingStop, extremePrice, order.id);

          console.log(`[CheckOrders] Order ${order.id} 止盈线更新: ${order.trailing_stop_price?.toFixed(2) || '无'} → ${newTrailingStop.toFixed(2)} (极值: ${extremePrice.toFixed(2)}, ATR×${atrMultiplier})`);
        }
      }

      // 如果触发止盈或止损，执行平仓
      if (closeReason) {
        console.log(`[CheckOrders] Order ${order.id} triggered ${closeReason}, closing at ${currentPrice}`);

        try {
          const closeResult = await closeOrderOnExchange({ okxService, order, currentPrice, closeReason });
          logAudit('auto_close_order', {
            orderId: order.id,
            taskId: order.task_id,
            closeReason,
            closePrice: closeResult.closePrice,
            closeExchangeOrderId: closeResult.closeExchangeOrderId,
            realizedPnl: closeResult.realizedPnl,
            fee: closeResult.fee,
          });
        } catch (closeError) {
          console.error(`[CheckOrders] Exchange close failed for order ${order.id}:`, closeError.message);
          dbModule.db.prepare(`
            UPDATE orders SET status = 'orphaned', orphan_reason = ?, updated_at = datetime('now')
            WHERE id = ?
          `).run(`auto_close_failed: ${closeError.message}`, order.id);
          logTask(order.task_id, 'error', 'exchange_close_fail', `交易所平仓失败: ${closeError.message}`);
          await createAlert('critical', 'taskRunner', 'Auto close failed', closeError.message, { orderId: order.id, taskId: order.task_id });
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
  if (reconciliationTimer) {
    clearInterval(reconciliationTimer);
    reconciliationTimer = null;
  }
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
