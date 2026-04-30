const dbModule = require('../models/db');
const { logAudit } = require('./audit');

function today() {
  return new Date().toISOString().slice(0, 10);
}

function getSystemConfig() {
  dbModule.db.prepare('INSERT OR IGNORE INTO system_config (id) VALUES (1)').run();
  return dbModule.db.prepare('SELECT * FROM system_config WHERE id = 1').get();
}

function getGlobalExposure() {
  const result = dbModule.db.prepare(`
    SELECT COALESCE(SUM(COALESCE(filled_qty, quantity, 0) * COALESCE(avg_fill_price, price, 0)), 0) AS exposure
    FROM orders
    WHERE status IN ('pending', 'partially_filled', 'filled', 'protecting', 'protected')
  `).get();
  return Number(result?.exposure || 0);
}

function getTaskExposure(taskId, symbol = null) {
  const params = [taskId];
  let where = 'task_id = ?';
  if (symbol) {
    where += ' AND symbol = ?';
    params.push(symbol);
  }
  const result = dbModule.db.prepare(`
    SELECT COALESCE(SUM(COALESCE(filled_qty, quantity, 0) * COALESCE(avg_fill_price, price, 0)), 0) AS exposure
    FROM orders
    WHERE ${where}
      AND status IN ('pending', 'partially_filled', 'filled', 'protecting', 'protected')
  `).get(...params);
  return Number(result?.exposure || 0);
}

function getSymbolExposure(symbol) {
  const result = dbModule.db.prepare(`
    SELECT COALESCE(SUM(COALESCE(filled_qty, quantity, 0) * COALESCE(avg_fill_price, price, 0)), 0) AS exposure
    FROM orders
    WHERE symbol = ?
      AND status IN ('pending', 'partially_filled', 'filled', 'protecting', 'protected')
  `).get(symbol);
  return Number(result?.exposure || 0);
}

function getTodayRealizedPnl() {
  const result = dbModule.db.prepare(`
    SELECT COALESCE(SUM(realized_pnl), 0) as total_pnl
    FROM orders
    WHERE closed_at >= date('now', 'start of day')
      AND realized_pnl IS NOT NULL
  `).get();
  return Number(result?.total_pnl || 0);
}

function getTaskTradeCount(taskId) {
  const row = dbModule.db.prepare(`
    SELECT trade_count FROM task_daily_stats WHERE task_id = ? AND trade_date = ?
  `).get(taskId, today());
  return Number(row?.trade_count || 0);
}

function getGlobalTradeCount() {
  const row = dbModule.db.prepare(`
    SELECT COALESCE(SUM(trade_count), 0) AS count FROM task_daily_stats WHERE trade_date = ?
  `).get(today());
  return Number(row?.count || 0);
}

function incrementTaskTradeCount(taskId) {
  dbModule.db.prepare(`
    INSERT INTO task_daily_stats (task_id, trade_date, trade_count)
    VALUES (?, ?, 1)
    ON CONFLICT(task_id, trade_date)
    DO UPDATE SET trade_count = trade_count + 1, updated_at = datetime('now')
  `).run(taskId, today());
}

function setSymbolCooldown(task, minutes) {
  const mins = Number(minutes || task.cooldown_minutes || 5);
  if (mins <= 0) return;
  dbModule.db.prepare(`
    INSERT INTO symbol_cooldowns (symbol, side, cooldown_until, task_id, updated_at)
    VALUES (?, ?, datetime('now', ?), ?, datetime('now'))
    ON CONFLICT(symbol, side)
    DO UPDATE SET cooldown_until = excluded.cooldown_until, task_id = excluded.task_id, updated_at = datetime('now')
  `).run(task.symbol, task.side, `+${mins} minutes`, task.id);
}

async function checkBeforeOrder({ task, orderAmount, quantity, orderPrice, okxService, currentPrice }) {
  const config = getSystemConfig();
  const checks = [];
  const recordCheck = (name, passed, detail) => {
    checks.push({ name, passed, detail });
    if (!passed) {
      const error = new Error(detail);
      error.checks = checks;
      throw error;
    }
  };

  recordCheck('emergency_stop', config.emergency_stop !== 1, config.emergency_stop === 1 ? '紧急停止已激活' : '正常');

  recordCheck('degraded_mode', config.degraded_mode !== 1, config.degraded_reason || '正常');

  if (config.max_daily_loss_usdt > 0) {
    const pnl = getTodayRealizedPnl();
    const passed = pnl > -Number(config.max_daily_loss_usdt);
    if (!passed) {
      dbModule.db.prepare("UPDATE tasks SET status = 'paused_risk', updated_at = datetime('now') WHERE status = 'running'").run();
      logAudit('daily_loss_circuit_breaker', { pnl, threshold: config.max_daily_loss_usdt });
    }
    recordCheck('daily_loss', passed, passed ? `今日PnL ${pnl}` : `今日亏损 ${pnl} 已超过 ${config.max_daily_loss_usdt}`);
  }

  if (config.max_daily_trades > 0) {
    const count = getGlobalTradeCount();
    recordCheck('global_daily_trades', count < Number(config.max_daily_trades), `${count}/${config.max_daily_trades}`);
  }

  if (task.max_daily_trades > 0) {
    const count = getTaskTradeCount(task.id);
    recordCheck('task_daily_trades', count < Number(task.max_daily_trades), `${count}/${task.max_daily_trades}`);
  }

  const cooldown = dbModule.db.prepare(`
    SELECT cooldown_until FROM symbol_cooldowns
    WHERE symbol = ? AND side = ? AND cooldown_until > datetime('now')
  `).get(task.symbol, task.side);
  recordCheck('symbol_cooldown', !cooldown, cooldown ? `交易对冷却中，直到 ${cooldown.cooldown_until}` : '无冷却');

  const riskConfig = task.risk_config && typeof task.risk_config === 'string'
    ? JSON.parse(task.risk_config)
    : (task.risk_config || {});

  recordCheck(
    'single_order_amount',
    !(riskConfig.max_single_order_usdt > 0 && orderAmount > Number(riskConfig.max_single_order_usdt)),
    riskConfig.max_single_order_usdt > 0 ? `${orderAmount}/${riskConfig.max_single_order_usdt}` : '正常'
  );

  if (riskConfig.max_task_position_usdt > 0) {
    const exposure = getTaskExposure(task.id, task.symbol);
    recordCheck(
      'task_position',
      exposure + orderAmount <= Number(riskConfig.max_task_position_usdt),
      `${exposure + orderAmount}/${riskConfig.max_task_position_usdt}`
    );
  }

  if (riskConfig.max_symbol_exposure_usdt > 0) {
    const exposure = getSymbolExposure(task.symbol);
    recordCheck(
      'symbol_exposure',
      exposure + orderAmount <= Number(riskConfig.max_symbol_exposure_usdt),
      `${exposure + orderAmount}/${riskConfig.max_symbol_exposure_usdt}`
    );
  }

  if (config.max_global_exposure_usdt > 0) {
    const exposure = getGlobalExposure();
    recordCheck(
      'global_exposure',
      exposure + orderAmount <= Number(config.max_global_exposure_usdt),
      `${exposure + orderAmount}/${config.max_global_exposure_usdt}`
    );
  }

  const maxSlippageBps = Number(task.max_slippage_bps || 100);
  if (task.order_type === 'market' && currentPrice && orderPrice) {
    const slippageBps = Math.abs(orderPrice - currentPrice) / currentPrice * 10000;
    recordCheck('slippage', slippageBps <= maxSlippageBps, `滑点 ${slippageBps.toFixed(2)}bps / ${maxSlippageBps}bps`);
  } else {
    recordCheck('slippage', true, '正常');
  }

  const balance = await okxService.getBalance();
  recordCheck(
    'balance',
    task.side !== 'buy' || Number(balance.available) >= orderAmount + 10,
    task.side === 'buy' ? `可用 ${balance.available} / 需要 ${orderAmount + 10}` : `可用 ${balance.available}`
  );

  const allowExisting = riskConfig.allow_existing_position === true;
  if (task.side === 'buy' && !allowExisting) {
    const baseCcy = task.symbol.split('-')[0];
    const baseBalance = await okxService.getAssetBalance(baseCcy);
    recordCheck('existing_position', Number(baseBalance.all) <= 0, Number(baseBalance.all) > 0 ? `${baseCcy} 已有余额 ${baseBalance.all}` : '无已有持仓');
  }

  const instrument = await okxService.getInstrument(task.symbol);
  recordCheck(
    'min_notional',
    !(Number(instrument.minNotional || 0) > 0 && orderAmount < Number(instrument.minNotional)),
    Number(instrument.minNotional || 0) > 0 ? `${orderAmount}/${instrument.minNotional}` : '未配置'
  );
  recordCheck(
    'min_size',
    !(Number(instrument.minSz || 0) > 0 && quantity < Number(instrument.minSz)),
    Number(instrument.minSz || 0) > 0 ? `${quantity}/${instrument.minSz}` : '未配置'
  );

  return { passed: true, checks };
}

function checkManualClose({ order, closeQty }) {
  const checks = [];
  const recordCheck = (name, passed, detail) => {
    checks.push({ name, passed, detail });
    if (!passed) {
      const error = new Error(detail);
      error.checks = checks;
      throw error;
    }
  };
  recordCheck('order_status', ['filled', 'protected', 'partially_filled'].includes(order.status), `status=${order.status}`);
  recordCheck('quantity', Number(closeQty) > 0, `closeQty=${closeQty}`);
  recordCheck('not_overfilled', Number(closeQty) <= Number(order.filled_qty || order.quantity || 0), `closeQty=${closeQty}`);
  return { passed: true, checks };
}

module.exports = {
  getSystemConfig,
  getGlobalExposure,
  getTaskExposure,
  getSymbolExposure,
  getTodayRealizedPnl,
  getTaskTradeCount,
  incrementTaskTradeCount,
  setSymbolCooldown,
  checkBeforeOrder,
  checkManualClose,
};
