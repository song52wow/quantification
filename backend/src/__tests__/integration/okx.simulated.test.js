const OKXService = require('../../services/okx');
const axios = require('axios');
const MockAdapter = require('axios-mock-adapter');

describe('OKXService simulated mode (x-simulated-trading header)', () => {
  let mock;
  let service;

  beforeEach(() => {
    mock = new MockAdapter(axios);
    service = new OKXService({
      apiKey: 'sim-api-key',
      secretKey: 'sim-secret-key',
      passphrase: 'sim-passphrase',
      simulated: true,
    });
  });

  afterEach(() => {
    mock.restore();
  });

  test('getBalance sends x-simulated-trading: 1 header', async () => {
    mock.onGet(/\/api\/v5\/account\/balance/).reply((config) => {
      expect(config.headers['x-simulated-trading']).toBe('1');
      return [200, {
        code: '0', msg: '', data: [{ details: [{ ccy: 'USDT', availBal: '1000', frozenBal: '0', totalBal: '1000' }] }],
      }];
    });

    const r = await service.getBalance();
    expect(r.available).toBe('1000');
  });

  test('testConnection succeeds with simulated header', async () => {
    mock.onGet(/\/api\/v5\/account\/balance/).reply(200, {
      code: '0', msg: '', data: [{ details: [{ ccy: 'USDT', availBal: '500', frozenBal: '0', totalBal: '500' }] }],
    });

    const r = await service.testConnection();
    expect(r.success).toBe(true);
  });

  test('placeOrder sends x-simulated-trading header', async () => {
    mock.onPost('https://www.okx.com/api/v5/trade/order').reply(200, {
      code: '0', msg: '', data: [{ ordId: '12345', ordIdStr: '12345', sCode: '0', sMsg: 'success' }],
    });

    const r = await service.marketBuy('BTC-USDT', 0.001);
    expect(r.orderId).toBe('12345');

    const headers = mock.history.post[0].headers;
    expect(headers['x-simulated-trading']).toBe('1');
  });
});

describe('OKXService real mode (mocked HTTP)', () => {
  let mock;
  let service;

  beforeEach(() => {
    mock = new MockAdapter(axios);
    service = new OKXService({
      apiKey: 'real-api-key',
      secretKey: 'real-secret-key',
      passphrase: 'real-passphrase',
      simulated: false,
    });
  });

  afterEach(() => {
    mock.restore();
  });

  test('placeOrder sends correct request body structure (single object, not array)', async () => {
    mock.onPost('https://www.okx.com/api/v5/trade/order').reply(200, {
      code: '0', msg: '', data: [{ ordId: '12345', ordIdStr: '12345', sCode: '0', sMsg: 'success' }],
    });

    const r = await service.placeOrder('BTC-USDT', 'buy', 'limit', 69000, 0.001, 72000, 67000);
    expect(r.orderId).toBe('12345');

    const reqBody = JSON.parse(mock.history.post[0].data);
    // 单笔下单 body 应该是对象，不是数组
    expect(Array.isArray(reqBody)).toBe(false);
    expect(reqBody.instId).toBe('BTC-USDT');
    expect(reqBody.tdMode).toBe('cash');
    expect(reqBody.side).toBe('buy');
    expect(reqBody.ordType).toBe('limit');
    expect(reqBody.sz).toBe('0.001');
    expect(reqBody.px).toBe('69000');
    expect(reqBody.tpTriggerPx).toBe('72000');
    expect(reqBody.slTriggerPx).toBe('67000');
  });

  test('placeOrder without TP/SL omits those fields', async () => {
    mock.onPost('https://www.okx.com/api/v5/trade/order').reply(200, {
      code: '0', msg: '', data: [{ ordId: '12345', ordIdStr: '12345', sCode: '0', sMsg: 'success' }],
    });

    await service.placeOrder('BTC-USDT', 'buy', 'market', null, 0.001);
    const reqBody = JSON.parse(mock.history.post[0].data);
    expect(reqBody.tpTriggerPx).toBeUndefined();
    expect(reqBody.slTriggerPx).toBeUndefined();
  });

  test('market order omits price', async () => {
    mock.onPost('https://www.okx.com/api/v5/trade/order').reply(200, {
      code: '0', msg: '', data: [{ ordId: '12345', ordIdStr: '12345', sCode: '0', sMsg: 'success' }],
    });

    await service.marketBuy('BTC-USDT', 0.001);
    const reqBody = JSON.parse(mock.history.post[0].data);
    expect(reqBody.ordType).toBe('market');
    expect(reqBody.px).toBeUndefined();
  });

  test('real mode does NOT include x-simulated-trading header', async () => {
    mock.onGet(/\/api\/v5\/account\/balance/).reply(200, {
      code: '0', msg: '', data: [{ details: [{ ccy: 'USDT', availBal: '1000', frozenBal: '0', totalBal: '1000' }] }],
    });

    await service.getBalance();
    const headers = mock.history.get[0].headers;
    expect(headers['x-simulated-trading']).toBeUndefined();
  });

  test('headers include OK-ACCESS-KEY, SIGN, TIMESTAMP, PASSPHRASE', async () => {
    mock.onGet(/\/api\/v5\/account\/balance/).reply(200, {
      code: '0', msg: '', data: [{ details: [{ ccy: 'USDT', availBal: '1000', frozenBal: '0', totalBal: '1000' }] }],
    });

    await service.getBalance();
    const headers = mock.history.get[0].headers;
    expect(headers['OK-ACCESS-KEY']).toBe('real-api-key');
    expect(headers['OK-ACCESS-SIGN']).toBeDefined();
    expect(headers['OK-ACCESS-TIMESTAMP']).toBeDefined();
    expect(headers['OK-ACCESS-PASSPHRASE']).toBe('real-passphrase');
  });

  test('getBalance returns parsed USDT balance', async () => {
    mock.onGet(/\/api\/v5\/account\/balance/).reply(200, {
      code: '0', msg: '', data: [{ details: [{ ccy: 'USDT', availBal: '500', frozenBal: '100', totalBal: '600' }] }],
    });

    const r = await service.getBalance();
    expect(r.available).toBe('500');
    expect(r.frozen).toBe('100');
    expect(r.all).toBe('600');
  });

  test('getBalance throws on API error', async () => {
    mock.onGet(/\/api\/v5\/account\/balance/).reply(200, {
      code: '1', msg: 'Invalid API key', data: [],
    });

    await expect(service.getBalance()).rejects.toThrow('Invalid API key');
  });

  test('getOrder returns parsed order', async () => {
    mock.onGet(/\/api\/v5\/trade\/order/).reply(200, {
      code: '0', msg: '', data: [{ ordId: '999', state: 'filled', accFillSz: '0.001', avgPx: '69000' }],
    });

    const r = await service.getOrder('BTC-USDT', '999');
    expect(r.orderId).toBe('999');
    expect(r.status).toBe('filled');
    expect(r.filledQty).toBe('0.001');
    expect(r.avgPrice).toBe('69000');
  });

  test('cancelOrder sends single object body', async () => {
    mock.onPost(/\/api\/v5\/trade\/cancel-order/).reply(200, {
      code: '0', msg: '', data: [{ sCode: '0', sMsg: 'success' }],
    });

    const r = await service.cancelOrder('BTC-USDT', '999');
    expect(r.success).toBe(true);

    const reqBody = JSON.parse(mock.history.post[0].data);
    expect(Array.isArray(reqBody)).toBe(false);
    expect(reqBody.instId).toBe('BTC-USDT');
    expect(reqBody.ordId).toBe('999');
  });

  test('cancelOrder throws on failure', async () => {
    mock.onPost(/\/api\/v5\/trade\/cancel-order/).reply(200, {
      code: '0', msg: '', data: [{ sCode: '1', sMsg: 'Order not found' }],
    });

    await expect(service.cancelOrder('BTC-USDT', '999')).rejects.toThrow('Order not found');
  });

  test('getInstrument returns instrument data', async () => {
    mock.onGet(/\/api\/v5\/public\/instruments/).reply(200, {
      code: '0', msg: '', data: [{ instId: 'BTC-USDT', minSz: '0.00001' }],
    });

    const r = await service.getInstrument('BTC-USDT');
    expect(r.instId).toBe('BTC-USDT');
  });

  test('API error response includes OKX error code', async () => {
    mock.onPost('https://www.okx.com/api/v5/trade/order').reply(200, {
      code: '0', msg: '', data: [{ ordId: '123', sCode: '51001', sMsg: 'Insufficient balance' }],
    });

    await expect(service.marketBuy('BTC-USDT', 10)).rejects.toThrow('Insufficient balance');
  });

  test('HTTP 401 error includes OKX error details', async () => {
    mock.onGet(/\/api\/v5\/account\/balance/).reply(401, {
      code: '50103', msg: 'Invalid sign', error_message: 'Invalid OK-ACCESS-SIGN',
    });

    await expect(service.getBalance()).rejects.toThrow('OKX 50103');
  });

  test('network error throws', async () => {
    mock.onGet(/\/api\/v5\/account\/balance/).networkError();

    await expect(service.getBalance()).rejects.toThrow();
  });

  test('getInstrument throws on empty data', async () => {
    mock.onGet(/\/api\/v5\/public\/instruments/).reply(200, {
      code: '0', msg: '', data: [],
    });

    await expect(service.getInstrument('INVALID-USDT')).rejects.toThrow();
  });
});
