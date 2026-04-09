# 投资者审计致命问题修复方案

> 生成日期：2026-04-08
> 依据文档：`docs/investor-audit-report.md`
> 说明：审计报告引用的 `backend/src/app.js` 在当前仓库中不存在，实际入口文件为 `backend/src/index.js`。

## 一、执行摘要

当前 17 个致命问题分为三类：

1. 资金安全缺口：下单前没有仓位、余额、亏损、持仓等硬风控，TP/SL 仍依赖本地轮询。
2. 安全边界缺失：AES 密钥硬编码、CORS 全开放、所有 API 无认证。
3. 核心交易闭环缺失：没有回测、手动平仓、紧急停止、持仓概览、PnL。

建议节奏：
- Phase 1（24h immediate safety）：先止血，阻止继续错误下单。
- Phase 2（3 days security）：补齐认证、密钥、CORS、外部依赖降级。
- Phase 3（1 week core features）：补齐回测、持仓、PnL、手动干预。

## 二、时间线

| 阶段 | 时间 | 目标 | 覆盖项 |
|------|------|------|--------|
| Phase 1 | 24 小时 | 资金安全止血 | 1,2,3,4,5,8,14,15,16 |
| Phase 2 | 3 天 | 安全面收口 | 11,12,13,17 |
| Phase 3 | 1 周 | 核心交易闭环 | 6,7,9,10 |

## Phase 1（24h Immediate Safety）

### 1. 无单任务仓位上限

- 问题描述：单任务可持续重复买入，策略失控时会无限加仓。
- 根因：`backend/src/services/taskRunner.js` 仅做 5 分钟防抖，直接下单；`backend/src/routes/tasks.js` 保存 `risk_config`，但运行时完全未消费。
- 方案：在 `risk_config` 增加 `max_task_position_usdt/max_task_position_qty`；下单前统计该任务所有 `pending/filled` 未平仓订单的净敞口；超限拒单并告警。
- 代码示例：
```js
const risk = task.risk_config ? JSON.parse(task.risk_config) : {};
const maxTaskPosition = Number(risk.max_task_position_usdt || 0);
const exposure = getTaskExposure(task.id, task.symbol);
if (maxTaskPosition && exposure + orderAmount > maxTaskPosition) {
  throw new Error(`Task position limit exceeded: ${exposure + orderAmount} > ${maxTaskPosition}`);
}
```
- 验证：已有 900 USDT 未平仓，阈值 1000 USDT，再触发 200 USDT 买单，应直接拒单且不调用 OKX。

### 2. 无全局仓位上限

- 问题描述：多任务并发可耗尽全账户。
- 根因：`taskRunner.js` 会执行所有运行任务，但没有全局预算协调器；数据库也没有系统级风控表。
- 方案：新增 `system_config.max_global_exposure_usdt`；开仓前汇总所有 `pending/filled` 敞口；超限只禁止新开仓，不影响减仓和平仓。
- 代码示例：
```js
const exposure = getGlobalExposure();
if (cfg.max_global_exposure_usdt && exposure + orderAmount > cfg.max_global_exposure_usdt) {
  throw new Error('Global exposure limit exceeded');
}
```
- 验证：全局已占用 4900 USDT、上限 5000 USDT，再开 300 USDT，必须拒单。

### 3. 无每日亏损熔断

- 问题描述：策略失效时会继续亏损。
- 根因：`taskRunner.js` 只统计执行失败，不统计亏损；`db.js` 的 `orders` 表也没有 `realized_pnl/closed_at`。
- 方案：订单表新增 `entry_price/close_price/realized_pnl/closed_at`；平仓后实时落库；开仓前检查当日累计已实现亏损，超过阈值后 `pauseAllTasks('daily_loss_circuit_breaker')`。
- 代码示例：
```js
const pnl = getTodayRealizedPnl();
if (cfg.max_daily_loss_usdt && pnl <= -cfg.max_daily_loss_usdt) {
  pauseAllTasks('daily_loss_circuit_breaker');
  throw new Error(`Daily loss circuit breaker triggered: ${pnl}`);
}
```
- 验证：当日累计已实现亏损达到 -320 USDT、阈值 300 USDT 时，任何新开仓都应被阻断。

### 4. 下单前不校验余额

- 问题描述：当前依赖交易所报错，容易制造一堆失败订单。
- 根因：`okx.js` 已有 `getBalance()`，但 `taskRunner.js` 从未调用。
- 方案：买单前查 `USDT availBal`，卖单前查基础币余额，并加 `min_balance_buffer` 缓冲。
- 代码示例：
```js
const balance = await okxService.getBalance();
if (task.side === 'buy' && Number(balance.available) < orderAmount + buffer) {
  throw new Error('Insufficient balance');
}
```
- 验证：可用余额 50 USDT、下单金额 100 USDT，应本地拒单。

### 5. 系统不知道当前持仓

- 问题描述：系统不知道交易所真实仓位，可能重复买入同一币种。
- 根因：`taskRunner.js` 只查本地近 5 分钟订单；`okx.js` 只实现了 USDT 余额，没有资产明细查询。
- 方案：增加 `getAssetBalance(ccy)`；下单前查询目标基础币余额；同步 `positions` 快照表。
- 代码示例：
```js
const baseCcy = task.symbol.split('-')[0];
const baseBalance = await okxService.getAssetBalance(baseCcy);
if (task.side === 'buy' && baseBalance > 0) throw new Error('Existing spot position detected');
```
- 验证：账户已有 `0.02 BTC` 时，`BTC-USDT` 新买单必须被跳过。

### 8. 无紧急一键停止

- 问题描述：无法一键暂停所有任务并撤掉全部挂单。
- 根因：`tasks.js` 只有单任务控制；`orders.js` 没有批量撤单接口；`index.js` 未挂载风险路由。
- 方案：新增 `POST /api/risk/emergency-stop`，执行"暂停所有任务 + 取消所有 pending 订单 + 写入 emergency_stop 标记"。
- 代码示例：
```js
db.prepare(`UPDATE tasks SET status='paused_risk' WHERE status='running'`).run();
await cancelAllPendingOrders();
saveSystemConfig({ emergency_stop: 1 });
```
- 验证：调用后全部运行任务变为 `paused_risk`，全部挂单变 `canceled`，后续调度不再开新仓。

### 14. TP/SL 仅本地 cron 判断

- 问题描述：服务挂掉时止盈止损完全失效。
- 根因：`taskRunner.js` 依赖 `node-cron`；本地检查价格后才发平仓单。
- 方案：改为交易所端 `order-algo/conditional`；本地逻辑仅做对账与兜底。
- 代码示例：
```js
await okxService.placeAlgoTpSl({
  instId: task.symbol,
  side: task.side === 'buy' ? 'sell' : 'buy',
  sz: filledQty,
  tpTriggerPx: takeProfitPrice,
  slTriggerPx: stopLossPrice,
});
```
- 验证：下单后杀掉 Node 进程，触发价格应仍由交易所自动执行止损。

### 15. 市价单 TP/SL 可能静默失败

- 问题描述：主单成交但保护单没挂上。
- 根因：`okx.js` 不区分订单类型，直接给主单附加 TP/SL；`taskRunner.js` 市价与限价复用同一路径。
- 方案：主单与 TP/SL 拆成两阶段；主单先成交确认，再单独创建 `algo order`；保护单失败时把订单标记为 `risk_unprotected`。
- 代码示例：
```js
const entry = await okxService.marketBuy(task.symbol, quantity);
const filled = await okxService.getOrder(task.symbol, entry.orderId);
await okxService.placeAlgoTpSl({ instId: task.symbol, side: 'sell', sz: filled.filledQty, slTriggerPx: stopLossPrice });
```
- 验证：故意模拟条件单失败，应进入高优先级告警而不是静默通过。

### 16. 订单状态不可靠

- 问题描述：本地状态与交易所有 1 个 cron 周期偏差。
- 根因：`taskRunner.js` 每分钟才同步；下单后一律写 `pending`。
- 方案：下单后立即轮询 `getOrder()` 短超时确认；新增 `exchange_state/filled_qty/avg_fill_price/last_synced_at` 字段。
- 代码示例：
```js
for (let i = 0; i < 5; i++) {
  const order = await okxService.getOrder(symbol, orderId);
  if (['filled', 'canceled', 'expired'].includes(order.status)) return order;
  await sleep(1500);
}
```
- 验证：模拟 `live -> partially_filled -> filled`，本地最终必须同步到成交态。

## Phase 2（3 Days Security）

### 11. AES 密钥硬编码

- 问题描述：拿到源码即可解密数据库内 API Key。
- 根因：`apikeys.js` 与 `taskRunner.js` 都写死 `'quant-secret-key'`。
- 方案：改为强制 `process.env.ENCRYPTION_KEY`；未配置直接拒绝启动；补一个密钥轮换脚本。
- 代码示例：
```js
const key = process.env.ENCRYPTION_KEY;
if (!key || key.length < 32) throw new Error('ENCRYPTION_KEY is required');
```
- 验证：未配置时服务启动失败；配置后旧数据可经迁移脚本重加密。

### 12. CORS 完全开放

- 问题描述：任意网站都可从浏览器调用交易 API。
- 根因：实际入口 `index.js` 使用 `app.use(cors())`。
- 方案：按 `CORS_ORIGINS` 白名单限制域名；生产禁止 `*`。
- 代码示例：
```js
app.use(cors({ origin: (origin, cb) => allowedOrigins.includes(origin) ? cb(null, true) : cb(new Error('CORS blocked')) }));
```
- 验证：白名单域名可访问，其他域名失败。

### 13. 无认证/鉴权

- 问题描述：知道接口地址即可实盘操作。
- 根因：`index.js` 路由挂载前没有认证中间件；`tasks.js`、`orders.js`、`apikeys.js` 全部裸露。
- 方案：最少实现 JWT；高风险操作再做 RBAC。
- 代码示例：
```js
function authRequired(req, res, next) { /* verify JWT */ }
app.use('/api/tasks', authRequired, tasksRouter);
```
- 验证：无 Token 调用返回 401。

### 17. sync-indicator 单点故障

- 问题描述：指标服务挂掉后，系统整体降为不可交易。
- 根因：`taskRunner.js` 获取指标失败即抛错；只能累计失败；没有 degrade 模式。
- 方案：加熔断器、本地缓存、degraded 模式；降级时只允许平仓，不允许开仓。
- 代码示例：
```js
try { return await indicatorService.getIndicators(...); }
catch { const cached = getCachedIndicators(...); if (cached) return { mode: 'degraded', data: cached }; throw error; }
```
- 验证：断开 sync-indicator 后，不再开新仓，但已有持仓仍允许风险平仓。

## Phase 3（1 Week Core Features）

### 6. 无回测

- 问题描述：无法用历史数据验证策略。
- 根因：`tasks.js` 没有回测端点；`taskRunner.js` 只支持实时信号评估。
- 方案：新增 `BacktestService`，复用 `evaluateStrategy()`，回放历史 K 线并输出 `win_rate/profit_factor/max_drawdown/sharpe`。
- 代码示例：
```js
const signal = evaluateStrategy(task, slice, currentPrice);
if (signal.triggered) engine.openPosition(...);
```
- 验证：同一历史区间回测两次，结果必须一致。

### 7. 无手动平仓/手动下单能力

- 问题描述：风险事件中不能通过系统直接干预。
- 根因：`orders.js` 只有 CRUD；`taskRunner.js` 平仓只能由 TP/SL 驱动。
- 方案：新增 `POST /api/orders/manual` 和 `POST /api/orders/:id/close`；管理员权限；写审计日志。
- 代码示例：
```js
const result = await okx.marketSell(order.symbol, order.quantity);
db.prepare(`UPDATE orders SET status='closing', close_reason='manual' WHERE id=?`).run(order.id);
```
- 验证：手动平仓后交易所收到卖单，本地状态更新为 `closing/closed`。

### 9. 无持仓概览

- 问题描述：用户看不到当前持仓、成本和浮盈亏。
- 根因：`orders.js` 只给订单列表；`db.js` 没有 `positions` 表。
- 方案：新增 `positions` 表或实时聚合 OKX + 本地成交；提供 `GET /api/positions/overview`。
- 代码示例：
```js
router.get('/overview', authRequired, async (req, res) => res.json({ success: true, data: await buildPositionOverview() }));
```
- 验证：返回 `symbol/qty/avg_cost/market_value/unrealized_pnl`，并与交易所余额基本一致。

### 10. 无 PnL 计算

- 问题描述：没有已实现/未实现盈亏，无法评价策略。
- 根因：订单表无盈亏字段；`taskRunner.js` 平仓后不记录 `close_price/realized_pnl`。
- 方案：新增 `fee/avg_entry_price/avg_exit_price/realized_pnl`；实现 `PnLService`；提供 `GET /api/pnl/summary`。
- 代码示例：
```js
const realized = (exitPrice - entryPrice) * qty - fee;
```
- 验证：买入 100、卖出 110、数量 2、手续费 1，应得 `realized_pnl = 19`。

## 三、统一改造建议

### 数据库迁移

- `system_config`: `max_global_exposure_usdt`, `max_daily_loss_usdt`, `emergency_stop`
- `orders`: `entry_price`, `close_price`, `filled_qty`, `avg_fill_price`, `algo_order_id`, `realized_pnl`, `closed_at`, `last_synced_at`
- `positions`: `symbol`, `quantity`, `avg_cost`, `market_price`, `unrealized_pnl`
- `audit_logs`: `actor_id`, `action`, `payload`, `created_at`

### 下单统一链路

1. 检查 `emergency_stop`
2. 检查日亏损熔断
3. 检查单任务仓位上限
4. 检查全局仓位上限
5. 检查真实余额
6. 检查真实持仓
7. 下主单
8. 确认成交
9. 提交交易所端 TP/SL
10. 记录订单、仓位、PnL、审计日志

## 四、最终验收清单

- [ ] 单任务仓位上限生效
- [ ] 全局仓位上限生效
- [ ] 每日亏损熔断生效
- [ ] 下单前余额检查生效
- [ ] 重复持仓检测生效
- [ ] 存在一键紧急停止与批量撤单
- [ ] TP/SL 已托管到 OKX
- [ ] 市价主单与保护单已拆分
- [ ] 订单状态可即时同步
- [ ] `ENCRYPTION_KEY` 外部化
- [ ] CORS 仅允许白名单域名
- [ ] 所有高风险 API 默认需要认证
- [ ] sync-indicator 故障时系统进入降级模式
- [ ] 支持回测
- [ ] 支持手动下单/手动平仓
- [ ] 支持持仓概览
- [ ] 支持已实现/未实现 PnL

## 五、结论

若只能先做最小闭环，必须优先完成：
1. 交易所端 TP/SL
2. 单任务 + 全局仓位限制
3. 每日亏损熔断
4. 余额与持仓校验
5. 认证 + CORS + 密钥外部化

在当前代码状态下，最大风险不是策略收益，而是系统可能在没有任何硬保护的情况下持续实盘下单。
