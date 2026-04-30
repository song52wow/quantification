const { v4: uuidv4 } = require('uuid');
const dbModule = require('../models/db');
const telegramService = require('./telegram');

async function createAlert(level, source, title, content = '', payload = {}) {
  const id = uuidv4();
  dbModule.db.prepare(`
    INSERT INTO alerts (id, level, source, title, content, payload)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, level, source, title, content, JSON.stringify(payload));

  if (level === 'critical') {
    let lastError = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const result = await telegramService.sendCriticalAlert({ title, content, payload, source });
        if (result.success) {
          dbModule.db.prepare(`
            UPDATE alerts SET delivery_status = 'delivered', delivered_at = datetime('now')
            WHERE id = ?
          `).run(id);
          return { id, delivered: true };
        }
        lastError = result.reason || 'unknown';
      } catch (error) {
        lastError = error.message;
      }
      await new Promise(resolve => setTimeout(resolve, attempt * 1000));
    }
    dbModule.db.prepare(`
      UPDATE alerts SET delivery_status = 'failed', delivery_error = ?
      WHERE id = ?
    `).run(String(lastError || 'delivery_failed'), id);
  }

  return { id, delivered: false };
}

module.exports = { createAlert };
