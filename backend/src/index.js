require('dotenv').config();

const express = require('express');
const cors = require('cors');
const { initDatabase } = require('./models/db');
const tasksRouter = require('./routes/tasks');
const ordersRouter = require('./routes/orders');
const apiKeysRouter = require('./routes/apikeys');
const indicatorsRouter = require('./routes/indicators');
const notificationRouter = require('./routes/notification');
const riskRouter = require('./routes/risk');
const backtestRouter = require('./routes/backtest');
const { authRequired } = require('./middleware/auth');

// 验证 ENCRYPTION_KEY（仅在非模拟模式且有加密数据时）
if (process.env.ENCRYPTION_KEY) {
  console.log('[Security] ENCRYPTION_KEY is configured');
} else {
  console.log('[Security] WARNING: ENCRYPTION_KEY not set - using default key for development only');
}

// 初始化数据库
initDatabase();

const app = express();
const PORT = process.env.PORT || 3000;

// CORS 白名单配置
const corsOrigins = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(',').map(s => s.trim())
  : [];

const corsOptions = corsOrigins.length > 0
  ? {
      origin: (origin, callback) => {
        // 允许没有 origin 的请求（如 Postman、curl）
        if (!origin || corsOrigins.includes(origin)) {
          callback(null, true);
        } else {
          callback(new Error(`CORS blocked: ${origin} not in whitelist`));
        }
      }
    }
  : {};

app.use(cors(corsOptions));
app.use(express.json());

// 路由（高风险操作需要认证）
app.use('/api/tasks', authRequired, tasksRouter);
app.use('/api/orders', authRequired, ordersRouter);
app.use('/api/apikeys', authRequired, apiKeysRouter);
app.use('/api/risk', authRequired, riskRouter);
app.use('/api/indicators', indicatorsRouter); // 指标只读，不需要认证
app.use('/api/notification/telegram', notificationRouter); // 通知配置可按需保护
app.use('/api/backtest', authRequired, backtestRouter); // 回测需要认证

// 健康检查
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// 启动任务调度器
const { startTaskScheduler } = require('./services/taskRunner');
startTaskScheduler();

// 启动服务器
app.listen(PORT, () => {
  console.log(`量化交易系统后端服务已启动: http://localhost:${PORT}`);
});