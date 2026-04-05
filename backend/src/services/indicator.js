const axios = require('axios');

class IndicatorService {
  constructor(baseURL = process.env.INDICATOR_API_URL || 'http://localhost:3001') {
    this.baseURL = baseURL;
  }

  // 健康检查
  async healthCheck() {
    try {
      const response = await axios.get(`${this.baseURL}/health`, { timeout: 5000 });
      return response.data?.status === 'ok';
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
      { name: 'RSI', params: [{ key: 'period', default: 14 }] },
      { name: 'EMA', params: [{ key: 'period', default: 20 }] },
      { name: 'MACD', params: [
        { key: 'fast_period', default: 12 },
        { key: 'slow_period', default: 26 },
        { key: 'signal_period', default: 9 },
      ]},
      { name: 'ATR', params: [{ key: 'period', default: 14 }] },
    ];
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