const express = require('express');
const router = express.Router();
const IndicatorService = require('../services/indicator');

const indicatorService = new IndicatorService();

// 获取币种列表
router.get('/symbols', (req, res) => {
  const { exchange = 'okx' } = req.query;

  indicatorService.getSymbols(exchange).then(result => {
    res.json(result);
  }).catch(error => {
    res.status(500).json({ success: false, error: error.message });
  });
});

// 获取 K 线数据
router.get('/klines', (req, res) => {
  const { exchange = 'okx', symbol = 'BTC-USDT', interval = '1H', limit = 200 } = req.query;

  indicatorService.getKlines(exchange, symbol, interval, parseInt(limit)).then(result => {
    res.json(result);
  }).catch(error => {
    res.status(500).json({ success: false, error: error.message });
  });
});

// 获取指标数据
router.get('/indicators', (req, res) => {
  const {
    exchange = 'okx',
    symbol = 'BTC-USDT',
    interval = '1H',
    limit = 200,
    rsi,
    ema,
    macd,
    macd_fast,
    macd_slow,
    macd_signal,
    atr,
  } = req.query;

  const indicators = {};
  if (rsi) indicators.rsi = true;
  if (ema) indicators.ema = ema;
  if (macd) {
    indicators.macd = true;
    if (macd_fast) indicators.macd_fast = parseInt(macd_fast);
    if (macd_slow) indicators.macd_slow = parseInt(macd_slow);
    if (macd_signal) indicators.macd_signal = parseInt(macd_signal);
  }
  if (atr) indicators.atr = true;

  indicatorService.getIndicators(exchange, symbol, interval, parseInt(limit), indicators).then(result => {
    res.json(result);
  }).catch(error => {
    res.status(500).json({ success: false, error: error.message });
  });
});

// 获取支持的指标列表
router.get('/supported-indicators', (req, res) => {
  res.json({
    success: true,
    data: indicatorService.getSupportedIndicators(),
  });
});

// 获取支持的 K 线周期
router.get('/supported-intervals', (req, res) => {
  res.json({
    success: true,
    data: indicatorService.getSupportedIntervals(),
  });
});

// 健康检查
router.get('/health', (req, res) => {
  indicatorService.healthCheck().then(healthy => {
    res.json({ success: healthy, message: healthy ? '服务正常' : '服务不可用' });
  });
});

module.exports = router;