const { createDb, initDatabase } = require('../../models/db');

describe('Database', () => {
  let testDb;

  beforeEach(() => {
    testDb = createDb(':memory:');
    initDatabase(testDb);
  });

  afterEach(() => {
    testDb.close();
  });

  describe('schema', () => {
    test('api_keys table exists with correct columns', () => {
      const info = testDb.prepare("PRAGMA table_info(api_keys)").all();
      const colNames = info.map(c => c.name);
      expect(colNames).toContain('id');
      expect(colNames).toContain('exchange');
      expect(colNames).toContain('api_key');
      expect(colNames).toContain('secret_key');
      expect(colNames).toContain('passphrase');
      expect(colNames).toContain('simulated');
      expect(colNames).toContain('is_active');
    });

    test('tasks table exists with correct columns', () => {
      const info = testDb.prepare("PRAGMA table_info(tasks)").all();
      const colNames = info.map(c => c.name);
      expect(colNames).toContain('id');
      expect(colNames).toContain('symbol');
      expect(colNames).toContain('side');
      expect(colNames).toContain('strategy_config');
      expect(colNames).toContain('tp_sl_mode');
      expect(colNames).toContain('status');
      expect(colNames).toContain('consecutive_failures');
    });

    test('orders table exists with tp_sl_mode column', () => {
      const info = testDb.prepare("PRAGMA table_info(orders)").all();
      const colNames = info.map(c => c.name);
      expect(colNames).toContain('tp_sl_mode');
      expect(colNames).toContain('entry_bar_low');
      expect(colNames).toContain('initial_stop_loss');
      expect(colNames).toContain('atr_value');
      expect(colNames).toContain('trailing_stop_price');
      expect(colNames).toContain('close_reason');
    });

    test('task_logs table exists', () => {
      const info = testDb.prepare("PRAGMA table_info(task_logs)").all();
      const colNames = info.map(c => c.name);
      expect(colNames).toContain('task_id');
      expect(colNames).toContain('level');
      expect(colNames).toContain('event_type');
      expect(colNames).toContain('content');
    });

    test('notification_config table exists with notify_level', () => {
      const info = testDb.prepare("PRAGMA table_info(notification_config)").all();
      const colNames = info.map(c => c.name);
      expect(colNames).toContain('telegram_enabled');
      expect(colNames).toContain('telegram_channel_id');
      expect(colNames).toContain('notify_level');
    });
  });

  describe('CRUD operations', () => {
    test('insert and read api_key', () => {
      testDb.prepare(`
        INSERT INTO api_keys (id, exchange, api_key, secret_key, passphrase, simulated, is_active)
        VALUES ('key1', 'okx', 'enc_api', 'enc_secret', 'enc_pass', 1, 1)
      `).run();
      const row = testDb.prepare('SELECT * FROM api_keys WHERE id = ?').get('key1');
      expect(row.exchange).toBe('okx');
      expect(row.simulated).toBe(1);
    });

    test('insert and read task with strategy_config', () => {
      const config = JSON.stringify({
        conditions: [{ indicator: 'RSI', operator: '<', value: 30, params: { period: 14 } }],
        logic: 'AND',
      });
      testDb.prepare(`
        INSERT INTO tasks (id, name, symbol, interval, side, strategy_config, status)
        VALUES ('task1', 'Test', 'BTC-USDT', '1H', 'buy', ?, 'running')
      `).run(config);
      const row = testDb.prepare('SELECT * FROM tasks WHERE id = ?').get('task1');
      expect(JSON.parse(row.strategy_config).conditions).toHaveLength(1);
    });

    test('insert order with TP/SL fields', () => {
      testDb.prepare(`
        INSERT INTO tasks (id, name, symbol, interval, side, status)
        VALUES ('task1', 'Test', 'BTC-USDT', '1H', 'buy', 'running')
      `).run();
      testDb.prepare(`
        INSERT INTO orders (id, task_id, exchange, symbol, side, order_type, price, quantity, amount, status)
        VALUES ('ord1', 'task1', 'okx', 'BTC-USDT', 'buy', 'limit', 69000, 0.001, 69, 'pending')
      `).run();
      const row = testDb.prepare('SELECT * FROM orders WHERE id = ?').get('ord1');
      expect(row.symbol).toBe('BTC-USDT');
    });

    test('update order status', () => {
      testDb.prepare(`
        INSERT INTO tasks (id, name, symbol, interval, side, status)
        VALUES ('task1', 'Test', 'BTC-USDT', '1H', 'buy', 'running')
      `).run();
      testDb.prepare(`
        INSERT INTO orders (id, task_id, exchange, symbol, side, order_type, price, quantity, amount, status)
        VALUES ('ord1', 'task1', 'okx', 'BTC-USDT', 'buy', 'limit', 69000, 0.001, 69, 'pending')
      `).run();

      testDb.prepare("UPDATE orders SET status = 'closed', close_reason = 'stop_loss' WHERE id = ?").run('ord1');
      const row = testDb.prepare('SELECT * FROM orders WHERE id = ?').get('ord1');
      expect(row.status).toBe('closed');
      expect(row.close_reason).toBe('stop_loss');
    });

    test('insert task_log', () => {
      testDb.prepare(`
        INSERT INTO tasks (id, name, symbol, interval, side, status)
        VALUES ('task1', 'Test', 'BTC-USDT', '1H', 'buy', 'running')
      `).run();
      testDb.prepare(`
        INSERT INTO task_logs (id, task_id, level, event_type, content)
        VALUES ('log1', 'task1', 'info', 'signal', 'RSI triggered')
      `).run();
      const row = testDb.prepare('SELECT * FROM task_logs WHERE id = ?').get('log1');
      expect(row.content).toBe('RSI triggered');
    });
  });

  describe('initDatabase idempotency', () => {
    test('calling initDatabase twice does not throw', () => {
      expect(() => initDatabase(testDb)).not.toThrow();
    });
  });
});
