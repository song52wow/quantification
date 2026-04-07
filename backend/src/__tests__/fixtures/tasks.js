/**
 * 预设任务对象 fixtures，用于测试 executeTask / evaluateStrategy / calculateTPSLPrices
 */

const { v4: uuidv4 } = require('uuid');

// 基础任务模板
function makeTask(overrides = {}) {
  return {
    id: uuidv4(),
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
    strategy_config: null,
    risk_config: null,
    status: 'running',
    last_run_at: null,
    last_signal: null,
    consecutive_failures: 0,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

// RSI 超卖买入策略（新格式）
const rsiBuyTask = makeTask({
  strategy_config: JSON.stringify({
    conditions: [{ indicator: 'RSI', operator: '<', value: 30, params: { period: 14 } }],
    logic: 'AND',
  }),
  side: 'buy',
});

// RSI 超买卖出策略
const rsiSellTask = makeTask({
  strategy_config: JSON.stringify({
    conditions: [{ indicator: 'RSI', operator: '>', value: 70, params: { period: 14 } }],
    logic: 'AND',
  }),
  side: 'sell',
});

// MACD 金叉买入策略
const macdBuyTask = makeTask({
  strategy_config: JSON.stringify({
    conditions: [{ indicator: 'MACD_CROSS', operator: '=', value: 'golden_cross', params: {} }],
    logic: 'AND',
  }),
  side: 'buy',
});

// AND 组合策略：RSI < 30 AND MACD > 0
const andStrategyTask = makeTask({
  strategy_config: JSON.stringify({
    conditions: [
      { indicator: 'RSI', operator: '<', value: 30, params: { period: 14 } },
      { indicator: 'MACD', operator: '>', value: 0, params: {} },
    ],
    logic: 'AND',
  }),
  side: 'buy',
});

// OR 组合策略：RSI < 30 OR MACD > 0
const orStrategyTask = makeTask({
  strategy_config: JSON.stringify({
    conditions: [
      { indicator: 'RSI', operator: '<', value: 30, params: { period: 14 } },
      { indicator: 'MACD', operator: '>', value: 0, params: {} },
    ],
    logic: 'OR',
  }),
  side: 'buy',
});

// 旧格式 RSI 策略
const legacyRsiTask = makeTask({
  strategy_config: JSON.stringify({
    indicator: 'RSI',
    period: 14,
    threshold: 30,
    condition: 'below',
  }),
  side: 'buy',
});

// 旧格式 EMA 策略
const legacyEmaTask = makeTask({
  strategy_config: JSON.stringify({
    indicator: 'EMA',
    period: 20,
  }),
  side: 'buy',
});

// 旧格式 MACD 策略
const legacyMacdTask = makeTask({
  strategy_config: JSON.stringify({
    indicator: 'MACD',
  }),
  side: 'buy',
});

// 带止盈止损的任务（旧百分比模式）
const taskWithTPSL = makeTask({
  take_profit_enabled: 1,
  take_profit_type: 'percentage',
  take_profit_value: 3,
  stop_loss_enabled: 1,
  stop_loss_type: 'percentage',
  stop_loss_value: 2,
});

// 带固定止盈止损的任务
const taskWithFixedTPSL = makeTask({
  take_profit_enabled: 1,
  take_profit_type: 'fixed',
  take_profit_value: 72000,
  stop_loss_enabled: 1,
  stop_loss_type: 'fixed',
  stop_loss_value: 67000,
});

// Mode B 任务
const taskModeB = makeTask({
  tp_sl_mode: 'mode_b',
});

// 市价单任务
const marketBuyTask = makeTask({
  order_type: 'market',
  side: 'buy',
  strategy_config: JSON.stringify({
    conditions: [{ indicator: 'RSI', operator: '<', value: 30, params: { period: 14 } }],
    logic: 'AND',
  }),
});

// 限价百分比价格任务
const limitPercentageTask = makeTask({
  order_type: 'limit',
  price_type: 'percentage',
  price_value: 1, // 低于市价 1%
  side: 'buy',
  strategy_config: JSON.stringify({
    conditions: [{ indicator: 'RSI', operator: '<', value: 30, params: { period: 14 } }],
    logic: 'AND',
  }),
});

// 用金额而非数量的任务
const amountTask = makeTask({
  quantity: null,
  amount: 100,
  strategy_config: JSON.stringify({
    conditions: [{ indicator: 'RSI', operator: '<', value: 30, params: { period: 14 } }],
    logic: 'AND',
  }),
});

// 无策略配置的任务
const noStrategyTask = makeTask({
  strategy_config: null,
});

module.exports = {
  makeTask,
  rsiBuyTask,
  rsiSellTask,
  macdBuyTask,
  andStrategyTask,
  orStrategyTask,
  legacyRsiTask,
  legacyEmaTask,
  legacyMacdTask,
  taskWithTPSL,
  taskWithFixedTPSL,
  taskModeB,
  marketBuyTask,
  limitPercentageTask,
  amountTask,
  noStrategyTask,
};
