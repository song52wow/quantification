const dbModule = require('../models/db');

function validateProductionReadiness() {
  if (process.env.NODE_ENV !== 'production') {
    return;
  }

  const required = ['ENCRYPTION_KEY', 'JWT_SECRET', 'LOGIN_PASSWORD', 'CORS_ORIGINS', 'INDICATOR_API_URL'];
  const missing = required.filter(name => !process.env[name]);
  if (missing.length > 0) {
    throw new Error(`Production startup blocked. Missing required env vars: ${missing.join(', ')}`);
  }

  if (process.env.LOGIN_PASSWORD === 'admin') {
    throw new Error('Production startup blocked. LOGIN_PASSWORD must not be the default value.');
  }

  const forbiddenDefaults = {
    ENCRYPTION_KEY: ['replace-with-a-long-random-string', 'your-secret-key', 'change-me'],
    JWT_SECRET: ['replace-with-a-long-random-jwt-secret', 'your-jwt-secret', 'change-me'],
  };
  for (const [name, values] of Object.entries(forbiddenDefaults)) {
    if (values.includes(process.env[name])) {
      throw new Error(`Production startup blocked. ${name} must not use the example/default value.`);
    }
  }

  const activeKey = dbModule.db.prepare('SELECT id FROM api_keys WHERE is_active = 1 LIMIT 1').get();
  if (!activeKey) {
    throw new Error('Production startup blocked. At least one active OKX API key is required.');
  }
}

module.exports = { validateProductionReadiness };
