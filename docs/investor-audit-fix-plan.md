# 投资者审计报告未修复项修复方案

> 依据文件：`docs/investor-audit-report.md`
> 说明：以下方案按原报告中标记为 `⬜ 未修复` 或 `🔶 部分修复` 的问题整理，并结合当前项目现有技术栈与代码结构细化到可实施层面。个别条目在当前仓库中已出现局部实现，本方案按“补齐到投资者可用标准”给出收敛方案。

---

## 一、需求不足

### 1.1 风控体系严重缺失

#### 1.1.1 单日最大交易次数
- 严重程度：🟠 严重
- 修复方案描述：在 `backend/src/models/db.js` 为 `tasks` 表补充 `max_daily_trades`、`daily_trade_count`、`daily_trade_date` 字段，或新增 `task_trade_stats` 表按任务维度统计每日成交次数；在 `backend/src/services/taskRunner.js` 的 `riskCheck()` 前增加 `checkDailyTradeLimit(task)`，在下单成功后原子递增当日计数，跨日自动归零；在 `backend/src/routes/tasks.js` 和 `frontend/src/pages/TaskForm.jsx`、`frontend/src/pages/TaskDetail.jsx` 中补充该风控项的录入和展示，并在 `backend/src/__tests__/integration/taskRunner.execute.test.js` 增加跨日重置与超限拒单测试。
- 预计工作量：中
- 建议优先级：P1

#### 1.1.2 最大同时运行任务数
- 严重程度：🟠 严重
- 修复方案描述：在 `backend/src/models/db.js` 的 `system_config` 增加 `max_running_tasks` 字段，在 `backend/src/routes/risk.js` 暴露配置读写；在 `backend/src/routes/tasks.js` 的 `POST /:id/start` 中统计当前 `running` 状态任务数，超限直接拒绝启动；在 `backend/src/services/taskRunner.js` 的调度入口加二次保护，避免并发请求或重启恢复时突破上限；前端在 `frontend/src/pages/TaskList.jsx` 显示当前运行数与上限，并在按钮旁给出明确拒绝提示。
- 预计工作量：小
- 建议优先级：P1

### 1.2 策略能力不足

#### 1.2.1 多时间框架分析
- 严重程度：🟠 严重
- 修复方案描述：扩展 `strategy_config` 结构，在 `frontend/src/pages/TaskForm.jsx` 允许每个条件携带独立 `timeframe`，并增加“主趋势周期/信号周期”配置；在 `backend/src/services/indicator.js` 增加按多个 interval 批量拉取能力，在 `backend/src/services/taskRunner.js` 的 `evaluateStrategy()` 前先按时间框架分组取数并缓存，再把指标计算结果按 `condition.timeframe` 路由到 `evaluateCondition()`；为兼容旧任务，`backend/src/routes/tasks.js` 在保存时做 schema 归一化，测试落在 `backend/src/__tests__/unit/taskRunner.evaluate.test.js`。
- 预计工作量：大
- 建议优先级：P1

#### 1.2.2 嵌套逻辑
- 严重程度：🟡 中等
- 修复方案描述：将现有扁平 `strategy_config.conditions + logic` 升级为表达式树，例如 `{ groupOperator, children }`；前端在 `frontend/src/pages/TaskForm.jsx` 增加条件组组件，建议新建 `frontend/src/components/StrategyBuilder.jsx` 负责组装嵌套 AND/OR；后端在 `backend/src/services/taskRunner.js` 新增递归 `evaluateStrategyNode()`，保留旧格式自动转换逻辑，避免旧任务失效；补充树结构序列化、空组校验和回归测试。
- 预计工作量：大
- 建议优先级：P2

#### 1.2.3 指标交叉策略
- 严重程度：🟡 中等
- 修复方案描述：在 `backend/src/services/indicator.js` 的 `getSupportedIndicators()` 中新增 `EMA_CROSS`、`SMA_CROSS` 等交叉型指标定义，在 `backend/src/services/taskRunner.js` 的 `evaluateCondition()` 中实现“快线/慢线前后两根 K 线交叉”判断；前端 `frontend/src/pages/TaskForm.jsx` 增加快慢周期参数输入，`frontend/src/pages/TaskDetail.jsx` 将交叉策略描述成人类可读文本；同时在 `backend/src/__tests__/unit/taskRunner.evaluate.test.js` 补充金叉、死叉、无前序数据三类测试。
- 预计工作量：中
- 建议优先级：P2

#### 1.2.4 卖出信号独立配置
- 严重程度：🟠 严重
- 修复方案描述：把任务策略拆成 `entry_strategy_config` 与 `exit_strategy_config` 两段，数据库层在 `backend/src/models/db.js` 追加字段并做好兼容迁移；前端 `frontend/src/pages/TaskForm.jsx` 提供“开仓信号”和“平仓信号”两块配置区域，`frontend/src/pages/TaskDetail.jsx` 分开展示；后端 `backend/src/services/taskRunner.js` 在开仓阶段用入场策略，在 `checkPendingOrders()` 中增加独立卖出策略判断，与 TP/SL 共同作为平仓触发源，且要定义优先级为“交易所止损 > 独立卖出信号 > 动态止盈”。
- 预计工作量：大
- 建议优先级：P1

#### 1.2.5 DCA/分批建仓
- 严重程度：🟡 中等
- 修复方案描述：在任务模型中增加 `entry_mode`、`dca_levels`、`dca_step_type`、`dca_step_value` 等字段，前端 `frontend/src/pages/TaskForm.jsx` 支持配置分批层数和每批金额；后端 `backend/src/services/taskRunner.js` 在首次开仓后生成后续 DCA 子计划并写入 `orders` 或新增 `order_batches` 表，实际执行时根据价格偏离或时间间隔逐级挂单；`backend/src/routes/orders.js` 和 `frontend/src/pages/TaskDetail.jsx` 需展示母订单与分批子单关系，测试重点覆盖累计仓位不超过 `risk_config`。
- 预计工作量：大
- 建议优先级：P2

#### 1.2.6 信号强度评估
- 严重程度：🟡 中等
- 修复方案描述：在 `backend/src/services/taskRunner.js` 的策略评估层输出 `score`、`matched_count`、`confidence_level`，为不同指标配置权重；数据库可在 `tasks.last_signal` 之外补充 `last_signal_score`，并在 `task_logs.data` 中写入评分明细；前端 `frontend/src/pages/TaskList.jsx` 和 `frontend/src/pages/TaskDetail.jsx` 以分数条或标签展示信号强弱，后续可让 DCA、下单金额、告警级别直接引用该分数。
- 预计工作量：中
- 建议优先级：P2

### 1.3 交易管理缺失

#### 1.3.1 订单修改
- 严重程度：🟠 严重
- 修复方案描述：在 `backend/src/services/okx.js` 增加 `amendOrder(symbol, orderId, newPrice, newQty)`，对接 OKX 改单接口；在 `backend/src/routes/orders.js` 新增 `POST /:id/amend`，仅允许 `pending` 限价单修改，并同步更新本地 `orders.price`、`quantity`、`updated_at`；前端 `frontend/src/pages/TaskDetail.jsx` 增加“修改委托”弹窗，提交后局部刷新订单列表；测试放在 `backend/src/__tests__/integration/checkPendingOrders.test.js` 或新增 `orders.amend.test.js`。
- 预计工作量：中
- 建议优先级：P1

#### 1.3.2 限价单超时管理
- 严重程度：🟠 严重
- 修复方案描述：在 `backend/src/models/db.js` 为 `orders` 增加 `expire_at`、`timeout_action`、`cancel_reason` 字段，并在 `backend/src/services/taskRunner.js` 的限价单落库时按任务配置写入超时时间；`checkPendingOrders()` 每轮先扫描超时挂单，调用 `backend/src/services/okx.js` 的 `cancelOrder()` 撤销交易所订单，再把本地状态改为 `expired` 或 `canceled`；前端在 `frontend/src/pages/TaskForm.jsx` 提供“限价单有效期”和“超时动作（撤单/追价重挂）”配置，在 `frontend/src/pages/TaskDetail.jsx` 显示剩余有效期。
- 预计工作量：中
- 建议优先级：P0

#### 1.3.3 持仓概览
- 严重程度：🔴 致命
- 修复方案描述：当前 `backend/src/routes/orders.js` 仅按本地 `filled` 订单聚合，需升级为“交易所真实持仓 + 本地订单归因”的双源汇总；建议在 `backend/src/services/okx.js` 增加持仓与余额快照拉取，在 `backend/src/services/taskRunner.js` 或新增 `backend/src/services/positionSync.js` 周期同步到 `positions` 表，并在 `backend/src/routes/orders.js` 提供 `GET /positions/overview`、`GET /positions/:symbol` 两级接口；前端新增 `frontend/src/pages/Dashboard.jsx` 或在 `frontend/src/pages/TaskList.jsx` 中扩展持仓卡片，展示持仓数量、成本、现价、未实现盈亏、来源任务。
- 预计工作量：中
- 建议优先级：P0

### 1.4 数据与分析缺失

#### 1.4.1 仪表盘/Dashboard
- 严重程度：🟠 严重
- 修复方案描述：新增 `frontend/src/pages/Dashboard.jsx` 作为默认首页，聚合账户余额、累计已实现 PnL、未实现 PnL、运行中任务、风控状态、最近异常；后端在 `backend/src/routes/risk.js`、`backend/src/routes/orders.js` 基础上补充 `GET /api/dashboard/summary` 聚合接口，或在 `backend/src/routes/dashboard.js` 中集中组织；`frontend/src/App.jsx` 调整导航，使任务列表变成二级页，仪表盘成为投资者进入系统后的第一屏。
- 预计工作量：中
- 建议优先级：P1

#### 1.4.2 K线图与指标可视化
- 严重程度：🟠 严重
- 修复方案描述：前端引入轻量图表库，在 `frontend/src/pages/TaskDetail.jsx` 增加 K 线图组件，调用 `frontend/src/services/api.js` 中已有的 `indicatorApi.getKlines()` 和 `getIndicators()`；图上叠加 EMA、MACD、ATR、入场点、止损线、动态止盈线，并支持切换周期；后端无需大改，但 `backend/src/routes/indicators.js` 最好补充分页、时间范围与批量指标参数，避免详情页重复请求过大。
- 预计工作量：中
- 建议优先级：P1

#### 1.4.3 策略绩效报告
- 严重程度：🟠 严重
- 修复方案描述：在 `backend/src/routes/orders.js` 或新增 `backend/src/routes/reports.js` 中基于 `orders` 表计算胜率、盈亏比、最大回撤、平均持仓时长、Sharpe 的简化版本；若现有订单数据不足，需要在 `backend/src/models/db.js` 中补齐 `entry_price`、`close_price`、`closed_at` 的使用一致性，并在平仓流程中完整写值；前端新增 `frontend/src/pages/TaskDetail.jsx` 的“绩效报告”卡片和 `frontend/src/pages/Dashboard.jsx` 的全局绩效区块。
- 预计工作量：中
- 建议优先级：P1

#### 1.4.4 交易对搜索
- 严重程度：🟡 中等
- 修复方案描述：后端 `backend/src/routes/indicators.js` 的 `/symbols` 接口增加关键字查询和结果缓存，`backend/src/services/indicator.js` 封装从 OKX 拉取全量交易对后本地过滤；前端 `frontend/src/pages/TaskForm.jsx` 将当前 `datalist` 升级为可搜索下拉，支持输入即查、最近使用和收藏交易对；为避免表单阻塞，前端应在 `frontend/src/services/api.js` 提供 debounce 查询接口。
- 预计工作量：小
- 建议优先级：P2

#### 1.4.5 数据导出
- 严重程度：🟡 中等
- 修复方案描述：在 `backend/src/routes/orders.js`、`backend/src/routes/tasks.js` 增加 CSV 导出端点，支持按任务、时间区间导出订单与日志；导出逻辑建议新建 `backend/src/services/exportService.js`，统一字段映射、时区格式化和脱敏规则；前端在 `frontend/src/pages/TaskDetail.jsx`、`frontend/src/pages/TaskList.jsx` 增加导出按钮，并提示只导出当前筛选结果。
- 预计工作量：中
- 建议优先级：P2

## 二、界面问题

### 2.1 关键交互缺陷

#### 2.1.1 启动任务无确认
- 严重程度：🟠 严重
- 修复方案描述：当前 `frontend/src/pages/TaskList.jsx` 和 `frontend/src/pages/TaskDetail.jsx` 已出现局部确认弹窗，但需要统一封装为 `frontend/src/components/ConfirmDialog.jsx` 并覆盖启动、恢复、暂停、停止、平仓等高风险操作；后端 `backend/src/routes/tasks.js` 可增加 `dry_run=1` 预检查接口，在确认框内先展示 API Key、风控、订单模式校验结果，再允许最终启动；这样可以把“确认”从纯文案升级为风险核对流程。
- 预计工作量：小
- 建议优先级：P2

#### 2.1.2 所有错误用 `alert()`
- 严重程度：🟠 严重
- 修复方案描述：仓库已多数改为内联反馈，但仍建议统一建设 `frontend/src/components/ToastProvider.jsx`、`frontend/src/components/ToastViewport.jsx` 和 `frontend/src/hooks/useToast.js`，把页面内联错误、接口失败、后台轮询异常全部收敛到同一通知体系；`frontend/src/services/api.js` 的 axios 响应拦截器可在 401、429、500 场景自动派发 toast，页面只处理业务级错误；同时保留重要页面顶部摘要，避免用户关闭后无法回看。
- 预计工作量：中
- 建议优先级：P2

#### 2.1.3 操作按钮无 loading
- 严重程度：🔶 部分修复
- 修复方案描述：当前 `frontend/src/pages/TaskList.jsx`、`frontend/src/pages/TaskDetail.jsx` 已有局部 `actionLoading`，但需要扩展到删除、导出、测试连接、改单、分页加载等所有异步动作；建议抽取 `frontend/src/hooks/useAsyncAction.js` 统一管理按钮级 loading、重复提交保护和错误回填；同时在 `frontend/src/index.css` 为按钮增加禁用态与 spinner 样式，避免用户误判请求未发出。
- 预计工作量：小
- 建议优先级：P2

#### 2.1.4 删除任务不清理关联数据
- 严重程度：🟠 严重
- 修复方案描述：在 `backend/src/routes/tasks.js` 的 `DELETE /:id` 中改为事务处理，先查询任务下的 `pending` 订单，调用 `backend/src/services/okx.js` 撤单，再删除 `orders`、`task_logs`、必要时清理 `positions` 中来源任务标记；数据库层建议在 `backend/src/models/db.js` 中补上外键约束和 `ON DELETE CASCADE` 方案，但考虑 SQLite 兼容性，更稳妥的是应用层显式事务；前端 `frontend/src/pages/TaskList.jsx` 的删除确认文案同步改成“将撤单并清理关联数据”。
- 预计工作量：中
- 建议优先级：P0

#### 2.1.5 策略配置显示为原始 JSON
- 严重程度：🟠 严重
- 修复方案描述：当前 `frontend/src/pages/TaskDetail.jsx` 已有基础 `StrategySummary`，建议进一步支持条件组、时间框架、卖出策略、权重和 DCA 配置的可读化渲染；实现上可新建 `frontend/src/components/StrategySummary.jsx` 和 `frontend/src/utils/strategyFormatters.js`，把 JSON 到业务语言的映射逻辑抽离；后端不需要改协议，只要保证 `backend/src/routes/tasks.js` 返回结构稳定即可。
- 预计工作量：小
- 建议优先级：P2

#### 2.1.6 交易对列表硬编码
- 严重程度：🟠 严重
- 修复方案描述：当前 `frontend/src/pages/TaskForm.jsx` 已支持自由输入，但仍应补齐搜索、校验和交易所可用性验证；后端 `backend/src/routes/indicators.js` 的 `/symbols` 接口需支持远程刷新、缓存失败回退与 symbol 精确校验，前端提交前调用校验接口阻止输入不存在的交易对；同时把“最近使用”“常用交易对”持久化到 `localStorage` 或新建用户配置表。
- 预计工作量：小
- 建议优先级：P2

#### 2.1.7 无分页/筛选
- 严重程度：🟠 严重
- 修复方案描述：后端 `backend/src/routes/tasks.js`、`backend/src/routes/orders.js`、`backend/src/routes/tasks.js` 的日志接口全部补充 `page`、`pageSize`、`status`、`symbol`、`keyword` 查询参数，并返回 `total`；前端 `frontend/src/pages/TaskList.jsx`、`frontend/src/pages/TaskDetail.jsx` 增加分页器和筛选栏，避免一次性加载全部数据；数据库建议在 `backend/src/models/db.js` 初始化后补建 `orders(task_id, created_at)`、`task_logs(task_id, created_at)` 索引，减少大数据量下的 SQLite 扫描成本。
- 预计工作量：中
- 建议优先级：P1

### 2.3 信息架构问题

#### 2.3.1 没有面包屑导航
- 严重程度：🟡 中等
- 修复方案描述：在 `frontend/src/App.jsx` 引入全局 `PageLayout` 与 `Breadcrumbs` 组件，使用 `useLocation()` 和路由参数自动生成“仪表盘 / 任务列表 / 任务详情 / 编辑任务”等层级；`frontend/src/pages/TaskDetail.jsx`、`frontend/src/pages/TaskForm.jsx` 保留返回按钮，但优先使用浏览器历史或 breadcrumb，而不是写死 `/`；这样可降低多层跳转时的迷失感。
- 预计工作量：小
- 建议优先级：P2

#### 2.3.2 没有 404 页面
- 严重程度：🟡 中等
- 修复方案描述：当前 `frontend/src/App.jsx` 已有基础 `NotFound` 路由，但建议补齐视觉样式、返回入口和未授权/已删除任务的区分；同时对 `frontend/src/pages/TaskDetail.jsx` 中 `404` 场景不要直接 `navigate('/')`，而是导航到统一 404 页面并保留原路径；后端 `backend/src/index.js` 也可增加 API 级 404 JSON 返回，便于前端区分空白与真实未命中。
- 预计工作量：小
- 建议优先级：P2

#### 2.3.3 没有“创建任务”入口
- 严重程度：🟡 中等
- 修复方案描述：当前 `frontend/src/App.jsx` 和 `frontend/src/pages/TaskList.jsx` 已存在创建入口，建议补齐空状态入口、顶部主按钮和移动端底部快捷入口三处一致布局；若后续增加 `Dashboard`，应在首页摘要卡中也放“新建任务” CTA，避免入口只在二级页出现；该项主要是统一信息架构而非新增功能。
- 预计工作量：小
- 建议优先级：P2

#### 2.3.4 任务日志不分页
- 严重程度：🟠 严重
- 修复方案描述：当前 `frontend/src/pages/TaskDetail.jsx` 已有“加载更多”，但后端 `backend/src/routes/tasks.js` 仍只支持 `limit`，应改为真正分页并返回 `hasMore`、`nextCursor` 或 `page/total`；前端将按钮式增量加载改成分页或无限滚动，同时保留按级别和事件类型过滤；数据库为 `task_logs(task_id, created_at desc)` 建索引，避免读取 10000+ 日志时明显卡顿。
- 预计工作量：小
- 建议优先级：P1

#### 2.3.5 模拟模式测试是假的
- 严重程度：🟠 严重
- 修复方案描述：当前 `backend/src/routes/apikeys.js` 已使用 `OKXService.testConnection()`，但仍需把“仅校验格式”与“真实调用模拟盘”的状态区分清楚；前端 `frontend/src/pages/ApiKeyConfig.jsx` 测试结果中增加“请求目标：OKX 模拟盘/真实盘”“余额查询是否成功”等字段，后端在 `backend/src/services/okx.js` 的 `testConnection()` 除 `getBalance()` 外再调用一次受保护接口如 `getOpenOrders()`，确保不是仅凭单一接口误判成功。
- 预计工作量：小
- 建议优先级：P2

#### 2.3.6 通知配置禁用状态不明显
- 严重程度：🟡 中等
- 修复方案描述：当前 `frontend/src/pages/NotificationConfig.jsx` 已有禁用态面板，但建议进一步增加遮罩、状态徽标、保存后摘要和“当前不会发送真实消息”的固定提示条；`frontend/src/index.css` 中补足 `disabled-panel` 的对比度与键盘可访问性样式；同时在测试按钮、保存按钮旁展示“当前生效状态”，避免用户只看到已保存内容却误以为功能已开启。
- 预计工作量：小
- 建议优先级：P2

## 三、系统漏洞

### 3.1 安全漏洞

#### 3.1.1 SQL 注入风险（低）
- 严重程度：🟡 中等
- 修复方案描述：`backend/src/routes/tasks.js` 目前通过白名单方式拼接更新列，风险可控，但建议把所有动态 SQL 进一步收口到固定字段映射表，例如 `const allowedTaskFields = { name: 'name', ... }`，禁止未来把前端字段名直接拼到 SQL；同时在 `backend/src/routes/orders.js`、`backend/src/routes/apikeys.js`、`backend/src/routes/tasks.js` 全部统一使用“字段白名单 + 参数数组”模式，并在 `backend/src/__tests__/integration/db.test.js` 增加恶意字段名注入测试。
- 预计工作量：小
- 建议优先级：P2

#### 3.1.2 无速率限制
- 严重程度：🟠 严重
- 修复方案描述：在 `backend/src/index.js` 引入 `express-rate-limit`，按登录、只读接口、交易指令接口分别配置桶容量；可新增 `backend/src/middleware/rateLimit.js` 封装 `loginLimiter`、`writeLimiter`、`publicLimiter`，并把 `POST /api/login`、`/api/tasks/:id/start`、`/api/orders/:id/close` 等高风险接口挂更严格限速；前端在 `frontend/src/services/api.js` 对 429 做统一提示，提示用户稍后重试而非不断重复点击。
- 预计工作量：小
- 建议优先级：P0

#### 3.1.3 Telegram Bot Token 暴露
- 严重程度：🟠 严重
- 修复方案描述：当前 `backend/src/services/telegram.js` 仍会把 `process.env.TELEGRAM_BOT_TOKEN` 写入 `notification_config.telegram_bot_token`，应改为只从环境变量读取，不再落库；数据库层在 `backend/src/models/db.js` 保留旧列兼容读取，但在新版本迁移中清空历史明文 token，并在 `backend/src/routes/notification.js`、`frontend/src/pages/NotificationConfig.jsx` 中移除任何 token 存取逻辑；若必须支持 Web 配置，可复用 API Key 的 AES 加密方案存到单独安全表，而不是明文写当前配置表。
- 预计工作量：中
- 建议优先级：P0

#### 3.1.4 API Key 脱敏不完整
- 严重程度：🟡 中等
- 修复方案描述：`backend/src/routes/apikeys.js` 的 `GET /:id` 不应对密文做 `substring`，应改成只返回 `has_api_key`、`masked_api_key`、`updated_at` 等派生字段；创建/更新时单独记录 `api_key_hint`（如明文前 4 位和后 2 位）到数据库，展示时直接使用 hint，而不是反推密文；前端 `frontend/src/pages/ApiKeyConfig.jsx` 也要改为“已配置/未配置”与 hint 展示，不再假设后端能返回部分明文。
- 预计工作量：小
- 建议优先级：P1

### 3.2 资金安全漏洞

#### 3.2.1 动态止盈只涨不跌
- 严重程度：🟠 严重
- 修复方案描述：`backend/src/services/taskRunner.js` 当前只允许 `newTrailingStop > order.trailing_stop_price`，这对多头追踪成立，但 ATR 收窄场景会让止盈线失真；建议把“追踪锚点”与“波动参数”拆开，保存 `highest_price`、`last_atr_value`、`trail_mode`，并支持两种模式：价格锚定追踪止盈只随 `highest_price` 上移，ATR 重新估值模式可在不降低已锁利润的前提下收紧间距；同时把该逻辑抽成 `calculateTrailingStop(order, currentPrice, atrValue)` 单元函数，并在 `backend/src/__tests__/integration/checkPendingOrders.test.js` 增加 ATR 收窄、ATR 放大、价格回落三组测试。
- 预计工作量：中
- 建议优先级：P0

#### 3.2.2 卖出方向止损逻辑反了
- 严重程度：🟠 严重
- 修复方案描述：`backend/src/services/taskRunner.js` 的止损和平仓判断明显按买入方向写死，需统一改造成基于 `order.side` 分支计算；对 `sell` 方向，初始止损应在入场上方，触发条件是 `currentPrice >= stop_loss`，动态止盈则应跟踪最低价而不是最高价；同时补充 `backend/src/__tests__/unit/taskRunner.calc.test.js` 和 `backend/src/__tests__/integration/checkPendingOrders.test.js` 的 sell 场景，覆盖入场、止损、动态止盈和平仓四条路径。
- 预计工作量：中
- 建议优先级：P0

#### 3.2.3 5分钟防抖不够
- 严重程度：🟡 中等
- 修复方案描述：当前 `backend/src/services/taskRunner.js` 的防抖是 `per-task + 5 分钟 + pending/filled`，无法阻止同交易对多任务重复建仓；建议新增 `trade_locks` 表或在 `system_config` 旁新增“symbol 冷却窗口”，下单前按 `symbol + side` 做全局冷却检查，并结合持仓状态判断是否已有同向敞口；前端 `frontend/src/pages/TaskForm.jsx` 允许配置任务级冷却时间，后端默认仍有全局硬保护。
- 预计工作量：中
- 建议优先级：P1

### 3.3 数据一致性漏洞

#### 3.3.1 限价单可能永不成交
- 严重程度：🟠 严重
- 修复方案描述：该项与“限价单超时管理”是同一根因，建议共用 `expire_at`、`timeout_action`、`cancel_reason` 字段和超时扫描逻辑；差异在于这里更强调数据一致性，因此 `backend/src/services/taskRunner.js` 在撤单成功后必须同步 `exchange_state`、`last_synced_at`，并写审计日志到 `task_logs`；如果交易所撤单失败，应把订单标记为 `cancel_pending` 并在下一轮继续补偿，而不是停留在不确定状态。
- 预计工作量：中
- 建议优先级：P0

#### 3.3.2 删任务不删订单
- 严重程度：🟠 严重
- 修复方案描述：与界面问题中的删除关联数据相同，但这里需强调事务一致性；在 `backend/src/routes/tasks.js` 内使用 SQLite 事务，顺序执行“查任务 -> 撤交易所挂单 -> 删除订单/日志 -> 删除任务 -> 写 audit_logs”，任何一步失败即回滚本地删除；如果挂单撤销失败，可改为软删除 `tasks.deleted_at` 并阻止再次运行，等待人工处理。
- 预计工作量：中
- 建议优先级：P0

#### 3.3.3 并发问题
- 严重程度：🟡 中等
- 修复方案描述：在 `backend/src/services/taskRunner.js` 中引入任务级和交易对级互斥，防止同一轮调度里多个任务同时判断无仓后重复下单；实现上可新建 `backend/src/services/lockService.js`，基于内存锁加数据库幂等键（如 `trade_locks` 表）双重保护，锁粒度至少覆盖 `symbol + side`；同时在 `POST /tasks/:id/start` 和调度执行入口记录 `execution_id`，避免重入执行。
- 预计工作量：中
- 建议优先级：P1

#### 3.3.4 数据库无迁移
- 严重程度：🟡 中等
- 修复方案描述：把 `backend/src/models/db.js` 中大量 `ALTER TABLE ... try/catch` 收敛成显式迁移系统，建议新增 `backend/src/models/migrations/` 和 `backend/src/models/migrate.js`，通过 `schema_migrations` 表记录版本；`backend/src/index.js` 启动时先执行迁移，再 `initDatabase()`；短期先把已有表结构演进拆成编号脚本，长期可支持回滚和数据修复脚本。
- 预计工作量：中
- 建议优先级：P1

#### 3.3.5 止损价格计算精度
- 严重程度：🟡 中等
- 修复方案描述：`backend/src/services/taskRunner.js` 当前直接用 JS 浮点计算 `entryBarLow * (1 - 0.2/100)`，应改为基于 OKX 精度规则统一量化；在 `backend/src/services/okx.js` 里补充 `getInstrument()` 结果缓存和 `normalizePrice(symbol, price)`、`normalizeSize(symbol, size)`，按 `tickSz`、`lotSz` 向下取整，再由 `calculateTPSLPrices()` 和下单流程统一调用；测试放在 `backend/src/__tests__/unit/taskRunner.calc.test.js` 和 `backend/src/__tests__/unit/okx.signing.test.js` 附近新增 price normalization 用例。
- 预计工作量：中
- 建议优先级：P1

### 3.4 可靠性漏洞

#### 3.4.1 无进程守护
- 严重程度：🟠 严重
- 修复方案描述：补充进程守护部署方案，开发环境用 `nodemon`，生产环境用 `pm2` 或 systemd；在仓库中新增 `backend/ecosystem.config.js` 和部署文档，明确 `restart_delay`、`max_restarts`、环境变量加载和日志路径；同时 `backend/src/index.js` 增加 `process.on('unhandledRejection')`、`process.on('uncaughtException')` 记录致命日志，便于守护进程重启后定位原因。
- 预计工作量：小
- 建议优先级：P1

#### 3.4.2 调度器无持久化
- 严重程度：🟠 严重
- 修复方案描述：当前 `backend/src/services/taskRunner.js` 只在内存里 `cron.schedule()`，重启后不会恢复运行上下文；应在启动时扫描 `tasks.status = 'running'`，将其作为可恢复任务，并把最近一次执行时间、恢复时间写入日志；若后续引入复杂状态，建议新增 `scheduler_state` 表存储锁、恢复点和挂单补偿任务，`backend/src/index.js` 启动后先执行一次恢复同步，再开始正常 cron。
- 预计工作量：中
- 建议优先级：P1

#### 3.4.3 无日志轮转
- 严重程度：🟡 中等
- 修复方案描述：这里的核心不是文件轮转，而是 SQLite 表膨胀治理；在 `backend/src/services/taskRunner.js` 或新增 `backend/src/services/maintenanceService.js` 做定期归档，按保留天数清理 `task_logs`、`audit_logs`，并支持导出后删除；数据库层增加日志表索引，前端 `frontend/src/pages/TaskDetail.jsx` 标注“仅展示最近 N 天”，降低用户对全量日志一直在线的预期。
- 预计工作量：中
- 建议优先级：P2

#### 3.4.4 通知失败不重试
- 严重程度：🟡 中等
- 修复方案描述：在 `backend/src/services/telegram.js` 中增加通用 `sendWithRetry()`，对超时、429、5xx 做指数退避重试，并把最终失败写入 `task_logs`；如果不希望阻塞主交易流程，可新增 `notification_jobs` 表实现轻量异步队列，由 `backend/src/services/taskRunner.js` 只负责入队；前端无需直接改动，但 `frontend/src/pages/NotificationConfig.jsx` 可展示最近失败次数和最后错误原因。
- 预计工作量：中
- 建议优先级：P2

#### 3.4.5 OKX API 无重试
- 严重程度：🟡 中等
- 修复方案描述：在 `backend/src/services/okx.js` 的 `_request()` 层统一封装重试，只对网络抖动、超时、429、部分 5xx 做有限次数重试，且对下单接口必须结合 `clOrdId` 或本地幂等键避免重复下单；同时在 `backend/src/services/taskRunner.js` 区分“可重试失败”和“不可重试失败”，前者不立即把任务记为业务异常；测试建议新增 `backend/src/__tests__/integration/okx.retry.test.js` 验证重试次数和幂等行为。
- 预计工作量：中
- 建议优先级：P1

---

## 修复优先级排序表

| 优先级 | 分类 | 问题标题 | 严重程度 | 预计工作量 |
| --- | --- | --- | --- | --- |
| P0 | 1.3 交易管理缺失 | 持仓概览 | 🔴 致命 | 中 |
| P0 | 1.3 交易管理缺失 | 限价单超时管理 | 🟠 严重 | 中 |
| P0 | 2.1 关键交互缺陷 | 删除任务不清理关联数据 | 🟠 严重 | 中 |
| P0 | 3.1 安全漏洞 | 无速率限制 | 🟠 严重 | 小 |
| P0 | 3.1 安全漏洞 | Telegram Bot Token 暴露 | 🟠 严重 | 中 |
| P0 | 3.2 资金安全漏洞 | 动态止盈只涨不跌 | 🟠 严重 | 中 |
| P0 | 3.2 资金安全漏洞 | 卖出方向止损逻辑反了 | 🟠 严重 | 中 |
| P0 | 3.3 数据一致性漏洞 | 限价单可能永不成交 | 🟠 严重 | 中 |
| P0 | 3.3 数据一致性漏洞 | 删任务不删订单 | 🟠 严重 | 中 |
| P1 | 1.1 风控体系严重缺失 | 单日最大交易次数 | 🟠 严重 | 中 |
| P1 | 1.1 风控体系严重缺失 | 最大同时运行任务数 | 🟠 严重 | 小 |
| P1 | 1.2 策略能力不足 | 多时间框架分析 | 🟠 严重 | 大 |
| P1 | 1.2 策略能力不足 | 卖出信号独立配置 | 🟠 严重 | 大 |
| P1 | 1.3 交易管理缺失 | 订单修改 | 🟠 严重 | 中 |
| P1 | 1.4 数据与分析缺失 | 仪表盘/Dashboard | 🟠 严重 | 中 |
| P1 | 1.4 数据与分析缺失 | K线图与指标可视化 | 🟠 严重 | 中 |
| P1 | 1.4 数据与分析缺失 | 策略绩效报告 | 🟠 严重 | 中 |
| P1 | 2.1 关键交互缺陷 | 无分页/筛选 | 🟠 严重 | 中 |
| P1 | 2.3 信息架构问题 | 任务日志不分页 | 🟠 严重 | 小 |
| P1 | 3.1 安全漏洞 | API Key 脱敏不完整 | 🟡 中等 | 小 |
| P1 | 3.2 资金安全漏洞 | 5分钟防抖不够 | 🟡 中等 | 中 |
| P1 | 3.3 数据一致性漏洞 | 并发问题 | 🟡 中等 | 中 |
| P1 | 3.3 数据一致性漏洞 | 数据库无迁移 | 🟡 中等 | 中 |
| P1 | 3.3 数据一致性漏洞 | 止损价格计算精度 | 🟡 中等 | 中 |
| P1 | 3.4 可靠性漏洞 | 无进程守护 | 🟠 严重 | 小 |
| P1 | 3.4 可靠性漏洞 | 调度器无持久化 | 🟠 严重 | 中 |
| P1 | 3.4 可靠性漏洞 | OKX API 无重试 | 🟡 中等 | 中 |
| P2 | 1.2 策略能力不足 | 嵌套逻辑 | 🟡 中等 | 大 |
| P2 | 1.2 策略能力不足 | 指标交叉策略 | 🟡 中等 | 中 |
| P2 | 1.2 策略能力不足 | DCA/分批建仓 | 🟡 中等 | 大 |
| P2 | 1.2 策略能力不足 | 信号强度评估 | 🟡 中等 | 中 |
| P2 | 1.4 数据与分析缺失 | 交易对搜索 | 🟡 中等 | 小 |
| P2 | 1.4 数据与分析缺失 | 数据导出 | 🟡 中等 | 中 |
| P2 | 2.1 关键交互缺陷 | 启动任务无确认 | 🟠 严重 | 小 |
| P2 | 2.1 关键交互缺陷 | 所有错误用 `alert()` | 🟠 严重 | 中 |
| P2 | 2.1 关键交互缺陷 | 操作按钮无 loading | 🔶 部分修复 | 小 |
| P2 | 2.1 关键交互缺陷 | 策略配置显示为原始 JSON | 🟠 严重 | 小 |
| P2 | 2.1 关键交互缺陷 | 交易对列表硬编码 | 🟠 严重 | 小 |
| P2 | 2.3 信息架构问题 | 没有面包屑导航 | 🟡 中等 | 小 |
| P2 | 2.3 信息架构问题 | 没有 404 页面 | 🟡 中等 | 小 |
| P2 | 2.3 信息架构问题 | 没有“创建任务”入口 | 🟡 中等 | 小 |
| P2 | 2.3 信息架构问题 | 模拟模式测试是假的 | 🟠 严重 | 小 |
| P2 | 2.3 信息架构问题 | 通知配置禁用状态不明显 | 🟡 中等 | 小 |
| P2 | 3.1 安全漏洞 | SQL 注入风险（低） | 🟡 中等 | 小 |
| P2 | 3.4 可靠性漏洞 | 无日志轮转 | 🟡 中等 | 中 |
| P2 | 3.4 可靠性漏洞 | 通知失败不重试 | 🟡 中等 | 中 |
