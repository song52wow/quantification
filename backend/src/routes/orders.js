const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { db } = require('../models/db');
const OKXService = require('../services/okx');
const { logAudit } = require('../services/audit');
const { getActiveApiKey } = require('../services/apiKeyStore');
const riskEngine = require('../services/riskEngine');

// 持仓概览（必须在 /:id 之前）
router.get('/positions/overview', async (req, res) => {
  try {
    const filledOrders = db.prepare(`
      SELECT symbol, side, SUM(filled_qty) as total_qty, AVG(avg_fill_price) as avg_cost
      FROM orders
      WHERE status = 'filled'
      GROUP BY symbol, side
    `).all();

    const positions = filledOrders.map(order => {
      const qty = order.total_qty || 0;
      const avgCost = order.avg_cost || 0;
      return {
        symbol: order.symbol,
        side: order.side,
        quantity: qty,
        avg_cost: avgCost,
        market_value: qty * avgCost,
        unrealized_pnl: 0,
      };
    });

    res.json({ success: true, data: positions });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// PnL 汇总（必须在 /:id 之前）
router.get('/pnl/summary', (req, res) => {
  try {
    const todayPnl = db.prepare(`
      SELECT COALESCE(SUM(realized_pnl), 0) as total
      FROM orders
      WHERE closed_at >= date('now', 'start of day')
        AND realized_pnl IS NOT NULL
    `).get();

    const totalPnl = db.prepare(`
      SELECT COALESCE(SUM(realized_pnl), 0) as total
      FROM orders
      WHERE realized_pnl IS NOT NULL
    `).get();

    const orderStats = db.prepare(`
      SELECT
        COUNT(*) as total_orders,
        SUM(CASE WHEN status = 'filled' THEN 1 ELSE 0 END) as filled_orders,
        SUM(CASE WHEN status = 'closed' THEN 1 ELSE 0 END) as closed_orders
      FROM orders
    `).get();

    res.json({
      success: true,
      data: {
        today_realized_pnl: todayPnl?.total || 0,
        total_realized_pnl: totalPnl?.total || 0,
        total_orders: orderStats?.total_orders || 0,
        filled_orders: orderStats?.filled_orders || 0,
        closed_orders: orderStats?.closed_orders || 0,
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 对账状态
router.get('/reconcile/status', (req, res) => {
  try {
    const config = db.prepare('SELECT * FROM system_config WHERE id = 1').get() || {};
    const orphaned = db.prepare(`
      SELECT id, task_id, symbol, side, status, orphan_reason, updated_at
      FROM orders
      WHERE status = 'orphaned'
      ORDER BY updated_at DESC
      LIMIT 50
    `).all();
    res.json({
      success: true,
      data: {
        last_reconcile_at: config.last_reconcile_at,
        reconcile_failures: config.reconcile_failures || 0,
        degraded_mode: config.degraded_mode === 1,
        degraded_reason: config.degraded_reason,
        orphaned_orders: orphaned,
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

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
router.post('/', async (req, res) => {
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

    if (['created', 'submitted', 'pending', 'filled', 'partially_filled'].includes(status)) {
      const task = task_id
        ? db.prepare('SELECT * FROM tasks WHERE id = ?').get(task_id)
        : {
            id: 'manual',
            symbol,
            side,
            order_type,
            risk_config: JSON.stringify({ allow_existing_position: true }),
            max_daily_trades: 0,
            max_slippage_bps: 100,
          };
      const apiKey = getActiveApiKey();
      if (!apiKey) {
        return res.status(400).json({ success: false, error: '未配置 API Key，不能创建未完成/已成交订单' });
      }
      const okxService = new OKXService(apiKey);
      const orderPrice = Number(price || (amount && quantity ? amount / quantity : 0));
      const orderQty = Number(quantity || 0);
      const orderAmount = Number(amount || orderPrice * orderQty);
      const riskResult = await riskEngine.checkBeforeOrder({
        task: task || { id: task_id || 'manual', symbol, side, order_type, risk_config: '{}', max_daily_trades: 0 },
        orderAmount,
        quantity: orderQty,
        orderPrice,
        okxService,
        currentPrice: orderPrice,
      });
      logAudit('manual_order_risk_checked', { taskId: task_id, symbol, side, orderAmount, checks: riskResult.checks }, req.user?.role || 'system');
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

// 手动平仓
router.post('/:id/close', async (req, res) => {
  try {
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
    if (!order) {
      return res.status(404).json({ success: false, error: '订单不存在' });
    }

    if (!['filled', 'protected', 'partially_filled'].includes(order.status)) {
      return res.status(400).json({ success: false, error: '只能平仓已成交订单' });
    }

    const apiKey = getActiveApiKey();
    if (!apiKey) {
      return res.status(400).json({ success: false, error: '未配置 API Key' });
    }

    // 更新状态为 closing
    db.prepare(`
      UPDATE orders SET status = 'closing', close_reason = 'manual', updated_at = datetime('now')
      WHERE id = ?
    `).run(order.id);

    // 执行平仓
    const okxService = new OKXService(apiKey);
    try {
      const closeQty = order.filled_qty || order.quantity;
      const riskResult = riskEngine.checkManualClose({ order, closeQty });
      logAudit('manual_close_risk_checked', { orderId: order.id, checks: riskResult.checks }, req.user?.role || 'system');
      let closeResult;

      if (order.side === 'buy') {
        closeResult = await okxService.marketSell(order.symbol, closeQty);
      } else {
        closeResult = await okxService.marketBuy(order.symbol, closeQty);
      }

      // 查询成交详情获取实际均价
      let exitPrice = order.price;
      let closeFee = 0;
      try {
        const filledOrder = await okxService.getOrder(order.symbol, closeResult.orderId);
        if (filledOrder && filledOrder.avgPrice && Number(filledOrder.avgPrice) > 0) {
          exitPrice = Number(filledOrder.avgPrice);
        }
        closeFee = Number(filledOrder?.fee || 0);
      } catch (e) {
        // 查询失败回退到订单记录价格
      }

      const entryPrice = order.avg_fill_price || order.entry_price || order.price;
      const qty = order.filled_qty || order.quantity;
      const realizedPnl = (exitPrice - entryPrice) * qty * (order.side === 'sell' ? -1 : 1) - closeFee;

      // 更新订单状态
    db.prepare(`
      UPDATE orders SET
        status = 'closed',
        close_price = ?,
        close_exchange_order_id = ?,
        realized_pnl = ?,
        fee = COALESCE(fee, 0) + ?,
        closed_at = datetime('now'),
        updated_at = datetime('now')
        WHERE id = ?
      `).run(exitPrice, closeResult.orderId, realizedPnl, closeFee, order.id);
      logAudit('manual_close_order', { orderId: order.id, exchangeOrderId: closeResult.orderId, realizedPnl }, req.user?.role || 'system');

      res.json({
        success: true,
        data: {
          order_id: order.id,
          close_price: exitPrice,
          realized_pnl: realizedPnl,
          exchange_order_id: closeResult.orderId,
        }
      });
    } catch (closeError) {
      // 平仓失败，恢复状态
      db.prepare(`
        UPDATE orders SET status = 'filled', updated_at = datetime('now')
        WHERE id = ?
      `).run(order.id);

      return res.status(500).json({ success: false, error: `平仓失败: ${closeError.message}` });
    }
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 撤销未成交/部分成交订单
router.post('/:id/cancel', async (req, res) => {
  try {
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
    if (!order) {
      return res.status(404).json({ success: false, error: '订单不存在' });
    }
    if (!['pending', 'partially_filled'].includes(order.status)) {
      return res.status(400).json({ success: false, error: '只能撤销待成交或部分成交订单' });
    }
    const apiKey = getActiveApiKey();
    if (!apiKey) {
      return res.status(400).json({ success: false, error: '未配置 API Key' });
    }
    db.prepare("UPDATE orders SET status = 'canceling', updated_at = datetime('now') WHERE id = ?").run(order.id);
    const okxService = new OKXService(apiKey);
    await okxService.cancelOrder(order.symbol, order.exchange_order_id);
    db.prepare(`
      UPDATE orders SET status = 'canceled', close_reason = 'manual_cancel',
        last_reconciled_at = datetime('now'), updated_at = datetime('now')
      WHERE id = ?
    `).run(order.id);
    logAudit('manual_cancel_order', { orderId: order.id, exchangeOrderId: order.exchange_order_id }, req.user?.role || 'system');
    res.json({ success: true });
  } catch (error) {
    db.prepare("UPDATE orders SET status = 'pending', error_message = ?, updated_at = datetime('now') WHERE id = ?")
      .run(error.message, req.params.id);
    res.status(500).json({ success: false, error: error.message });
  }
});

module.exports = router;
