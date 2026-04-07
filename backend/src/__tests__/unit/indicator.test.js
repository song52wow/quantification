const IndicatorService = require('../../services/indicator');

describe('IndicatorService', () => {
  let service;

  beforeEach(() => {
    service = new IndicatorService('http://localhost:3001');
  });

  describe('buildIndicatorParams', () => {
    test('RSI condition adds rsi param', () => {
      const params = service.buildIndicatorParams([
        { indicator: 'RSI', params: { period: 14 } },
      ]);
      expect(params.rsi).toBe(14);
    });

    test('RSI_CROSS condition adds rsi param', () => {
      const params = service.buildIndicatorParams([
        { indicator: 'RSI_CROSS', params: { period: 14 } },
      ]);
      expect(params.rsi).toBe(14);
    });

    test('EMA condition adds ema param', () => {
      const params = service.buildIndicatorParams([
        { indicator: 'EMA', params: { period: 20 } },
      ]);
      expect(params.ema).toBe(20);
    });

    test('PRICE_VS_EMA condition adds ema param', () => {
      const params = service.buildIndicatorParams([
        { indicator: 'PRICE_VS_EMA', params: { period: 50 } },
      ]);
      expect(params.ema).toBe(50);
    });

    test('BB condition adds bollinger and ema params', () => {
      const params = service.buildIndicatorParams([
        { indicator: 'BB', params: { period: 20 } },
      ]);
      expect(params.bollinger).toBe(20);
      expect(params.ema).toBe(20);
    });

    test('MACD condition adds macd param', () => {
      const params = service.buildIndicatorParams([
        { indicator: 'MACD', params: {} },
      ]);
      expect(params.macd).toBe(true);
    });

    test('MACD_CROSS condition adds macd param', () => {
      const params = service.buildIndicatorParams([
        { indicator: 'MACD_CROSS', params: {} },
      ]);
      expect(params.macd).toBe(true);
    });

    test('VOLUME adds no params (default)', () => {
      const params = service.buildIndicatorParams([
        { indicator: 'VOLUME', params: {} },
      ]);
      expect(Object.keys(params)).toHaveLength(0);
    });

    test('ATR condition adds atr param', () => {
      const params = service.buildIndicatorParams([
        { indicator: 'ATR', params: { period: 14 } },
      ]);
      expect(params.atr).toBe(14);
    });

    test('ATR_CONDITION adds atr param', () => {
      const params = service.buildIndicatorParams([
        { indicator: 'ATR_CONDITION', params: { period: 14 } },
      ]);
      expect(params.atr).toBe(14);
    });

    test('ADX condition adds adx param', () => {
      const params = service.buildIndicatorParams([
        { indicator: 'ADX', params: { period: 14 } },
      ]);
      expect(params.adx).toBe(14);
    });

    test('empty conditions returns empty params', () => {
      expect(service.buildIndicatorParams([])).toEqual({});
      expect(service.buildIndicatorParams(null)).toEqual({});
      expect(service.buildIndicatorParams(undefined)).toEqual({});
    });

    test('multiple conditions merge params', () => {
      const params = service.buildIndicatorParams([
        { indicator: 'RSI', params: { period: 14 } },
        { indicator: 'EMA', params: { period: 20 } },
        { indicator: 'MACD', params: {} },
      ]);
      expect(params.rsi).toBe(14);
      expect(params.ema).toBe(20);
      expect(params.macd).toBe(true);
    });

    test('defaults to period 20 when not specified', () => {
      const params = service.buildIndicatorParams([
        { indicator: 'RSI', params: {} },
      ]);
      expect(params.rsi).toBe(20);
    });
  });

  describe('getSupportedIndicators', () => {
    test('returns array of indicators', () => {
      const indicators = service.getSupportedIndicators();
      expect(Array.isArray(indicators)).toBe(true);
      expect(indicators.length).toBeGreaterThan(0);
    });

    test('each indicator has name and label', () => {
      const indicators = service.getSupportedIndicators();
      indicators.forEach(ind => {
        expect(ind.name).toBeDefined();
        expect(ind.label).toBeDefined();
      });
    });
  });

  describe('getOperatorsForIndicator', () => {
    test('RSI returns comparison operators', () => {
      const ops = service.getOperatorsForIndicator('RSI');
      expect(ops.map(o => o.value)).toEqual(['>', '<', '>=', '<=']);
    });

    test('RSI_CROSS returns selection operators', () => {
      const ops = service.getOperatorsForIndicator('RSI_CROSS');
      expect(ops.map(o => o.value)).toEqual(['golden_cross', 'cross_below']);
    });

    test('MACD_CROSS returns selection operators', () => {
      const ops = service.getOperatorsForIndicator('MACD_CROSS');
      expect(ops.map(o => o.value)).toEqual(['golden_cross', 'cross_below']);
    });

    test('BB returns BB-specific operators', () => {
      const ops = service.getOperatorsForIndicator('BB');
      expect(ops.map(o => o.value)).toEqual(['upper', 'lower', 'middle', 'position', 'width']);
    });

    test('unknown indicator returns empty', () => {
      const ops = service.getOperatorsForIndicator('UNKNOWN');
      expect(ops).toEqual([]);
    });
  });

  describe('getSupportedIntervals', () => {
    test('returns array of intervals', () => {
      const intervals = service.getSupportedIntervals();
      expect(Array.isArray(intervals)).toBe(true);
      expect(intervals.some(i => i.value === '1H')).toBe(true);
    });
  });
});
