require('dotenv').config();

const express = require('express');
const cors = require('cors');
const dbModule = require('./models/db');
const { initDatabase } = dbModule;
const tasksRouter = require('./routes/tasks');
const ordersRouter = require('./routes/orders');
const apiKeysRouter = require('./routes/apikeys');
const indicatorsRouter = require('./routes/indicators');
const notificationRouter = require('./routes/notification');
const riskRouter = require('./routes/risk');
const backtestRouter = require('./routes/backtest');
const systemRouter = require('./routes/system');
const { authRequired, createToken } = require('./middleware/auth');
const { loginLimiter, writeLimiter, publicLimiter } = require('./middleware/rateLimit');
const { validateProductionReadiness } = require('./services/startup');
const { logAudit } = require('./services/audit');

// 验证 ENCRYPTION_KEY（仅在非模拟模式且有加密数据时）
if (process.env.ENCRYPTION_KEY) {
  console.log('[Security] ENCRYPTION_KEY is configured');
} else {
  console.log('[Security] WARNING: ENCRYPTION_KEY not set - using default key for development only');
}

// 初始化数据库
initDatabase();
validateProductionReadiness();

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
app.use(publicLimiter);

const writeMethods = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
app.use((req, res, next) => {
  if (writeMethods.has(req.method) && req.path !== '/api/login') {
    return writeLimiter(req, res, next);
  }
  return next();
});

// 路由（高风险操作需要认证）
app.use('/api/tasks', authRequired, tasksRouter);
app.use('/api/orders', authRequired, ordersRouter);
app.use('/api/apikeys', authRequired, apiKeysRouter);
app.use('/api/risk', authRequired, riskRouter);
app.use('/api/indicators', authRequired, indicatorsRouter);
app.use('/api/notification/telegram', authRequired, notificationRouter);
app.use('/api/backtest', authRequired, backtestRouter); // 回测需要认证
app.use('/api/system', authRequired, systemRouter);

// 健康检查
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// 登录获取 token（开发模式：固定密码，生产模式需改为真实认证）
const LOGIN_PASSWORD = process.env.LOGIN_PASSWORD || (process.env.NODE_ENV === 'production' ? undefined : 'admin');
app.post('/api/login', loginLimiter, (req, res) => {
  const { password } = req.body;
  if (password !== LOGIN_PASSWORD) {
    logAudit('login_failed', { ip: req.ip });
    return res.status(401).json({ success: false, error: 'Invalid password' });
  }
  const now = Date.now() / 1000;
  const token = createToken({ role: 'admin', iat: now, exp: now + 86400 });
  logAudit('login_success', { ip: req.ip }, 'admin');
  res.json({ success: true, token });
});

// 启动任务调度器
const { startTaskScheduler, stopTaskScheduler } = require('./services/taskRunner');
startTaskScheduler();

// 启动服务器
const server = app.listen(PORT, () => {
  console.log(`量化交易系统后端服务已启动: http://localhost:${PORT}`);
});

function shutdown(signal) {
  console.log(`[Shutdown] Received ${signal}, stopping scheduler and closing database`);
  stopTaskScheduler();
  server.close(() => {
    try {
      dbModule.db.close();
    } catch (error) {
      console.error('[Shutdown] DB close failed:', error.message);
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (reason) => {
  console.error('[Process] Unhandled rejection:', reason);
});
process.on('uncaughtException', (error) => {
  console.error('[Process] Uncaught exception:', error);
  shutdown('uncaughtException');
});
