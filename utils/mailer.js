'use strict';
/**
 * Queue-aware mailer — drop-in replacement for sendMail()
 * ──────────────────────────────────────────────────────────────────────────────
 * Usage (controllers / utils):
 *
 *   const { queueMail, templates } = require('../utils/mailer');
 *   queueMail({ to: email, ...templates.stageUpdate({...}) });
 *
 * Behaviour:
 *  1. Adds an email job to the Bull queue (async, retried, non-blocking)
 *  2. If the queue is unavailable (Redis down, etc.) falls back to direct
 *     sendMail() so emails still go out during queue outages.
 *
 * The `templates` re-export means controllers only need to import from here —
 * no need to import config/email.js separately.
 */

const logger = require('./logger');

// Lazy-load the queue to avoid circular-import issues at module load time
let _addEmailJob;
function getQueue() {
  if (!_addEmailJob) {
    try { _addEmailJob = require('../queues/emailQueue').addEmailJob; }
    catch (_) { _addEmailJob = null; }
  }
  return _addEmailJob;
}

/**
 * Send an email via the job queue (with direct-send fallback).
 *
 * @param {{ to: string, subject: string, html?: string, text?: string }} opts
 * @returns {Promise<void>}  — resolves when the job is queued (not delivered)
 */
async function queueMail({ to, subject, html, text }) {
  const addJob = getQueue();

  if (addJob) {
    try {
      await addJob({ to, subject, html, text });
      return;
    } catch (err) {
      logger.warn(`[Mailer] Queue unavailable (${err.message}), falling back to direct send`);
    }
  }

  // Fallback — send directly (blocking but safe)
  const { sendMail } = require('../config/email');
  const result = await sendMail({ to, subject, html, text });
  if (!result.success) {
    logger.error(`[Mailer] Direct send failed for ${to}: ${result.error}`);
  }
}

// Re-export templates so callers only need one import
const { templates } = require('../config/email');

module.exports = { queueMail, templates };
