# 投资者审计 47 项未修复问题实施计划

## Context

投资者审计报告 (`docs/investor-audit-report.md`) 列出 47 项未修复问题，涵盖安全漏洞、资金安全、交易管理、策略能力、数据可视化和 UI/UX。修复方案详见 `docs/investor-audit-fix-plan.md`。本计划将 47 项分为 6 个阶段，按依赖关系和风险排序，每阶段完成后系统保持可运行状态。

---

## Phase 1: 安全加固 — 速率限制 + Telegram Token (3.1.2, 3.1.3)

不触碰交易引擎，零风险部署。

### 1.1 速率限制 (3.1.2)
- `npm install express-rate-limit` (backend)
- **CREATE** `backend/src/middleware/rateLimit.js` — 三个 limiter:
  - `loginLimiter`: 15min 窗口, 最多 10 次 (防暴力破解)
  - `writeLimiter`: 1min 窗口, 最多 30 次 (交易指令)
  - `publicLimiter`: 1min 窗口, 最多 120 次 (GET 接口)
- **MODIFY** `backend/src/index.js` — 挂载 limiter: `loginLimiter` 到 `/api/login`，`publicLimiter` 全局，`writeLimiter` 到写操作
- **MODIFY** `frontend/src/services/api.js` — 429 响应显示友好提示

### 1.2 Telegram Token 脱敏 (3.1.3)
- **MODIFY** `backend/src/services/telegram.js` — 只从 `process.env.TELEGRAM_BOT_TOKEN` 读取，不再写入数据库
- **MODIFY** `backend/src/routes/notification.js` — GET 不返回 token，POST 不接受 token 字段
- **MODIFY** `frontend/src/pages/NotificationConfig.jsx` — 移除 token 输入框，显示环境变量说明
- **MODIFY** `backend/src/models/db.js` — 清除历史明文 token: `UPDATE notification_config SET telegram_bot_token = NULL`

**验证**: 连续调用 `/api/login` 11 次，第 11 次返回 429。确认 notification config 不返回 token。

---

## Phase 2: 核心交易引擎修复 — 止损方向 + 动态止盈 + 限价单超时 (3.2.1, 3.2.2, 1.3.2, 3.3.1)

最关键的正确性修复，集中在 `taskRunner.js`。

### 2.1 卖出方向止损逻辑 (3.2.2)
- **MODIFY** `backend/src/services/taskRunner.js` `checkPendingOrders()` 填充订单循环:
  - 买入: `currentPrice <= initial_stop_loss` 触发止损
  - 卖出: `currentPrice >= initial_stop_loss` 触发止损
  - 跟踪极值: 买入追踪最高价，卖出追踪最低价
- **MODIFY** `calculateTPSLPrices()` — 卖出方向止损在入场价上方

### 2.2 动态止盈修复 (3.2.1)
- **MODIFY** `backend/src/services/taskRunner.js` — 提取 `calculateTrailingStop(order, currentPrice, atrValue)` 纯函数
  - `'price_anchor'` 模式: 只向有利方向移动
  - `'atr_reval'` 模式: 基于当前 ATR 重算，但不回吐已锁定利润
- **MODIFY** `backend/src/models/db.js` — orders 表新增 `trail_mode TEXT DEFAULT 'price_anchor'`, `extreme_price REAL`

### 2.3 限价单超时管理 (1.3.2, 3.3.1)
- **MODIFY** `backend/src/models/db.js`:
  - orders 表: `expire_at TEXT`, `timeout_action TEXT DEFAULT 'cancel'`, `cancel_reason TEXT`
  - tasks 表: `limit_order_timeout INTEGER DEFAULT 30` (分钟)
- **MODIFY** `backend/src/services/taskRunner.js`:
  - `executeTask()`: 限价单落库时写入 `expire_at`
  - `checkPendingOrders()`: 每轮先扫描超时挂单 → 交易所撤单 → 更新状态为 `expired`
- **MODIFY** `frontend/src/pages/TaskForm.jsx` — 限价单超时配置字段
- **MODIFY** `frontend/src/pages/TaskDetail.jsx` — pending 订单显示剩余有效期

**验证**: 创建限价单任务，设超时 1 分钟，确认到期后自动撤单。测试买卖双方止损。

---

## Phase 3: 任务清理、持仓同步、风控增强 (2.1.4/3.3.2, 1.3.3, 1.1.1, 1.1.2, 3.2.3, 3.3.3)

### 3.1 事务性任务删除 (2.1.4, 3.3.2)
- **MODIFY** `backend/src/routes/tasks.js` `DELETE /:id`:
  1. SQLite 事务开始
  2. 查询 pending 订单，逐个调用 `okxService.cancelOrder()`
  3. 撤单失败 → 回滚，返回错误
  4. 全部成功 → 删除 task_logs, orders, task → 写 audit_logs → 提交
- **MODIFY** `frontend/src/pages/TaskList.jsx` — 更新删除确认文案

### 3.2 持仓概览 (1.3.3)
- **CREATE** `backend/src/services/positionSync.js` — 从 OKX 拉取余额，同步到 `positions` 表
- **MODIFY** `backend/src/models/db.js` — positions 表新增 `task_id TEXT`, `asset TEXT`
- **MODIFY** `backend/src/routes/orders.js` — `GET /positions/overview` 合并交易所持仓 + 本地归因
- **MODIFY** `backend/src/services/taskRunner.js` — cron 中调用 `syncPositions()`

### 3.3 单日最大交易次数 (1.1.1)
- **MODIFY** `backend/src/models/db.js`:
  - tasks 表: `max_daily_trades INTEGER DEFAULT 0`
  - 新建 `task_daily_stats` 表 (task_id, trade_date, trade_count)
- **MODIFY** `backend/src/services/taskRunner.js` — `riskCheck()` 中检查日交易次数，下单后递增
- **MODIFY** `frontend/src/pages/TaskForm.jsx` — 最大日交易次数字段

### 3.4 最大运行任务数 (1.1.2)
- **MODIFY** `backend/src/models/db.js` — system_config 增加 `max_running_tasks INTEGER DEFAULT 0`
- **MODIFY** `backend/src/routes/tasks.js` — `POST /:id/start` 检查运行数上限
- **MODIFY** `frontend/src/pages/TaskList.jsx` — 风控卡片显示 "运行中: X/max"

### 3.5 交易对冷却 (3.2.3)
- **MODIFY** `backend/src/models/db.js` — 新建 `symbol_cooldowns` 表，tasks 增加 `cooldown_minutes INTEGER DEFAULT 5`
- **MODIFY** `backend/src/services/taskRunner.js` — `riskCheck()` 检查全局 symbol+side 冷却

### 3.6 并发锁 (3.3.3)
- **CREATE** `backend/src/services/lockService.js` — 内存锁 + `trade_locks` DB 表双重保护
- **MODIFY** `backend/src/services/taskRunner.js` — cron 循环中按 symbol+side 加锁执行

**验证**: 删除含挂单任务 → 确认交易所撤单后才删除。启动任务到上限 → 新启动被拒绝。

---

## Phase 4: 基础设施 — 迁移系统、价格精度、API Key、进程守护、调度恢复、重试 (3.3.4, 3.3.5, 3.1.4, 3.4.1, 3.4.2, 3.4.5)

### 4.1 数据库迁移系统 (3.3.4)
- **CREATE** `backend/src/models/migrate.js` — `schema_migrations` 表 + `runMigrations(db)`
- **CREATE** `backend/src/models/migrations/` — 编号迁移脚本 (001_initial, 002~008 各类 ALTER TABLE)
- **MODIFY** `backend/src/models/db.js` — 简化 `initDatabase()`，移除内联 ALTER TABLE try/catch
- **MODIFY** `backend/src/index.js` — 启动时先执行迁移

### 4.2 价格精度 (3.3.5)
- **MODIFY** `backend/src/services/okx.js` — 新增 `normalizePrice(symbol, price)`, `normalizeSize(symbol, size)`，基于 `tickSz`/`lotSz` 量化，缓存 `getInstrument()` 结果
- **MODIFY** `backend/src/services/taskRunner.js` — `calculateTPSLPrices()` 和 `executeTask()` 中调用规范化函数

### 4.3 API Key 脱敏 (3.1.4)
- **MODIFY** `backend/src/models/db.js` — api_keys 增加 `api_key_hint TEXT`
- **MODIFY** `backend/src/routes/apikeys.js` — GET 只返回 `has_api_key`, `masked_api_key`, hint，不返回密文
- **MODIFY** `frontend/src/pages/ApiKeyConfig.jsx` — 显示 masked key 和状态徽标

### 4.4 进程守护 (3.4.1)
- **CREATE** `backend/ecosystem.config.js` — PM2 配置
- **MODIFY** `backend/src/index.js` — `unhandledRejection`, `uncaughtException`, `SIGTERM` 优雅关闭

### 4.5 调度器持久化 (3.4.2)
- **MODIFY** `backend/src/services/taskRunner.js` — 新增 `recoverRunningTasks()`，启动时扫描 `status='running'` 的任务
- **MODIFY** `backend/src/index.js` — 启动时先恢复再开始 cron

### 4.6 OKX API 重试 (3.4.5)
- **MODIFY** `backend/src/services/okx.js` — `_request()` 增加重试: 最多 3 次，指数退避 1s/2s/4s，仅对网络错误/429/5xx 重试
- **MODIFY** `backend/src/services/taskRunner.js` — 区分可重试/不可重试错误

**验证**: 杀掉后端进程 → 重启 → 确认 running 任务恢复。模拟网络错误确认重试。

---

## Phase 5: 功能特性 — Dashboard、K线图、绩效报告、分页、多时间框架、卖出策略、改单 (1.4.1, 1.4.2, 1.4.3, 2.1.7, 2.3.4, 1.2.1, 1.2.4, 1.3.1)

最大阶段，交付主要用户功能。

### 5.1 Dashboard (1.4.1)
- **CREATE** `frontend/src/pages/Dashboard.jsx` — 账户摘要、持仓、运行任务、风控状态、快捷操作
- **CREATE** `backend/src/routes/dashboard.js` — `GET /api/dashboard/summary` 聚合接口
- **MODIFY** `frontend/src/App.jsx` — Dashboard 为首页，调整路由和导航

### 5.2 K线图 (1.4.2)
- `npm install lightweight-charts` (frontend)
- **CREATE** `frontend/src/components/KlineChart.jsx` — 基于 lightweight-charts，叠加 EMA、入场点、止损线
- **MODIFY** `frontend/src/pages/TaskDetail.jsx` — 添加 K 线图卡片
- **MODIFY** `backend/src/routes/indicators.js` — klines 分页参数、批量指标接口

### 5.3 绩效报告 (1.4.3)
- **CREATE** `backend/src/routes/reports.js` — `GET /api/reports/performance`，计算胜率、盈亏比、最大回撤、夏普比率
- **MODIFY** `frontend/src/pages/TaskDetail.jsx` — 绩效卡片
- **MODIFY** `frontend/src/services/api.js` — `reportApi`

### 5.4 分页/筛选 (2.1.7, 2.3.4)
- **MODIFY** `backend/src/routes/tasks.js` — `page`, `pageSize`, `status`, `symbol`, `keyword` 参数，添加 DB 索引
- **MODIFY** `backend/src/routes/orders.js` — 分页 + 状态筛选，添加索引
- **MODIFY** `frontend/src/pages/TaskList.jsx` — 分页控件 + 筛选栏
- **MODIFY** `frontend/src/pages/TaskDetail.jsx` — 订单和日志分页

### 5.5 多时间框架 (1.2.1)
- **MODIFY** `backend/src/services/indicator.js` — 支持多 interval 批量拉取
- **MODIFY** `backend/src/services/taskRunner.js` — `evaluateStrategy()` 前按 timeframe 分组取数，按 `condition.timeframe` 路由
- **MODIFY** `frontend/src/pages/TaskForm.jsx` — 每个条件增加可选 Timeframe 下拉

### 5.6 卖出信号独立配置 (1.2.4)
- **MODIFY** `backend/src/models/db.js` — tasks 增加 `exit_strategy_config TEXT`
- **MODIFY** `backend/src/services/taskRunner.js` — `checkPendingOrders()` 中增加独立卖出策略判断
- **MODIFY** `frontend/src/pages/TaskForm.jsx` — "开仓信号" / "平仓信号" 两个配置区
- **MODIFY** `backend/src/routes/tasks.js` — 接受 `exit_strategy_config`

### 5.7 订单修改 (1.3.1)
- **MODIFY** `backend/src/services/okx.js` — `amendOrder(symbol, orderId, newPrice, newQty)`
- **MODIFY** `backend/src/routes/orders.js` — `POST /:id/amend`
- **MODIFY** `frontend/src/pages/TaskDetail.jsx` — pending 订单改单弹窗

---

## Phase 6: UI/UX 打磨 — Toast、确认弹窗、加载态、策略展示、面包屑、导出等 P2 项 (2.1.1, 2.1.2, 2.1.3, 2.1.5, 2.1.6, 2.3.1~2.3.6, 1.4.4, 1.4.5, 3.1.1, 3.4.3, 3.4.4, 1.2.2, 1.2.3, 1.2.5, 1.2.6)

### 6.1 Toast 通知系统 (2.1.2)
- **CREATE** `frontend/src/hooks/useToast.js`, `frontend/src/components/ToastProvider.jsx`
- **MODIFY** `frontend/src/App.jsx` — 包裹 ToastProvider
- 替换各页面 alert/inline error 为 toast

### 6.2 useAsyncAction Hook (2.1.3)
- **CREATE** `frontend/src/hooks/useAsyncAction.js` — 统一 loading + 防重复 + 错误 toast

### 6.3 确认弹窗组件 (2.1.1)
- **CREATE** `frontend/src/components/ConfirmDialog.jsx`
- 替换 TaskList/TaskDetail 中的内联弹窗

### 6.4 策略可读化 (2.1.5)
- **CREATE** `frontend/src/utils/strategyFormatters.js`, `frontend/src/components/StrategySummary.jsx`

### 6.5 面包屑 + 404 + 创建入口 (2.3.1~2.3.3)
- **CREATE** `frontend/src/components/Breadcrumbs.jsx`
- **MODIFY** `frontend/src/App.jsx` — 面包屑、改进 404 页面

### 6.6 交易对搜索 (1.4.4)
- **MODIFY** `backend/src/routes/indicators.js` — 支持 `?q=` 搜索 + 缓存
- **MODIFY** `frontend/src/pages/TaskForm.jsx` — 可搜索下拉 + 最近使用

### 6.7 数据导出 (1.4.5)
- **CREATE** `backend/src/services/exportService.js`
- **MODIFY** orders/tasks 路由 — CSV 导出端点
- 前端添加导出按钮

### 6.8 其余 P2 项
- **3.1.1 SQL 注入**: 所有动态 SQL 列名加白名单
- **2.3.5 模拟模式测试**: `testConnection()` 多接口验证
- **2.3.6 通知禁用态**: 增强遮罩和状态提示
- **3.4.3 日志轮转**: `maintenanceService.js` 定期归档
- **3.4.4 通知重试**: `telegram.js` 指数退避重试
- **1.2.2 嵌套逻辑**: `StrategyBuilder.jsx` + 递归 `evaluateStrategyNode()`
- **1.2.3 指标交叉**: `EMA_CROSS`/`SMA_CROSS` 指标定义 + 交叉检测
- **1.2.5 DCA**: `entry_mode`, `dca_levels` 字段 + 分批执行逻辑
- **1.2.6 信号强度**: `evaluateStrategy()` 输出 score/confidence，前端分数条

---

## 关键文件清单

| 文件 | 修改阶段 | 说明 |
|------|---------|------|
| `backend/src/services/taskRunner.js` | 2,3,4,5 | 核心引擎，所有 P0 正确性修复 |
| `backend/src/models/db.js` | 2,3,4 | Schema 基础，所有新字段/表 |
| `backend/src/services/okx.js` | 3,4,5 | 交易所接口，持仓/精度/改单/重试 |
| `backend/src/index.js` | 1,4,5 | 路由挂载、速率限制、进程守护 |
| `frontend/src/pages/TaskForm.jsx` | 2,3,5,6 | 策略配置 UI |
| `frontend/src/pages/TaskDetail.jsx` | 2,5,6 | 订单/日志/K线/绩效 |
| `frontend/src/pages/TaskList.jsx` | 3,5 | 分页/筛选/风控展示 |
| `frontend/src/App.jsx` | 5,6 | 路由/Dashboard/面包屑 |

## 执行顺序

| 阶段 | 预计工期 | 依赖 |
|------|---------|------|
| Phase 1 安全加固 | 1-2 天 | 无 |
| Phase 2 核心引擎修复 | 3-5 天 | 无 |
| Phase 3 任务清理/风控 | 3-4 天 | 无 |
| Phase 4 基础设施 | 2-3 天 | Phase 1-3 完成 |
| Phase 5 功能特性 | 7-10 天 | Phase 3 完成 |
| Phase 6 UI 打磨 | 5-7 天 | Phase 5 完成 |

**总计**: 约 21-31 个工作日
