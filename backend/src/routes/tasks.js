const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { db } = require('../models/db');
const { logAudit } = require('../services/audit');
const riskEngine = require('../services/riskEngine');

// 获取所有任务
router.get('/', (req, res) => {
  try {
    const tasks = db.prepare(`
      SELECT * FROM tasks ORDER BY created_at DESC
    `).all();

    res.json({ success: true, data: tasks });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 获取单个任务
router.get('/:id', (req, res) => {
  try {
    const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.id);
    if (!task) {
      return res.status(404).json({ success: false, error: '任务不存在' });
    }

    // 解析 JSON 字段
    if (task.strategy_config) {
      task.strategy_config = JSON.parse(task.strategy_config);
    }
    if (task.risk_config) {
      task.risk_config = JSON.parse(task.risk_config);
    }

    res.json({ success: true, data: task });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 创建任务
router.post('/', (req, res) => {
  try {
    const {
      name,
      exchange = 'okx',
      market_type = 'spot',
      symbol,
      interval,
      side,
      order_type = 'limit',
      price_type = 'fixed',
      price_value,
      quantity,
      amount,
      take_profit_enabled = false,
      take_profit_type = 'percentage',
      take_profit_value,
      stop_loss_enabled = false,
      stop_loss_type = 'percentage',
      stop_loss_value,
      tp_sl_mode = 'mode_a',
      strategy_config,
      risk_config,
      live_confirmed = false,
      max_daily_trades = 0,
      limit_order_timeout_minutes = 30,
      cooldown_minutes = 5,
      max_slippage_bps = 100,
    } = req.body;

    // 验证必填字段
    if (!name || !symbol || !interval || !side) {
      return res.status(400).json({ success: false, error: '缺少必填字段' });
    }

    const id = uuidv4();

    db.prepare(`
      INSERT INTO tasks (
        id, name, exchange, market_type, symbol, interval, side, order_type,
        price_type, price_value, quantity, amount,
        take_profit_enabled, take_profit_type, take_profit_value,
        stop_loss_enabled, stop_loss_type, stop_loss_value,
        tp_sl_mode, strategy_config, risk_config, live_confirmed, max_daily_trades,
        limit_order_timeout_minutes, cooldown_minutes, max_slippage_bps, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft')
    `).run(
      id, name, exchange, market_type, symbol, interval, side, order_type,
      price_type, price_value, quantity, amount,
      take_profit_enabled ? 1 : 0, take_profit_type, take_profit_value,
      stop_loss_enabled ? 1 : 0, stop_loss_type, stop_loss_value,
      tp_sl_mode || 'mode_a',
      strategy_config ? JSON.stringify(strategy_config) : null,
      risk_config ? JSON.stringify(risk_config) : null,
      live_confirmed ? 1 : 0,
      max_daily_trades || 0,
      limit_order_timeout_minutes || 30,
      cooldown_minutes || 5,
      max_slippage_bps || 100
    );

    logAudit('task_created', { taskId: id, symbol, side, live_confirmed: !!live_confirmed }, req.user?.role || 'system');

    res.json({ success: true, data: { id } });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 更新任务
router.put('/:id', (req, res) => {
  try {
    const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.id);
    if (!existing) {
      return res.status(404).json({ success: false, error: '任务不存在' });
    }

    const {
      name,
      symbol,
      interval,
      side,
      order_type,
      price_type,
      price_value,
      quantity,
      amount,
      take_profit_enabled,
      take_profit_type,
      take_profit_value,
      stop_loss_enabled,
      stop_loss_type,
      stop_loss_value,
      tp_sl_mode,
      strategy_config,
      risk_config,
      live_confirmed,
      max_daily_trades,
      limit_order_timeout_minutes,
      cooldown_minutes,
      max_slippage_bps,
      status,
    } = req.body;

    const updates = [];
    const values = [];

    if (name !== undefined) { updates.push('name = ?'); values.push(name); }
    if (symbol !== undefined) { updates.push('symbol = ?'); values.push(symbol); }
    if (interval !== undefined) { updates.push('interval = ?'); values.push(interval); }
    if (side !== undefined) { updates.push('side = ?'); values.push(side); }
    if (order_type !== undefined) { updates.push('order_type = ?'); values.push(order_type); }
    if (price_type !== undefined) { updates.push('price_type = ?'); values.push(price_type); }
    if (price_value !== undefined) { updates.push('price_value = ?'); values.push(price_value); }
    if (quantity !== undefined) { updates.push('quantity = ?'); values.push(quantity); }
    if (amount !== undefined) { updates.push('amount = ?'); values.push(amount); }
    if (take_profit_enabled !== undefined) { updates.push('take_profit_enabled = ?'); values.push(take_profit_enabled ? 1 : 0); }
    if (take_profit_type !== undefined) { updates.push('take_profit_type = ?'); values.push(take_profit_type); }
    if (take_profit_value !== undefined) { updates.push('take_profit_value = ?'); values.push(take_profit_value); }
    if (stop_loss_enabled !== undefined) { updates.push('stop_loss_enabled = ?'); values.push(stop_loss_enabled ? 1 : 0); }
    if (stop_loss_type !== undefined) { updates.push('stop_loss_type = ?'); values.push(stop_loss_type); }
    if (stop_loss_value !== undefined) { updates.push('stop_loss_value = ?'); values.push(stop_loss_value); }
    if (tp_sl_mode !== undefined) { updates.push('tp_sl_mode = ?'); values.push(tp_sl_mode); }
    if (strategy_config !== undefined) { updates.push('strategy_config = ?'); values.push(JSON.stringify(strategy_config)); }
    if (risk_config !== undefined) { updates.push('risk_config = ?'); values.push(JSON.stringify(risk_config)); }
    if (live_confirmed !== undefined) { updates.push('live_confirmed = ?'); values.push(live_confirmed ? 1 : 0); }
    if (max_daily_trades !== undefined) { updates.push('max_daily_trades = ?'); values.push(max_daily_trades); }
    if (limit_order_timeout_minutes !== undefined) { updates.push('limit_order_timeout_minutes = ?'); values.push(limit_order_timeout_minutes); }
    if (cooldown_minutes !== undefined) { updates.push('cooldown_minutes = ?'); values.push(cooldown_minutes); }
    if (max_slippage_bps !== undefined) { updates.push('max_slippage_bps = ?'); values.push(max_slippage_bps); }
    if (status !== undefined) { updates.push('status = ?'); values.push(status); }

    updates.push("updated_at = datetime('now')");
    values.push(req.params.id);

    db.prepare(`UPDATE tasks SET ${updates.join(', ')} WHERE id = ?`).run(...values);
    logAudit('task_updated', { taskId: req.params.id, fields: updates.map(u => u.split(' = ')[0]) }, req.user?.role || 'system');

    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 删除任务
router.delete('/:id', (req, res) => {
  try {
    db.prepare('DELETE FROM tasks WHERE id = ?').run(req.params.id);
    logAudit('task_deleted', { taskId: req.params.id }, req.user?.role || 'system');
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 启动任务
router.post('/:id/start', (req, res) => {
  try {
    const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.id);
    if (!task) {
      return res.status(404).json({ success: false, error: '任务不存在' });
    }

    // 检查是否配置了 API Key
    const apiKey = db.prepare('SELECT * FROM api_keys WHERE is_active = 1').get();
    if (!apiKey) {
      return res.status(400).json({ success: false, error: '请先配置 API Key' });
    }

    if (task.live_confirmed !== 1) {
      return res.status(400).json({ success: false, error: '任务未完成实盘启用确认，不能启动真实资金交易' });
    }

    const config = riskEngine.getSystemConfig();
    if (config.emergency_stop === 1) {
      return res.status(400).json({ success: false, error: '系统处于紧急停止状态，不能启动任务' });
    }
    if (config.degraded_mode === 1) {
      return res.status(400).json({ success: false, error: `系统处于降级模式，不能启动任务: ${config.degraded_reason || ''}` });
    }
    if (config.max_running_tasks > 0) {
      const running = db.prepare("SELECT COUNT(*) AS count FROM tasks WHERE status = 'running'").get()?.count || 0;
      if (running >= config.max_running_tasks) {
        return res.status(400).json({ success: false, error: `运行任务数已达上限 ${config.max_running_tasks}` });
      }
    }

    db.prepare(`
      UPDATE tasks SET status = 'running', updated_at = datetime('now')
      WHERE id = ?
    `).run(req.params.id);
    logAudit('task_started', { taskId: req.params.id }, req.user?.role || 'system');

    res.json({ success: true, message: '任务已启动' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 暂停任务
router.post('/:id/pause', (req, res) => {
  try {
    db.prepare(`
      UPDATE tasks SET status = 'paused', updated_at = datetime('now')
      WHERE id = ?
    `).run(req.params.id);
    logAudit('task_paused', { taskId: req.params.id }, req.user?.role || 'system');

    res.json({ success: true, message: '任务已暂停' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 停止任务
router.post('/:id/stop', (req, res) => {
  try {
    db.prepare(`
      UPDATE tasks SET status = 'stopped', updated_at = datetime('now')
      WHERE id = ?
    `).run(req.params.id);
    logAudit('task_stopped', { taskId: req.params.id }, req.user?.role || 'system');

    res.json({ success: true, message: '任务已停止' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 获取任务日志
router.get('/:id/logs', (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 100;
    const logs = db.prepare(`
      SELECT * FROM task_logs WHERE task_id = ? ORDER BY created_at DESC LIMIT ?
    `).all(req.params.id, limit);

    res.json({ success: true, data: logs });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

module.exports = router;
