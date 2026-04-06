// 指标获取调试脚本
// 运行: cd backend && node debug_indicators.js

require('dotenv').config();
const IndicatorService = require('./src/services/indicator');

const SYMBOL = 'BTC-USDT';
const INTERVAL = '1H';
const CONDITIONS = [
  { indicator: 'RSI_CROSS', operator: '=', value: 'golden_cross', params: { period: 14 } },
  { indicator: 'BB', operator: '=', value: 'position', params: { period: 20, multiplier: 2.0 } },
  { indicator: 'VOLUME_RATIO', operator: '>', value: 1.5, params: { lookback: 5 } },
  { indicator: 'ATR_CONDITION', operator: '<', value: 1.2, params: { period: 14, avgPeriod: 50 } },
  { indicator: 'ADX', operator: '>', value: 20, params: { period: 14, adxThreshold: 20, diThreshold: 25 } },
];

async function main() {
  const indicatorUrl = process.env.INDICATOR_API_URL || 'http://192.168.1.143:3211';
  console.log('使用指标服务地址:', indicatorUrl);

  const service = new IndicatorService(indicatorUrl);

  console.log('\n=== 1. 检查 sync-indicator 健康状态 ===');
  const healthy = await service.healthCheck();
  console.log('服务健康:', healthy ? '✓' : '✗');

  if (!healthy) {
    console.log('\n错误: sync-indicator 服务未运行');
    process.exit(1);
  }

  console.log('\n=== 2. 构建请求参数 ===');
  const params = service.buildIndicatorParams(CONDITIONS);
  console.log('请求参数:', JSON.stringify(params, null, 2));

  console.log('\n=== 3. 获取指标数据 ===');
  const result = await service.getIndicators('okx', SYMBOL, INTERVAL, 100, params);

  if (!result.success) {
    console.log('获取失败:', result.error);
    process.exit(1);
  }

  console.log('获取成功! 数据条数:', result.data.length);

  const latest = result.data[result.data.length - 1];
  console.log('\n=== 4. 最新指标值 ===');
  console.log('时间:', new Date(latest.time).toLocaleString());
  console.log('收盘价:', latest.close);
  console.log('成交量:', latest.volume);

  console.log('\n=== 5. 各指标数据检查 ===');

  // RSI
  const rsi = latest.rsi_14;
  console.log(`RSI(14): ${rsi !== undefined ? rsi.toFixed(2) : '无数据'}`);

  // 布林带
  const ema20 = latest.ema_20;
  if (ema20 !== undefined) {
    let sum = 0, mean = ema20;
    for (let i = 1; i <= 20 && result.data.length - i >= 0; i++) {
      const close = result.data[result.data.length - i]?.close;
      if (close !== undefined) sum += Math.pow(close - mean, 2);
    }
    const stdDev = Math.sqrt(sum / 20);
    console.log(`布林带(20,2.0): EMA=${ema20.toFixed(2)}, 上轨=${(ema20 + 2*stdDev).toFixed(2)}, 下轨=${(ema20 - 2*stdDev).toFixed(2)}`);
  } else {
    console.log('布林带: 无 EMA20 数据');
  }

  // 成交量倍数
  let avgVolume = 0;
  for (let i = 1; i <= 5; i++) {
    avgVolume += result.data[result.data.length - i]?.volume || 0;
  }
  avgVolume /= 5;
  console.log(`成交量倍数: 当前=${latest.volume?.toFixed(0)}, 5期平均=${avgVolume?.toFixed(0)}, 倍数=${(latest.volume / avgVolume).toFixed(2)}x`);

  // ATR
  const atr = latest.atr_14;
  console.log(`ATR(14): ${atr !== undefined ? atr.toFixed(2) : '无数据'}`);

  // ATR 条件
  if (atr !== undefined) {
    let sum = 0;
    for (let i = 1; i <= 50 && result.data.length - i >= 0; i++) {
      const a = result.data[result.data.length - i]?.atr_14;
      if (a !== undefined) sum += a;
    }
    const avgATR = sum / 50;
    console.log(`ATR条件: 当前=${atr.toFixed(2)}, 50期平均=${avgATR.toFixed(2)}, 阈值=${(avgATR * 1.2).toFixed(2)}, 满足=${atr < avgATR * 1.2 ? '✓' : '✗'}`);
  }

  // ADX
  const adx = latest.adx_14;
  const plusDi = latest.plus_di_14;
  console.log(`ADX(14): ${adx !== undefined ? adx.toFixed(2) : '无数据'}, +DI: ${plusDi !== undefined ? plusDi.toFixed(2) : '无数据'}`);
  if (adx !== undefined && plusDi !== undefined) {
    console.log(`ADX条件: ADX>20=${adx > 20 ? '✓' : '✗'}, +DI>25=${plusDi > 25 ? '✓' : '✗'}`);
  }

  console.log('\n=== 调试完成 ===');
}

main().catch(console.error);