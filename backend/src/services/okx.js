const axios = require('axios');
const CryptoJS = require('crypto-js');

class OKXService {
  constructor(config) {
    this.apiKey = config.apiKey;
    this.secretKey = config.secretKey;
    this.passphrase = config.passphrase;
    this.baseURL = 'https://www.okx.com';
    this.simulated = config.simulated || false;
  }

  // 生成签名
  _sign(timestamp, method, requestPath, body = '') {
    const message = timestamp + method + requestPath + body;
    const signature = CryptoJS.enc.Base64.stringify(CryptoJS.HmacSHA256(message, this.secretKey));
    return signature;
  }

  // 生成请求头
  _getHeaders(method, requestPath, body = '') {
    const timestamp = new Date().toISOString();
    const signature = this._sign(timestamp, method, requestPath, body);

    return {
      'Content-Type': 'application/json',
      'OK-ACCESS-KEY': this.apiKey,
      'OK-ACCESS-SIGN': signature,
      'OK-ACCESS-TIMESTAMP': timestamp,
      'OK-ACCESS-PASSPHRASE': this.passphrase,
    };
  }

  // 发送请求
  async _request(method, requestPath, body = null) {
    if (this.simulated) {
      return this._simulateRequest(method, requestPath, body);
    }

    const headers = this._getHeaders(method, requestPath, body ? JSON.stringify(body) : '');
    const url = this.baseURL + requestPath;

    try {
      const response = await axios({
        method,
        url,
        headers,
        data: body,
        timeout: 10000,
      });
      return response.data;
    } catch (error) {
      console.error('OKX API Error:', error.message);
      throw error;
    }
  }

  // 模拟请求（测试环境）
  _simulateRequest(method, requestPath, body) {
    console.log(`[Simulated] ${method} ${requestPath}`, body);
    return {
      code: '0',
      msg: '',
      data: [{
        ordId: 'sim_' + Date.now(),
        ordIdStr: 'sim_' + Date.now(),
        sCode: '0',
        sMsg: 'success',
      }]
    };
  }

  // 获取账户余额
  async getBalance() {
    const requestPath = '/api/v5/account/balance';
    const result = await this._request('GET', requestPath);

    if (result.code === '0') {
      const balances = result.data[0]?.details || [];
      const usdtBalance = balances.find(b => b.ccy === 'USDT');
      return {
        available: usdtBalance?.availBal || '0',
        frozen: usdtBalance?.frozenBal || '0',
        all: usdtBalance?.totalBal || '0',
      };
    }
    throw new Error(result.msg || '获取余额失败');
  }

  // 现货下单
  async placeOrder(symbol, side, orderType, price, quantity, takeProfitPrice = null, stopLossPrice = null) {
    const requestPath = '/api/v5/trade/order';
    const instId = symbol.replace('-', '-');

    // 构建止盈止损参数
    const orderBody = {
      instId: symbol,
      tdMode: 'cash',
      side: side,
      ordType: orderType,
      sz: quantity.toString(),
    };

    if (orderType === 'limit') {
      orderBody.px = price.toString();
    }

    // 添加止盈止损
    if (takeProfitPrice || stopLossPrice) {
      orderBody.tpTriggerPx = takeProfitPrice?.toString() || '';
      orderBody.tpOrdPx = takeProfitPrice?.toString() || '-1';
      orderBody.slTriggerPx = stopLossPrice?.toString() || '';
      orderBody.slOrdPx = stopLossPrice?.toString() || '-1';
    }

    const result = await this._request('POST', requestPath, [orderBody]);

    if (result.code === '0' && result.data[0]?.sCode === '0') {
      return {
        orderId: result.data[0].ordId,
        orderIdStr: result.data[0].ordIdStr,
        status: 'success',
      };
    }

    throw new Error(result.data[0]?.sMsg || result.msg || '下单失败');
  }

  // 市价买入
  async marketBuy(symbol, quantity, takeProfitPrice = null, stopLossPrice = null) {
    return this.placeOrder(symbol, 'buy', 'market', null, quantity, takeProfitPrice, stopLossPrice);
  }

  // 市价卖出
  async marketSell(symbol, quantity, takeProfitPrice = null, stopLossPrice = null) {
    return this.placeOrder(symbol, 'sell', 'market', null, quantity, takeProfitPrice, stopLossPrice);
  }

  // 限价买入
  async limitBuy(symbol, price, quantity, takeProfitPrice = null, stopLossPrice = null) {
    return this.placeOrder(symbol, 'buy', 'limit', price, quantity, takeProfitPrice, stopLossPrice);
  }

  // 限价卖出
  async limitSell(symbol, price, quantity, takeProfitPrice = null, stopLossPrice = null) {
    return this.placeOrder(symbol, 'sell', 'limit', price, quantity, takeProfitPrice, stopLossPrice);
  }

  // 查询订单
  async getOrder(symbol, orderId) {
    const requestPath = `/api/v5/trade/order?instId=${symbol}&ordId=${orderId}`;
    const result = await this._request('GET', requestPath);

    if (result.code === '0' && result.data.length > 0) {
      const order = result.data[0];
      return {
        orderId: order.ordId,
        status: order.state,
        filledQty: order.accFillSz,
        avgPrice: order.avgPx,
      };
    }
    throw new Error(result.msg || '查询订单失败');
  }

  // 撤销订单
  async cancelOrder(symbol, orderId) {
    const requestPath = '/api/v5/trade/cancel-order';
    const result = await this._request('POST', requestPath, [{
      instId: symbol,
      ordId: orderId,
    }]);

    if (result.code === '0' && result.data[0]?.sCode === '0') {
      return { success: true };
    }
    throw new Error(result.data[0]?.sMsg || result.msg || '撤销订单失败');
  }

  // 获取交易对信息
  async getInstrument(symbol) {
    const requestPath = `/api/v5/public/instruments?instId=${symbol}&instType=SPOT`;
    const result = await this._request('GET', requestPath);

    if (result.code === '0' && result.data.length > 0) {
      return result.data[0];
    }
    throw new Error(result.msg || '获取交易对信息失败');
  }

  // 测试连接
  async testConnection() {
    try {
      await this.getBalance();
      return { success: true, message: '连接成功' };
    } catch (error) {
      return { success: false, message: error.message };
    }
  }
}

module.exports = OKXService;