const axios = require('axios');
const { db } = require('../models/db');

class TelegramService {
  constructor() {
    this.botToken = null;
  }

  // 转义 Markdown 特殊字符
  escapeMarkdown(text) {
    if (!text) return '';
    return text
      .replace(/\\/g, '\\\\')
      .replace(/_/g, '\\_')
      .replace(/\*/g, '\\*')
      .replace(/\[/g, '\\[')
      .replace(/\]/g, '\\]')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)')
      .replace(/~/g, '\\~')
      .replace(/`/g, '\\`')
      .replace(/>/g, '\\>')
      .replace(/#/g, '\\#')
      .replace(/\+/g, '\\+')
      .replace(/=/g, '\\=')
      .replace(/\|/g, '\\|')
      .replace(/{/g, '\\{')
      .replace(/}/g, '\\}');
  }

  // 解析 chat_id，支持群、频道、话题
  // 格式: -1001234567890 (频道/超级群) 或 -1001234567890/123 (话题)
  parseChatId(chatId) {
    const parts = String(chatId).split('/');
    const chat_id = parts[0];
    const thread_id = parts[1] ? parseInt(parts[1], 10) : undefined;
    return { chat_id, thread_id };
  }

  // 从数据库加载配置
  loadConfig() {
    try {
      const row = db.prepare('SELECT * FROM notification_config WHERE id = 1').get();
      if (row) {
        // 环境变量优先于数据库存储的 token，支持 token 轮换
        this.botToken = process.env.TELEGRAM_BOT_TOKEN || row.telegram_bot_token;
        return {
          enabled: row.telegram_enabled === 1,
          channelId: row.telegram_channel_id,
          lastTestResult: row.last_test_result,
          lastTestAt: row.last_test_at,
        };
      }
    } catch (e) {
      console.error('加载 Telegram 配置失败:', e.message);
    }
    // 如果没有数据库配置，仍然从环境变量获取 token
    this.botToken = process.env.TELEGRAM_BOT_TOKEN;
    return { enabled: false, channelId: null };
  }

  // 获取 Bot Token
  getBotToken() {
    if (!this.botToken) {
      this.botToken = process.env.TELEGRAM_BOT_TOKEN;
    }
    return this.botToken;
  }

  // 获取配置
  getConfig() {
    return this.loadConfig();
  }

  // 保存配置
  saveConfig(enabled, channelId) {
    const existing = db.prepare('SELECT id FROM notification_config WHERE id = 1').get();
    if (existing) {
      db.prepare(`
        UPDATE notification_config
        SET telegram_enabled = ?, telegram_channel_id = ?, updated_at = datetime('now')
        WHERE id = 1
      `).run(enabled ? 1 : 0, channelId || null);
    } else {
      db.prepare(`
        INSERT INTO notification_config (id, telegram_enabled, telegram_channel_id, telegram_bot_token)
        VALUES (1, ?, ?, ?)
      `).run(enabled ? 1 : 0, channelId || null, process.env.TELEGRAM_BOT_TOKEN || null);
    }
    return this.loadConfig();
  }

  // 测试连接
  async testConnection(channelId) {
    const token = this.getBotToken();
    if (!token) {
      return { success: false, message: 'Bot Token 未配置' };
    }

    const { chat_id, thread_id } = this.parseChatId(channelId);
    const requestBody = {
      chat_id: chat_id,
      text: '测试消息：Telegram 通知配置成功，当前频道可正常接收任务通知。',
    };
    if (thread_id) {
      requestBody.message_thread_id = thread_id;
    }

    try {
      const response = await axios.post(
        `https://api.telegram.org/bot${token}/sendMessage`,
        requestBody,
        { timeout: 10000 }
      );

      if (response.data.ok) {
        // 保存测试结果
        db.prepare(`
          UPDATE notification_config
          SET last_test_result = ?, last_test_at = datetime('now')
          WHERE id = 1
        `).run('success');

        return { success: true, message: '测试成功，频道可正常接收消息' };
      } else {
        const errorMsg = response.data.description || '未知错误';
        db.prepare(`
          UPDATE notification_config
          SET last_test_result = ?, last_test_at = datetime('now')
          WHERE id = 1
        `).run(`failed: ${errorMsg}`);

        return { success: false, message: this.formatError(errorMsg) };
      }
    } catch (error) {
      const errorMsg = error.response?.data?.description || error.message;
      db.prepare(`
        UPDATE notification_config
        SET last_test_result = ?, last_test_at = datetime('now')
        WHERE id = 1
      `).run(`failed: ${errorMsg}`);

      return { success: false, message: this.formatError(errorMsg) };
    }
  }

  // 格式化错误信息
  formatError(errorMsg) {
    if (errorMsg.includes('chat not found')) return '频道不存在，请检查频道 ID 是否正确';
    if (errorMsg.includes('not enough rights')) return 'Bot 缺少发消息权限，请将 Bot 添加到频道并授予管理员权限';
    if (errorMsg.includes('bot was blocked')) return '用户已屏蔽 Bot';
    if (errorMsg.includes('Forbidden')) return '权限不足，请检查 Bot 是否在频道中';
    return `发送失败: ${errorMsg}`;
  }

  // 发送任务执行结果通知
  async sendTaskNotification(task, result) {
    const config = this.loadConfig();
    if (!config.enabled || !config.channelId) {
      console.log('Telegram 通知未启用或频道 ID 未配置，跳过发送');
      return { success: false, reason: 'not_configured' };
    }

    const token = this.getBotToken();
    if (!token) {
      console.log('Telegram Bot Token 未配置');
      return { success: false, reason: 'no_token' };
    }

    // 构建消息内容
    const statusText = result.success ? '✅ 成功' : '❌ 失败';
    const timeStr = new Date().toLocaleString('zh-CN');

    let message = `*任务执行通知*\n`;
    message += `━━━━━━━━━━━━━━━━━━\n`;
    message += `📋 任务: ${this.escapeMarkdown(task.name)}\n`;
    message += `🔖 ID: ${this.escapeMarkdown(task.id)}\n`;
    message += `📊 状态: ${statusText}\n`;
    message += `⏰ 时间: ${timeStr}\n`;

    if (result.success) {
      message += `💰 交易对: ${this.escapeMarkdown(task.symbol)}\n`;
      message += `📈 方向: ${task.side}\n`;
      if (result.orderId) {
        message += `🔢 订单ID: ${this.escapeMarkdown(result.orderId)}\n`;
      }
    } else {
      message += `📝 原因: ${this.escapeMarkdown(result.error || '未知错误')}\n`;
    }

    const { chat_id, thread_id } = this.parseChatId(config.channelId);
    const requestBody = {
      chat_id: chat_id,
      text: message,
      parse_mode: 'MarkdownV2',
    };
    if (thread_id) {
      requestBody.message_thread_id = thread_id;
    }

    try {
      const response = await axios.post(
        `https://api.telegram.org/bot${token}/sendMessage`,
        requestBody,
        { timeout: 10000 }
      );

      if (response.data.ok) {
        console.log(`Telegram 通知发送成功: ${task.name}`);
        return { success: true };
      } else {
        console.error('Telegram 通知发送失败:', response.data.description);
        return { success: false, reason: response.data.description };
      }
    } catch (error) {
      console.error('Telegram 通知发送异常:', error.message);
      return { success: false, reason: error.message };
    }
  }
}

module.exports = new TelegramService();