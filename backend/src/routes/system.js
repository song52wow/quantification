const express = require('express');
const router = express.Router();
const { db } = require('../models/db');
const IndicatorService = require('../services/indicator');
const OKXService = require('../services/okx');
const { getActiveApiKey } = require('../services/apiKeyStore');

const indicatorService = new IndicatorService();

router.get('/ready', async (req, res) => {
  const checks = {
    database: false,
    indicator: false,
    okx: false,
    scheduler: false,
    reconciliation: false,
  };
  const details = {};

  try {
    db.prepare('SELECT 1').get();
    checks.database = true;
  } catch (error) {
    details.database = error.message;
  }

  try {
    checks.indicator = await indicatorService.healthCheck();
  } catch (error) {
    details.indicator = error.message;
  }

  try {
    const apiKey = getActiveApiKey({ offlineSimulated: false });
    if (!apiKey) {
      details.okx = '未配置可用 API Key';
    } else {
      const okxService = new OKXService(apiKey);
      const result = await okxService.testConnection();
      checks.okx = result.success;
      if (!result.success) details.okx = result.message;
    }
  } catch (error) {
    details.okx = error.message;
  }

  const config = db.prepare('SELECT * FROM system_config WHERE id = 1').get() || {};
  checks.scheduler = Boolean(config.last_scheduler_at);
  checks.reconciliation = Boolean(config.last_reconcile_at) && Number(config.reconcile_failures || 0) < 3;

  const ready = Object.values(checks).every(Boolean) && config.emergency_stop !== 1 && config.degraded_mode !== 1;
  res.status(ready ? 200 : 503).json({
    success: ready,
    data: {
      ready,
      checks,
      details,
      emergency_stop: config.emergency_stop === 1,
      degraded_mode: config.degraded_mode === 1,
      degraded_reason: config.degraded_reason,
      last_scheduler_at: config.last_scheduler_at,
      last_reconcile_at: config.last_reconcile_at,
      last_indicator_success_at: config.last_indicator_success_at,
      last_okx_success_at: config.last_okx_success_at,
      okx_failures: config.okx_failures || 0,
      orphaned_orders: db.prepare("SELECT COUNT(*) AS count FROM orders WHERE status = 'orphaned'").get()?.count || 0,
    },
  });
});

module.exports = router;
