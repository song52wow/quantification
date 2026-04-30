const { v4: uuidv4 } = require('uuid');
const dbModule = require('../models/db');

function logAudit(action, payload = {}, actorId = 'system') {
  const id = uuidv4();
  dbModule.db.prepare(`
    INSERT INTO audit_logs (id, actor_id, action, payload)
    VALUES (?, ?, ?, ?)
  `).run(id, actorId, action, JSON.stringify(payload));
  return id;
}

module.exports = { logAudit };
