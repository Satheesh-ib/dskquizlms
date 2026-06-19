'use strict';
/**
 * Email Job Queue
 * ──────────────────────────────────────────────────────────────────────────────
 * Bull queue that processes outbound emails asynchronously.
 * Controllers / utils add jobs via  emailQueue.add(payload).
 * The processor calls sendMail() from config/email.js.
 *
 * Retry strategy  : 3 attempts, exponential back-off (2 s → 4 s → 8 s)
 * Concurrency     : 5 parallel jobs
 * History kept    : 100 completed, 200 failed (in Redis)
 */

const Bull   = require('bull');
const logger = require('../utils/logger');

// ── Redis connection (shared opts, no persistent client needed) ───────────────
const redisOpts = {
  host    : process.env.REDIS_HOST     || '127.0.0.1',
  port    : parseInt(process.env.REDIS_PORT  || '6379'),
  password: process.env.REDIS_PASSWORD || undefined,
};

// ── Queue definition ──────────────────────────────────────────────────────────
const emailQueue = new Bull('email', {
  redis: redisOpts,
  defaultJobOptions: {
    attempts         : 3,
    backoff          : { type: 'exponential', delay: 2000 },
    removeOnComplete : 100,
    removeOnFail     : 200,
  },
});

// ── Processor (runs inside same process — concurrency 5) ─────────────────────
emailQueue.process(5, async (job) => {
  // Lazy-require to avoid circular imports during module load
  const { sendMail } = require('../config/email');
  const { to, subject, html, text } = job.data;

  if (!to || !subject) throw new Error('Missing required fields: to, subject');

  const result = await sendMail({ to, subject, html, text });
  if (!result.success) throw new Error(result.error || 'sendMail returned failure');

  return { messageId: result.messageId };
});

// ── Queue events ──────────────────────────────────────────────────────────────
emailQueue.on('completed', (job) => {
  logger.info(`[EmailQueue] ✓ Job ${job.id} delivered → ${job.data.to}`);
});

emailQueue.on('failed', (job, err) => {
  logger.error(`[EmailQueue] ✗ Job ${job.id} failed (attempt ${job.attemptsMade}/${job.opts.attempts}) → ${job.data.to}: ${err.message}`);
});

emailQueue.on('stalled', (job) => {
  logger.warn(`[EmailQueue] ⚠ Job ${job.id} stalled — will be retried`);
});

emailQueue.on('error', (err) => {
  logger.error(`[EmailQueue] Queue error: ${err.message}`);
});

// ── Helper: add a mail job (same API signature as sendMail for drop-in use) ──
/**
 * @param {{ to: string, subject: string, html?: string, text?: string }} mailOpts
 * @param {object} [jobOpts]  — Bull job options override
 * @returns {Promise<Bull.Job>}
 */
async function addEmailJob(mailOpts, jobOpts = {}) {
  return emailQueue.add(mailOpts, jobOpts);
}

module.exports = { emailQueue, addEmailJob };
