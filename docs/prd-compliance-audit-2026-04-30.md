# PRD 合规审计报告

**日期：** 2026-04-30
**依据：** `docs/实盘mvp-prd.md`
**目标：** 验证系统是否满足 OKX 现货无人值守真实资金交易 MVP 要求
**更新状态：** 本报告已根据 2026-04-30 修复后的代码重新校准。

---

## 总览

| 类别 | PASS | PARTIAL | FAIL |
|------|------|---------|------|
| 2.1 实盘启动准入 | 6 | 0 | 0 |
| 2.2 订单幂等与交易所规则 | 5 | 0 | 0 |
| 2.3 成交、止损与保护性平仓 | 8 | 1 | 0 |
| 2.4 对账与状态恢复 | 10 | 0 | 0 |
| 2.5 风控 | 23 | 1 | 0 |
| 2.6 安全与权限 | 8 | 0 | 0 |
| 2.7 监控与告警 | 12 | 0 | 0 |
| **合计** | **72** | **2** | **0** |

---

## 2.1 实盘启动准入

| # | 需求 | 状态 | 证据 |
|---|------|------|------|
| 2.1.1 | 生产启动强制要求环境变量 | **PASS** | `backend/src/services/startup.js` 强制 ENCRYPTION_KEY、JWT_SECRET、LOGIN_PASSWORD、CORS_ORIGINS、INDICATOR_API_URL |
| 2.1.2 | 启动时检查至少一个活跃 OKX API Key | **PASS** | `startup.js` 查询 `api_keys WHERE is_active=1` |
| 2.1.3 | .env.example 与代码一致 | **PASS** | 强制变量均在 `.env.example` 中列出 |
| 2.1.4 | 生产环境禁止默认密码/密钥 | **PASS** | `startup.js` 拦截 `admin` 密码以及 ENCRYPTION_KEY/JWT_SECRET 示例默认值 |
| 2.1.5 | 启动实盘任务需弹窗确认交易对、方向、金额、风控 | **PASS** | `frontend/src/pages/TaskList.jsx` 启动确认弹窗展示交易对、方向、金额、任务风控、全局风控和 live_confirmed |
| 2.1.6 | live_confirmed 字段；未确认任务只能草稿 | **PASS** | DB `live_confirmed DEFAULT 0`，`routes/tasks.js` 和 `taskRunner.js` 双重启动校验 |

---

## 2.2 订单幂等与交易所规则校验

| # | 需求 | 状态 | 证据 |
|---|------|------|------|
| 2.2.1 | 稳定 client_order_id 格式 | **PASS** | `taskRunner.js` 使用 `taskId-symbol-side-barTime-signalHash` 并写入 UNIQUE 字段 |
| 2.2.2 | 同信号不重复下单 | **PASS** | 下单前按 `client_order_id` 查询本地订单并保留 5 分钟防抖 |
| 2.2.3 | 下单前获取并缓存 OKX 交易对规则 | **PASS** | `okx.js` `getInstrument()` 缓存 tickSz/lotSz/minSz/minNotional |
| 2.2.4 | 价格/数量按 OKX 规范化后提交 | **PASS** | `taskRunner.js` 下单前调用 `normalizeSize()` 和 `normalizePrice()` |
| 2.2.5 | 网络超时先查 client_order_id 再重试 | **PASS** | `okx.js` 对 `/api/v5/trade/order` 的可重试错误先按 `clOrdId` 查询交易所订单，存在则直接恢复结果 |

---

## 2.3 成交、止损与保护性平仓

| # | 需求 | 状态 | 证据 |
|---|------|------|------|
| 2.3.1 | 支持全部 14 种订单状态 | **PARTIAL** | 主流程覆盖 pending、partially_filled、filled、protecting、protected、closing、closed、canceling、canceled、orphaned；created/submitted/failed 已纳入接口和对账可识别状态，但自动主单路径仍主要在交易所提交后落库 |
| 2.3.2 | 限价单部分成交后仅保护已成交数量 | **PASS** | `checkPendingOrders()` 检测 `partially_filled` 后按 `filled_qty` 调用 `ensureExchangeProtection()` |
| 2.3.3 | 主单成交后提交交易所端止损单 | **PASS** | `ensureExchangeProtection()` 调用 OKX `placeAlgoTpSl()` |
| 2.3.4 | 止损失败自动重试 3 次指数退避 | **PASS** | 止损保护重试 3 次，退避为 1s/2s/4s |
| 2.3.5 | 重试耗尽后保护性市价平仓 | **PASS** | 保护失败后自动提交反向市价单并等待成交 |
| 2.3.6 | 平仓成功标记 closed + protection_failed_flattened | **PASS** | 保护性平仓成功写 `status='closed'` 与 `close_reason='protection_failed_flattened'` |
| 2.3.7 | 平仓失败标记 orphaned + 最高级别告警 | **PASS** | 平仓失败写 `orphaned` 并发送 `critical` 告警 |
| 2.3.8 | 本地动态止盈不能替代交易所端止损 | **PASS** | 动态止盈仍为本地增强；主单成交后的最低保护为交易所端止损 |
| 2.3.9 | 自动平仓记录全部 6 个字段 | **PASS** | 自动/保护性/手动平仓写入 close_price、realized_pnl、fee、closed_at、close_exchange_order_id、close_reason |

---

## 2.4 对账与状态恢复

| # | 需求 | 状态 | 证据 |
|---|------|------|------|
| 2.4.1 | 对账循环每 10-30 秒执行 | **PASS** | `taskRunner.js` 使用 30000ms 对账定时器 |
| 2.4.2 | 同步 OKX 未完成订单 | **PASS** | 对账按 `client_order_id` 或 `exchange_order_id` 查询交易所订单 |
| 2.4.3 | 同步最近成交订单 | **PASS** | 对账修正 filled/partially_filled 状态、成交数量、均价和手续费 |
| 2.4.4 | 同步 USDT 和基础币余额 | **PASS** | `syncBalancesToPositions()` 在对账中读取 OKX account balance |
| 2.4.5 | 同步本地 positions/realized_pnl | **PASS** | 余额快照 upsert 到 `positions`；平仓路径写 `realized_pnl` |
| 2.4.6 | 重启后 running 任务继续调度 | **PASS** | 启动后 scheduler 查询 `status='running'` 任务继续执行 |
| 2.4.7 | 重启后未完成订单进入对账 | **PASS** | 对账覆盖 created、submitted、pending、protecting、partially_filled、orphaned |
| 2.4.8 | 未确认状态不假定成功/失败 | **PASS** | 对账异常不直接改成功/失败，继续下一轮恢复 |
| 2.4.9 | 交易所状态为真相源 | **PASS** | 订单和余额均由 OKX 查询结果修正本地缓存 |
| 2.4.10 | 对账连续失败 3 次进入 degraded | **PASS** | `reconcile_failures >= 3` 进入 degraded；scheduler 仍继续调用订单检查与保护管理 |

---

## 2.5 风控

| # | 需求 | 状态 | 证据 |
|---|------|------|------|
| 2.5.1 | 独立 RiskEngine 模块 | **PASS** | `backend/src/services/riskEngine.js` |
| 2.5.2 | 所有自动下单经过风控 | **PASS** | `taskRunner.js` 下单前调用 `checkBeforeOrder()` |
| 2.5.3 | 所有手动下单经过风控 | **PASS** | `routes/orders.js` 手动创建活跃订单调用 `checkBeforeOrder()`；手动平仓调用 `checkManualClose()` 并写审计 |
| 2.5.4 | 全局最大敞口 USDT | **PASS** | `riskEngine.js` 计算全局敞口 |
| 2.5.5 | 每日最大已实现亏损 USDT | **PASS** | `riskEngine.js` 日亏损熔断并暂停 running 任务 |
| 2.5.6 | 最大运行任务数 | **PASS** | `routes/tasks.js` 启动前检查 |
| 2.5.7 | 单日最大交易次数（全局） | **PASS** | `riskEngine.js` 使用 `task_daily_stats` 汇总 |
| 2.5.8 | 单交易对最大敞口 | **PASS** | `riskEngine.js` `getSymbolExposure()` |
| 2.5.9 | 紧急停止开关 | **PASS** | `riskEngine.js` 下单前检查 `emergency_stop` |
| 2.5.10 | 行情服务异常禁止新开仓 | **PASS** | 指标熔断器进入 degraded 后禁止新开仓 |
| 2.5.11 | OKX API 错误率超阈值禁止新开仓 | **PASS** | `systemState.js` 记录 `okx_failures`，连续 3 次失败进入 degraded |
| 2.5.12 | 单笔最大下单金额 | **PASS** | `risk_config.max_single_order_usdt` |
| 2.5.13 | 单任务最大敞口 | **PASS** | `risk_config.max_task_position_usdt` |
| 2.5.14 | 单任务每日最大交易次数 | **PASS** | `task.max_daily_trades` |
| 2.5.15 | 同交易对冷却时间 | **PASS** | `symbol_cooldowns` |
| 2.5.16 | 最大挂单等待时间 | **PASS** | `expire_at` 到期撤单 |
| 2.5.17 | 最大允许滑点 | **PARTIAL** | 市价单下单前检查滑点；限价单天然由委托价约束，默认 100bps 仍建议按实盘策略收紧 |
| 2.5.18 | 同币种余额时禁止开仓（MVP 默认） | **PASS** | 默认 `allow_existing_position !== true` 时检查基础币余额 |
| 2.5.19 | 急停：所有 running 任务改为 paused_risk | **PASS** | `routes/risk.js` |
| 2.5.20 | 急停：设置 emergency_stop=1 | **PASS** | `routes/risk.js` |
| 2.5.21 | 急停：撤销 OKX 所有挂单 | **PASS** | `OKXService.cancelAllOrders()` |
| 2.5.22 | 急停：不自动平掉已成交仓位 | **PASS** | 急停只暂停任务并撤挂单 |
| 2.5.23 | 急停：写审计日志 | **PASS** | `logAudit('emergency_stop')` |
| 2.5.24 | 急停：发送最高级别告警 | **PASS** | `createAlert('critical')` |

---

## 2.6 安全与权限

| # | 需求 | 状态 | 证据 |
|---|------|------|------|
| 2.6.1 | 除 /api/health 和登录外全部鉴权 | **PASS** | `index.js` 对业务路由统一挂载 `authRequired` |
| 2.6.2 | Telegram 配置接口鉴权 | **PASS** | 通知路由在鉴权之后挂载 |
| 2.6.3 | 登录接口限速 | **PASS** | 登录限速 10 次/15 分钟 |
| 2.6.4 | 写操作接口限速 | **PASS** | 写接口限速 60 次/分钟 |
| 2.6.5 | API Key 不通过 HTTP 返回明文或密文 | **PASS** | `apikeys.js` 仅返回 hint 和元数据 |
| 2.6.6 | API Key 列表仅返回指定字段 | **PASS** | id、exchange、remark、simulated、is_active、api_key_hint、created_at、updated_at |
| 2.6.7 | Telegram Bot Token 仅从环境变量读取 | **PASS** | `telegram.js` 使用 `TELEGRAM_BOT_TOKEN` |
| 2.6.8 | 所有关键操作写审计日志 | **PASS** | 登录失败、任务、风控、API Key、急停、平仓等路径已覆盖 |

---

## 2.7 监控与告警

| # | 需求 | 状态 | 证据 |
|---|------|------|------|
| 2.7.1 | 健康状态包含 scheduler 最近运行时间 | **PASS** | `/api/system/ready` 返回 `last_scheduler_at` |
| 2.7.2 | 健康状态包含 indicator 最近成功时间 | **PASS** | `indicator.js` 成功请求写 `last_indicator_success_at` |
| 2.7.3 | 健康状态包含 OKX 最近成功时间 | **PASS** | `okx.js` 成功请求写 `last_okx_success_at` |
| 2.7.4 | 健康状态包含 reconciliation 最近成功时间 | **PASS** | `/api/system/ready` 返回 `last_reconcile_at` |
| 2.7.5 | 健康状态包含 open orphaned 订单数 | **PASS** | `/api/system/ready` 返回 orphaned 计数 |
| 2.7.6 | 健康状态包含 degraded/emergency 状态 | **PASS** | ready 返回 degraded/emergency 字段 |
| 2.7.7 | 告警级别：info/warning/critical | **PASS** | `alerts.js` |
| 2.7.8 | critical 告警必须发 Telegram | **PASS** | `alerts.js` critical 自动调用 Telegram |
| 2.7.9 | critical 发送失败重试 | **PASS** | critical 告警发送 3 次指数退避 |
| 2.7.10 | 发送失败写入本地告警表 | **PASS** | `alerts.delivery_status='failed'` |
| 2.7.11 | /api/health = 进程存活 | **PASS** | `/api/health` 只返回进程存活 |
| 2.7.12 | /api/ready = 校验 DB/指标/OKX/调度器 | **PASS** | `/api/system/ready` 检查 DB、indicator、OKX、scheduler、reconciliation |

---

## 已修复问题

1. **下单超时盲目重试**：OKX 下单 POST 可重试错误现在先按 `client_order_id` 查询交易所订单，避免重复补单。
2. **手动操作绕过风控**：手动创建活跃订单和手动平仓已接入 RiskEngine，并写审计日志。
3. **OKX API 无熔断**：新增 OKX 成功/失败状态记录，连续失败 3 次进入 degraded，禁止新开仓。
4. **ready 不检查 OKX**：`/api/system/ready` 新增 OKX 连接检查和最近成功时间。
5. **对账遗漏余额/仓位/部分成交/orphaned**：对账同步余额到 positions，覆盖 partial/orphaned，并为 partial filled 数量建立交易所保护。
6. **自动平仓记录不完整**：自动、手动和保护性平仓均记录交易所平仓单号、手续费、价格、PnL 和关闭时间。
7. **默认密钥检查不全**：生产环境拒绝 `.env.example` 中的 ENCRYPTION_KEY/JWT_SECRET 示例值。
8. **止损重试线性退避**：已改为 1s/2s/4s 指数退避。

---

## 剩余关注点

1. **订单状态生命周期仍可进一步严格化**：created/submitted/failed 已可被接口与对账识别，但自动下单主流程仍是在交易所返回后落库；若要满足更强审计语义，建议在提交交易所前先落本地 `created`，提交后改 `submitted`，异常落 `failed`。
2. **滑点默认值建议收紧**：MVP 已检查市价单滑点，限价单由委托价限制；真实资金前建议按交易对流动性把默认 100bps 调低，并在任务模板中给出推荐值。

---

## 验证

- 后端语法检查：`node --check` 通过。
- 后端测试：`npm test -- --runInBand` 通过，9 个 suites / 170 个 tests。

## 结论

**当前状态：阻断上线问题已清零，代码层面已接近 OKX 现货无人值守真实资金交易 MVP。**

进入真实资金前仍建议按 PRD 执行两步人工验收：先在 OKX 模拟盘连续运行 24 小时，再用真实资金小额完成至少 3 笔完整开仓、保护、平仓、PnL、告警和审计闭环。
