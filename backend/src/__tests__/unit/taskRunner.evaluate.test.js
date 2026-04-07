const {
  evaluateCondition,
  evaluateStrategy,
} = require('../../services/taskRunner');
const indicators = require('../fixtures/indicators');

describe('evaluateCondition', () => {
  // ---- RSI ----
  describe('RSI', () => {
    test('RSI < 30 returns true (oversold)', () => {
      const cond = { indicator: 'RSI', operator: '<', value: 30, params: { period: 14 } };
      const r = evaluateCondition(cond, indicators.rsiOversold, 69000);
      expect(r.valid).toBe(true);
      expect(r.result).toBe(true);
      expect(r.indicatorValue).toBe(25);
    });

    test('RSI > 70 returns true (overbought)', () => {
      const cond = { indicator: 'RSI', operator: '>', value: 70, params: { period: 14 } };
      const r = evaluateCondition(cond, indicators.rsiOverbought, 69000);
      expect(r.valid).toBe(true);
      expect(r.result).toBe(true);
    });

    test('RSI >= 50 returns true for neutral', () => {
      const cond = { indicator: 'RSI', operator: '>=', value: 50, params: { period: 14 } };
      const r = evaluateCondition(cond, indicators.rsiNeutral, 69000);
      expect(r.valid).toBe(true);
      expect(r.result).toBe(true); // latest rsi_14 = 52
    });

    test('RSI <= 30 returns false when RSI is 52', () => {
      const cond = { indicator: 'RSI', operator: '<=', value: 30, params: { period: 14 } };
      const r = evaluateCondition(cond, indicators.rsiNeutral, 69000);
      expect(r.valid).toBe(true);
      expect(r.result).toBe(false);
    });

    test('RSI with missing data returns valid:false', () => {
      const cond = { indicator: 'RSI', operator: '<', value: 30, params: { period: 14 } };
      const r = evaluateCondition(cond, [{}], 69000);
      expect(r.valid).toBe(false);
    });
  });

  // ---- RSI_CROSS ----
  describe('RSI_CROSS', () => {
    test('golden_cross when prev < 30 and current >= 30', () => {
      const cond = { indicator: 'RSI_CROSS', value: 'golden_cross', params: { period: 14 } };
      const r = evaluateCondition(cond, indicators.rsiCrossAbove30, 69000);
      expect(r.valid).toBe(true);
      expect(r.result).toBe(true);
    });

    test('golden_cross returns false when no cross', () => {
      const cond = { indicator: 'RSI_CROSS', value: 'golden_cross', params: { period: 14 } };
      const r = evaluateCondition(cond, indicators.rsiNeutral, 69000);
      expect(r.valid).toBe(true);
      expect(r.result).toBe(false);
    });

    test('cross_below when prev > 70 and current <= 70', () => {
      const cond = { indicator: 'RSI_CROSS', value: 'cross_below', params: { period: 14 } };
      const r = evaluateCondition(cond, indicators.rsiCrossBelow70, 69000);
      expect(r.valid).toBe(true);
      expect(r.result).toBe(true);
    });

    test('RSI_CROSS with missing data returns valid:false', () => {
      const cond = { indicator: 'RSI_CROSS', value: 'golden_cross', params: { period: 14 } };
      const r = evaluateCondition(cond, [{}], 69000);
      expect(r.valid).toBe(false);
    });

    test('RSI_CROSS with invalid type returns valid:false', () => {
      const cond = { indicator: 'RSI_CROSS', value: 'invalid', params: { period: 14 } };
      const r = evaluateCondition(cond, indicators.rsiCrossAbove30, 69000);
      expect(r.valid).toBe(false);
    });
  });

  // ---- EMA / PRICE_VS_EMA ----
  describe('EMA', () => {
    test('EMA comparison with operator', () => {
      const cond = { indicator: 'EMA', operator: '<', value: 69300, params: { period: 20 } };
      const r = evaluateCondition(cond, indicators.priceBelowEma, 69000);
      expect(r.valid).toBe(true);
      expect(r.result).toBe(true); // ema_20 = 69200 < 69300
    });

    test('PRICE_VS_EMA returns difference', () => {
      const cond = { indicator: 'PRICE_VS_EMA', operator: '<', value: 0, params: { period: 20 } };
      const bars = [indicators.makeBar({ ema_20: 69500 }), indicators.makeBar({ ema_20: 69500 })];
      const r = evaluateCondition(cond, bars, 69000);
      expect(r.valid).toBe(true);
      expect(r.result).toBe(true); // 69000 - 69500 = -500 < 0
      expect(r.indicatorValue).toBe(-500);
    });

    test('PRICE_VS_EMA with missing EMA returns valid:false', () => {
      const cond = { indicator: 'PRICE_VS_EMA', operator: '<', value: 0, params: { period: 20 } };
      const r = evaluateCondition(cond, [{}], 69000);
      expect(r.valid).toBe(false);
    });
  });

  // ---- MACD ----
  describe('MACD', () => {
    test('MACD histogram > 0', () => {
      const cond = { indicator: 'MACD', operator: '>', value: 0, params: {} };
      const r = evaluateCondition(cond, indicators.macdHistogramPositive, 69000);
      expect(r.valid).toBe(true);
      expect(r.result).toBe(true);
    });

    test('MACD computed from macd - signal when no histogram', () => {
      const cond = { indicator: 'MACD', operator: '>', value: 0, params: {} };
      const bars = [indicators.makeBar({ macd: 10, macd_signal: 8 })];
      const r = evaluateCondition(cond, bars, 69000);
      expect(r.valid).toBe(true);
      expect(r.result).toBe(true); // 10 - 8 = 2 > 0
    });

    test('MACD with missing data returns valid:true with result:false (NaN comparisons)', () => {
      const cond = { indicator: 'MACD', operator: '>', value: 0, params: {} };
      const r = evaluateCondition(cond, [{}], 69000);
      // NaN passes null/undefined check, but NaN > 0 is false
      expect(r.valid).toBe(true);
      expect(r.result).toBe(false);
    });
  });

  // ---- MACD_CROSS ----
  describe('MACD_CROSS', () => {
    test('golden_cross detected', () => {
      const cond = { indicator: 'MACD_CROSS', value: 'golden_cross', params: {} };
      const r = evaluateCondition(cond, indicators.macdGoldenCross, 69000);
      expect(r.valid).toBe(true);
      expect(r.result).toBe(true);
    });

    test('death_cross detected', () => {
      const cond = { indicator: 'MACD_CROSS', value: 'cross_below', params: {} };
      const r = evaluateCondition(cond, indicators.macdDeathCross, 69000);
      expect(r.valid).toBe(true);
      expect(r.result).toBe(true);
    });

    test('golden_cross returns false on no cross', () => {
      const cond = { indicator: 'MACD_CROSS', value: 'golden_cross', params: {} };
      const r = evaluateCondition(cond, indicators.macdDeathCross, 69000);
      expect(r.valid).toBe(true);
      expect(r.result).toBe(false);
    });

    test('MACD_CROSS with missing data returns valid:false', () => {
      const cond = { indicator: 'MACD_CROSS', value: 'golden_cross', params: {} };
      const r = evaluateCondition(cond, [{}], 69000);
      expect(r.valid).toBe(false);
    });

    test('MACD_CROSS with invalid type returns valid:false', () => {
      const cond = { indicator: 'MACD_CROSS', value: 'invalid', params: {} };
      const r = evaluateCondition(cond, indicators.macdGoldenCross, 69000);
      expect(r.valid).toBe(false);
    });
  });

  // ---- VOLUME ----
  describe('VOLUME', () => {
    test('VOLUME > 500 returns true', () => {
      const cond = { indicator: 'VOLUME', operator: '>', value: 500, params: {} };
      const r = evaluateCondition(cond, indicators.volumeNormal, 69000);
      expect(r.valid).toBe(true);
      expect(r.result).toBe(true); // volume = 550
    });
  });

  // ---- VOLUME_RATIO ----
  describe('VOLUME_RATIO', () => {
    test('returns ratio when enough bars', () => {
      const cond = { indicator: 'VOLUME_RATIO', operator: '>', value: 1.5, params: { lookback: 5 } };
      const r = evaluateCondition(cond, indicators.volumeSurge, 69000);
      expect(r.valid).toBe(true);
      // avg of last 5 = (500+500+600+500+550)/5 = 530, ratio = 1200/530 ≈ 2.26
      expect(r.result).toBe(true);
    });

    test('returns false when not enough bars', () => {
      const cond = { indicator: 'VOLUME_RATIO', operator: '>', value: 1.5, params: { lookback: 5 } };
      const r = evaluateCondition(cond, [indicators.makeBar()], 69000);
      expect(r.valid).toBe(false);
    });
  });

  // ---- ATR ----
  describe('ATR', () => {
    test('ATR comparison', () => {
      const cond = { indicator: 'ATR', operator: '>', value: 199, params: { period: 14 } };
      const r = evaluateCondition(cond, indicators.atrLow, 69000);
      expect(r.valid).toBe(true);
      expect(r.result).toBe(true); // latest atr_14 = 200 > 199
    });
  });

  // ---- ATR_CONDITION ----
  describe('ATR_CONDITION', () => {
    test('ATR below average returns true (low volatility)', () => {
      const cond = { indicator: 'ATR_CONDITION', value: 1.2, params: { period: 14, avgPeriod: 50 } };
      const r = evaluateCondition(cond, indicators.atrLow, 69000);
      expect(r.valid).toBe(true);
      expect(r.result).toBe(true); // 200 < 350*1.2 = 420
    });

    test('ATR above average returns false (high volatility)', () => {
      const cond = { indicator: 'ATR_CONDITION', value: 1.2, params: { period: 14, avgPeriod: 50 } };
      const r = evaluateCondition(cond, indicators.atrHigh, 69000);
      expect(r.valid).toBe(true);
      expect(r.result).toBe(false); // 400 >= 200*1.2 = 240
    });

    test('ATR_CONDITION with missing data returns valid:false', () => {
      const cond = { indicator: 'ATR_CONDITION', value: 1.2, params: { period: 14, avgPeriod: 50 } };
      const r = evaluateCondition(cond, [{}], 69000);
      expect(r.valid).toBe(false);
    });
  });

  // ---- BB (Bollinger Bands) ----
  describe('BB', () => {
    test('BB upper returns a value', () => {
      const cond = { indicator: 'BB', operator: '>', value: 'upper', params: { period: 20, multiplier: 2.0 } };
      const r = evaluateCondition(cond, indicators.bbBars, 105);
      expect(r.valid).toBe(true);
      expect(typeof r.indicatorValue).toBe('number');
    });

    test('BB lower returns a value', () => {
      const cond = { indicator: 'BB', operator: '<', value: 'lower', params: { period: 20, multiplier: 2.0 } };
      const r = evaluateCondition(cond, indicators.bbBars, 105);
      expect(r.valid).toBe(true);
      expect(r.indicatorValue).toBeLessThan(105);
    });

    test('BB position returns a number', () => {
      const cond = { indicator: 'BB', operator: '>=', value: 'position', params: { period: 20, multiplier: 2.0 } };
      const r = evaluateCondition(cond, indicators.bbBars, 105);
      expect(r.valid).toBe(true);
      expect(typeof r.indicatorValue).toBe('number');
    });

    test('BB with insufficient bars returns valid:false', () => {
      const cond = { indicator: 'BB', value: 'upper', params: { period: 20 } };
      const r = evaluateCondition(cond, [indicators.makeBar()], 69000);
      expect(r.valid).toBe(false);
    });

    test('BB with missing EMA returns valid:false', () => {
      const cond = { indicator: 'BB', value: 'upper', params: { period: 20 } };
      const bars = indicators.makeBarSeries(22, {}); // no ema_20
      bars.forEach(b => delete b.ema_20);
      const r = evaluateCondition(cond, bars, 69000);
      expect(r.valid).toBe(false);
    });
  });

  // ---- ADX ----
  describe('ADX', () => {
    test('ADX strong trend returns true', () => {
      const cond = { indicator: 'ADX', params: { period: 14, adxThreshold: 20, diThreshold: 25 } };
      const r = evaluateCondition(cond, indicators.adxStrong, 69000);
      expect(r.valid).toBe(true);
      expect(r.result).toBe(true);
    });

    test('ADX weak trend returns false', () => {
      const cond = { indicator: 'ADX', params: { period: 14, adxThreshold: 20, diThreshold: 25 } };
      const r = evaluateCondition(cond, indicators.adxWeak, 69000);
      expect(r.valid).toBe(true);
      expect(r.result).toBe(false);
    });

    test('ADX with missing data returns valid:true, result:false (graceful skip)', () => {
      const cond = { indicator: 'ADX', params: { period: 14, adxThreshold: 20, diThreshold: 25 } };
      const r = evaluateCondition(cond, [{}], 69000);
      expect(r.valid).toBe(true);
      expect(r.result).toBe(false);
    });
  });

  // ---- 未知指标 ----
  describe('unknown indicator', () => {
    test('returns valid:false for unknown indicator', () => {
      const cond = { indicator: 'UNKNOWN', operator: '>', value: 0, params: {} };
      const r = evaluateCondition(cond, indicators.rsiNeutral, 69000);
      expect(r.valid).toBe(false);
      expect(r.reason).toContain('Unknown indicator');
    });
  });

  // ---- 无效操作符 ----
  describe('invalid operator', () => {
    test('returns valid:false for invalid operator', () => {
      const cond = { indicator: 'RSI', operator: '==', value: 30, params: { period: 14 } };
      const r = evaluateCondition(cond, indicators.rsiOversold, 69000);
      expect(r.valid).toBe(false);
      expect(r.reason).toContain('Invalid operator');
    });
  });
});

describe('evaluateStrategy', () => {
  // ---- 新格式 AND/OR ----
  describe('AND logic', () => {
    test('all conditions met → triggered', () => {
      const task = {
        side: 'buy',
        strategy_config: JSON.stringify({
          conditions: [
            { indicator: 'RSI', operator: '<', value: 30, params: { period: 14 } },
            { indicator: 'MACD', operator: '>', value: 0, params: {} },
          ],
          logic: 'AND',
        }),
      };
      // rsiOversold: RSI=25, macd_histogram exists in makeBar default
      const r = evaluateStrategy(task, indicators.rsiOversold, 69000);
      expect(r.triggered).toBe(true);
      expect(r.logic).toBe('AND');
      expect(r.conditionDetails).toHaveLength(2);
    });

    test('one condition not met → not triggered', () => {
      const task = {
        side: 'buy',
        strategy_config: JSON.stringify({
          conditions: [
            { indicator: 'RSI', operator: '<', value: 30, params: { period: 14 } },
            { indicator: 'RSI', operator: '>', value: 50, params: { period: 14 } },
          ],
          logic: 'AND',
        }),
      };
      const r = evaluateStrategy(task, indicators.rsiOversold, 69000);
      expect(r.triggered).toBe(false);
    });
  });

  describe('OR logic', () => {
    test('any condition met → triggered', () => {
      const task = {
        side: 'buy',
        strategy_config: JSON.stringify({
          conditions: [
            { indicator: 'RSI', operator: '<', value: 30, params: { period: 14 } },
            { indicator: 'RSI', operator: '>', value: 80, params: { period: 14 } },
          ],
          logic: 'OR',
        }),
      };
      const r = evaluateStrategy(task, indicators.rsiOversold, 69000);
      expect(r.triggered).toBe(true);
    });

    test('no condition met → not triggered', () => {
      const task = {
        side: 'buy',
        strategy_config: JSON.stringify({
          conditions: [
            { indicator: 'RSI', operator: '<', value: 10, params: { period: 14 } },
            { indicator: 'RSI', operator: '>', value: 90, params: { period: 14 } },
          ],
          logic: 'OR',
        }),
      };
      const r = evaluateStrategy(task, indicators.rsiNeutral, 69000);
      expect(r.triggered).toBe(false);
    });
  });

  describe('conditionDetails', () => {
    test('returns correct condition details structure', () => {
      const task = {
        side: 'buy',
        strategy_config: JSON.stringify({
          conditions: [{ indicator: 'RSI', operator: '<', value: 30, params: { period: 14 } }],
          logic: 'AND',
        }),
      };
      const r = evaluateStrategy(task, indicators.rsiOversold, 69000);
      expect(r.conditionDetails[0]).toEqual(expect.objectContaining({
        indicator: 'RSI',
        operator: '<',
        threshold: 30,
        matched: true,
      }));
      expect(r.conditionDetails[0].actualValue).toBe(25);
    });
  });

  // ---- 旧格式兼容 ----
  describe('legacy format', () => {
    test('legacy RSI buy triggers when oversold', () => {
      const task = {
        side: 'buy',
        strategy_config: JSON.stringify({
          indicator: 'RSI', period: 14, threshold: 30, condition: 'below',
        }),
      };
      const r = evaluateStrategy(task, indicators.rsiOversold, 69000);
      expect(r.triggered).toBe(true);
    });

    test('legacy RSI sell triggers when overbought', () => {
      const task = {
        side: 'sell',
        strategy_config: JSON.stringify({
          indicator: 'RSI', period: 14, threshold: 30, condition: 'above',
        }),
      };
      const r = evaluateStrategy(task, indicators.rsiOverbought, 69000);
      expect(r.triggered).toBe(true);
    });

    test('legacy EMA buy triggers when price < EMA', () => {
      const task = {
        side: 'buy',
        strategy_config: JSON.stringify({ indicator: 'EMA', period: 20 }),
      };
      const r = evaluateStrategy(task, indicators.priceBelowEma, 69000);
      expect(r.triggered).toBe(true);
    });

    test('legacy MACD buy triggers on golden cross', () => {
      const task = {
        side: 'buy',
        strategy_config: JSON.stringify({ indicator: 'MACD' }),
      };
      const r = evaluateStrategy(task, indicators.macdGoldenCross, 69000);
      expect(r.triggered).toBe(true);
    });

    test('legacy MACD sell triggers on death cross', () => {
      const task = {
        side: 'sell',
        strategy_config: JSON.stringify({ indicator: 'MACD' }),
      };
      const r = evaluateStrategy(task, indicators.macdDeathCross, 69000);
      expect(r.triggered).toBe(true);
    });
  });

  // ---- 边界情况 ----
  describe('edge cases', () => {
    test('no strategy config returns not triggered', () => {
      const task = { side: 'buy', strategy_config: null };
      const r = evaluateStrategy(task, indicators.rsiOversold, 69000);
      expect(r.triggered).toBe(false);
      expect(r.reason).toContain('No strategy');
    });

    test('empty indicators returns not triggered', () => {
      const task = {
        side: 'buy',
        strategy_config: JSON.stringify({
          conditions: [{ indicator: 'RSI', operator: '<', value: 30, params: { period: 14 } }],
          logic: 'AND',
        }),
      };
      const r = evaluateStrategy(task, [], 69000);
      expect(r.triggered).toBe(false);
    });

    test('invalid condition returns not triggered', () => {
      const task = {
        side: 'buy',
        strategy_config: JSON.stringify({
          conditions: [{ indicator: 'UNKNOWN', operator: '>', value: 0, params: {} }],
          logic: 'AND',
        }),
      };
      const r = evaluateStrategy(task, indicators.rsiNeutral, 69000);
      expect(r.triggered).toBe(false);
    });

    test('defaults to AND logic when not specified', () => {
      const task = {
        side: 'buy',
        strategy_config: JSON.stringify({
          conditions: [{ indicator: 'RSI', operator: '<', value: 30, params: { period: 14 } }],
        }),
      };
      const r = evaluateStrategy(task, indicators.rsiOversold, 69000);
      expect(r.logic).toBe('AND');
    });
  });
});
