const express = require('express');
const router = express.Router();
const { db } = require('../models/db');
const IndicatorService = require('../services/indicator');
const { evaluateStrategy } = require('../services/taskRunner');

// 简单的回测服务
const indicatorService = new IndicatorService();

// 执行回测
router.post('/run', async (req, res) => {
  try {
    const {
      task_id,
      symbol,
      interval = '1H',
      start_time,
      end_time,
      initial_balance = 10000,
    } = req.body;

    if (!symbol) {
      return res.status(400).json({ success: false, error: 'symbol is required' });
    }

    // 获取任务配置
    let task = null;
    if (task_id) {
      task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(task_id);
      if (task) {
        symbol = task.symbol;
        interval = task.interval || interval;
      }
    }

    // 获取历史 K 线数据
    const klineResult = await indicatorService.getKlines('okx', symbol, interval, 500);

    if (!klineResult.success || !klineResult.data || klineResult.data.length === 0) {
      return res.status(500).json({ success: false, error: 'Failed to fetch historical data' });
    }

    const bars = klineResult.data;

    // 过滤时间范围
    let filteredBars = bars;
    if (start_time) {
      filteredBars = filteredBars.filter(bar => new Date(bar.time) >= new Date(start_time));
    }
    if (end_time) {
      filteredBars = filteredBars.filter(bar => new Date(bar.time) <= new Date(end_time));
    }

    // 构建指标数据（简化版：使用 K 线数据本身作为指标）
    const indicatorData = filteredBars.map((bar, index) => ({
      close: bar.close,
      high: bar.high,
      low: bar.low,
      open: bar.open,
      volume: bar.volume,
      time: bar.time,
    }));

    // 模拟交易
    const trades = [];
    let balance = initial_balance;
    let position = null;
    let winCount = 0;
    let lossCount = 0;

    for (let i = 50; i < indicatorData.length; i++) {
      const slice = indicatorData.slice(0, i + 1);
      const currentBar = indicatorData[i];
      const currentPrice = currentBar.close;

      // 跳过没有数据的指标
      if (!task) continue;

      const signal = evaluateStrategy(task, slice, currentPrice);

      if (signal.triggered && !position) {
        // 开仓
        const quantity = (balance * 0.95) / currentPrice;
        const cost = quantity * currentPrice;

        position = {
          entry_price: currentPrice,
          quantity,
          cost,
          entry_time: currentBar.time,
          side: task.side,
        };

        balance -= cost;
      } else if (position) {
        // 检查止损/止盈（简化版：5% 止损，10% 止盈）
        const pnlPercent = position.side === 'buy'
          ? (currentPrice - position.entry_price) / position.entry_price
          : (position.entry_price - currentPrice) / position.entry_price;

        if (pnlPercent <= -0.05 || pnlPercent >= 0.10) {
          // 平仓
          const proceeds = position.quantity * currentPrice;
          const pnl = proceeds - position.cost;

          balance += proceeds;

          trades.push({
            entry_price: position.entry_price,
            exit_price: currentPrice,
            quantity: position.quantity,
            pnl,
            pnl_percent: pnlPercent * 100,
            side: position.side,
            entry_time: position.entry_time,
            exit_time: currentBar.time,
            exit_reason: pnlPercent >= 0.10 ? 'take_profit' : 'stop_loss',
          });

          if (pnl > 0) winCount++;
          else lossCount++;

          position = null;
        }
      }
    }

    // 平仓未结算的头寸
    if (position) {
      const lastPrice = indicatorData[indicatorData.length - 1].close;
      const proceeds = position.quantity * lastPrice;
      const pnl = proceeds - position.cost;
      balance += proceeds;

      trades.push({
        entry_price: position.entry_price,
        exit_price: lastPrice,
        quantity: position.quantity,
        pnl,
        side: position.side,
        entry_time: position.entry_time,
        exit_time: indicatorData[indicatorData.length - 1].time,
        exit_reason: 'end_of_backtest',
      });

      if (pnl > 0) winCount++;
      else lossCount++;
    }

    // 计算统计
    const totalPnl = trades.reduce((sum, t) => sum + t.pnl, 0);
    const winRate = trades.length > 0 ? winCount / trades.length : 0;

    // 计算最大回撤
    let peakBalance = initial_balance;
    let maxDrawdown = 0;
    let runningBalance = initial_balance;

    for (const trade of trades) {
      runningBalance += trade.pnl;
      if (runningBalance > peakBalance) peakBalance = runningBalance;
      const drawdown = (peakBalance - runningBalance) / peakBalance;
      if (drawdown > maxDrawdown) maxDrawdown = drawdown;
    }

    res.json({
      success: true,
      data: {
        symbol,
        interval,
        period: {
          start: filteredBars[0]?.time,
          end: filteredBars[filteredBars.length - 1]?.time,
          bars: filteredBars.length,
        },
        initial_balance,
        final_balance: balance,
        total_pnl: totalPnl,
        total_pnl_percent: (totalPnl / initial_balance) * 100,
        trades: trades.length,
        win_count: winCount,
        loss_count: lossCount,
        win_rate: winRate,
        max_drawdown: maxDrawdown * 100,
        profit_factor: winCount > 0 && lossCount > 0
          ? (trades.filter(t => t.pnl > 0).reduce((s, t) => s + t.pnl, 0) / Math.abs(trades.filter(t => t.pnl < 0).reduce((s, t) => s + t.pnl, 0)))
          : (totalPnl > 0 ? Infinity : 0),
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

module.exports = router;
