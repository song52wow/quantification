const express = require('express');
const router = express.Router();
const { db } = require('../models/db');
const OKXService = require('../services/okx');
const CryptoJS = require('crypto-js');
const { v4: uuidv4 } = require('uuid');

// 加密密钥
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
  const row = db.prepare('SELECT * FROM api_keys WHERE is_active = 1 ORDER BY created_at DESC LIMIT 1').get();
  if (!row) return null;
  return {
    apiKey: decrypt(row.api_key),
    secretKey: decrypt(row.secret_key),
    passphrase: row.passphrase ? decrypt(row.passphrase) : null,
    exchange: row.exchange,
    simulated: row.simulated === 1,
  };
}

// 审计日志
function logAudit(action, payload, actorId = 'system') {
  const id = uuidv4();
  db.prepare(`
    INSERT INTO audit_logs (id, actor_id, action, payload)
    VALUES (?, ?, ?, ?)
  `).run(id, actorId, action, JSON.stringify(payload));
}

// 紧急停止：暂停所有任务 + 取消所有挂单
router.post('/emergency-stop', async (req, res) => {
  try {
    // 1. 暂停所有运行中的任务
    const runningTasks = db.prepare(`
      SELECT id, name FROM tasks WHERE status = 'running'
    `).all();

    db.prepare(`
      UPDATE tasks SET status = 'paused_risk', updated_at = datetime('now')
      WHERE status = 'running'
    `).run();

    // 2. 设置紧急停止标志
    db.prepare(`
      UPDATE system_config SET emergency_stop = 1, emergency_stop_at = datetime('now'), updated_at = datetime('now')
      WHERE id = 1
    `).run();

    // 3. 尝试取消所有挂单
    let canceledCount = 0;
    let cancelError = null;

    const apiKey = getActiveApiKey();
    if (apiKey && !apiKey.simulated) {
      try {
        const okxService = new OKXService(apiKey);
        const cancelResult = await okxService.cancelAllOrders();
        canceledCount = cancelResult.canceled;
      } catch (e) {
        cancelError = e.message;
      }
    }

    // 4. 记录审计日志
    logAudit('emergency_stop', {
      tasks_paused: runningTasks.length,
      task_ids: runningTasks.map(t => t.id),
      orders_canceled: canceledCount,
      cancel_error: cancelError,
    });

    res.json({
      success: true,
      message: 'Emergency stop activated',
      data: {
        tasks_paused: runningTasks.length,
        task_ids: runningTasks.map(t => t.id),
        orders_canceled: canceledCount,
        cancel_error: cancelError,
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 解除紧急停止
router.post('/emergency-resume', (req, res) => {
  try {
    // 检查是否需要密码（可选的安全措施）
    // if (req.body.password !== process.env.EMERGENCY_PASSWORD) {
    //   return res.status(403).json({ success: false, error: 'Invalid password' });
    // }

    db.prepare(`
      UPDATE system_config SET emergency_stop = 0, updated_at = datetime('now')
      WHERE id = 1
    `).run();

    logAudit('emergency_resume', {});

    res.json({ success: true, message: 'Emergency stop released, trading can resume' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 获取风控状态
router.get('/status', (req, res) => {
  try {
    let config = db.prepare('SELECT * FROM system_config WHERE id = 1').get();
    if (!config) {
      config = { emergency_stop: 0, max_global_exposure_usdt: 0, max_daily_loss_usdt: 0 };
    }

    // 计算当前敞口
    const orders = db.prepare(`
      SELECT * FROM orders WHERE status IN ('pending', 'filled')
    `).all();

    let totalExposure = 0;
    for (const order of orders) {
      const qty = order.filled_qty || order.quantity || 0;
      const price = order.avg_fill_price || order.price || 0;
      totalExposure += qty * price;
    }

    // 当日已实现 PnL
    const pnlResult = db.prepare(`
      SELECT COALESCE(SUM(realized_pnl), 0) as total_pnl
      FROM orders
      WHERE closed_at >= date('now', 'start of day')
        AND realized_pnl IS NOT NULL
    `).get();

    res.json({
      success: true,
      data: {
        emergency_stop: config.emergency_stop === 1,
        emergency_stop_at: config.emergency_stop_at,
        max_global_exposure_usdt: config.max_global_exposure_usdt || 0,
        max_daily_loss_usdt: config.max_daily_loss_usdt || 0,
        current_exposure_usdt: totalExposure,
        today_realized_pnl: pnlResult?.total_pnl || 0,
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 更新风控配置
router.put('/config', (req, res) => {
  try {
    const { max_global_exposure_usdt, max_daily_loss_usdt } = req.body;

    const updates = [];
    const values = [];

    if (max_global_exposure_usdt !== undefined) {
      updates.push('max_global_exposure_usdt = ?');
      values.push(max_global_exposure_usdt);
    }
    if (max_daily_loss_usdt !== undefined) {
      updates.push('max_daily_loss_usdt = ?');
      values.push(max_daily_loss_usdt);
    }

    if (updates.length === 0) {
      return res.status(400).json({ success: false, error: 'No config to update' });
    }

    updates.push("updated_at = datetime('now')");

    // 确保 system_config 存在
    db.prepare('INSERT OR IGNORE INTO system_config (id) VALUES (1)').run();

    values.push(1);
    db.prepare(`UPDATE system_config SET ${updates.join(', ')} WHERE id = ?`).run(...values);

    logAudit('risk_config_updated', { max_global_exposure_usdt, max_daily_loss_usdt });

    res.json({ success: true, message: 'Risk config updated' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

module.exports = router;
