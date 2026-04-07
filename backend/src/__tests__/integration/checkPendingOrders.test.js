const axios = require('axios');
const MockAdapter = require('axios-mock-adapter');
const { createDb, initDatabase, setDb } = require('../../models/db');
const { v4: uuidv4 } = require('uuid');

// Mock telegram
jest.mock('../../services/telegram', () => ({
  loadConfig: jest.fn(() => ({ enabled: false, channelId: null, notifyLevel: 'signal' })),
  sendTaskNotification: jest.fn(() => Promise.resolve({ success: false })),
  sendLogNotification: jest.fn(() => Promise.resolve({ success: false })),
  escapeMarkdown: jest.fn(t => t),
  parseChatId: jest.fn(id => ({ chat_id: id })),
  formatError: jest.fn(e => e),
}));

const { checkPendingOrders } = require('../../services/taskRunner');
const telegramService = require('../../services/telegram');

describe('checkPendingOrders', () => {
  let mock;
  let testDb;

  beforeEach(() => {
    mock = new MockAdapter(axios);
    testDb = createDb(':memory:');
    initDatabase(testDb);
    setDb(testDb);
    jest.clearAllMocks();
  });

  afterEach(() => {
    mock.restore();
    testDb.close();
  });

  function insertTaskAndOrder(orderOverrides = {}) {
    const taskId = uuidv4();
    const orderId = uuidv4();

    testDb.prepare(`
      INSERT INTO tasks (id, name, exchange, symbol, interval, side, status)
      VALUES (?, 'Test', 'okx', 'BTC-USDT', '1H', 'buy', 'running')
    `).run(taskId);

    testDb.prepare(`
      INSERT INTO orders (id, task_id, exchange, symbol, side, order_type, price, quantity, amount, status,
        tp_sl_mode, entry_bar_low, initial_stop_loss, atr_value, trailing_stop_price, highest_price)
      VALUES (?, ?, 'okx', 'BTC-USDT', 'buy', 'limit', 69000, 0.001, 69, 'pending',
        ?, ?, ?, ?, ?, ?)
    `).run(
      orderId, taskId,
      orderOverrides.tp_sl_mode || 'mode_a',
      orderOverrides.entry_bar_low || 68800,
      orderOverrides.initial_stop_loss || 68662.4, // 68800 * 0.998
      orderOverrides.atr_value || 300,
      orderOverrides.trailing_stop_price || null,
      orderOverrides.highest_price || null
    );

    return { taskId, orderId };
  }

  test('no pending orders → no action', async () => {
    await checkPendingOrders();
    // No errors, no indicator calls
    expect(mock.history.get).toHaveLength(0);
  });

  test('stop loss triggered → closes order', async () => {
    const { orderId } = insertTaskAndOrder({ initial_stop_loss: 68700 });

    // Current price below stop loss
    mock.onGet(/\/api\/v1\/indicators/).reply(200, {
      bars: [{ close: 68600, atr_14: 300 }],
    });

    await checkPendingOrders();

    const order = testDb.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    expect(order.status).toBe('closed');
    expect(order.close_reason).toBe('stop_loss');
  });

  test('trailing stop triggered → closes order with trailing_profit', async () => {
    const { orderId } = insertTaskAndOrder({
      initial_stop_loss: 67000, // far below
      trailing_stop_price: 68800,
    });

    mock.onGet(/\/api\/v1\/indicators/).reply(200, {
      bars: [{ close: 68700, atr_14: 300 }],
    });

    await checkPendingOrders();

    const order = testDb.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    expect(order.status).toBe('closed');
    expect(order.close_reason).toBe('trailing_profit');
  });

  test('trailing stop updates when price rises', async () => {
    const { orderId } = insertTaskAndOrder({
      initial_stop_loss: 67000,
      trailing_stop_price: 68000,
    });

    mock.onGet(/\/api\/v1\/indicators/).reply(200, {
      bars: [{ close: 70000, atr_14: 300 }],
    });

    await checkPendingOrders();

    const order = testDb.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    expect(order.status).toBe('pending'); // not closed
    // New trailing stop = 70000 - 300*2 = 69400
    expect(order.trailing_stop_price).toBeCloseTo(69400, 0);
    expect(order.highest_price).toBe(70000);
  });

  test('trailing stop only moves up, never down', async () => {
    const { orderId } = insertTaskAndOrder({
      initial_stop_loss: 67000,
      trailing_stop_price: 69000, // already high
      highest_price: 69600,
    });

    mock.onGet(/\/api\/v1\/indicators/).reply(200, {
      bars: [{ close: 69500, atr_14: 300 }], // price dropped
    });

    await checkPendingOrders();

    const order = testDb.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    // New trailing stop = 69600 - 600 = 69000, which == 69000, so should NOT update (not strictly greater)
    expect(order.trailing_stop_price).toBe(69000);
  });

  test('mode_b uses ATR*3 for trailing stop', async () => {
    const { orderId } = insertTaskAndOrder({
      tp_sl_mode: 'mode_b',
      initial_stop_loss: 67000,
      trailing_stop_price: null,
    });

    mock.onGet(/\/api\/v1\/indicators/).reply(200, {
      bars: [{ close: 70000, atr_14: 300 }],
    });

    await checkPendingOrders();

    const order = testDb.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    // mode_b: trailing stop = 70000 - 300*3 = 69100
    expect(order.trailing_stop_price).toBeCloseTo(69100, 0);
  });

  test('indicator fetch failure → order remains pending', async () => {
    const { orderId } = insertTaskAndOrder();

    mock.onGet(/\/api\/v1\/indicators/).reply(500);

    await checkPendingOrders();

    const order = testDb.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    expect(order.status).toBe('pending');
  });

  test('stop loss takes priority over trailing stop when both trigger', async () => {
    const { orderId } = insertTaskAndOrder({
      initial_stop_loss: 68800,
      trailing_stop_price: 68900,
    });

    mock.onGet(/\/api\/v1\/indicators/).reply(200, {
      bars: [{ close: 68700, atr_14: 300 }],
    });

    await checkPendingOrders();

    const order = testDb.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    expect(order.close_reason).toBe('stop_loss'); // SL checked first
  });

  test('telegram notification sent on close when notifyLevel=order', async () => {
    telegramService.loadConfig.mockReturnValue({ enabled: true, channelId: '-100123', notifyLevel: 'order' });

    const { orderId } = insertTaskAndOrder({ initial_stop_loss: 68700 });
    mock.onGet(/\/api\/v1\/indicators/).reply(200, {
      bars: [{ close: 68600, atr_14: 300 }],
    });

    await checkPendingOrders();

    expect(telegramService.sendLogNotification).toHaveBeenCalled();
    const call = telegramService.sendLogNotification.mock.calls[0];
    expect(call[1].closeReason).toBe('stop_loss');
  });
});
