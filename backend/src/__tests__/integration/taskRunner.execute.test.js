const axios = require('axios');
const MockAdapter = require('axios-mock-adapter');
const { createDb, initDatabase, setDb } = require('../../models/db');
const { v4: uuidv4 } = require('uuid');

// Mock telegram service
jest.mock('../../services/telegram', () => ({
  loadConfig: jest.fn(() => ({ enabled: false, channelId: null, notifyLevel: 'signal' })),
  sendTaskNotification: jest.fn(() => Promise.resolve({ success: false, reason: 'not_configured' })),
  sendLogNotification: jest.fn(() => Promise.resolve({ success: false, reason: 'not_configured' })),
  escapeMarkdown: jest.fn(t => t),
  parseChatId: jest.fn(id => ({ chat_id: id })),
  formatError: jest.fn(e => e),
}));

const { executeTask } = require('../../services/taskRunner');
const telegramService = require('../../services/telegram');

describe('executeTask full pipeline', () => {
  let mock;
  let testDb;

  beforeEach(() => {
    mock = new MockAdapter(axios);
    testDb = createDb(':memory:');
    initDatabase(testDb);
    setDb(testDb);

    // Insert a default active API key (encrypted)
    const CryptoJS = require('crypto-js');
    const encApiKey = CryptoJS.AES.encrypt('test-api-key', 'quant-secret-key').toString();
    const encSecret = CryptoJS.AES.encrypt('test-secret-key', 'quant-secret-key').toString();
    const encPass = CryptoJS.AES.encrypt('test-passphrase', 'quant-secret-key').toString();
    testDb.prepare(`
      INSERT INTO api_keys (id, exchange, api_key, secret_key, passphrase, simulated, is_active)
      VALUES ('key1', 'okx', ?, ?, ?, 1, 1)
    `).run(encApiKey, encSecret, encPass);

    jest.clearAllMocks();
  });

  afterEach(() => {
    mock.restore();
    testDb.close();
  });

  function makeTask(overrides = {}) {
    const id = uuidv4();
    const task = {
      id,
      name: 'Test Task',
      exchange: 'okx',
      market_type: 'spot',
      symbol: 'BTC-USDT',
      interval: '1H',
      side: 'buy',
      order_type: 'limit',
      price_type: 'fixed',
      price_value: 69000,
      quantity: 0.001,
      amount: null,
      take_profit_enabled: 0,
      take_profit_type: 'percentage',
      take_profit_value: null,
      stop_loss_enabled: 0,
      stop_loss_type: 'percentage',
      stop_loss_value: null,
      tp_sl_mode: 'mode_a',
      strategy_config: JSON.stringify({
        conditions: [{ indicator: 'RSI', operator: '<', value: 30, params: { period: 14 } }],
        logic: 'AND',
      }),
      risk_config: null,
      status: 'running',
      last_run_at: null,
      last_signal: null,
      consecutive_failures: 0,
      ...overrides,
    };
    // Insert task into DB
    testDb.prepare(`
      INSERT INTO tasks (id, name, exchange, market_type, symbol, interval, side, order_type, price_type, price_value, quantity, amount, strategy_config, status, consecutive_failures)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(task.id, task.name, task.exchange, task.market_type, task.symbol, task.interval, task.side, task.order_type, task.price_type, task.price_value, task.quantity, task.amount, task.strategy_config, task.status, task.consecutive_failures);
    return task;
  }

  function mockIndicatorService(bars) {
    mock.onGet(/\/api\/v1\/indicators/).reply(200, { bars });
  }

  test('no API key logs error and returns', async () => {
    // Remove API key
    testDb.prepare('DELETE FROM api_keys').run();

    const task = makeTask();
    await executeTask(task);

    const logs = testDb.prepare('SELECT * FROM task_logs WHERE task_id = ?').all(task.id);
    expect(logs.some(l => l.event_type === 'execute' && l.level === 'error')).toBe(true);
  });

  test('indicator fetch failure increments consecutive_failures', async () => {
    mock.onGet(/\/api\/v1\/indicators/).reply(500);
    const task = makeTask();
    await executeTask(task);

    const updated = testDb.prepare('SELECT * FROM tasks WHERE id = ?').get(task.id);
    expect(updated.consecutive_failures).toBe(1);
  });

  test('5 consecutive failures pauses task', async () => {
    mock.onGet(/\/api\/v1\/indicators/).reply(500);
    const task = makeTask({ consecutive_failures: 4 });
    // Update DB row
    testDb.prepare('UPDATE tasks SET consecutive_failures = 4 WHERE id = ?').run(task.id);
    task.consecutive_failures = 4;

    await executeTask(task);

    const updated = testDb.prepare('SELECT * FROM tasks WHERE id = ?').get(task.id);
    expect(updated.status).toBe('error');
    expect(updated.consecutive_failures).toBe(5);
  });

  test('strategy not triggered → no order placed', async () => {
    // RSI = 52 (not < 30)
    const bars = [
      { close: 69000, low: 68500, volume: 1000, rsi_14: 48, macd: 10, macd_signal: 8, macd_histogram: 2, ema_20: 69000, atr_14: 300 },
      { close: 69200, low: 68800, volume: 1100, rsi_14: 52, macd: 10, macd_signal: 8, macd_histogram: 2, ema_20: 69100, atr_14: 300 },
    ];
    mockIndicatorService(bars);
    const task = makeTask();

    await executeTask(task);

    const orders = testDb.prepare('SELECT * FROM orders WHERE task_id = ?').all(task.id);
    expect(orders).toHaveLength(0);

    const updated = testDb.prepare('SELECT * FROM tasks WHERE id = ?').get(task.id);
    expect(updated.consecutive_failures).toBe(0);
  });

  test('strategy triggered → places order and records it', async () => {
    // RSI = 25 (oversold)
    const bars = [
      { close: 69000, low: 68500, volume: 1000, rsi_14: 45, macd: 10, macd_signal: 8, macd_histogram: 2, ema_20: 69000, atr_14: 300 },
      { close: 69200, low: 68800, volume: 1100, rsi_14: 25, macd: 10, macd_signal: 8, macd_histogram: 2, ema_20: 69100, atr_14: 300 },
    ];
    mockIndicatorService(bars);
    const task = makeTask();

    await executeTask(task);

    const orders = testDb.prepare('SELECT * FROM orders WHERE task_id = ?').all(task.id);
    expect(orders).toHaveLength(1);
    expect(orders[0].side).toBe('buy');
    expect(orders[0].status).toBe('pending');
    expect(orders[0].exchange_order_id).toMatch(/^sim_/);
    expect(orders[0].tp_sl_mode).toBe('mode_a');
    expect(orders[0].initial_stop_loss).toBeCloseTo(68800 * 0.998, 2);
    expect(orders[0].atr_value).toBe(300);
    expect(orders[0].entry_bar_low).toBe(68800);
  });

  test('market order uses marketBuy', async () => {
    const bars = [
      { close: 69000, low: 68500, volume: 1000, rsi_14: 45, macd: 10, macd_signal: 8, macd_histogram: 2, ema_20: 69000, atr_14: 300 },
      { close: 69200, low: 68800, volume: 1100, rsi_14: 25, macd: 10, macd_signal: 8, macd_histogram: 2, ema_20: 69100, atr_14: 300 },
    ];
    mockIndicatorService(bars);
    const task = makeTask({ order_type: 'market' });

    await executeTask(task);

    const orders = testDb.prepare('SELECT * FROM orders WHERE task_id = ?').all(task.id);
    expect(orders).toHaveLength(1);
    expect(orders[0].order_type).toBe('market');
  });

  test('limit order with percentage price calculates correctly', async () => {
    const bars = [
      { close: 69000, low: 68500, volume: 1000, rsi_14: 45, macd: 10, macd_signal: 8, macd_histogram: 2, ema_20: 69000, atr_14: 300 },
      { close: 69200, low: 68800, volume: 1100, rsi_14: 25, macd: 10, macd_signal: 8, macd_histogram: 2, ema_20: 69100, atr_14: 300 },
    ];
    mockIndicatorService(bars);
    const task = makeTask({ price_type: 'percentage', price_value: 1 }); // 1% below market

    await executeTask(task);

    const orders = testDb.prepare('SELECT * FROM orders WHERE task_id = ?').all(task.id);
    expect(orders).toHaveLength(1);
    // buy: orderPrice = 69200 * (1 - 1/100) = 68508
    expect(orders[0].price).toBeCloseTo(69200 * 0.99, 0);
  });

  test('sell side places sell order when triggered', async () => {
    const bars = [
      { close: 69000, low: 68500, volume: 1000, rsi_14: 65, macd: 10, macd_signal: 8, macd_histogram: 2, ema_20: 69000, atr_14: 300 },
      { close: 69200, low: 68800, volume: 1100, rsi_14: 75, macd: 10, macd_signal: 8, macd_histogram: 2, ema_20: 69100, atr_14: 300 },
    ];
    mockIndicatorService(bars);
    const task = makeTask({
      side: 'sell',
      strategy_config: JSON.stringify({
        conditions: [{ indicator: 'RSI', operator: '>', value: 70, params: { period: 14 } }],
        logic: 'AND',
      }),
    });

    await executeTask(task);

    const orders = testDb.prepare('SELECT * FROM orders WHERE task_id = ?').all(task.id);
    expect(orders).toHaveLength(1);
    expect(orders[0].side).toBe('sell');
  });

  test('mode_b sets correct stop loss', async () => {
    const bars = [
      { close: 69000, low: 68500, volume: 1000, rsi_14: 45, macd: 10, macd_signal: 8, macd_histogram: 2, ema_20: 69000, atr_14: 300 },
      { close: 69200, low: 68800, volume: 1100, rsi_14: 25, macd: 10, macd_signal: 8, macd_histogram: 2, ema_20: 69100, atr_14: 300 },
    ];
    mockIndicatorService(bars);
    const task = makeTask({ tp_sl_mode: 'mode_b' });

    await executeTask(task);

    const orders = testDb.prepare('SELECT * FROM orders WHERE task_id = ?').all(task.id);
    expect(orders[0].initial_stop_loss).toBeCloseTo(68800 * 0.997, 2);
    expect(orders[0].tp_sl_mode).toBe('mode_b');
  });

  test('amount-based task calculates quantity from amount/price', async () => {
    const bars = [
      { close: 69000, low: 68500, volume: 1000, rsi_14: 45, macd: 10, macd_signal: 8, macd_histogram: 2, ema_20: 69000, atr_14: 300 },
      { close: 69200, low: 68800, volume: 1100, rsi_14: 25, macd: 10, macd_signal: 8, macd_histogram: 2, ema_20: 69100, atr_14: 300 },
    ];
    mockIndicatorService(bars);
    const task = makeTask({ quantity: null, amount: 100 });

    await executeTask(task);

    const orders = testDb.prepare('SELECT * FROM orders WHERE task_id = ?').all(task.id);
    expect(orders).toHaveLength(1);
    expect(orders[0].quantity).toBeCloseTo(100 / 69200, 8);
  });

  test('debounce: recent order prevents duplicate placement', async () => {
    const bars = [
      { close: 69000, low: 68500, volume: 1000, rsi_14: 45, macd: 10, macd_signal: 8, macd_histogram: 2, ema_20: 69000, atr_14: 300 },
      { close: 69200, low: 68800, volume: 1100, rsi_14: 25, macd: 10, macd_signal: 8, macd_histogram: 2, ema_20: 69100, atr_14: 300 },
    ];
    mockIndicatorService(bars);
    const task = makeTask();

    // Pre-insert a recent order
    testDb.prepare(`
      INSERT INTO orders (id, task_id, exchange, symbol, side, order_type, price, quantity, amount, status)
      VALUES ('recent', ?, 'okx', 'BTC-USDT', 'buy', 'limit', 69000, 0.001, 69, 'pending')
    `).run(task.id);

    await executeTask(task);

    // Should not place another order
    const orders = testDb.prepare("SELECT * FROM orders WHERE task_id = ? AND id != 'recent'").all(task.id);
    expect(orders).toHaveLength(0);
  });

  test('telegram notifyLevel=always sends log notification even when not triggered', async () => {
    telegramService.loadConfig.mockReturnValue({ enabled: true, channelId: '-100123', notifyLevel: 'always' });
    const bars = [
      { close: 69000, low: 68500, volume: 1000, rsi_14: 48, macd: 10, macd_signal: 8, macd_histogram: 2, ema_20: 69000, atr_14: 300 },
      { close: 69200, low: 68800, volume: 1100, rsi_14: 52, macd: 10, macd_signal: 8, macd_histogram: 2, ema_20: 69100, atr_14: 300 },
    ];
    mockIndicatorService(bars);
    const task = makeTask();

    await executeTask(task);

    expect(telegramService.sendLogNotification).toHaveBeenCalled();
  });

  test('telegram notifyLevel=signal sends log notification only when triggered', async () => {
    telegramService.loadConfig.mockReturnValue({ enabled: true, channelId: '-100123', notifyLevel: 'signal' });
    const bars = [
      { close: 69000, low: 68500, volume: 1000, rsi_14: 45, macd: 10, macd_signal: 8, macd_histogram: 2, ema_20: 69000, atr_14: 300 },
      { close: 69200, low: 68800, volume: 1100, rsi_14: 25, macd: 10, macd_signal: 8, macd_histogram: 2, ema_20: 69100, atr_14: 300 },
    ];
    mockIndicatorService(bars);
    const task = makeTask();

    await executeTask(task);

    // sendLogNotification should be called once for signal level
    expect(telegramService.sendLogNotification).toHaveBeenCalled();
    // sendTaskNotification should be called for the order
    expect(telegramService.sendTaskNotification).toHaveBeenCalled();
  });

  test('telegram notifyLevel=order sends extra log after order placement', async () => {
    telegramService.loadConfig.mockReturnValue({ enabled: true, channelId: '-100123', notifyLevel: 'order' });
    const bars = [
      { close: 69000, low: 68500, volume: 1000, rsi_14: 45, macd: 10, macd_signal: 8, macd_histogram: 2, ema_20: 69000, atr_14: 300 },
      { close: 69200, low: 68800, volume: 1100, rsi_14: 25, macd: 10, macd_signal: 8, macd_histogram: 2, ema_20: 69100, atr_14: 300 },
    ];
    mockIndicatorService(bars);
    const task = makeTask();

    await executeTask(task);

    // sendLogNotification should be called for order details
    const logCalls = telegramService.sendLogNotification.mock.calls;
    const orderCall = logCalls.find(c => c[1]?.orderId);
    expect(orderCall).toBeDefined();
    expect(orderCall[1].tpSlMode).toBe('mode_a');
  });

  test('no API key logs error', async () => {
    testDb.prepare('DELETE FROM api_keys').run();

    const task = makeTask();
    await executeTask(task);

    const logs = testDb.prepare('SELECT * FROM task_logs WHERE task_id = ? AND event_type = ?').all(task.id, 'execute');
    expect(logs.some(l => l.level === 'error')).toBe(true);
  });

  test('consecutive failures counter resets on success', async () => {
    const bars = [
      { close: 69000, low: 68500, volume: 1000, rsi_14: 45, macd: 10, macd_signal: 8, macd_histogram: 2, ema_20: 69000, atr_14: 300 },
      { close: 69200, low: 68800, volume: 1100, rsi_14: 25, macd: 10, macd_signal: 8, macd_histogram: 2, ema_20: 69100, atr_14: 300 },
    ];
    mockIndicatorService(bars);
    const task = makeTask({ consecutive_failures: 3 });
    testDb.prepare('UPDATE tasks SET consecutive_failures = 3 WHERE id = ?').run(task.id);

    await executeTask(task);

    const updated = testDb.prepare('SELECT * FROM tasks WHERE id = ?').get(task.id);
    expect(updated.consecutive_failures).toBe(0);
  });
});
