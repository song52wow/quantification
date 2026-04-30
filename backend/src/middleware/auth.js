const CryptoJS = require('crypto-js');

// 简单的 JWT-like token 验证（HS256）
// token 格式: base64(header).base64(payload).base64(signature)
const MAX_TOKEN_TTL_SECONDS = 24 * 60 * 60;

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV !== 'production') return 'dev-jwt-secret';
    throw new Error('JWT_SECRET environment variable is required but not set');
  }
  return secret;
}

function createToken(payload, secret = getJwtSecret()) {
  const now = Math.floor(Date.now() / 1000);
  const requestedIat = Number(payload.iat || now);
  const requestedExp = Number(payload.exp || now + MAX_TOKEN_TTL_SECONDS);
  const normalizedPayload = {
    ...payload,
    iat: requestedIat,
    exp: Math.min(requestedExp, now + MAX_TOKEN_TTL_SECONDS),
  };
  const header = { alg: 'HS256', typ: 'JWT' };
  const headerEncoded = CryptoJS.enc.Base64.stringify(CryptoJS.enc.Utf8.parse(JSON.stringify(header)));
  const payloadEncoded = CryptoJS.enc.Base64.stringify(CryptoJS.enc.Utf8.parse(JSON.stringify(normalizedPayload)));

  const signature = CryptoJS.HmacSHA256(`${headerEncoded}.${payloadEncoded}`, secret);
  const signatureEncoded = CryptoJS.enc.Base64.stringify(signature);

  return `${headerEncoded}.${payloadEncoded}.${signatureEncoded}`;
}

function verifyToken(token, secret = getJwtSecret()) {
  try {
    const [headerEncoded, payloadEncoded, signatureEncoded] = token.split('.');

    // 验证签名
    const expectedSignature = CryptoJS.HmacSHA256(`${headerEncoded}.${payloadEncoded}`, secret);
    const expectedSignatureStr = CryptoJS.enc.Base64.stringify(expectedSignature);

    if (signatureEncoded !== expectedSignatureStr) {
      return null;
    }

    // 解析 payload
    const payload = JSON.parse(CryptoJS.enc.Utf8.stringify(CryptoJS.enc.Base64.parse(payloadEncoded)));

    // 检查过期
    if (payload.exp && payload.exp < Date.now() / 1000) {
      return null;
    }
    if (!payload.exp || payload.exp - (payload.iat || 0) > MAX_TOKEN_TTL_SECONDS) {
      return null;
    }

    return payload;
  } catch (e) {
    return null;
  }
}

// 认证中间件
function authRequired(req, res, next) {
  // 跳过 health check
  if (req.path === '/health') {
    return next();
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, error: 'Authorization required' });
  }

  const token = authHeader.substring(7);
  const payload = verifyToken(token);

  if (!payload) {
    return res.status(401).json({ success: false, error: 'Invalid or expired token' });
  }

  // 将用户信息附加到请求
  req.user = payload;
  next();
}

// 简单的 RBAC：检查角色
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ success: false, error: 'Authentication required' });
    }

    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ success: false, error: 'Insufficient permissions' });
    }

    next();
  };
}

module.exports = {
  createToken,
  verifyToken,
  authRequired,
  requireRole,
  MAX_TOKEN_TTL_SECONDS,
};
