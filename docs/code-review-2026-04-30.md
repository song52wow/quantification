# 代码审查报告

**日期：** 2026-04-30
**审查范围：** 全量工作区变更（已提交 + 未提交），无人值守真实资金交易 MVP 改动  
**最新状态：** 严重问题已修复，后端测试与前端构建通过  
**验证时间：** 2026-04-30

---

## 优点

1. **风控引擎架构完善** — `riskEngine.js` 实现了完整的下单前检查清单（紧急停止、日亏损熔断、暴露限制、冷却、滑点、余额、已有仓位检测、交易对最小额度）
2. **纵深安全防护** — JWT 认证中间件、登录/写操作限流、API Key AES 加密存储、启动时生产环境检查
3. **订单生命周期健壮** — TP/SL 采用两阶段流程：先下主单等待成交，再下交易所端 TP/SL 算法单。`ensureExchangeProtection` 有 3 次重试 + 兜底平仓
4. **详细审计日志** — 新增 `audit_logs` 表，关键操作（登录、下单、紧急停止、日亏损熔断）均有记录。`alerts` 表支持投递追踪
5. **前端适配良好** — 正确处理 auth token（localStorage + 拦截器）、风控状态展示、PnL 汇总、危险操作确认弹窗。策略配置的新旧格式迁移设计周到
6. **测试覆盖全面** — 条件评估测试覆盖 RSI、RSI_CROSS、EMA、PRICE_VS_EMA、MACD、MACD_CROSS、VOLUME、VOLUME_RATIO、ATR、ATR_CONDITION、BB、ADX、AND/OR 逻辑、旧格式及边界情况

---

## 严重问题（必须修复）

### 1. 风控逻辑重复：taskRunner.js 与 riskEngine.js 不一致 — ✅ 已修复

`taskRunner.js:146-299` 拥有自己的 `riskCheck()`、`getGlobalExposure()`、`getTaskExposure()`、`getTodayRealizedPnl()`、`getSystemConfig()`，与 `riskEngine.js` 重复。

- taskRunner 已在 1056 行调用 `riskEngine.checkBeforeOrder()`，自身版本是死代码
- `taskRunner.riskCheck()` 检查已有仓位，`riskEngine.checkBeforeOrder()` 也检查，但后者多了：交易对冷却、滑点、最小额度、任务级/全局级日交易次数、交易对暴露、降级模式
- 两份代码可能逻辑漂移，在交易系统中极其危险

**文件：** `backend/src/services/taskRunner.js:143-299`
**修复：** 删除 taskRunner 中的死代码函数，统一使用 `riskEngine.checkBeforeOrder()`
**处理结果：** 已删除 `taskRunner.js` 内部重复风控辅助函数；自动下单只通过 `riskEngine.checkBeforeOrder()`。

### 2. riskEngine.js 中 pass()/fail() 模式混乱 — ✅ 已修复

`checkBeforeOrder()` 中每个检查块调用 `fail()` 后再调用 `pass()`。由于 `fail()` 会 throw，`pass()` 永远不可达。

当前模式：
```javascript
if (条件不满足) {
  fail('single_order_amount', ...);
}
pass('single_order_amount', '正常');  // fail() 不 throw 时才执行
```

逻辑正确但极易误导。建议改为：
```javascript
if (条件不满足) {
  fail('single_order_amount', ...);
  return; // 明确短路
}
pass('single_order_amount', '正常');
```

**文件：** `backend/src/services/riskEngine.js:92-201`
**处理结果：** 已改为 `recordCheck(name, passed, detail)`，每项检查只记录一次，通过/失败语义明确。

### 3. 紧急恢复接口无二次认证 — ✅ 已修复

`risk.js:117-121` 密码校验被注释掉。JWT 有效期 7 天，token 被盗即可恢复交易，对金融系统风险极高。

**文件：** `backend/src/routes/risk.js:117-135`
**修复：** 恢复密码校验，或要求输入 emergency_password
**处理结果：** `POST /api/risk/emergency-resume` 现在要求 `EMERGENCY_PASSWORD`，未配置时回退 `LOGIN_PASSWORD`；前端解除急停弹窗已增加密码输入。

### 4. JWT 过期时间未在中间件强制校验 — ✅ 已修复

`createToken()` 在调用方设置 `exp`，`auth.js` 未做上限检查。可签发永不过期的 token。

**文件：** `backend/src/index.js:86`、`backend/src/middleware/auth.js:15`
**修复：** 在 `createToken()` 中强制 `exp` 上限（如最大 24h），在中间件验证时拒绝超长 token
**处理结果：** `createToken()` 强制最大 24 小时 TTL；`verifyToken()` 拒绝超长或无 `exp` token；登录签发改为 24 小时。

---

## 重要问题（建议修复）

### 5. getActiveApiKey() 在 4 个文件中重复 — ✅ 已修复

以下文件均有 `getActiveApiKey()` + `decrypt()`：
- `backend/src/services/taskRunner.js:120-132`
- `backend/src/routes/risk.js:32-42`
- `backend/src/routes/orders.js:31-39`
- `backend/src/routes/apikeys.js:34-37`

且行为不一致：taskRunner 版本多了 `offlineSimulated: row.simulated === 1`，其他版本没有。

**修复：** 提取为 `services/apiKeyStore.js` 共享模块
**处理结果：** 已新增 `backend/src/services/apiKeyStore.js`，`taskRunner.js`、`risk.js`、`orders.js` 统一使用共享读取逻辑。

### 6. getEncryptionKey() 在 4 个文件中重复 — ✅ 已修复

同样的 fallback `'quant-secret-key'` 散落在多处。

**修复：** 提取为共享模块
**处理结果：** 已新增 `backend/src/services/secrets.js`，集中提供 `getEncryptionKey()`、`encrypt()`、`decrypt()`；`apikeys.js` 改用共享加密逻辑。

### 7. 限流器 Map 无清理机制 — ✅ 已修复

`rateLimit.js` 中 Map 无限增长，长期运行内存泄漏。

**文件：** `backend/src/middleware/rateLimit.js`
**修复：** 添加定时清理或使用 LRU 缓存
**处理结果：** 已添加定时清理过期 bucket，并使用 `unref()` 避免阻塞进程退出。

### 8. 无优雅关闭处理 — ✅ 已修复

缺少 `SIGTERM`/`SIGINT` handler，进程被杀时调度器和数据库未清理，交易状态可能不一致。

**文件：** `backend/src/index.js`
**修复：**
```javascript
process.on('SIGTERM', () => { stopTaskScheduler(); db.close(); process.exit(0); });
```
**处理结果：** `index.js` 已注册 `SIGTERM`/`SIGINT`，关闭 HTTP server、停止 scheduler，并关闭 SQLite；同时记录 `unhandledRejection` 和 `uncaughtException`。

### 9. checkPendingOrders() 每 30 秒新建 OKXService — ✅ 已修复

每次 reconciliation 都新建实例并解密 API key，浪费资源。

**文件：** `backend/src/services/taskRunner.js:1324`
**修复：** 缓存 OKXService 实例
**处理结果：** 已在 `taskRunner.js` 增加 `getOkxService()` 缓存，按 exchange/API key/simulated/offline 维度复用实例。

### 10. system.js 健康检查调用未定义方法 — ⚪ 误报

`indicatorService.healthCheck()` 可能不存在于 IndicatorService 类上。

**文件：** `backend/src/routes/system.js:25`
**修复：** 确认方法存在，或添加该方法
**确认结果：** `backend/src/services/indicator.js` 已存在 `healthCheck()` 方法，无需修改。

---

## 次要问题

11. **步骤编号重复** — ✅ 已修复，`taskRunner.js` 后续步骤编号已更新。
12. **开发备注暴露给用户** — ✅ 已修复，任务列表副标题改为面向用户的交易管理说明。
13. **空数据库阻塞生产启动** — ⏳ 保留为上线策略。当前 PRD 要求生产启动必须存在活跃 API Key；新部署生产环境应先完成初始化配置或以非生产模式启动配置流程。

---

## 本次修复新增/调整文件

- `backend/src/services/secrets.js` — 统一加密密钥、加密、解密逻辑
- `backend/src/services/apiKeyStore.js` — 统一 active API Key 读取与凭证转换
- `backend/src/middleware/auth.js` — 强制 token 最大 24 小时 TTL
- `backend/src/middleware/rateLimit.js` — 增加过期 bucket 清理
- `backend/src/routes/risk.js` — 紧急恢复增加密码二次认证
- `backend/src/index.js` — 增加优雅关闭与 24 小时 token 签发
- `frontend/src/pages/TaskList.jsx` — 解除急停弹窗增加密码输入，替换开发文案

---

## 验证结果

```bash
node --check backend/src/services/taskRunner.js
node --check backend/src/services/riskEngine.js
node --check backend/src/routes/risk.js
node --check backend/src/routes/orders.js
node --check backend/src/routes/apikeys.js
node --check backend/src/index.js
```

结果：通过。

```bash
cd backend && npm test -- --runInBand
```

结果：9 个测试套件通过，170/170 tests passed。

```bash
cd frontend && npm run build
```

结果：Vite production build 通过。

---

## 总结

| 类别 | 数量 | 状态 |
|------|------|------|
| 严重 | 4 | 4 已修复 |
| 重要 | 6 | 5 已修复，1 误报 |
| 次要 | 3 | 2 已修复，1 保留为上线策略 |
| 优点 | 6 |

**结论：** 本轮 code review 中影响合并的重复代码、安全恢复、JWT TTL、限流清理、优雅关闭和 OKXService 重复实例化问题均已处理。当前可进入开发/测试分支继续联调；生产部署前仍需按 PRD 完成真实 OKX 模拟盘 24 小时无人值守验收。
