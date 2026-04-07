const {
  calculateTPSLPrices,
  calculateQuantity,
} = require('../../services/taskRunner');
const { makeTask } = require('../fixtures/tasks');

describe('calculateTPSLPrices', () => {
  // ---- ATR 模式 (entryBarLow + atrValue 提供时) ----
  describe('ATR-based mode', () => {
    test('mode_a: stopLoss = entryBarLow * 0.998, takeProfit = null', () => {
      const task = makeTask({ tp_sl_mode: 'mode_a' });
      const r = calculateTPSLPrices(task, 69000, 68500, 300);
      expect(r.stopLossPrice).toBeCloseTo(68500 * 0.998, 4); // 68363
      expect(r.takeProfitPrice).toBeNull(); // 动态止盈，不设固定价格
    });

    test('mode_b: stopLoss = entryBarLow * 0.997, takeProfit = null', () => {
      const task = makeTask({ tp_sl_mode: 'mode_b' });
      const r = calculateTPSLPrices(task, 69000, 68500, 300);
      expect(r.stopLossPrice).toBeCloseTo(68500 * 0.997, 4); // 68294.5
      expect(r.takeProfitPrice).toBeNull();
    });

    test('mode_a with different entryBarLow', () => {
      const task = makeTask({ tp_sl_mode: 'mode_a' });
      const r = calculateTPSLPrices(task, 1000, 990, 10);
      expect(r.stopLossPrice).toBeCloseTo(990 * 0.998, 4); // 988.02
      expect(r.takeProfitPrice).toBeNull();
    });
  });

  // ---- 百分比模式 (旧模式，无 entryBarLow/atrValue) ----
  describe('legacy percentage mode', () => {
    test('buy side: TP = price * (1 + pct/100), SL = price * (1 - pct/100)', () => {
      const task = makeTask({
        side: 'buy',
        take_profit_enabled: 1,
        take_profit_type: 'percentage',
        take_profit_value: 3,
        stop_loss_enabled: 1,
        stop_loss_type: 'percentage',
        stop_loss_value: 2,
      });
      const r = calculateTPSLPrices(task, 69000);
      expect(r.takeProfitPrice).toBeCloseTo(69000 * 1.03, 2); // 71070
      expect(r.stopLossPrice).toBeCloseTo(69000 * 0.98, 2);  // 67620
    });

    test('sell side: TP = price * (1 - pct/100), SL = price * (1 + pct/100)', () => {
      const task = makeTask({
        side: 'sell',
        take_profit_enabled: 1,
        take_profit_type: 'percentage',
        take_profit_value: 3,
        stop_loss_enabled: 1,
        stop_loss_type: 'percentage',
        stop_loss_value: 2,
      });
      const r = calculateTPSLPrices(task, 69000);
      expect(r.takeProfitPrice).toBeCloseTo(69000 * 0.97, 2); // 66930
      expect(r.stopLossPrice).toBeCloseTo(69000 * 1.02, 2);  // 70380
    });

    test('TP disabled returns null', () => {
      const task = makeTask({
        take_profit_enabled: 0,
        stop_loss_enabled: 1,
        stop_loss_type: 'percentage',
        stop_loss_value: 2,
      });
      const r = calculateTPSLPrices(task, 69000);
      expect(r.takeProfitPrice).toBeNull();
      expect(r.stopLossPrice).toBeCloseTo(69000 * 0.98, 2);
    });

    test('SL disabled returns null', () => {
      const task = makeTask({
        take_profit_enabled: 1,
        take_profit_type: 'percentage',
        take_profit_value: 3,
        stop_loss_enabled: 0,
      });
      const r = calculateTPSLPrices(task, 69000);
      expect(r.takeProfitPrice).toBeCloseTo(69000 * 1.03, 2);
      expect(r.stopLossPrice).toBeNull();
    });
  });

  // ---- 固定价格模式 ----
  describe('fixed price mode', () => {
    test('fixed TP and SL values', () => {
      const task = makeTask({
        take_profit_enabled: 1,
        take_profit_type: 'fixed',
        take_profit_value: 72000,
        stop_loss_enabled: 1,
        stop_loss_type: 'fixed',
        stop_loss_value: 67000,
      });
      const r = calculateTPSLPrices(task, 69000);
      expect(r.takeProfitPrice).toBe(72000);
      expect(r.stopLossPrice).toBe(67000);
    });
  });

  // ---- 两者都未启用 ----
  describe('both disabled', () => {
    test('returns both null', () => {
      const task = makeTask();
      const r = calculateTPSLPrices(task, 69000);
      expect(r.takeProfitPrice).toBeNull();
      expect(r.stopLossPrice).toBeNull();
    });
  });
});

describe('calculateQuantity', () => {
  test('returns task.quantity when set', () => {
    const task = makeTask({ quantity: 0.5, amount: null });
    expect(calculateQuantity(task, 69000)).toBe(0.5);
  });

  test('returns amount / currentPrice when quantity not set', () => {
    const task = makeTask({ quantity: null, amount: 100 });
    expect(calculateQuantity(task, 50000)).toBeCloseTo(0.002, 6);
  });

  test('returns null when neither quantity nor amount set', () => {
    const task = makeTask({ quantity: null, amount: null });
    expect(calculateQuantity(task, 69000)).toBeNull();
  });

  test('returns null when amount set but currentPrice is 0', () => {
    const task = makeTask({ quantity: null, amount: 100 });
    expect(calculateQuantity(task, 0)).toBeNull();
  });

  test('returns null when amount set but currentPrice is null', () => {
    const task = makeTask({ quantity: null, amount: 100 });
    expect(calculateQuantity(task, null)).toBeNull();
  });

  test('quantity takes priority over amount', () => {
    const task = makeTask({ quantity: 0.01, amount: 100 });
    expect(calculateQuantity(task, 69000)).toBe(0.01);
  });
});
