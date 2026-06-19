'use strict';
/**
 * In-app notification utility
 * ──────────────────────────────────────────────────────────────────────────────
 * Tries to route through the Bull notification queue (retried, persisted).
 * Falls back to a direct DB insert if the queue is unavailable (Redis down, etc.)
 *
 * Both functions are fire-and-forget — they never throw; errors are logged.
 */

const pool   = require('../config/db');
const logger = require('./logger');

// ── Lazy queue loader (avoids circular-import at module load) ─────────────────
let _queueN, _queueTeam;
function getQueueN() {
  if (_queueN === undefined) {
    try { _queueN = require('../queues/notificationQueue').queueNotification; }
    catch (_) { _queueN = null; }
  }
  return _queueN;
}
function getQueueTeam() {
  if (_queueTeam === undefined) {
    try { _queueTeam = require('../queues/notificationQueue').queueTeamNotification; }
    catch (_) { _queueTeam = null; }
  }
  return _queueTeam;
}

// ── Direct DB insert fallback ─────────────────────────────────────────────────
async function directInsert(recipient_id, type, title, body, meta) {
  await pool.query(
    `INSERT INTO notifications
       (recipient_id, type, title, body, meta, channel, sent_at, created_at)
     VALUES ($1, $2, $3, $4, $5, 'IN_APP', NOW(), NOW())`,
    [recipient_id, type, title, body || null, JSON.stringify(meta || {})]
  );
}

/**
 * Create a single in-app notification.
 * Routes through the Bull queue; direct-insert fallback on queue failure.
 *
 * @param {object}  opts
 * @param {number}  opts.recipient_id  — users.id of the person to notify
 * @param {string}  opts.type          — STAGE_UPDATE | APPLICATION_RECEIVED | OFFER_RECEIVED
 *                                       | INTERVIEW_SCHEDULED | QUIZ_INVITE | SYSTEM
 * @param {string}  opts.title         — short headline (≤200 chars)
 * @param {string}  [opts.body]        — supporting detail (HTML allowed)
 * @param {object}  [opts.meta]        — { job_id, application_id, offer_id, … }
 */
async function createNotification({ recipient_id, type, title, body = null, meta = {} }) {
  if (!recipient_id || !type || !title) return;

  const queueN = getQueueN();
  if (queueN) {
    try {
      await queueN({ recipient_id, type, title, body, meta });
      return;
    } catch (err) {
      logger.warn(`[notify] Queue unavailable (${err.message}), falling back to direct insert`);
    }
  }

  // Fallback — direct DB insert
  try {
    await directInsert(recipient_id, type, title, body, meta);
  } catch (err) {
    logger.error('[notify] createNotification (direct) failed:', err.message);
  }
}

/**
 * Notify every active member of an employer's team.
 * Routes through the Bull TEAM job; direct-fanout fallback on queue failure.
 *
 * @param {number} employer_id
 * @param {{ type, title, body?, meta? }} opts
 */
async function notifyEmployerTeam(employer_id, { type, title, body = null, meta = {} }) {
  if (!employer_id) return;

  const queueTeam = getQueueTeam();
  if (queueTeam) {
    try {
      await queueTeam(employer_id, { type, title, body, meta });
      return;
    } catch (err) {
      logger.warn(`[notify] Team queue unavailable (${err.message}), falling back to direct fanout`);
    }
  }

  // Fallback — direct fanout
  try {
    const result = await pool.query(
      'SELECT id FROM users WHERE employer_id = $1 AND deleted_at IS NULL',
      [employer_id]
    );
    await Promise.all(
      result.rows.map(u => directInsert(u.id, type, title, body, meta))
    );
  } catch (err) {
    logger.error('[notify] notifyEmployerTeam (direct) failed:', err.message);
  }
}

module.exports = { createNotification, notifyEmployerTeam };
