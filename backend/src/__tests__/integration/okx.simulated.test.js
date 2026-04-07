const OKXService = require('../../services/okx');

describe('OKXService simulated mode', () => {
  let service;

  beforeEach(() => {
    service = new OKXService({
      apiKey: 'sim-api-key',
      secretKey: 'sim-secret-key',
      passphrase: 'sim-passphrase',
      simulated: true,
    });
  });

  test('marketBuy returns success with sim_ orderId', async () => {
    const r = await service.marketBuy('BTC-USDT', 0.001);
    expect(r.status).toBe('success');
    expect(r.orderId).toMatch(/^sim_/);
  });

  test('marketSell returns success', async () => {
    const r = await service.marketSell('BTC-USDT', 0.001);
    expect(r.status).toBe('success');
  });

  test('limitBuy returns success', async () => {
    const r = await service.limitBuy('BTC-USDT', 69000, 0.001);
    expect(r.status).toBe('success');
  });

  test('limitSell returns success', async () => {
    const r = await service.limitSell('BTC-USDT', 69000, 0.001);
    expect(r.status).toBe('success');
  });

  test('limitBuy with TP/SL passes through simulated', async () => {
    const r = await service.limitBuy('BTC-USDT', 69000, 0.001, 72000, 67000);
    expect(r.status).toBe('success');
    expect(r.orderId).toMatch(/^sim_/);
  });

  test('getBalance returns zero balances in simulated mode', async () => {
    const r = await service.getBalance();
    expect(r.available).toBe('0');
    expect(r.frozen).toBe('0');
    expect(r.all).toBe('0');
  });

  test('cancelOrder returns success', async () => {
    const r = await service.cancelOrder('BTC-USDT', 'sim_123');
    expect(r.success).toBe(true);
  });

  test('getOrder returns order data', async () => {
    const r = await service.getOrder('BTC-USDT', 'sim_123');
    expect(r.orderId).toMatch(/^sim_/);
  });

  test('getInstrument returns instrument data', async () => {
    const r = await service.getInstrument('BTC-USDT');
    expect(r.ordId).toBeDefined(); // simulated response shape
  });

  test('testConnection succeeds in simulated mode', async () => {
    const r = await service.testConnection();
    expect(r.success).toBe(true);
  });
});

describe('OKXService real mode (mocked HTTP)', () => {
  const axios = require('axios');
  const MockAdapter = require('axios-mock-adapter');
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

  test('placeOrder sends correct request body structure', async () => {
    mock.onPost('https://www.okx.com/api/v5/trade/order').reply(200, {
      code: '0',
      msg: '',
      data: [{ ordId: '12345', ordIdStr: '12345', sCode: '0', sMsg: 'success' }],
    });

    const r = await service.placeOrder('BTC-USDT', 'buy', 'limit', 69000, 0.001, 72000, 67000);
    expect(r.orderId).toBe('12345');

    const reqBody = JSON.parse(mock.history.post[0].data);
    expect(reqBody[0].instId).toBe('BTC-USDT');
    expect(reqBody[0].tdMode).toBe('cash');
    expect(reqBody[0].side).toBe('buy');
    expect(reqBody[0].ordType).toBe('limit');
    expect(reqBody[0].sz).toBe('0.001');
    expect(reqBody[0].px).toBe('69000');
    expect(reqBody[0].tpTriggerPx).toBe('72000');
    expect(reqBody[0].slTriggerPx).toBe('67000');
  });

  test('placeOrder without TP/SL omits those fields', async () => {
    mock.onPost('https://www.okx.com/api/v5/trade/order').reply(200, {
      code: '0', msg: '', data: [{ ordId: '12345', ordIdStr: '12345', sCode: '0', sMsg: 'success' }],
    });

    await service.placeOrder('BTC-USDT', 'buy', 'market', null, 0.001);
    const reqBody = JSON.parse(mock.history.post[0].data);
    expect(reqBody[0].tpTriggerPx).toBeUndefined();
    expect(reqBody[0].slTriggerPx).toBeUndefined();
  });

  test('market order omits price', async () => {
    mock.onPost('https://www.okx.com/api/v5/trade/order').reply(200, {
      code: '0', msg: '', data: [{ ordId: '12345', ordIdStr: '12345', sCode: '0', sMsg: 'success' }],
    });

    await service.marketBuy('BTC-USDT', 0.001);
    const reqBody = JSON.parse(mock.history.post[0].data);
    expect(reqBody[0].ordType).toBe('market');
    expect(reqBody[0].px).toBeUndefined();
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

  test('cancelOrder returns success', async () => {
    mock.onPost(/\/api\/v5\/trade\/cancel-order/).reply(200, {
      code: '0', msg: '', data: [{ sCode: '0', sMsg: 'success' }],
    });

    const r = await service.cancelOrder('BTC-USDT', '999');
    expect(r.success).toBe(true);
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

  test('API error response throws', async () => {
    mock.onPost('https://www.okx.com/api/v5/trade/order').reply(200, {
      code: '0', msg: '', data: [{ ordId: '123', sCode: '51001', sMsg: 'Insufficient balance' }],
    });

    await expect(service.marketBuy('BTC-USDT', 10)).rejects.toThrow('Insufficient balance');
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
