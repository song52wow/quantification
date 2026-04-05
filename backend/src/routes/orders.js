const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { db } = require('../models/db');

// 获取所有订单
router.get('/', (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 100;
    const taskId = req.query.task_id;

    let sql = 'SELECT * FROM orders';
    const params = [];

    if (taskId) {
      sql += ' WHERE task_id = ?';
      params.push(taskId);
    }

    sql += ' ORDER BY created_at DESC LIMIT ?';
    params.push(limit);

    const orders = db.prepare(sql).all(...params);

    res.json({ success: true, data: orders });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 获取单个订单
router.get('/:id', (req, res) => {
  try {
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
    if (!order) {
      return res.status(404).json({ success: false, error: '订单不存在' });
    }
    res.json({ success: true, data: order });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 创建订单（内部创建）
router.post('/', (req, res) => {
  try {
    const {
      task_id,
      exchange,
      symbol,
      side,
      order_type,
      price,
      quantity,
      amount,
      take_profit_price,
      stop_loss_price,
      exchange_order_id,
      status = 'pending',
    } = req.body;

    if (!exchange || !symbol || !side || !order_type || !status) {
      return res.status(400).json({ success: false, error: '缺少必填字段' });
    }

    const id = uuidv4();

    db.prepare(`
      INSERT INTO orders (
        id, task_id, exchange, symbol, side, order_type, price, quantity, amount,
        take_profit_price, stop_loss_price, exchange_order_id, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, task_id, exchange, symbol, side, order_type, price, quantity, amount,
      take_profit_price, stop_loss_price, exchange_order_id, status
    );

    res.json({ success: true, data: { id } });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 更新订单
router.put('/:id', (req, res) => {
  try {
    const { exchange_order_id, status, error_message } = req.body;
    const updates = [];
    const values = [];

    if (exchange_order_id !== undefined) { updates.push('exchange_order_id = ?'); values.push(exchange_order_id); }
    if (status !== undefined) { updates.push('status = ?'); values.push(status); }
    if (error_message !== undefined) { updates.push('error_message = ?'); values.push(error_message); }

    if (updates.length === 0) {
      return res.status(400).json({ success: false, error: '没有要更新的字段' });
    }

    updates.push("updated_at = datetime('now')");
    values.push(req.params.id);

    db.prepare(`UPDATE orders SET ${updates.join(', ')} WHERE id = ?`).run(...values);

    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 删除订单
router.delete('/:id', (req, res) => {
  try {
    db.prepare('DELETE FROM orders WHERE id = ?').run(req.params.id);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

module.exports = router;