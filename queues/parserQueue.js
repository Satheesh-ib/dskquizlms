'use strict';
const Bull = require('bull');
require('dotenv').config();

const redisOpts = {
  host:     process.env.REDIS_HOST || '127.0.0.1',
  port:     parseInt(process.env.REDIS_PORT || '6379'),
  password: process.env.REDIS_PASSWORD || undefined,
};

const resumeParserQueue = new Bull('resume-parser', { redis: redisOpts });

// ── Worker ────────────────────────────────────────────────────────────────────
resumeParserQueue.process(3, async (job) => {   // concurrency: 3
  const { parseResume } = require('../services/parserService');
  return parseResume(job.data);
});

resumeParserQueue.on('completed', (job, result) => {
  console.log(`[ParserQueue] Job ${job.id} completed. parse_id=${result?.parse_id} confidence=${result?.confidence}`);
});

resumeParserQueue.on('failed', (job, err) => {
  console.error(`[ParserQueue] Job ${job.id} failed:`, err.message);
});

module.exports = { resumeParserQueue };
