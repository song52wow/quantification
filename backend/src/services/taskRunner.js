const cron = require('node-cron');
const { v4: uuidv4 } = require('uuid');
const { db } = require('../models/db');
const OKXService = require('./okx');
const IndicatorService = require('./indicator');
const CryptoJS = require('crypto-js');

// 解密 API Key
function decrypt(ciphertext, key = 'quant-secret-key') {
  try {
    const bytes = CryptoJS.AES.decrypt(ciphertext, key);
    return bytes.toString(CryptoJS.enc.Utf8);
  } catch (e) {
    return null;
  }
}

// 获取激活的 API Key
function getActiveApiKey() {
  const row = db.prepare('SELECT * FROM api_keys WHERE is_active = 1 ORDER BY created_at DESC LIMIT 1').get();
  if (!row) return null;

  return {
    apiKey: decrypt(row.api_key),
    secretKey: decrypt(row.secret_key),
    passphrase: row.passphrase ? decrypt(row.passphrase) : null,
    exchange: row.exchange,
  };
}

// 记录日志
function logTask(taskId, level, eventType, content, data = null) {
  const id = uuidv4();
  db.prepare(`
    INSERT INTO task_logs (id, task_id, level, event_type, content, data)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, taskId, level, eventType, content, data ? JSON.stringify(data) : null);
}

// 计算止盈止损价格
function calculateTPSLPrices(task, currentPrice) {
  let takeProfitPrice = null;
  let stopLossPrice = null;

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

  return { takeProfitPrice, stopLossPrice };
}

// 判断是否触发信号
function evaluateStrategy(task, indicators, currentPrice) {
  if (!task.strategy_config) {
    return { triggered: false, reason: 'No strategy configured' };
  }

  const config = task.strategy_config;
  const latest = indicators[indicators.length - 1];
  const prev = indicators.length > 1 ? indicators[indicators.length - 2] : null;

  if (!latest) {
    return { triggered: false, reason: 'No indicator data' };
  }

  // RSI 策略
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

  return { triggered: false, reason: 'Conditions not met' };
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

  const indicatorService = new IndicatorService();
  const okxService = new OKXService(apiKey);

  try {
    // 1. 获取指标数据
    logTask(task.id, 'info', 'fetch', `Fetching indicators for ${task.symbol} ${task.interval}`);

    const strategyConfig = task.strategy_config ? JSON.parse(task.strategy_config) : {};
    const indicators = [];
    if (strategyConfig.indicator === 'RSI') {
      indicators.push('rsi');
    }
    if (strategyConfig.indicator === 'EMA') {
      indicators.push(`ema_${strategyConfig.period || 20}`);
    }
    if (strategyConfig.indicator === 'MACD') {
      indicators.push('macd');
    }

    const result = await indicatorService.getIndicators(
      task.exchange,
      task.symbol,
      task.interval,
      100,
      indicators.length > 0 ? indicators.reduce((acc, ind) => ({ ...acc, [ind]: true }), {}) : {}
    );

    if (!result.success || !result.data || result.data.length === 0) {
      throw new Error(result.error || 'Failed to fetch indicators');
    }

    const indicatorData = result.data;
    const latest = indicatorData[indicatorData.length - 1];
    const currentPrice = latest.close;

    logTask(task.id, 'info', 'data', `Current price: ${currentPrice}`, { indicators: latest });

    // 2. 检查防抖：避免重复下单
    const recentOrders = db.prepare(`
      SELECT * FROM orders WHERE task_id = ? AND status IN ('pending', 'filled')
      AND created_at > datetime('now', '-5 minutes')
    `).all(task.id);

    if (recentOrders.length > 0) {
      logTask(task.id, 'info', 'debounce', 'Recent order exists, skipping');
      return;
    }

    // 3. 评估策略
    const signal = evaluateStrategy(task, indicatorData, currentPrice);
    logTask(task.id, 'info', 'signal', signal.reason, { triggered: signal.triggered });

    if (!signal.triggered) {
      // 更新任务状态
      db.prepare(`
        UPDATE tasks SET last_run_at = datetime('now'), last_signal = ?, consecutive_failures = 0
        WHERE id = ?
      `).run(signal.reason, task.id);
      return;
    }

    // 4. 计算止盈止损价格
    const { takeProfitPrice, stopLossPrice } = calculateTPSLPrices(task, currentPrice);
    logTask(task.id, 'info', 'tp_sl', `Take profit: ${takeProfitPrice}, Stop loss: ${stopLossPrice}`);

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

    logTask(task.id, 'info', 'order', `Placing ${task.side} order: ${quantity} @ ${orderPrice}`, {
      takeProfitPrice,
      stopLossPrice,
    });

    // 7. 下单
    let orderResult;
    if (task.order_type === 'market') {
      if (task.side === 'buy') {
        orderResult = await okxService.marketBuy(task.symbol, quantity);
      } else {
        orderResult = await okxService.marketSell(task.symbol, quantity);
      }
    } else {
      if (task.side === 'buy') {
        orderResult = await okxService.limitBuy(task.symbol, orderPrice, quantity, takeProfitPrice, stopLossPrice);
      } else {
        orderResult = await okxService.limitSell(task.symbol, orderPrice, quantity, takeProfitPrice, stopLossPrice);
      }
    }

    // 8. 记录订单
    const orderId = uuidv4();
    db.prepare(`
      INSERT INTO orders (
        id, task_id, exchange, symbol, side, order_type, price, quantity,
        take_profit_price, stop_loss_price, exchange_order_id, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
    `).run(
      orderId, task.id, task.exchange, task.symbol, task.side, task.order_type,
      orderPrice, quantity, takeProfitPrice, stopLossPrice, orderResult.orderId
    );

    logTask(task.id, 'success', 'order_placed', `Order placed: ${orderResult.orderId}`);

    // 9. 更新任务状态
    db.prepare(`
      UPDATE tasks SET
        last_run_at = datetime('now'),
        last_signal = ?,
        consecutive_failures = 0
      WHERE id = ?
    `).run(signal.reason, task.id);

  } catch (error) {
    console.error(`Task ${task.id} error:`, error.message);
    logTask(task.id, 'error', 'execute', error.message);

    // 增加连续失败计数
    const currentFailures = (task.consecutive_failures || 0) + 1;
    const newStatus = currentFailures >= 5 ? 'error' : 'running';

    db.prepare(`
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
    console.log('[Scheduler] Checking running tasks...');

    const runningTasks = db.prepare(`
      SELECT * FROM tasks WHERE status = 'running'
    `).all();

    console.log(`[Scheduler] Found ${runningTasks.length} running tasks`);

    for (const task of runningTasks) {
      try {
        await executeTask(task);
      } catch (error) {
        console.error(`Error executing task ${task.id}:`, error.message);
      }
    }
  });
}

function stopTaskScheduler() {
  schedulerRunning = false;
  console.log('Task scheduler stopped');
}

module.exports = { startTaskScheduler, stopTaskScheduler, executeTask };