const axios = require('axios');
const { recordIndicatorSuccess } = require('./systemState');

class IndicatorService {
  constructor(baseURL = process.env.INDICATOR_API_URL || 'http://localhost:3001') {
    this.baseURL = baseURL;
  }

  // 健康检查
  async healthCheck() {
    try {
      const response = await axios.get(`${this.baseURL}/health`, { timeout: 5000 });
      const ok = response.data?.status === 'ok';
      if (ok) recordIndicatorSuccess();
      return ok;
    } catch (error) {
      console.error('Indicator service health check failed:', error.message);
      return false;
    }
  }

  // 获取 K 线数据
  async getKlines(exchange = 'okx', symbol = 'BTC-USDT', interval = '1H', limit = 200) {
    try {
      const response = await axios.get(`${this.baseURL}/api/v1/ohlcv`, {
        params: { exchange, symbol, interval, limit },
        timeout: 10000,
      });

      if (response.data?.bars) {
        recordIndicatorSuccess();
        return {
          success: true,
          data: response.data.bars.map(bar => ({
            time: bar.time,
            open: bar.open,
            high: bar.high,
            low: bar.low,
            close: bar.close,
            volume: bar.volume,
          })),
        };
      }
      return { success: false, error: 'No data returned' };
    } catch (error) {
      console.error('Failed to get klines:', error.message);
      return { success: false, error: error.message };
    }
  }

  // 获取指标数据
  async getIndicators(exchange = 'okx', symbol = 'BTC-USDT', interval = '1H', limit = 200, indicators = {}) {
    try {
      const params = { exchange, symbol, interval, limit, ...indicators };
      const response = await axios.get(`${this.baseURL}/api/v1/indicators`, {
        params,
        timeout: 10000,
      });

      if (response.data?.bars) {
        recordIndicatorSuccess();
        return {
          success: true,
          data: response.data.bars,
        };
      }
      return { success: false, error: 'No data returned' };
    } catch (error) {
      console.error('Failed to get indicators:', error.message);
      return { success: false, error: error.message };
    }
  }

  // 获取支持的指标列表
  getSupportedIndicators() {
    return [
      { name: 'RSI', label: 'RSI 相对强弱指标', params: [{ key: 'period', label: '周期', default: 14 }], operator: 'comparison' },
      { name: 'RSI_CROSS', label: 'RSI 上穿/下穿确认', params: [{ key: 'period', label: '周期', default: 14 }], operator: 'selection' },
      { name: 'EMA', label: 'EMA 指数移动平均', params: [{ key: 'period', label: '周期', default: 20 }], operator: 'comparison' },
      { name: 'PRICE_VS_EMA', label: '价格对比 EMA', params: [{ key: 'period', label: 'EMA周期', default: 20 }], operator: 'comparison' },
      { name: 'MACD', label: 'MACD 柱状图', params: [
        { key: 'fast_period', label: '快线周期', default: 12 },
        { key: 'slow_period', label: '慢线周期', default: 26 },
        { key: 'signal_period', label: '信号线周期', default: 9 },
      ], operator: 'comparison' },
      { name: 'MACD_CROSS', label: 'MACD 金叉/死叉', params: [], operator: 'selection' },
      { name: 'BB', label: '布林带', params: [
        { key: 'period', label: '周期', default: 20 },
        { key: 'multiplier', label: '标准差倍数', default: 2.0 },
      ], operator: 'selection' },
      { name: 'VOLUME', label: '成交量', params: [], operator: 'comparison' },
      { name: 'VOLUME_RATIO', label: '成交量倍数', params: [{ key: 'lookback', label: '参考根数', default: 5 }], operator: 'comparison' },
      { name: 'ATR', label: 'ATR 平均真实波幅', params: [{ key: 'period', label: '周期', default: 14 }], operator: 'comparison' },
      { name: 'ATR_CONDITION', label: 'ATR 条件判断', params: [
        { key: 'period', label: '周期', default: 14 },
        { key: 'avgPeriod', label: '平均周期', default: 50 },
        { key: 'multiplier', label: '倍数', default: 1.2 },
      ], operator: 'comparison' },
      { name: 'ADX', label: 'ADX 趋势强度', params: [
        { key: 'period', label: '周期', default: 14 },
        { key: 'adxThreshold', label: 'ADX阈值', default: 20 },
        { key: 'diThreshold', label: 'DI阈值', default: 25 },
      ], operator: 'comparison' },
    ];
  }

  // 获取指标的比较操作符
  getOperatorsForIndicator(indicatorName) {
    const indicator = this.getSupportedIndicators().find(i => i.name === indicatorName);
    if (!indicator) return [];

    if (indicator.operator === 'selection') {
      if (indicator.name === 'RSI_CROSS' || indicator.name === 'MACD_CROSS') {
        return [
          { value: 'golden_cross', label: '上穿/金叉' },
          { value: 'cross_below', label: '下穿/死叉' },
        ];
      }
      if (indicator.name === 'BB') {
        return [
          { value: 'upper', label: '上轨' },
          { value: 'lower', label: '下轨' },
          { value: 'middle', label: '中轨' },
          { value: 'position', label: '价格位置(0-1)' },
          { value: 'width', label: '带宽(%)' },
        ];
      }
    }

    return [
      { value: '>', label: '大于' },
      { value: '<', label: '小于' },
      { value: '>=', label: '大于等于' },
      { value: '<=', label: '小于等于' },
    ];
  }

  // 根据条件列表构建需要请求的指标
  buildIndicatorParams(conditions) {
    const params = {};
    if (!conditions || !Array.isArray(conditions)) return params;

    for (const condition of conditions) {
      const { indicator, params: condParams } = condition;
      const period = condParams?.period || 20;

      switch (indicator) {
        case 'RSI':
        case 'RSI_CROSS':
          // sync-indicator 格式: rsi=14
          params.rsi = period;
          break;
        case 'EMA':
        case 'PRICE_VS_EMA':
          // sync-indicator 格式: ema=20
          params.ema = period;
          break;
        case 'BB':
          // sync-indicator 格式: bollinger=20, 同时需要 ema
          params.bollinger = period;
          params.ema = period; // 布林带计算需要 EMA
          break;
        case 'MACD':
        case 'MACD_CROSS':
          // sync-indicator 格式: macd=true
          params.macd = true;
          break;
        case 'VOLUME':
        case 'VOLUME_RATIO':
          // volume 是默认返回的
          break;
        case 'ATR':
        case 'ATR_CONDITION':
          // sync-indicator 格式: atr=14
          params.atr = period;
          break;
        case 'ADX':
          // sync-indicator 格式: adx=14
          params.adx = period;
          break;
      }
    }

    return params;
  }

  // 获取支持的 K 线周期
  getSupportedIntervals() {
    return [
      { value: '1m', label: '1分钟' },
      { value: '5m', label: '5分钟' },
      { value: '15m', label: '15分钟' },
      { value: '30m', label: '30分钟' },
      { value: '1H', label: '1小时' },
      { value: '4H', label: '4小时' },
      { value: '1D', label: '1天' },
      { value: '1W', label: '1周' },
    ];
  }

  // 从交易对解析基础币种（用于获取币种列表）
  async getSymbols(exchange = 'okx') {
    // sync-indicator 没有直接的币种列表 API
    // 这里返回常用交易对作为示例
    // 实际应该通过数据库或配置获取
    const commonSymbols = [
      'BTC-USDT', 'ETH-USDT', 'SOL-USDT', 'XRP-USDT', 'ADA-USDT',
      'DOGE-USDT', 'AVAX-USDT', 'LINK-USDT', 'MATIC-USDT', 'DOT-USDT',
      'LTC-USDT', 'UNI-USDT', 'ATOM-USDT', 'XLM-USDT', 'BCH-USDT',
      'NEAR-USDT', 'APT-USDT', 'ARB-USDT', 'OP-USDT', 'FIL-USDT',
    ];
    return { success: true, data: commonSymbols };
  }
}

module.exports = IndicatorService;
