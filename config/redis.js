'use strict';
const Redis = require('ioredis');
require('dotenv').config();

const redisConfig = {
  host:            process.env.REDIS_HOST || '127.0.0.1',
  port:            parseInt(process.env.REDIS_PORT || '6379'),
  password:        process.env.REDIS_PASSWORD || undefined,
  retryStrategy:   (times) => Math.min(times * 100, 3000),
  maxRetriesPerRequest: 3,
  lazyConnect:     true,
};

const redis = new Redis(redisConfig);

redis.on('connect', () => console.log('[Redis] Connected'));
redis.on('error',   (err) => console.error('[Redis] Error:', err.message));
redis.on('close',   () => console.warn('[Redis] Connection closed'));

// Key helpers — centralised so key format never diverges across modules
const keys = {
  otpEmail:       (email)  => `otp:email:${email}`,
  session:        (userId) => `session:${userId}`,
  masterCache:    (type)   => `master:${type}`,
  rateLimit:      (ip)     => `rl:${ip}`,
  quizToken:      (token)  => `quiz_token:${token}`,
  candidateCache: (id)     => `candidate:${id}`,
  jobCache:       (id)     => `job:${id}`,
};

module.exports = { redis, keys };
