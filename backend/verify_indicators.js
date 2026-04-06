// 指标验证脚本 - 验证条件是否能正确触发
// 运行: cd backend && node verify_indicators.js

require('dotenv').config();
const IndicatorService = require('./src/services/indicator');

// 测试条件 - 根据你配置的任务条件
const CONDITIONS = [
  // RSI: 周期 14，超卖阈值 30，上穿确认
  { indicator: 'RSI_CROSS', operator: '=', value: 'golden_cross', params: { period: 14 } },

  // 布林带: 周期 20，标准差倍数 2.0
  // 触发条件: 价格从下轨附近上穿到中轨
  { indicator: 'BB', operator: '=', value: 'position', params: { period: 20, multiplier: 2.0 } },

  // 成交量: 前5根均量 × 1.5 倍
  { indicator: 'VOLUME_RATIO', operator: '>', value: 1.5, params: { lookback: 5 } },

  // ATR: 周期 14，入场安全条件：当前ATR < 过去50根ATR均量 × 1.2
  { indicator: 'ATR_CONDITION', operator: '<', value: 1.2, params: { period: 14, avgPeriod: 50 } },

  // ADX: 周期 14，要求 +DI > 25 且 ADX > 20
  { indicator: 'ADX', operator: '>', value: 20, params: { period: 14, adxThreshold: 20, diThreshold: 25 } },
];

// 评估函数 - 从 taskRunner.js 复制
function evaluateCondition(condition, indicators, currentPrice) {
  const { indicator, operator, value, params } = condition;
  const latest = indicators[indicators.length - 1];
  const prev = indicators.length > 1 ? indicators[indicators.length - 2] : null;

  const period = params?.period || 14;
  const multiplier = params?.multiplier || 2.0;
  const lookback = params?.lookback || 5;
  const avgPeriod = params?.avgPeriod || 50;

  let indicatorValue = null;
  let displayValue = '';

  switch (indicator) {
    case 'RSI_CROSS': {
      const rsiKey = `rsi_${period}`;
      const currentRSI = latest[rsiKey];
      const prevRSI = prev ? prev[rsiKey] : null;

      if (currentRSI === undefined || prevRSI === undefined) {
        return { valid: false, reason: 'RSI data not available' };
      }

      const threshold = value === 'golden_cross' ? 30 : 70;
      const crossAbove = prevRSI < threshold && currentRSI >= threshold;
      const crossBelow = prevRSI > threshold && currentRSI <= threshold;

      if (value === 'golden_cross') {
        return { valid: true, result: crossAbove, display: `RSI 上穿 ${threshold} (当前:${currentRSI.toFixed(2)},之前:${prevRSI.toFixed(2)})` };
      }
      if (value === 'cross_below') {
        return { valid: true, result: crossBelow, display: `RSI 下穿 ${threshold} (当前:${currentRSI.toFixed(2)},之前:${prevRSI.toFixed(2)})` };
      }
      return { valid: false, reason: 'Invalid RSI cross type' };
    }
    case 'BB': {
      const emaKey = `ema_${period}`;
      const ema = latest[emaKey];
      const bollingerUp = latest[`bb_upper`];
      const bollingerDown = latest[`bb_lower`];

      if (ema === undefined && bollingerUp === undefined) {
        return { valid: false, reason: 'Bollinger data not available' };
      }

      if (value === 'position') {
        if (bollingerUp !== undefined && bollingerDown !== undefined) {
          indicatorValue = (currentPrice - bollingerDown) / (bollingerUp - bollingerDown);
        } else if (ema !== undefined) {
          // 手动计算
          let sum = 0;
          for (let i = 0; i < period && indicators.length - 1 - i >= 0; i++) {
            const close = indicators[indicators.length - 1 - i]?.close;
            if (close !== undefined) sum += close;
          }
          const mean = sum / period;
          let sumSq = 0;
          for (let i = 0; i < period && indicators.length - 1 - i >= 0; i++) {
            const close = indicators[indicators.length - 1 - i]?.close;
            if (close !== undefined) sumSq += Math.pow(close - mean, 2);
          }
          const stdDev = Math.sqrt(sumSq / period);
          const upper = ema + stdDev * multiplier;
          const lower = ema - stdDev * multiplier;
          indicatorValue = (currentPrice - lower) / (upper - lower);
        }
        displayValue = indicatorValue?.toFixed(2);

        return {
          valid: true,
          result: indicatorValue >= 0 && indicatorValue <= 1,
          display: `BB价格位置: ${indicatorValue?.toFixed(2)} (0=下轨, 1=上轨)`
        };
      }
      break;
    }
    case 'VOLUME_RATIO': {
      if (indicators.length < lookback) {
        return { valid: false, reason: `Need at least ${lookback} bars` };
      }
      let sum = 0;
      for (let i = 1; i <= lookback; i++) {
        if (indicators[indicators.length - i]) {
          sum += indicators[indicators.length - i].volume || 0;
        }
      }
      const avgVolume = sum / lookback;
      indicatorValue = avgVolume > 0 ? latest.volume / avgVolume : null;
      displayValue = `${indicatorValue?.toFixed(2)}x (当前:${latest.volume?.toFixed(0)},平均:${avgVolume?.toFixed(0)})`;
      break;
    }
    case 'ATR_CONDITION': {
      const atrKey = `atr_${period}`;
      const currentATR = latest[atrKey];

      if (currentATR === undefined) {
        return { valid: false, reason: 'ATR data not available' };
      }

      if (indicators.length < avgPeriod) {
        return { valid: false, reason: `Need at least ${avgPeriod} bars` };
      }

      let sum = 0;
      for (let i = 1; i <= avgPeriod; i++) {
        const atrVal = indicators[indicators.length - i]?.[atrKey];
        if (atrVal !== undefined) sum += atrVal;
      }
      const avgATR = sum / avgPeriod;
      const threshold = avgATR * (value || 1.2);

      const result = currentATR < threshold;
      return {
        valid: true,
        result,
        display: `ATR ${currentATR?.toFixed(2)} ${result ? '<' : '>='} 平均×${value} (${threshold?.toFixed(2)})`
      };
    }
    case 'ADX': {
      const adxKey = `adx_${period}`;
      const plusDIKey = `plus_di_${period}`;

      const adx = latest[adxKey];
      const plusDI = latest[plusDIKey];

      if (adx === undefined && plusDI === undefined) {
        return { valid: true, result: false, display: `ADX 数据不可用` };
      }

      const adxThreshold = params?.adxThreshold || 20;
      const diThreshold = params?.diThreshold || 25;

      const result = (adx > adxThreshold) && (plusDI > diThreshold);
      return {
        valid: true,
        result,
        display: `ADX ${adx?.toFixed(2)} > ${adxThreshold} 且 +DI ${plusDI?.toFixed(2)} > ${diThreshold}`
      };
    }
    default:
      return { valid: false, reason: `Unknown indicator: ${indicator}` };
  }

  if (indicatorValue === null || indicatorValue === undefined) {
    return { valid: false, reason: `${indicator} data not available` };
  }

  let result = false;
  switch (operator) {
    case '>': result = indicatorValue > value; break;
    case '<': result = indicatorValue < value; break;
    case '>=': result = indicatorValue >= value; break;
    case '<=': result = indicatorValue <= value; break;
    default: return { valid: false, reason: `Invalid operator: ${operator}` };
  }

  return {
    valid: true,
    result,
    display: displayValue ? `${indicator} ${operator} ${value} (${displayValue})` : `${indicator} ${operator} ${value}`
  };
}

async function main() {
  const symbol = process.env.TEST_SYMBOL || 'BTC-USDT';
  const interval = process.env.TEST_INTERVAL || '1H';
  const indicatorUrl = process.env.INDICATOR_API_URL || 'http://192.168.1.143:3211';

  console.log('=== 指标验证工具 ===\n');
  console.log(`交易对: ${symbol}`);
  console.log(`周期: ${interval}`);
  console.log(`指标服务: ${indicatorUrl}\n`);

  const service = new IndicatorService(indicatorUrl);
  const params = service.buildIndicatorParams(CONDITIONS);

  console.log('请求参数:', JSON.stringify(params, null, 2), '\n');

  const result = await service.getIndicators('okx', symbol, interval, 100, params);

  if (!result.success) {
    console.log('获取失败:', result.error);
    process.exit(1);
  }

  const latest = result.data[result.data.length - 1];
  const currentPrice = latest.close;

  console.log('=== 当前市场数据 ===');
  console.log(`价格: ${currentPrice}`);
  console.log(`成交量: ${latest.volume}\n`);

  console.log('=== 条件评估结果 ===\n');

  let triggerCount = 0;

  for (let i = 0; i < CONDITIONS.length; i++) {
    const condition = CONDITIONS[i];
    const evalResult = evaluateCondition(condition, result.data, currentPrice);

    const status = evalResult.valid && evalResult.result ? '✓ 触发' : '✗ 未触发';
    console.log(`条件 ${i + 1}: ${condition.indicator}`);
    console.log(`  配置: ${JSON.stringify(condition.params)}`);
    console.log(`  结果: ${status}`);
    console.log(`  说明: ${evalResult.display}`);

    if (evalResult.valid && evalResult.result) {
      triggerCount++;
    }
    console.log('');
  }

  console.log('=== 总结 ===');
  console.log(`满足条件数: ${triggerCount} / ${CONDITIONS.length}`);

  if (triggerCount === CONDITIONS.length) {
    console.log('✅ 所有条件满足，可以执行交易!');
  } else {
    console.log('⏳ 部分条件未满足，等待下一次检查');
  }
}

main().catch(console.error);