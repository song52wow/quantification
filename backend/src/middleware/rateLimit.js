function createRateLimit({ windowMs, max, message }) {
  const buckets = new Map();
  const cleanupInterval = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets.entries()) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
  }, Math.max(windowMs, 60 * 1000));
  cleanupInterval.unref?.();

  return (req, res, next) => {
    const key = req.ip || req.headers['x-forwarded-for'] || 'unknown';
    const now = Date.now();
    const existing = buckets.get(key);

    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }

    existing.count += 1;
    if (existing.count > max) {
      const retryAfter = Math.ceil((existing.resetAt - now) / 1000);
      res.set('Retry-After', String(retryAfter));
      return res.status(429).json({ success: false, error: message || 'Too many requests' });
    }

    return next();
  };
}

const loginLimiter = createRateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: '登录尝试过于频繁，请稍后再试',
});

const writeLimiter = createRateLimit({
  windowMs: 60 * 1000,
  max: 60,
  message: '写操作过于频繁，请稍后再试',
});

const publicLimiter = createRateLimit({
  windowMs: 60 * 1000,
  max: 240,
  message: '请求过于频繁，请稍后再试',
});

module.exports = {
  createRateLimit,
  loginLimiter,
  writeLimiter,
  publicLimiter,
};
