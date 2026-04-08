# 项目 Bug 与需求缺口审查

本报告基于实际代码静态审查整理，未运行交易链路。所有条目均标注了代码证据；其中未标注“疑似”的均为已确认问题。

## 严重bug

### 1. 本地“平仓”只更新数据库状态，未向交易所执行真实平仓/撤单
- 标题：止损/动态止盈触发后仅本地改状态，真实仓位不会被处理
- 严重程度：高
- 状态：已确认 → ✅ 已修复
- 涉及文件路径：
  - `backend/src/services/taskRunner.js:781`
  - `backend/src/services/taskRunner.js:785`
  - `backend/src/services/taskRunner.js:789`
- 问题描述：`checkPendingOrders()` 在触发止损或动态止盈后，只把 `orders.status` 更新为 `closed`，并记录日志/通知，但没有调用 `OKXService` 撤单，也没有发起反向卖出平仓。结果会导致系统界面显示”已平仓”，但交易所真实订单/持仓仍然存在，属于资金风险最高的一类实现漏洞。
- 代码证据：
```js
if (closeReason) {
  dbModule.db.prepare(`
    UPDATE orders SET status = ?, close_reason = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run('closed', closeReason, order.id);
}
```
- 复现步骤：
  1. 创建并启动一个会下单的任务。
  2. 等待订单进入 `pending` 或 `filled`。
  3. 让价格跌破 `initial_stop_loss` 或 `trailing_stop_price`。
  4. 观察本地订单状态会变成 `closed`，但代码中没有任何真实平仓/撤单调用。
- 建议修复方案：区分“未成交挂单撤销”和“已成交持仓平仓”两条链路；止损/止盈触发时必须调用交易所接口完成撤单或反向市价/限价平仓，并以交易所返回结果更新本地状态。

### 2. 未成交挂单也会被当成持仓执行止损/止盈
- 标题：`pending` 挂单未成交时也会触发止损止盈并被标记为已关闭
- 严重程度：高
- 状态：已确认 → ✅ 已修复
- 涉及文件路径：
  - `backend/src/services/taskRunner.js:725`
  - `backend/src/services/taskRunner.js:726`
  - `backend/src/services/taskRunner.js:757`
  - `backend/src/services/taskRunner.js:761`
- 问题描述：`checkPendingOrders()` 把 `status IN ('pending', 'filled')` 的订单都纳入持仓风控检查。`pending` 在当前模型里表示订单待成交，并不代表已经持仓；此时按市场价触发止损/动态止盈，会直接把本地订单设为 `closed`，和真实交易状态完全脱节。
- 代码证据：
```sql
SELECT * FROM orders WHERE status IN ('pending', 'filled')
```
```js
if (order.initial_stop_loss && currentPrice <= order.initial_stop_loss) {
  closeReason = 'stop_loss';
}
```
- 复现步骤：
  1. 提交一个远离市价的限价单，使其长期保持 `pending`。
  2. 当市场价低于 `initial_stop_loss` 时，调度器会进入平仓分支。
  3. 本地订单被写成 `closed`，但该挂单并未真正撤销。
- 建议修复方案：把“挂单状态跟踪”和“持仓风控”拆开；只有交易所确认成交后，才允许进入止损/止盈检查。`pending` 应优先查询真实订单状态，并在必要时执行撤单而不是平仓。

### 3. 市价单链路完全丢失止盈止损参数
- 标题：市价单下单时不传任何 TP/SL 信息
- 严重程度：高
- 状态：已确认 → ✅ 已修复
- 涉及文件路径：
  - `backend/src/services/taskRunner.js:567`
  - `backend/src/services/taskRunner.js:595`
  - `backend/src/services/okx.js:129`
  - `backend/src/services/okx.js:135`
- 问题描述：`executeTask()` 会先计算 `takeProfitPrice` 和 `stopLossPrice`，但当订单类型是 `market` 时，调用的是 `marketBuy(symbol, quantity)` / `marketSell(symbol, quantity)`，这两个方法没有 TP/SL 参数，导致市价单链路完全绕过止盈止损设置。
- 代码证据：
```js
const { takeProfitPrice, stopLossPrice } = calculateTPSLPrices(task, currentPrice, entryBarLow, atrValue);
```
```js
if (task.order_type === 'market') {
  orderResult = await okxService.marketBuy(task.symbol, quantity);
}
```
- 复现步骤：
  1. 创建一个 `market` 任务并启用 TP/SL 模式。
  2. 触发下单。
  3. 下单调用链不会携带任何止盈止损参数。
- 建议修复方案：为 `marketBuy/marketSell` 补充 TP/SL 参数透传，或统一走 `placeOrder()` 的完整参数接口；并增加覆盖市价单 TP/SL 的集成测试。

### 4. 存在直接返回明文 API Key/Secret 的公开接口
- 标题：`/api/apikeys/active/credentials` 可直接读取解密后的交易凭证
- 严重程度：高
- 状态：已确认 → ✅ 已修复（接口已删除）
- 涉及文件路径：
  - `backend/src/routes/apikeys.js:179`
  - `backend/src/routes/apikeys.js:187`
  - `backend/src/routes/apikeys.js:190`
  - `backend/src/index.js:19`
- 问题描述：后端暴露了一个可直接返回激活中 API Key 明文的接口，同时全局启用了无约束 `cors()`，代码中也没有任何鉴权/权限校验。这意味着只要能访问后端，就可能直接取到真实交易凭证。
- 代码证据：
```js
router.get('/active/credentials', (req, res) => {
  res.json({
    data: {
      apiKey: decrypt(key.api_key),
      secretKey: decrypt(key.secret_key),
```
```js
app.use(cors());
```
- 复现步骤：
  1. 先在系统中配置并激活 API Key。
  2. 直接请求 `GET /api/apikeys/active/credentials`。
  3. 响应体会返回解密后的 `apiKey`、`secretKey`、`passphrase`。
- 建议修复方案：删除该接口，或改成仅供进程内部使用；同时补充鉴权、中间件权限控制、来源限制和审计日志。

## 一般bug

### 5. 动态止盈线更新使用了旧的最高价
- 标题：价格创新高时，`trailing_stop_price` 仍按旧高点计算
- 严重程度：中
- 状态：已确认 → ✅ 已修复
- 涉及文件路径：
  - `backend/src/services/taskRunner.js:767`
  - `backend/src/services/taskRunner.js:768`
  - `backend/src/services/taskRunner.js:775`
- 问题描述：`highestPrice` 先取 `order.highest_price || currentPrice`，随后立刻用它计算 `newTrailingStop`。如果当前价格刚刚创出新高，`newTrailingStop` 仍然基于旧高点计算，止盈线会落后一个检查周期。
- 代码证据：
```js
const highestPrice = order.highest_price || currentPrice;
const newTrailingStop = highestPrice - atrValue * atrMultiplier;
...
`).run(newTrailingStop, Math.max(highestPrice, currentPrice), order.id);
```
- 复现步骤：
  1. 订单已有 `highest_price=69600`、`trailing_stop_price=69000`。
  2. 下一次检查时 `currentPrice=70000`、`ATR=300`。
  3. 代码会先按 69600 计算止盈线，再把最高价更新为 70000，止盈线少抬高 400。
- 建议修复方案：先计算 `nextHighestPrice = Math.max(order.highest_price || currentPrice, currentPrice)`，再基于 `nextHighestPrice` 计算新的 `trailing_stop_price`。

### 6. OKX 连通性测试传参字段名错误
- 标题：API Key 测试连接使用了错误的构造参数名
- 严重程度：中
- 状态：已确认 → ✅ 已修复
- 涉及文件路径：
  - `backend/src/routes/apikeys.js:157`
  - `backend/src/routes/apikeys.js:167`
  - `backend/src/services/okx.js:5`
  - `backend/src/services/okx.js:8`
- 问题描述：`apikeys/test` 路由构造 `OKXService` 时传入的是 `api_key`、`secret_key`，但服务构造函数读取的是 `apiKey`、`secretKey`。真实环境下会导致签名使用 `undefined`，测试连接结果不可信。
- 代码证据：
```js
const okxService = new OKXService({ api_key, secret_key, passphrase, simulated: false });
```
```js
this.apiKey = config.apiKey;
this.secretKey = config.secretKey;
```
- 复现步骤：
  1. 在 API Key 页面输入真实凭证。
  2. 点击“测试连接”。
  3. 后端会以错误字段名实例化 OKX 服务。
- 建议修复方案：统一使用 `apiKey` / `secretKey` 命名；为 `POST /api/apikeys/test` 增加真实参数映射测试。

### 7. 自定义 ATR 周期在执行与持仓检查阶段都会失效
- 标题：`strategy_config` 作为字符串时，ATR 周期读取永远退回默认值 14
- 严重程度：中
- 状态：已确认 → ✅ 已修复
- 涉及文件路径：
  - `backend/src/services/taskRunner.js:478`
  - `backend/src/services/taskRunner.js:507`
  - `backend/src/services/taskRunner.js:744`
  - `backend/src/services/taskRunner.js:751`
- 问题描述：`executeTask()` 虽然把 `task.strategy_config` 解析成了 `strategyConfig`，但读取 ATR 周期时却仍然直接访问 `task.strategy_config?.atrPeriod`。数据库中的 `strategy_config` 是字符串，这里实际读取不到属性，最终始终退回 `14`。`checkPendingOrders()` 中同样存在相同问题。
- 代码证据：
```js
const strategyConfig = task.strategy_config ? JSON.parse(task.strategy_config) : {};
const atrPeriod = task.strategy_config?.atrPeriod || 14;
```
```js
{ atr: task.strategy_config?.atrPeriod || 14 }
```
- 复现步骤：
  1. 在任务策略里保存自定义 ATR 周期。
  2. 触发下单或持仓检查。
  3. 实际使用的仍是 `atr_14`。
- 建议修复方案：统一基于已解析后的 `strategyConfig` 读取 ATR 周期；`checkPendingOrders()` 也应先解析任务配置。

### 8. MACD 缺失数据时会被当成“有效但不触发”
- 标题：MACD 数据缺失没有报错，而是悄悄走成 `false`
- 严重程度：中
- 状态：已确认 → ✅ 已修复
- 涉及文件路径：
  - `backend/src/services/taskRunner.js:147`
  - `backend/src/services/taskRunner.js:148`
  - `backend/src/services/taskRunner.js:302`
  - `backend/src/__tests__/unit/taskRunner.evaluate.test.js:124`
- 问题描述：MACD 分支在 `macd` 和 `macd_signal` 都缺失时会执行 `undefined - undefined`，得到 `NaN`。后续空值判断只拦截 `null/undefined`，不会拦截 `NaN`，结果条件被标记为 `valid: true`，只是比较结果为 `false`，会把数据缺失伪装成策略未命中。
- 代码证据：
```js
indicatorValue = latest.macd_histogram !== undefined ? latest.macd_histogram : (latest.macd - latest.macd_signal);
```
```js
if (indicatorValue === null || indicatorValue === undefined) {
  return { valid: false, reason: `${indicator} data not available` };
}
```
- 复现步骤：
  1. 让指标服务返回不含 `macd` / `macd_signal` 的 bar。
  2. 使用 MACD 条件执行策略。
  3. 条件不会报错，只会表现成未触发。
- 建议修复方案：对 `Number.isFinite(indicatorValue)` 做校验；缺失或 `NaN` 时应返回 `valid: false` 并记录原因。

### 9. 旧版 MACD 策略迁移到新表单后，卖出任务会被错误改造成金叉
- 标题：编辑旧 MACD 卖出任务后，条件会固定为 `golden_cross`
- 严重程度：中
- 状态：已确认 → ✅ 已修复
- 涉及文件路径：
  - `frontend/src/pages/TaskForm.jsx:121`
  - `frontend/src/pages/TaskForm.jsx:127`
  - `backend/src/services/taskRunner.js:166`
  - `backend/src/services/taskRunner.js:167`
- 问题描述：编辑旧格式 MACD 任务时，前端无论买卖方向，都把条件转换成 `MACD_CROSS = golden_cross`。而新执行逻辑已经按 `condition.value` 决定金叉/死叉，不再参考 `task.side`。这样旧的卖出任务一旦进入编辑页并保存，就会被改造成“金叉卖出”。
- 代码证据：
```js
strategyConfig = {
  conditions: [{
    indicator: 'MACD_CROSS',
    operator: '=',
    value: 'golden_cross',
```
```js
if (value === 'golden_cross') return { valid: true, result: crossAbove, ... };
if (value === 'cross_below') return { valid: true, result: crossBelow, ... };
```
- 复现步骤：
  1. 准备一个旧格式的 MACD 卖出任务。
  2. 打开编辑页并保存。
  3. 条件会被写成 `golden_cross`。
- 建议修复方案：旧任务迁移时应根据原始买卖方向生成正确的交叉类型；并为编辑旧任务补充前后对照测试。

### 10. 激活不存在的 API Key 会先清空所有激活状态
- 标题：`activate` 接口未校验目标是否存在，可能导致系统失去有效凭证
- 严重程度：中
- 状态：已确认 → ✅ 已修复
- 涉及文件路径：
  - `backend/src/routes/apikeys.js:141`
  - `backend/src/routes/apikeys.js:144`
  - `backend/src/routes/apikeys.js:146`
- 问题描述：激活接口会先执行 `UPDATE api_keys SET is_active = 0`，然后再按传入 ID 激活目标记录；如果该 ID 不存在，最终数据库中所有 API Key 都会变成未激活。
- 代码证据：
```js
db.prepare('UPDATE api_keys SET is_active = 0').run();
db.prepare('UPDATE api_keys SET is_active = 1, updated_at = datetime("now") WHERE id = ?').run(req.params.id);
```
- 复现步骤：
  1. 先配置并激活一个可用 API Key。
  2. 调用 `POST /api/apikeys/不存在的ID/activate`。
  3. 现有激活 Key 会被清空。
- 建议修复方案：先查询目标 Key 是否存在，再在事务里切换激活状态；失败时保持原状态不变。

### 11. 通知配置页绕过共享 API 基址配置
- 标题：Notification 页面单独使用 `VITE_API_URL`，与其他页面的 API 基址不一致
- 严重程度：低
- 状态：已确认 → ✅ 已修复
- 涉及文件路径：
  - `frontend/src/pages/NotificationConfig.jsx:4`
  - `frontend/src/pages/NotificationConfig.jsx:16`
  - `frontend/src/services/api.js:3`
  - `frontend/src/services/api.js:6`
- 问题描述：项目其他页面统一走 `frontend/src/services/api.js` 中的 `VITE_API_BASE_URL`，只有通知配置页单独用 `VITE_API_URL` 并默认写死 `http://localhost:3000`。在代理部署、二级路径或非本机环境下，这一页会比其他页面更容易请求错地址。
- 代码证据：
```js
const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000';
```
```js
const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api';
```
- 复现步骤：
  1. 将前端部署在代理路径下，仅配置 `VITE_API_BASE_URL`。
  2. 打开通知配置页。
  3. 该页请求不会复用已有基址配置。
- 建议修复方案：统一复用共享 `api` 实例，避免页面私自维护另一套后端地址配置。

## 需求缺失

### 12. 风控配置字段存在，但核心风控规则没有实现
- 标题：最大下单金额、最小下单数量、余额校验等 PRD 风控要求未落地
- 严重程度：高
- 状态：已确认
- 涉及文件路径：
  - `backend/src/models/db.js:59`
  - `backend/src/routes/tasks.js:64`
  - `backend/src/services/taskRunner.js:449`
  - `backend/src/services/taskRunner.js:571`
  - `docs/prd-spot-quant-system.md:177`
- 问题描述：数据库和接口都保留了 `risk_config`，但执行链路只计算数量并直接下单，没有任何余额校验、最小下单数量校验、单次最大金额限制，也没有读取 `risk_config`。这与 PRD 7.3.4 要求明显不一致。
- 代码证据：
```js
function calculateQuantity(task, currentPrice) {
  if (task.quantity) return task.quantity;
  if (task.amount && currentPrice) return task.amount / currentPrice;
}
```
- 复现步骤：创建任意任务并保存风险配置，占位字段会入库，但执行阶段不会使用。
- 建议修复方案：补充余额查询、最小交易单位校验、最大金额限制和基于 `risk_config` 的风控执行器；同时将失败原因写入任务日志并阻断下单。

### 13. 任务执行频率未实现，所有运行中任务固定每分钟轮询一次
- 标题：PRD 要求“执行频率”可配置，但当前调度器固定 1 分钟扫描
- 严重程度：中
- 状态：已确认
- 涉及文件路径：
  - `backend/src/models/db.js:38`
  - `backend/src/services/taskRunner.js:699`
  - `backend/src/services/taskRunner.js:705`
  - `docs/prd-spot-quant-system.md:101`
- 问题描述：任务表中没有频率字段，前端也没有配置项；调度器使用固定的 `* * * * *`，每分钟检查所有运行中任务。PRD 中“执行频率”属于任务创建字段，但当前完全未实现。
- 代码证据：
```js
cron.schedule('* * * * *', async () => {
  const runningTasks = dbModule.db.prepare(`
    SELECT * FROM tasks WHERE status = 'running'
  `).all();
```
- 复现步骤：创建多个不同周期任务，所有任务都会在同一固定分钟调度下执行。
- 建议修复方案：在任务模型中新增频率字段，前端提供配置，调度层按任务频率或 K 线周期做差异化调度。

### 14. 币种列表并未来自指标服务，而是硬编码常用交易对
- 标题：`getSymbols()` 未接入真实数据源，和产品说明不一致
- 严重程度：中
- 状态：已确认
- 涉及文件路径：
  - `backend/src/services/indicator.js:197`
  - `backend/src/services/indicator.js:198`
  - `backend/src/services/indicator.js:201`
  - `docs/prd-spot-quant-system.md:18`
- 问题描述：PRD 要求币种列表统一来自 `sync-indicator` 服务，但当前 `getSymbols()` 明确写着“没有直接 API，返回常用交易对作为示例”，前端下拉因此无法反映真实可交易标的。
- 代码证据：
```js
// sync-indicator 没有直接的币种列表 API
// 这里返回常用交易对作为示例
const commonSymbols = [
  'BTC-USDT', 'ETH-USDT', 'SOL-USDT',
```
- 复现步骤：打开任务创建页，交易对列表始终是代码内置常量。
- 建议修复方案：改为对接真实交易对来源，或将可交易标的入库配置化，避免在代码中硬编码。

### 15. 通知配置接口缺少鉴权与审计能力
- 标题：Telegram 配置相关接口未实现 PRD 要求的权限控制和操作审计
- 严重程度：高
- 状态：已确认
- 涉及文件路径：
  - `backend/src/index.js:19`
  - `backend/src/routes/notification.js:6`
  - `backend/src/routes/notification.js:16`
  - `docs/prd-telegram-notification.md:165`
- 问题描述：PRD 明确要求“配置接口需受登录态和权限控制”“测试连接接口需记录操作日志”，但现有实现是裸路由，任何请求都可以读取/修改 Telegram 配置，也没有操作审计。
- 代码证据：
```js
app.use(cors());
app.use(express.json());
app.use('/api/notification/telegram', notificationRouter);
```
- 复现步骤：直接请求对应接口即可读写配置，无需登录、权限或审计上下文。
- 建议修复方案：补充认证与授权中间件，记录配置变更与测试操作日志，并限制可访问来源。

### 16. 编辑运行中任务后，没有“是否重启使配置生效”的流程
- 标题：运行中任务编辑后缺少 PRD 要求的生效确认机制
- 严重程度：中
- 状态：已确认
- 涉及文件路径：
  - `frontend/src/pages/TaskForm.jsx:231`
  - `backend/src/routes/tasks.js:99`
  - `docs/prd-spot-quant-system.md:104`
- 问题描述：PRD 要求“运行中的任务编辑后需提示是否重启任务使新配置生效”。当前前端保存时直接调用 `taskApi.update()`，后端也仅更新数据库字段，没有任何提示、重启选项或版本切换机制。
- 代码证据：
```js
if (isEdit) {
  await taskApi.update(id, data);
}
```
- 复现步骤：
  1. 启动一个任务。
  2. 在编辑页修改策略并保存。
  3. 页面直接返回列表，没有任何“是否重启”提示。
- 建议修复方案：在前端对运行中任务的保存操作增加确认弹窗，允许“仅保存”或“保存并重启”；后端同步记录配置更新时间和重启动作。

## 体验优化建议

### 17. 任务列表/详情页大量操作失败提示过于泛化
- 标题：前端错误提示普遍只显示“暂停失败/停止失败/删除失败”
- 严重程度：低
- 状态：已确认 → ✅ 已修复
- 涉及文件路径：
  - `frontend/src/pages/TaskList.jsx:37`
  - `frontend/src/pages/TaskList.jsx:46`
  - `frontend/src/pages/TaskDetail.jsx:49`
  - `frontend/src/pages/TaskDetail.jsx:58`
- 问题描述：多个操作的异常处理没有透出后端返回的真实错误信息，排障效率较低，尤其是在 API Key 缺失、状态非法、网络异常等场景下，用户只能看到统一文案。
- 代码证据：
```js
} catch (error) {
  alert('暂停失败');
}
```
- 复现步骤：人为让后端返回 400/500，前端只会弹出笼统失败提示。
- 建议修复方案：统一展示 `error.response?.data?.error` 或后端 message，并保留兜底文案。

### 18. 任务创建页允许同时填写数量和金额，但缺少明确校验
- 标题：数量与金额可同时输入，实际优先级仅靠占位文案提示
- 严重程度：低
- 状态：已确认 → ✅ 已修复
- 涉及文件路径：
  - `frontend/src/pages/TaskForm.jsx:522`
  - `frontend/src/pages/TaskForm.jsx:534`
  - `backend/src/services/taskRunner.js:451`
- 问题描述：前端允许同时填 `quantity` 和 `amount`，后端则无条件优先使用 `quantity`。虽然占位符写了“优先使用数量”，但缺少显式校验或互斥交互，容易造成配置误解。
- 代码证据：
```js
if (task.quantity) {
  return task.quantity;
}
if (task.amount && currentPrice) {
  return task.amount / currentPrice;
}
```
- 复现步骤：在表单中同时填写数量和金额并保存，执行时金额会被静默忽略。
- 建议修复方案：前端做互斥输入，或在提交前弹出明确确认；详情页也应展示最终生效的下单模式。

### 19. 通知配置页在未保存前测试成功，最近测试结果不一定能落库
- 标题：首次测试 Telegram 连接时，测试记录可能不会持久化
- 严重程度：低
- 状态：已确认 → ✅ 已修复
- 涉及文件路径：
  - `backend/src/services/telegram.js:120`
  - `backend/src/services/telegram.js:123`
  - `backend/src/services/telegram.js:139`
  - `backend/src/services/telegram.js:142`
- 问题描述：`testConnection()` 在成功/失败后直接 `UPDATE notification_config WHERE id = 1`。如果用户先测试、从未保存配置，表里不存在 `id=1`，这次测试结果不会被持久化，和页面“最近测试结果”区域的预期不一致。
- 代码证据：
```js
db.prepare(`
  UPDATE notification_config
  SET last_test_result = ?, last_test_at = datetime('now')
  WHERE id = 1
`).run('success');
```
- 复现步骤：
  1. 首次进入通知配置页，不先保存。
  2. 直接点击“测试连接”。
  3. 测试消息可能成功发送，但数据库中没有对应测试记录。
- 建议修复方案：测试前自动初始化配置行，或在 `UPDATE` 无命中时补一条默认记录。

### 20. 任务详情页展示的是任务级 TP/SL 配置，不是实际订单级状态
- 标题：详情页“止盈止损”区块容易和真实订单执行状态混淆
- 严重程度：低
- 状态：已确认
- 涉及文件路径：
  - `frontend/src/pages/TaskDetail.jsx:157`
  - `frontend/src/pages/TaskDetail.jsx:169`
  - `frontend/src/pages/TaskDetail.jsx:177`
  - `frontend/src/pages/TaskDetail.jsx:234`
- 问题描述：上半区显示的是任务配置里的启用状态和值，下方订单表才显示 `initial_stop_loss` / `trailing_stop_price`。对用户而言容易误解为页面顶部显示的是当前持仓的真实止损止盈位置。
- 代码证据：
```js
{task.take_profit_enabled
  ? `${task.take_profit_value}${task.take_profit_type === 'percentage' ? '%' : ' USDT'}`
  : '未启用'}
```
- 复现步骤：创建多笔订单后查看详情，顶部 TP/SL 区块仍然只是任务模板配置。
- 建议修复方案：将“任务配置”与“当前订单实际风控状态”明确分区，优先展示最新一笔持仓的真实止损线、动态止盈线和触发原因。
