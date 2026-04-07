const express = require('express');
const router = express.Router();
const telegramService = require('../services/telegram');

// 获取 Telegram 通知配置
router.get('/config', (req, res) => {
  try {
    const config = telegramService.getConfig();
    res.json({ success: true, data: config });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 保存 Telegram 通知配置
router.post('/config', (req, res) => {
  try {
    const { enabled, channelId, notifyLevel } = req.body;

    if (enabled && !channelId) {
      return res.status(400).json({ success: false, error: '启用时必须填写频道 ID' });
    }

    const config = telegramService.saveConfig(enabled, channelId, notifyLevel);
    res.json({ success: true, data: config });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 测试 Telegram 连接
router.post('/test', async (req, res) => {
  try {
    const { channelId } = req.body;

    if (!channelId) {
      return res.status(400).json({ success: false, error: '请输入频道 ID' });
    }

    // 验证频道 ID 格式（支持话题格式：-1001234567890/123）
    if (!channelId.match(/^-?\d+(\/\d+)?$/)) {
      return res.status(400).json({ success: false, error: '频道 ID 格式不正确，应为数字（可带负号），话题格式：频道ID/话题ID' });
    }

    const result = await telegramService.testConnection(channelId);
    res.json(result);
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

module.exports = router;