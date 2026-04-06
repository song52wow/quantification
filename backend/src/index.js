require('dotenv').config();

const express = require('express');
const cors = require('cors');
const { initDatabase } = require('./models/db');
const tasksRouter = require('./routes/tasks');
const ordersRouter = require('./routes/orders');
const apiKeysRouter = require('./routes/apikeys');
const indicatorsRouter = require('./routes/indicators');
const notificationRouter = require('./routes/notification');

// 初始化数据库
initDatabase();

const app = express();
const PORT = process.env.PORT || 3000;

// 中间件
app.use(cors());
app.use(express.json());

// 路由
app.use('/api/tasks', tasksRouter);
app.use('/api/orders', ordersRouter);
app.use('/api/apikeys', apiKeysRouter);
app.use('/api/indicators', indicatorsRouter);
app.use('/api/notification/telegram', notificationRouter);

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