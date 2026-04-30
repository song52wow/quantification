const dbModule = require('../models/db');
const { decrypt } = require('./secrets');

function getActiveApiKeyRow() {
  return dbModule.db.prepare('SELECT * FROM api_keys WHERE is_active = 1 ORDER BY created_at DESC LIMIT 1').get() || null;
}

function toCredentials(row, options = {}) {
  if (!row) return null;
  return {
    apiKey: decrypt(row.api_key),
    secretKey: decrypt(row.secret_key),
    passphrase: row.passphrase ? decrypt(row.passphrase) : null,
    exchange: row.exchange,
    simulated: row.simulated === 1,
    offlineSimulated: options.offlineSimulated ?? row.simulated === 1,
  };
}

function getActiveApiKey(options = {}) {
  return toCredentials(getActiveApiKeyRow(), options);
}

module.exports = {
  getActiveApiKey,
  getActiveApiKeyRow,
  toCredentials,
};
