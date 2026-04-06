const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const CryptoJS = require('crypto-js');
const { db } = require('../models/db');
const OKXService = require('../services/okx');

// 加密 API Key
function encrypt(text, key = 'quant-secret-key') {
  return CryptoJS.AES.encrypt(text, key).toString();
}

// 解密 API Key
function decrypt(ciphertext, key = 'quant-secret-key') {
  const bytes = CryptoJS.AES.decrypt(ciphertext, key);
  return bytes.toString(CryptoJS.enc.Utf8);
}

// 获取当前激活的 API Key
function getActiveApiKey() {
  const row = db.prepare('SELECT * FROM api_keys WHERE is_active = 1 ORDER BY created_at DESC LIMIT 1').get();
  return row;
}

// 获取所有 API Keys
router.get('/', (req, res) => {
  try {
    const keys = db.prepare('SELECT id, exchange, remark, is_active, created_at, updated_at FROM api_keys ORDER BY created_at DESC').all();
    // 不返回明文密钥
    res.json({ success: true, data: keys });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 获取单个 API Key
router.get('/:id', (req, res) => {
  try {
    const key = db.prepare('SELECT * FROM api_keys WHERE id = ?').get(req.params.id);
    if (!key) {
      return res.status(404).json({ success: false, error: 'API Key 不存在' });
    }
    // 返回脱敏的密钥
    res.json({
      success: true,
      data: {
        ...key,
        api_key: key.api_key.substring(0, 8) + '****',
        secret_key: '********',
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 创建 API Key
router.post('/', (req, res) => {
  try {
    const { exchange, api_key, secret_key, passphrase, remark, simulated } = req.body;

    // 模拟模式可以不需要真实的 API Key
    if (!simulated && (!api_key || !secret_key)) {
      return res.status(400).json({ success: false, error: 'API Key 和 Secret Key 不能为空' });
    }

    const id = uuidv4();

    // 加密存储
    const encryptedApiKey = api_key ? encrypt(api_key) : null;
    const encryptedSecretKey = secret_key ? encrypt(secret_key) : null;
    const encryptedPassphrase = passphrase ? encrypt(passphrase) : null;

    db.prepare(`
      INSERT INTO api_keys (id, exchange, api_key, secret_key, passphrase, remark, simulated)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, exchange || 'okx', encryptedApiKey, encryptedSecretKey, encryptedPassphrase, remark, simulated ? 1 : 0);

    res.json({ success: true, data: { id } });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 更新 API Key
router.put('/:id', (req, res) => {
  try {
    const { api_key, secret_key, passphrase, remark, simulated } = req.body;
    const existing = db.prepare('SELECT * FROM api_keys WHERE id = ?').get(req.params.id);

    if (!existing) {
      return res.status(404).json({ success: false, error: 'API Key 不存在' });
    }

    const updates = [];
    const values = [];

    if (api_key) {
      updates.push('api_key = ?');
      values.push(encrypt(api_key));
    }
    if (secret_key) {
      updates.push('secret_key = ?');
      values.push(encrypt(secret_key));
    }
    if (passphrase !== undefined) {
      updates.push('passphrase = ?');
      values.push(passphrase ? encrypt(passphrase) : null);
    }
    if (remark !== undefined) {
      updates.push('remark = ?');
      values.push(remark);
    }
    if (simulated !== undefined) {
      updates.push('simulated = ?');
      values.push(simulated ? 1 : 0);
    }

    updates.push("updated_at = datetime('now')");
    values.push(req.params.id);

    db.prepare(`UPDATE api_keys SET ${updates.join(', ')} WHERE id = ?`).run(...values);

    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 删除 API Key
router.delete('/:id', (req, res) => {
  try {
    db.prepare('DELETE FROM api_keys WHERE id = ?').run(req.params.id);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 设置激活的 API Key
router.post('/:id/activate', (req, res) => {
  try {
    // 先取消所有激活状态
    db.prepare('UPDATE api_keys SET is_active = 0').run();
    // 激活指定 Key
    db.prepare('UPDATE api_keys SET is_active = 1, updated_at = datetime("now") WHERE id = ?').run(req.params.id);

    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 测试连接
router.post('/test', (req, res) => {
  try {
    const { api_key, secret_key, passphrase, simulated } = req.body;

    if (simulated) {
      return res.json({ success: true, message: '模拟模式连接成功' });
    }

    if (!api_key || !secret_key) {
      return res.status(400).json({ success: false, error: 'API Key 和 Secret Key 不能为空' });
    }

    const okxService = new OKXService({ api_key, secret_key, passphrase, simulated: false });

    okxService.testConnection().then(result => {
      res.json(result);
    }).catch(error => {
      res.json({ success: false, message: error.message });
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 获取当前激活的 API Key 明文（内部使用）
router.get('/active/credentials', (req, res) => {
  try {
    const key = getActiveApiKey();
    if (!key) {
      return res.status(404).json({ success: false, error: '未配置 API Key' });
    }

    res.json({
      success: true,
      data: {
        apiKey: decrypt(key.api_key),
        secretKey: decrypt(key.secret_key),
        passphrase: key.passphrase ? decrypt(key.passphrase) : null,
        exchange: key.exchange,
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

module.exports = router;