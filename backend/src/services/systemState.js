const dbModule = require('../models/db');

function ensureSystemConfig() {
  dbModule.db.exec(`
    CREATE TABLE IF NOT EXISTS system_config (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      last_indicator_success_at TEXT,
      last_okx_success_at TEXT,
      okx_failures INTEGER DEFAULT 0,
      degraded_mode INTEGER DEFAULT 0,
      degraded_reason TEXT,
      updated_at TEXT DEFAULT (datetime('now'))
    )
  `);
  for (const col of [
    'last_indicator_success_at TEXT',
    'last_okx_success_at TEXT',
    'okx_failures INTEGER DEFAULT 0',
    'degraded_mode INTEGER DEFAULT 0',
    'degraded_reason TEXT',
    'updated_at TEXT'
  ]) {
    try {
      dbModule.db.exec(`ALTER TABLE system_config ADD COLUMN ${col}`);
    } catch (error) {
      // Existing columns are expected for normal databases.
    }
  }
  dbModule.db.prepare('INSERT OR IGNORE INTO system_config (id) VALUES (1)').run();
}

function recordOkxSuccess() {
  try {
    ensureSystemConfig();
    dbModule.db.prepare(`
      UPDATE system_config
      SET last_okx_success_at = datetime('now'),
          okx_failures = 0,
          degraded_mode = CASE WHEN degraded_reason LIKE 'OKX API%' THEN 0 ELSE degraded_mode END,
          degraded_reason = CASE WHEN degraded_reason LIKE 'OKX API%' THEN NULL ELSE degraded_reason END,
          updated_at = datetime('now')
      WHERE id = 1
    `).run();
  } catch (error) {
    console.warn('Failed to record OKX success:', error.message);
  }
}

function recordOkxFailure(error) {
  try {
    ensureSystemConfig();
    const row = dbModule.db.prepare('SELECT okx_failures FROM system_config WHERE id = 1').get() || {};
    const failures = Number(row.okx_failures || 0) + 1;
    const degraded = failures >= 3;
    dbModule.db.prepare(`
      UPDATE system_config
      SET okx_failures = ?,
          degraded_mode = CASE WHEN ? THEN 1 ELSE degraded_mode END,
          degraded_reason = CASE WHEN ? THEN ? ELSE degraded_reason END,
          updated_at = datetime('now')
      WHERE id = 1
    `).run(
      failures,
      degraded ? 1 : 0,
      degraded ? 1 : 0,
      `OKX API degraded: ${error?.message || 'unknown error'}`
    );
    return failures;
  } catch (stateError) {
    console.warn('Failed to record OKX failure:', stateError.message);
    return 0;
  }
}

function recordIndicatorSuccess() {
  try {
    ensureSystemConfig();
    dbModule.db.prepare(`
      UPDATE system_config
      SET last_indicator_success_at = datetime('now'),
          updated_at = datetime('now')
      WHERE id = 1
    `).run();
  } catch (error) {
    console.warn('Failed to record indicator success:', error.message);
  }
}

module.exports = {
  ensureSystemConfig,
  recordOkxSuccess,
  recordOkxFailure,
  recordIndicatorSuccess,
};
