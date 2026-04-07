/**
 * 预设指标数据 fixtures，用于测试 evaluateCondition / evaluateStrategy
 * 每个 fixture 是一组 bar 数组，每个 bar 包含 OHLCV + 各种指标字段
 */

// 基础 bar 模板
function makeBar(overrides = {}) {
  return {
    time: Date.now(),
    open: 69000,
    high: 69500,
    low: 68500,
    close: 69200,
    volume: 1000,
    rsi_14: 50,
    ema_20: 69000,
    ema_50: 68800,
    macd: 10,
    macd_signal: 8,
    macd_histogram: 2,
    atr_14: 300,
    adx_14: 25,
    plus_di_14: 30,
    ...overrides,
  };
}

// RSI 超卖 (RSI < 30)，适合 buy 信号
const rsiOversold = [
  makeBar({ rsi_14: 45 }),
  makeBar({ rsi_14: 25 }),
];

// RSI 超买 (RSI > 70)，适合 sell 信号
const rsiOverbought = [
  makeBar({ rsi_14: 65 }),
  makeBar({ rsi_14: 75 }),
];

// RSI 中性
const rsiNeutral = [
  makeBar({ rsi_14: 48 }),
  makeBar({ rsi_14: 52 }),
];

// RSI 上穿 30 (golden_cross)：前一根 28，当前 32
const rsiCrossAbove30 = [
  makeBar({ rsi_14: 28 }),
  makeBar({ rsi_14: 32 }),
];

// RSI 下穿 70 (cross_below)：前一根 72，当前 68
const rsiCrossBelow70 = [
  makeBar({ rsi_14: 72 }),
  makeBar({ rsi_14: 68 }),
];

// MACD 金叉：前一根 macd < signal，当前 macd > signal
const macdGoldenCross = [
  makeBar({ macd: 5, macd_signal: 8 }),
  makeBar({ macd: 10, macd_signal: 8 }),
];

// MACD 死叉：前一根 macd > signal，当前 macd < signal
const macdDeathCross = [
  makeBar({ macd: 12, macd_signal: 8 }),
  makeBar({ macd: 6, macd_signal: 8 }),
];

// MACD 柱状图为正
const macdHistogramPositive = [
  makeBar({ macd_histogram: -1 }),
  makeBar({ macd_histogram: 3 }),
];

// 价格低于 EMA20（buy 信号）
const priceBelowEma = [
  makeBar({ close: 69500, ema_20: 69600 }),
  makeBar({ close: 69000, ema_20: 69200 }),
];

// 价格高于 EMA20（sell 信号）
const priceAboveEma = [
  makeBar({ close: 68800, ema_20: 68600 }),
  makeBar({ close: 69500, ema_20: 69200 }),
];

// 成交量放大 2x
const volumeSurge = [
  makeBar({ volume: 500 }),
  makeBar({ volume: 500 }),
  makeBar({ volume: 600 }),
  makeBar({ volume: 500 }),
  makeBar({ volume: 550 }),
  makeBar({ volume: 1200 }), // avg of last 5 = 670, ratio ~1.79
];

// 成交量正常
const volumeNormal = [
  makeBar({ volume: 500 }),
  makeBar({ volume: 500 }),
  makeBar({ volume: 500 }),
  makeBar({ volume: 500 }),
  makeBar({ volume: 500 }),
  makeBar({ volume: 550 }),
];

// ATR 低于平均值（低波动）
const atrLow = Array.from({ length: 52 }, (_, i) =>
  makeBar({ atr_14: i < 51 ? 350 : 200 })
);

// ATR 高于平均值（高波动）
const atrHigh = Array.from({ length: 52 }, (_, i) =>
  makeBar({ atr_14: i < 51 ? 200 : 400 })
);

// ADX 强趋势 + 方向明确
const adxStrong = [
  makeBar({ adx_14: 30, plus_di_14: 35 }),
  makeBar({ adx_14: 32, plus_di_14: 36 }),
];

// ADX 弱趋势
const adxWeak = [
  makeBar({ adx_14: 15, plus_di_14: 20 }),
  makeBar({ adx_14: 14, plus_di_14: 18 }),
];

// 布林带数据：20 根 close=100 的 bar
const bbBars = Array.from({ length: 22 }, (_, i) =>
  makeBar({ close: 100 + (i === 21 ? 5 : 0), ema_20: 100 })
);

// 多根 bar 用于 VOLUME_RATIO / ATR_CONDITION 等需要大量历史数据的测试
function makeBarSeries(count, overrides = {}) {
  return Array.from({ length: count }, () => makeBar(overrides));
}

module.exports = {
  makeBar,
  makeBarSeries,
  rsiOversold,
  rsiOverbought,
  rsiNeutral,
  rsiCrossAbove30,
  rsiCrossBelow70,
  macdGoldenCross,
  macdDeathCross,
  macdHistogramPositive,
  priceBelowEma,
  priceAboveEma,
  volumeSurge,
  volumeNormal,
  atrLow,
  atrHigh,
  adxStrong,
  adxWeak,
  bbBars,
};
