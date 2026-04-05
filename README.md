# 量化交易系统

传统量化自动化交易系统（现货版）

## 功能特性

- 支持 OKX 现货交易
- 前端自定义创建交易任务
- 支持挂单同时设置止盈止损
- 指标和 K 线数据来源于 sync-indicator API
- 支持 RSI/EMA/MACD 指标策略

## 技术栈

- 后端：Node.js + Express + SQLite
- 前端：React + Vite

## 快速开始

### 1. 启动 sync-indicator 服务

需要先部署 https://github.com/Robot-Anything/sync-indicator 服务，默认地址：`http://localhost:3001`

### 2. 配置环境变量

```bash
# 后端
cp backend/.env.example backend/.env

# 前端
cp frontend/.env.example frontend/.env
```

根据需要修改 `.env` 文件中的配置。

### 3. 启动后端

```bash
cd backend
npm install
npm start
```

后端服务运行在 http://localhost:3000

### 4. 启动前端

```bash
cd frontend
npm install
npm run dev
```

前端运行在 http://localhost:5173

## 配置

### 环境变量

**后端 (backend/.env)**
| 变量 | 默认值 | 说明 |
|------|--------|------|
| PORT | 3000 | 服务器端口 |
| INDICATOR_API_URL | http://localhost:3001 | sync-indicator API 地址 |
| ENCRYPT_KEY | quant-secret-key | API Key 加密密钥 |

**前端 (frontend/.env)**
| 变量 | 默认值 | 说明 |
|------|--------|------|
| VITE_API_BASE_URL | /api | 后端 API 地址 |

### 配置 API Key

1. 访问前端页面 http://localhost:5173
2. 点击右上角「API 配置」
3. 添加 OKX API Key（建议先开启模拟模式测试）

### 创建任务

1. 点击「创建任务」
2. 选择交易对、K线周期、指标策略
3. 配置交易参数和止盈止损
4. 保存并启动任务

## 项目结构

```
├── backend/           # 后端
│   ├── src/
│   │   ├── services/   # 业务服务
│   │   ├── routes/    # API 路由
│   │   ├── models/    # 数据模型
│   │   └── index.js   # 入口
│   ├── .env.example   # 环境变量示例
│   └── package.json
├── frontend/          # 前端
│   ├── src/
│   │   ├── pages/     # 页面组件
│   │   ├── services/  # API 服务
│   │   └── App.jsx
│   ├── .env.example   # 环境变量示例
│   └── package.json
├── docs/              # 文档
└── README.md
```

## API 接口

| 接口 | 方法 | 说明 |
|------|------|------|
| /api/tasks | GET/POST | 任务 CRUD |
| /api/orders | GET | 订单列表 |
| /api/apikeys | GET/POST | API Key 管理 |
| /api/indicators/symbols | GET | 币种列表 |
| /api/indicators/indicators | GET | 指标数据 |

## 注意事项

- API Key 会被加密存储在本地数据库
- 建议先使用模拟模式测试
- 连续失败 5 次后任务会自动暂停
- 同一个任务 5 分钟内只能下一次订单（防抖）

## License

MIT