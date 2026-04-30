const CryptoJS = require('crypto-js');

function getEncryptionKey() {
  const key = process.env.ENCRYPTION_KEY;
  if (key) return key;
  if (process.env.NODE_ENV !== 'production') return 'quant-secret-key';
  throw new Error('ENCRYPTION_KEY environment variable is required but not set');
}

function encrypt(text) {
  if (text == null) return null;
  return CryptoJS.AES.encrypt(text, getEncryptionKey()).toString();
}

function decrypt(ciphertext) {
  if (!ciphertext) return null;
  try {
    const bytes = CryptoJS.AES.decrypt(ciphertext, getEncryptionKey());
    return bytes.toString(CryptoJS.enc.Utf8) || null;
  } catch (e) {
    return null;
  }
}

module.exports = {
  getEncryptionKey,
  encrypt,
  decrypt,
};
