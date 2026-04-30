const Database = require('better-sqlite3');
const path = require('path');

const defaultDbPath = path.join(__dirname, '../../data/quantification.db');

function createDb(customPath) {
  const database = new Database(customPath || defaultDbPath);
  database.pragma('journal_mode = WAL');
  return database;
}

let db = createDb();

function setDb(newDb) {
  db = newDb;
}

function initDatabase(targetDb) {
  const d = targetDb || db;
  d.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT DEFAULT (datetime('now'))
    )
  `);

  // API Keys 表
  d.exec(`
    CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY,
      exchange TEXT NOT NULL DEFAULT 'okx',
      api_key TEXT,
      secret_key TEXT,
      passphrase TEXT,
      api_key_hint TEXT,
      remark TEXT,
      simulated INTEGER DEFAULT 0,
      is_active INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    )
  `);

  // 任务表
  d.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      exchange TEXT NOT NULL DEFAULT 'okx',
      market_type TEXT NOT NULL DEFAULT 'spot',
      symbol TEXT NOT NULL,
      interval TEXT NOT NULL,
      side TEXT NOT NULL,
      order_type TEXT NOT NULL DEFAULT 'limit',
      price_type TEXT NOT NULL DEFAULT 'fixed',
      price_value REAL,
      quantity REAL,
      amount REAL,
      take_profit_enabled INTEGER DEFAULT 0,
      take_profit_type TEXT DEFAULT 'percentage',
      take_profit_value REAL,
      stop_loss_enabled INTEGER DEFAULT 0,
      stop_loss_type TEXT DEFAULT 'percentage',
      stop_loss_value REAL,
      tp_sl_mode TEXT DEFAULT 'mode_a',
      strategy_config TEXT,
      risk_config TEXT,
      live_confirmed INTEGER DEFAULT 0,
      max_daily_trades INTEGER DEFAULT 0,
      limit_order_timeout_minutes INTEGER DEFAULT 30,
      cooldown_minutes INTEGER DEFAULT 5,
      max_slippage_bps REAL DEFAULT 100,
      status TEXT DEFAULT 'draft',
      last_run_at TEXT,
      last_signal TEXT,
      consecutive_failures INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    )
  `);

  // 订单表
  d.exec(`
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      task_id TEXT,
      exchange TEXT NOT NULL,
      symbol TEXT NOT NULL,
      side TEXT NOT NULL,
      order_type TEXT NOT NULL,
      price REAL,
      quantity REAL,
      amount REAL,
      take_profit_price REAL,
      stop_loss_price REAL,
      tp_sl_mode TEXT DEFAULT 'mode_a',
      entry_bar_low REAL,
      initial_stop_loss REAL,
      atr_value REAL,
      trailing_stop_price REAL,
      highest_price REAL,
      close_reason TEXT,
      exchange_order_id TEXT,
      client_order_id TEXT UNIQUE,
      status TEXT NOT NULL,
      error_message TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (task_id) REFERENCES tasks(id)
    )
  `);

  // 任务日志表
  d.exec(`
    CREATE TABLE IF NOT EXISTS task_logs (
      id TEXT PRIMARY KEY,
      task_id TEXT,
      level TEXT NOT NULL,
      event_type TEXT NOT NULL,
      content TEXT,
      data TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (task_id) REFERENCES tasks(id)
    )
  `);

  // 系统配置表（风控配置）
  d.exec(`
    CREATE TABLE IF NOT EXISTS system_config (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      max_global_exposure_usdt REAL DEFAULT 0,
      max_daily_loss_usdt REAL DEFAULT 0,
      max_running_tasks INTEGER DEFAULT 0,
      max_daily_trades INTEGER DEFAULT 0,
      degraded_mode INTEGER DEFAULT 0,
      degraded_reason TEXT,
      last_scheduler_at TEXT,
      last_reconcile_at TEXT,
      last_indicator_success_at TEXT,
      last_okx_success_at TEXT,
      okx_failures INTEGER DEFAULT 0,
      reconcile_failures INTEGER DEFAULT 0,
      emergency_stop INTEGER DEFAULT 0,
      emergency_stop_at TEXT,
      updated_at TEXT DEFAULT (datetime('now'))
    )
  `);

  // 持仓快照表
  d.exec(`
    CREATE TABLE IF NOT EXISTS positions (
      id TEXT PRIMARY KEY,
      symbol TEXT NOT NULL,
      side TEXT NOT NULL,
      quantity REAL NOT NULL,
      avg_cost REAL NOT NULL,
      market_price REAL,
      unrealized_pnl REAL,
      exchange_position_id TEXT,
      task_id TEXT,
      asset TEXT,
      last_synced_at TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    )
  `);

  // 告警表
  d.exec(`
    CREATE TABLE IF NOT EXISTS alerts (
      id TEXT PRIMARY KEY,
      level TEXT NOT NULL,
      source TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT,
      payload TEXT,
      delivery_status TEXT DEFAULT 'pending',
      delivery_error TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      delivered_at TEXT
    )
  `);

  // 任务日统计表
  d.exec(`
    CREATE TABLE IF NOT EXISTS task_daily_stats (
      task_id TEXT NOT NULL,
      trade_date TEXT NOT NULL,
      trade_count INTEGER DEFAULT 0,
      updated_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (task_id, trade_date)
    )
  `);

  // 交易对冷却表
  d.exec(`
    CREATE TABLE IF NOT EXISTS symbol_cooldowns (
      symbol TEXT NOT NULL,
      side TEXT NOT NULL,
      cooldown_until TEXT NOT NULL,
      task_id TEXT,
      updated_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (symbol, side)
    )
  `);

  // 审计日志表
  d.exec(`
    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_id TEXT,
      action TEXT NOT NULL,
      payload TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);

  // Telegram 通知配置表
  d.exec(`
    CREATE TABLE IF NOT EXISTS notification_config (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      telegram_enabled INTEGER DEFAULT 0,
      telegram_channel_id TEXT,
      telegram_bot_token TEXT,
      last_test_result TEXT,
      last_test_at TEXT,
      notify_level TEXT DEFAULT 'signal',
      updated_at TEXT DEFAULT (datetime('now'))
    )
  `);

  // 兼容已有数据库：添加 notify_level 列
  try {
    d.exec(`ALTER TABLE notification_config ADD COLUMN notify_level TEXT DEFAULT 'signal'`);
  } catch (e) {
    // 列已存在时忽略
  }

  // 兼容已有数据库：添加 orders 表新字段
  const orderNewColumns = [
    'client_order_id TEXT UNIQUE',
    'entry_price REAL',
    'close_price REAL',
    'close_exchange_order_id TEXT',
    'filled_qty REAL DEFAULT 0',
    'remaining_qty REAL DEFAULT 0',
    'avg_fill_price REAL',
    'fee REAL DEFAULT 0',
    'algo_order_id TEXT',
    'protected_qty REAL DEFAULT 0',
    'protection_order_id TEXT',
    'protection_status TEXT',
    'orphan_reason TEXT',
    'realized_pnl REAL',
    'closed_at TEXT',
    'last_synced_at TEXT',
    'last_reconciled_at TEXT',
    'expire_at TEXT',
    'exchange_state TEXT DEFAULT "unknown"'
  ];
  for (const col of orderNewColumns) {
    const colName = col.split(' ')[0];
    try {
      d.exec(`ALTER TABLE orders ADD COLUMN ${col}`);
    } catch (e) {
      // 列已存在时忽略
    }
  }

  const taskNewColumns = [
    'live_confirmed INTEGER DEFAULT 0',
    'max_daily_trades INTEGER DEFAULT 0',
    'limit_order_timeout_minutes INTEGER DEFAULT 30',
    'cooldown_minutes INTEGER DEFAULT 5',
    'max_slippage_bps REAL DEFAULT 100'
  ];
  for (const col of taskNewColumns) {
    try {
      d.exec(`ALTER TABLE tasks ADD COLUMN ${col}`);
    } catch (e) {}
  }

  const systemNewColumns = [
    'max_running_tasks INTEGER DEFAULT 0',
    'max_daily_trades INTEGER DEFAULT 0',
    'degraded_mode INTEGER DEFAULT 0',
    'degraded_reason TEXT',
    'last_scheduler_at TEXT',
    'last_reconcile_at TEXT',
    'last_indicator_success_at TEXT',
    'last_okx_success_at TEXT',
    'okx_failures INTEGER DEFAULT 0',
    'reconcile_failures INTEGER DEFAULT 0'
  ];
  for (const col of systemNewColumns) {
    try {
      d.exec(`ALTER TABLE system_config ADD COLUMN ${col}`);
    } catch (e) {}
  }

  const apiKeyNewColumns = [
    'api_key_hint TEXT'
  ];
  for (const col of apiKeyNewColumns) {
    try {
      d.exec(`ALTER TABLE api_keys ADD COLUMN ${col}`);
    } catch (e) {}
  }

  const positionNewColumns = [
    'task_id TEXT',
    'asset TEXT'
  ];
  for (const col of positionNewColumns) {
    try {
      d.exec(`ALTER TABLE positions ADD COLUMN ${col}`);
    } catch (e) {}
  }

  d.exec(`
    CREATE INDEX IF NOT EXISTS idx_orders_client_order_id ON orders(client_order_id);
    CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
    CREATE INDEX IF NOT EXISTS idx_orders_task_status ON orders(task_id, status);
    CREATE INDEX IF NOT EXISTS idx_task_logs_task_created ON task_logs(task_id, created_at);
  `);

  console.log('数据库初始化完成');
}

module.exports = {
  get db() { return db; },
  initDatabase,
  createDb,
  setDb,
};
