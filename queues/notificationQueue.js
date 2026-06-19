'use strict';
/**
 * In-App Notification Job Queue
 * ──────────────────────────────────────────────────────────────────────────────
 * Bull queue that persists in-app notifications to the DB asynchronously.
 * Replaces the raw setImmediate() pattern with a proper retried queue.
 *
 * Job types
 *  • SINGLE   — one notification for one recipient_id
 *  • TEAM     — notify all users that belong to employer_id
 *
 * Retry strategy  : 3 attempts, fixed 1 s delay
 * Concurrency     : 10
 */

const Bull   = require('bull');
const pool   = require('../config/db');
const logger = require('../utils/logger');

const redisOpts = {
  host    : process.env.REDIS_HOST     || '127.0.0.1',
  port    : parseInt(process.env.REDIS_PORT  || '6379'),
  password: process.env.REDIS_PASSWORD || undefined,
};

// ── Queue ─────────────────────────────────────────────────────────────────────
const notifQueue = new Bull('in-app-notification', {
  redis: redisOpts,
  defaultJobOptions: {
    attempts         : 3,
    backoff          : { type: 'fixed', delay: 1000 },
    removeOnComplete : 50,
    removeOnFail     : 100,
  },
});

// ── DB insert helper ──────────────────────────────────────────────────────────
async function insertNotification(recipient_id, type, title, body, meta) {
  await pool.query(
    `INSERT INTO notifications
       (recipient_id, type, title, body, meta, channel, sent_at, created_at)
     VALUES ($1, $2, $3, $4, $5, 'IN_APP', NOW(), NOW())`,
    [recipient_id, type, title, body || null, JSON.stringify(meta || {})]
  );
}

// ── Processor ─────────────────────────────────────────────────────────────────
notifQueue.process(10, async (job) => {
  const { jobType } = job.data;

  // ── SINGLE notification ──────────────────────────────────────────────────
  if (!jobType || jobType === 'SINGLE') {
    const { recipient_id, type, title, body, meta } = job.data;
    if (!recipient_id || !type || !title) throw new Error('Missing required fields: recipient_id, type, title');
    await insertNotification(recipient_id, type, title, body, meta);
    return { recipient_id };
  }

  // ── TEAM notification ────────────────────────────────────────────────────
  if (jobType === 'TEAM') {
    const { employer_id, type, title, body, meta } = job.data;
    if (!employer_id) throw new Error('Missing required field: employer_id');

    const users = await pool.query(
      'SELECT id FROM users WHERE employer_id = $1 AND deleted_at IS NULL',
      [employer_id]
    );

    await Promise.all(
      users.rows.map(u => insertNotification(u.id, type, title, body, meta))
    );
    return { employer_id, count: users.rows.length };
  }

  throw new Error(`Unknown jobType: ${jobType}`);
});

// ── Events ────────────────────────────────────────────────────────────────────
notifQueue.on('completed', (job, result) => {
  if (result?.count !== undefined) {
    logger.info(`[NotifQueue] ✓ Job ${job.id} TEAM → employer ${result.employer_id} (${result.count} users)`);
  } else {
    logger.info(`[NotifQueue] ✓ Job ${job.id} SINGLE → recipient ${result?.recipient_id}`);
  }
});

notifQueue.on('failed', (job, err) => {
  logger.error(`[NotifQueue] ✗ Job ${job.id} failed (attempt ${job.attemptsMade}): ${err.message}`);
});

notifQueue.on('error', (err) => {
  logger.error(`[NotifQueue] Queue error: ${err.message}`);
});

// ── Helpers (match utils/notify.js API for easy migration) ───────────────────
/**
 * Queue a single in-app notification.
 * @param {{ recipient_id, type, title, body?, meta? }} opts
 */
async function queueNotification({ recipient_id, type, title, body = null, meta = {} }) {
  return notifQueue.add({ jobType: 'SINGLE', recipient_id, type, title, body, meta });
}

/**
 * Queue notifications for every member of an employer's team.
 * @param {number} employer_id
 * @param {{ type, title, body?, meta? }} opts
 */
async function queueTeamNotification(employer_id, { type, title, body = null, meta = {} }) {
  return notifQueue.add({ jobType: 'TEAM', employer_id, type, title, body, meta });
}

module.exports = { notifQueue, queueNotification, queueTeamNotification };
