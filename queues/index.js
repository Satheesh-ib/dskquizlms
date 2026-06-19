'use strict';
/**
 * Queue Registry
 * ──────────────────────────────────────────────────────────────────────────────
 * Central export for all Bull queues and the node-cron scheduler.
 * Called once at server startup:
 *
 *   const { initQueues } = require('./queues');
 *   initQueues();
 *
 * Queues available:
 *   emailQueue    — outbound email delivery (Bull, concurrency 5, retry ×3)
 *   notifQueue    — in-app notifications (Bull, concurrency 10, retry ×3)
 *   Scheduler     — node-cron periodic tasks (expiry, reminders, cleanup)
 */

const { emailQueue, addEmailJob }              = require('./emailQueue');
const { notifQueue, queueNotification,
        queueTeamNotification }                = require('./notificationQueue');
const { initScheduler }                        = require('./schedulerQueue');
const logger                                   = require('../utils/logger');

let _initialized = false;

/**
 * Bootstrap all queues and start the cron scheduler.
 * Safe to call multiple times — only initialises once.
 */
function initQueues() {
  if (_initialized) return;
  _initialized = true;

  try {
    initScheduler();
    logger.info('[Queues] ✓ Email queue       — ready (concurrency 5, retry ×3 exponential)');
    logger.info('[Queues] ✓ Notification queue — ready (concurrency 10, retry ×3 fixed)');
    logger.info('[Queues] ✓ Scheduler          — cron tasks active');
  } catch (err) {
    // Queue failure must never crash the server — log and continue
    logger.error('[Queues] Initialization error (non-fatal):', err.message);
  }
}

module.exports = {
  initQueues,
  // Queues (for direct job addition from controllers / utils)
  emailQueue,
  notifQueue,
  // Convenience helpers
  addEmailJob,
  queueNotification,
  queueTeamNotification,
};
