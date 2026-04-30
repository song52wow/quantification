# OKX 现货量化交易系统

面向 OKX 现货交易的自动化量化系统。用户可在前端创建交易任务，后端按分钟调度策略信号，调用 OKX API 下单，并通过风控、交易所端止损、对账、审计日志和告警机制支持无人值守运行。

> 风险提示：本项目可连接真实交易账户。实盘前必须先完成模拟盘和小资金灰度验证，并确保 OKX API Key 不具备提现权限。

## 功能特性

- OKX 现货交易，支持真实盘和 OKX 模拟盘
- React 前端创建、编辑、启动、暂停、停止交易任务
- 多指标策略条件：RSI、EMA、MACD、BB、VOLUME、ATR、ADX 等
- 支持 AND / OR 多条件组合
- 每分钟任务调度，信号触发后自动下单
- 稳定 `client_order_id` 幂等控制，避免重复下单
- OKX 交易对规则校验：tick size、lot size、min size、min notional
- 主单成交后提交交易所端 TP/SL 条件单
- 止损保护失败时自动重试，仍失败则保护性平仓并发 critical 告警
- 定时订单对账，修正本地订单状态、成交数量、均价、PnL
- 风控引擎：全局敞口、任务敞口、日亏损、日交易次数、冷却时间、余额、已有持仓、滑点检查
- 紧急停止：暂停所有任务、禁止新开仓、撤销挂单，不自动强平已成交仓位
- JWT 鉴权、登录/写操作限流、API Key 加密存储、审计日志
- Telegram 通知与 critical alert 记录

## 技术栈

- 后端：Node.js + Express + SQLite + better-sqlite3
- 前端：React 18 + Vite + React Router
- 外部依赖：OKX API、`sync-indicator` 指标服务

## 快速开始

### 1. 启动 sync-indicator

本项目依赖外部指标与 K 线服务：

```bash
# 默认要求服务运行在 http://localhost:3001
# 参考：https://github.com/Robot-Anything/sync-indicator
```

### 2. 配置环境变量

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

开发环境可使用示例配置启动；生产环境必须修改所有密钥、密码和 CORS 白名单。

### 3. 启动后端

```bash
cd backend
npm install
npm start
```

后端默认运行在 `http://localhost:3000`。

### 4. 启动前端

```bash
cd frontend
npm install
npm run dev
```

前端默认运行在 `http://localhost:5173`。

## 环境变量

### 后端 `backend/.env`

| 变量 | 示例 | 说明 |
|------|------|------|
| `PORT` | `3000` | 后端端口 |
| `NODE_ENV` | `development` / `production` | 运行环境 |
| `DB_PATH` | `./data/quantification.db` | SQLite 数据库路径 |
| `INDICATOR_API_URL` | `http://localhost:3001` | sync-indicator 服务地址 |
| `ENCRYPTION_KEY` | 长随机字符串 | API Key AES 加密密钥 |
| `JWT_SECRET` | 长随机字符串 | JWT 签名密钥 |
| `LOGIN_PASSWORD` | 强密码 | 前端登录密码 |
| `EMERGENCY_PASSWORD` | 独立强密码 | 解除紧急停止的二次密码 |
| `CORS_ORIGINS` | `http://localhost:5173` | 允许访问后端的前端域名，逗号分隔 |
| `TELEGRAM_BOT_TOKEN` | BotFather token | Telegram 通知 token，只从环境变量读取 |

生产环境启动会强制检查 `ENCRYPTION_KEY`、`JWT_SECRET`、`LOGIN_PASSWORD`、`CORS_ORIGINS`、`INDICATOR_API_URL`，并要求数据库中已有激活的 OKX API Key。

### 前端 `frontend/.env`

| 变量 | 示例 | 说明 |
|------|------|------|
| `VITE_API_BASE_URL` | `http://localhost:3000` | 后端 API 地址 |

## 实盘上线流程

1. 在 OKX 创建只具备交易权限的 API Key，禁止提现权限。
2. 启动后端和前端，登录系统。
3. 在「API 配置」中添加并激活 OKX API Key，建议先启用模拟模式。
4. 配置 Telegram 通知，确认 critical alert 可收到。
5. 配置全局风控：最大敞口、每日最大亏损、最大运行任务数、最大日交易次数。
6. 创建任务时配置：
   - 交易对、周期、方向
   - 策略条件
   - 下单数量或金额
   - TP/SL 模式
   - 单笔最大金额、任务最大敞口、冷却时间、限价单超时、最大滑点
   - 勾选“我确认该任务允许进入真实资金交易”
7. 先在 OKX 模拟盘无人值守运行至少 24 小时。
8. 小资金灰度运行，确认开仓、保护、平仓、PnL、告警和审计日志都正确。

## 安全与风控行为

- 未勾选实盘确认的任务不能启动。
- 系统处于紧急停止或 degraded 模式时禁止启动任务和新开仓。
- 同一信号会生成稳定 `client_order_id`，重复触发不会重复下单。
- 市价主单成交后必须提交交易所端止损保护。
- 止损保护失败会重试 3 次；仍失败则自动保护性市价平仓。
- 平仓会写入 `close_price`、`close_exchange_order_id`、`realized_pnl`、`fee`、`closed_at`、`close_reason`。
- 订单对账循环约每 30 秒运行一次；连续失败 3 次进入 degraded 模式。
- `POST /api/risk/emergency-stop` 会暂停所有 running 任务并尝试撤销 OKX 挂单。
- `POST /api/risk/emergency-resume` 需要 `EMERGENCY_PASSWORD` 或 `LOGIN_PASSWORD`。
- JWT 最大有效期为 24 小时。
- API Key 不通过任何 HTTP 接口返回明文或密文，只返回脱敏 hint。

## API 概览

除 `/api/health` 和 `/api/login` 外，所有 API 均需 `Authorization: Bearer <token>`。

| 接口 | 方法 | 说明 |
|------|------|------|
| `/api/login` | POST | 登录并获取 JWT |
| `/api/health` | GET | 进程存活检查 |
| `/api/system/ready` | GET | 数据库、指标、调度器、对账 ready 状态 |
| `/api/tasks` | GET/POST | 任务列表与创建 |
| `/api/tasks/:id/start` | POST | 启动任务，执行实盘确认与风控前置校验 |
| `/api/tasks/:id/pause` | POST | 暂停任务 |
| `/api/tasks/:id/stop` | POST | 停止任务 |
| `/api/orders` | GET | 订单列表 |
| `/api/orders/:id/close` | POST | 手动市价平仓 |
| `/api/orders/:id/cancel` | POST | 撤销待成交或部分成交挂单 |
| `/api/orders/reconcile/status` | GET | 对账状态与 orphaned 订单 |
| `/api/orders/positions/overview` | GET | 持仓概览 |
| `/api/orders/pnl/summary` | GET | PnL 汇总 |
| `/api/apikeys` | GET/POST | API Key 管理，返回脱敏信息 |
| `/api/risk/status` | GET | 风控状态 |
| `/api/risk/config` | PUT | 更新全局风控配置 |
| `/api/risk/emergency-stop` | POST | 紧急停止 |
| `/api/risk/emergency-resume` | POST | 解除紧急停止，需要密码 |
| `/api/indicators/*` | GET | 指标、K 线、交易对、周期等只读数据 |
| `/api/notification/telegram/*` | GET/POST | Telegram 通知配置与测试 |
| `/api/backtest/run` | POST | 简化回测接口 |

## 项目结构

```text
├── backend/
│   ├── src/
│   │   ├── middleware/   # 鉴权、限流
│   │   ├── models/       # SQLite 初始化
│   │   ├── routes/       # REST API
│   │   ├── services/     # OKX、策略执行、风控、告警、审计、指标
│   │   └── index.js      # 入口、路由、调度器启动、优雅关闭
│   ├── .env.example
│   └── package.json
├── frontend/
│   ├── src/
│   │   ├── pages/        # 任务、详情、API Key、通知配置
│   │   ├── services/     # Axios API 层
│   │   └── App.jsx
│   ├── .env.example
│   └── package.json
├── docs/
└── README.md
```

## 开发与验证

```bash
# 后端测试
cd backend
npm test -- --runInBand

# 前端生产构建
cd frontend
npm run build
```

如果本地 Node 版本变化导致 `better-sqlite3` 原生模块 ABI 不匹配，可在 `backend/` 下执行：

```bash
npm rebuild better-sqlite3
```

## 当前限制

- MVP 仅支持 OKX 现货单账户。
- 不支持合约、杠杆、多账户、多交易所。
- 回测接口仍是简化版，不能作为实盘策略有效性的唯一依据。
- 生产环境空数据库会因缺少激活 API Key 被拒绝启动；新部署时应先以开发/初始化流程配置凭证，再切换生产模式。

## License

MIT
