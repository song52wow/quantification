# PRD：OKX 现货无人值守真实资金交易 MVP

## 1. Summary

本 PRD 定义“直接实盘”的无人值守 MVP：基于当前 OKX 现货单账户系统，补齐资金安全、订单一致性、风控、故障恢复、监控告警和验收测试，使系统可在无人盯盘情况下运行真实资金。

MVP 成功标准：

- 系统任何异常情况下默认“不新开仓、不重复下单、不裸仓、不丢状态”。
- 本地订单、交易所订单、账户余额和已成交仓位可持续对账。
- 主单成交后必须成功建立交易所端止损保护；失败则自动保护性平仓并告警。
- 紧急停止默认行为为：暂停全部任务、禁止新开仓、撤销全部挂单；已成交仓位不强制市价平仓。
- 所有实盘关键操作有鉴权、审计、告警和可追溯日志。

## 2. Product Requirements

### 2.1 实盘启动准入

- 后端生产启动时必须校验并强制要求：
  - `NODE_ENV=production`
  - `ENCRYPTION_KEY`
  - `JWT_SECRET`
  - `LOGIN_PASSWORD`
  - `CORS_ORIGINS`
  - `INDICATOR_API_URL`
  - 至少一个已激活 OKX API Key
- `.env.example` 必须与代码读取的变量名一致。
- 默认密码、默认 JWT secret、默认加密 key 在生产环境全部禁止。
- 前端启动真实资金任务时必须弹出二次确认，确认内容包含交易对、方向、单笔金额、任务风控上限、全局风控上限。
- 每个任务必须有“实盘启用确认”字段；未确认的任务只能保存草稿，不能启动。

### 2.2 订单幂等与交易所规则校验

- 每次下单生成稳定 `client_order_id`，格式：`taskId-symbol-side-barTime-signalHash`。
- 同一任务、同一交易对、同一 K 线时间、同一信号 hash 不允许重复下单。
- 下单前必须从 OKX 拉取并缓存交易对规则：
  - tick size
  - lot size
  - min size
  - min notional
- 所有价格、数量、止损价、撤单/改单参数必须按 OKX 规则规范化后提交。
- 网络超时或 OKX 返回未知状态时，系统必须先按 `client_order_id` 查询交易所订单，再决定是否重试。

### 2.3 成交、止损与保护性平仓

- 主单状态支持：`created`、`submitted`、`pending`、`partially_filled`、`filled`、`protecting`、`protected`、`closing`、`closed`、`canceling`、`canceled`、`failed`、`orphaned`。
- 限价单支持部分成交；部分成交后仅对实际成交数量建立保护。
- 主单成交后必须提交交易所端止损单。
- 止损单提交失败时：
  - 自动重试最多 3 次，指数退避。
  - 仍失败则立即按已成交数量执行保护性市价平仓。
  - 平仓成功后订单标记为 `closed`，`close_reason='protection_failed_flattened'`。
  - 平仓失败则订单标记为 `orphaned`，触发最高级别告警。
- 本地动态止盈可以保留，但不能替代交易所端止损。
- 自动平仓完成后必须记录：
  - `close_price`
  - `realized_pnl`
  - `fee`
  - `closed_at`
  - `close_exchange_order_id`
  - `close_reason`

### 2.4 对账与状态恢复

- 新增对账循环，每 10-30 秒执行一次：
  - 同步 OKX 未完成订单。
  - 同步最近成交订单。
  - 同步 USDT 和基础币余额。
  - 修正本地 `orders`、`positions`、`realized_pnl`。
- 后端重启后必须自动恢复：
  - `running` 任务继续调度。
  - `pending/partially_filled/filled/protecting/orphaned` 订单进入对账。
  - 未确认状态不得直接假定成功或失败。
- 本地 SQLite 只作为缓存和审计记录；交易所状态是订单与余额真相源。
- 若对账连续失败 3 次，系统进入 degraded 状态：禁止新开仓，继续尝试撤单、止损和平仓管理。

### 2.5 风控

必须实现独立 `RiskEngine`，所有自动下单、手动下单、重试下单都必须经过统一检查。

系统级风控：

- 全局最大敞口 USDT。
- 每日最大已实现亏损 USDT。
- 最大运行任务数。
- 单日最大交易次数。
- 单交易对最大敞口。
- 紧急停止开关。
- 行情服务异常禁止新开仓。
- OKX API 错误率超过阈值禁止新开仓。

任务级风控：

- 单笔最大下单金额。
- 单任务最大敞口。
- 单任务每日最大交易次数。
- 同交易对冷却时间。
- 最大挂单等待时间。
- 最大允许滑点。
- 是否允许已有同币种余额时继续开仓，MVP 默认不允许。

紧急停止行为：

- 将所有 `running` 任务改为 `paused_risk`。
- 设置 `system_config.emergency_stop=1`。
- 撤销 OKX 所有现货挂单。
- 不自动市价平掉已成交仓位。
- 写入审计日志并发送最高级别告警。

### 2.6 安全与权限

- 所有 API 除 `/api/health` 和登录接口外必须鉴权。
- Telegram 配置接口必须鉴权。
- 登录接口加速率限制。
- 写操作接口加速率限制。
- API Key 不允许通过任何 HTTP 接口返回密文或明文。
- API Key 列表只返回：
  - `id`
  - `exchange`
  - `remark`
  - `simulated`
  - `is_active`
  - `api_key_hint`
  - `created_at`
  - `updated_at`
- Telegram Bot Token 只允许从环境变量读取，不存数据库。
- 所有关键操作写审计日志：
  - 登录失败
  - 创建/启动/暂停/删除任务
  - 修改风控
  - 配置/激活 API Key
  - 手动平仓
  - 紧急停止/恢复
  - 系统自动保护性平仓

### 2.7 监控与告警

- 新增系统健康状态：
  - scheduler 最近运行时间
  - indicator 最近成功时间
  - OKX 最近成功时间
  - reconciliation 最近成功时间
  - open orphaned orders 数量
  - degraded/emergency 状态
- 告警级别：
  - `info`：普通信号、任务执行。
  - `warning`：指标失败、订单重试、挂单超时。
  - `critical`：止损失败、保护性平仓、对账失败、orphaned 订单、紧急停止。
- critical 告警必须至少发送 Telegram；发送失败要重试并写入本地告警表。
- 后端提供 `/api/health` 和 `/api/ready`：
  - `health` 只表示进程存活。
  - `ready` 必须校验数据库、指标服务、OKX 连接、调度器状态。

## 3. Public APIs / Data Interfaces

### 3.1 API Additions

- `GET /api/risk/status`
  - 返回系统风控、紧急停止、degraded、敞口、日 PnL、运行任务数。
- `PUT /api/risk/config`
  - 更新全局最大敞口、日亏损、最大运行任务数、最大日交易次数。
- `POST /api/risk/emergency-stop`
  - 暂停任务、撤挂单、设置急停、告警。
- `POST /api/risk/emergency-resume`
  - 解除急停，但不自动恢复任务。
- `GET /api/system/ready`
  - 返回数据库、OKX、指标、调度器、对账状态。
- `GET /api/orders/reconcile/status`
  - 返回最近对账时间、失败次数、orphaned 订单列表。
- `POST /api/orders/:id/close`
  - 手动平仓，必须真实提交 OKX 反向市价单并确认成交。
- `POST /api/orders/:id/cancel`
  - 撤销未成交或部分成交挂单。
- `POST /api/tasks/:id/start`
  - 增加实盘确认与风控校验失败原因返回。

### 3.2 Data Model Additions

- `orders` 增加：
  - `client_order_id`
  - `exchange_state`
  - `filled_qty`
  - `remaining_qty`
  - `avg_fill_price`
  - `fee`
  - `entry_price`
  - `close_price`
  - `close_exchange_order_id`
  - `realized_pnl`
  - `protected_qty`
  - `protection_order_id`
  - `protection_status`
  - `orphan_reason`
  - `last_reconciled_at`
  - `expire_at`
- `tasks` 增加：
  - `live_confirmed`
  - `max_daily_trades`
  - `limit_order_timeout_minutes`
  - `cooldown_minutes`
  - `max_slippage_bps`
- `system_config` 增加：
  - `max_running_tasks`
  - `max_daily_trades`
  - `degraded_mode`
  - `last_scheduler_at`
  - `last_reconcile_at`
- 新增表：
  - `positions`
  - `audit_logs`
  - `alerts`
  - `task_daily_stats`
  - `symbol_cooldowns`
  - `schema_migrations`

## 4. Acceptance Criteria

- 生产环境缺少 `ENCRYPTION_KEY`、`JWT_SECRET`、`LOGIN_PASSWORD` 或 `CORS_ORIGINS` 时，后端拒绝启动。
- 使用相同信号连续触发 10 次，只会产生 1 个 OKX 订单。
- OKX 下单超时后，系统先查询 `client_order_id`，不会重复补单。
- 主单成交但止损单连续失败时，系统自动保护性平仓并发 critical 告警。
- 限价单超过任务配置的超时时间后自动撤单。
- 系统重启后，未完成订单会被对账任务恢复状态。
- OKX 或指标服务连续失败时，系统进入 degraded，禁止新开仓。
- 紧急停止后，所有 running 任务变为 `paused_risk`，所有挂单被撤销，已成交仓位保持不强平。
- 自动平仓、手动平仓和保护性平仓都正确写入 PnL。
- 所有交易、风控、API Key、急停操作都能在审计日志中追踪。

## 5. Test Plan

### Unit Tests

- 风控规则：全局敞口、单任务敞口、日亏损、日交易次数、冷却时间。
- 价格和数量规范化：tick size、lot size、min size。
- 幂等 ID 生成：同信号稳定，不同 K 线或条件变化不同。
- 止损方向：买入价格下跌触发，卖出价格上涨触发。
- PnL 计算：买入平仓、卖出平仓、手续费、部分成交。

### Integration Tests

- 市价单成交后成功提交交易所端止损。
- 市价单成交后止损失败，触发保护性平仓。
- 限价单 pending 到期自动撤单。
- 部分成交后只保护已成交数量。
- 对账修复本地 pending 到交易所 filled。
- 重启后恢复 running 任务和未完成订单。
- 急停暂停任务并撤销挂单。

### Security Tests

- 未认证访问任务、订单、风控、通知接口返回 401。
- 登录接口超过限制返回 429。
- API Key 查询接口不返回明文或密文。
- 生产默认密码不可用。
- CORS 非白名单来源被拒绝。

### Manual Acceptance

- 在 OKX 模拟盘完成 24 小时无人值守运行，无重复下单、无 orphaned 订单。
- 在真实资金小额配置下执行 3 笔完整交易：开仓、保护、平仓、PnL、告警、审计全部正确。
- 断网、重启、指标服务停止、OKX 5xx 模拟场景下，系统不新开仓且可恢复。

## 6. Assumptions

- MVP 仅支持 OKX 现货、单账户、单后端实例。
- 不纳入合约、杠杆、多账户、多交易所、复杂组合策略。
- 紧急停止默认不市价平掉已成交仓位。
- 交易所端止损是实盘最低保护要求；本地动态止盈只是增强能力。
- SQLite 可继续用于 MVP，但必须引入迁移表和对账机制。
- 前端只做必要实盘确认、状态展示、急停、订单处理，不在 MVP 中强制完成完整绩效报表和 K 线图。
