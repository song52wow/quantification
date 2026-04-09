const CryptoJS = require('crypto-js');
const OKXService = require('../../services/okx');

describe('OKXService signing', () => {
  const config = {
    apiKey: 'test-api-key',
    secretKey: 'test-secret-key',
    passphrase: 'test-passphrase',
    simulated: false,
  };

  let service;

  beforeEach(() => {
    service = new OKXService(config);
  });

  describe('_sign', () => {
    test('produces deterministic HMAC-SHA256 signature', () => {
      const sig1 = service._sign('2024-01-01T00:00:00.000Z', 'GET', '/api/v5/account/balance', '');
      const sig2 = service._sign('2024-01-01T00:00:00.000Z', 'GET', '/api/v5/account/balance', '');
      expect(sig1).toBe(sig2);
    });

    test('signature is base64 encoded', () => {
      const sig = service._sign('2024-01-01T00:00:00.000Z', 'GET', '/api/v5/account/balance', '');
      // base64 pattern
      expect(sig).toMatch(/^[A-Za-z0-9+/=]+$/);
    });

    test('different timestamps produce different signatures', () => {
      const sig1 = service._sign('2024-01-01T00:00:00.000Z', 'GET', '/api/v5/account/balance', '');
      const sig2 = service._sign('2024-01-02T00:00:00.000Z', 'GET', '/api/v5/account/balance', '');
      expect(sig1).not.toBe(sig2);
    });

    test('different methods produce different signatures', () => {
      const ts = '2024-01-01T00:00:00.000Z';
      const sig1 = service._sign(ts, 'GET', '/api/v5/trade/order', '');
      const sig2 = service._sign(ts, 'POST', '/api/v5/trade/order', '');
      expect(sig1).not.toBe(sig2);
    });

    test('body is included in signature', () => {
      const ts = '2024-01-01T00:00:00.000Z';
      const sig1 = service._sign(ts, 'POST', '/api/v5/trade/order', '');
      const sig2 = service._sign(ts, 'POST', '/api/v5/trade/order', '{"instId":"BTC-USDT"}');
      expect(sig1).not.toBe(sig2);
    });

    test('manually verified signature', () => {
      const ts = '2024-01-01T00:00:00.000Z';
      const message = ts + 'GET' + '/api/v5/account/balance' + '';
      const expected = CryptoJS.enc.Base64.stringify(CryptoJS.HmacSHA256(message, 'test-secret-key'));
      const sig = service._sign(ts, 'GET', '/api/v5/account/balance', '');
      expect(sig).toBe(expected);
    });
  });

  describe('_getHeaders', () => {
    test('returns all required OKX headers', () => {
      const headers = service._getHeaders('GET', '/api/v5/account/balance', '');
      expect(headers['Content-Type']).toBe('application/json');
      expect(headers['OK-ACCESS-KEY']).toBe('test-api-key');
      expect(headers['OK-ACCESS-SIGN']).toBeDefined();
      expect(headers['OK-ACCESS-TIMESTAMP']).toBeDefined();
      expect(headers['OK-ACCESS-PASSPHRASE']).toBe('test-passphrase');
    });

    test('timestamp is ISO format', () => {
      const headers = service._getHeaders('GET', '/api/v5/account/balance', '');
      const ts = new Date(headers['OK-ACCESS-TIMESTAMP']);
      expect(ts.getTime()).not.toBeNaN();
    });
  });

  describe('simulated mode', () => {
    test('constructor sets simulated flag', () => {
      const simService = new OKXService({ ...config, simulated: true });
      expect(simService.simulated).toBe(true);
    });

    test('simulated=true adds x-simulated-trading header', () => {
      const simService = new OKXService({ ...config, simulated: true });
      const headers = simService._getHeaders('GET', '/api/v5/account/balance', '');
      expect(headers['x-simulated-trading']).toBe('1');
    });

    test('simulated=false does NOT add x-simulated-trading header', () => {
      const realService = new OKXService({ ...config, simulated: false });
      const headers = realService._getHeaders('GET', '/api/v5/account/balance', '');
      expect(headers['x-simulated-trading']).toBeUndefined();
    });
  });
});
