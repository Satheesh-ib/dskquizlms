'use strict';
/**
 * Scheduler — node-cron based recurring background tasks
 * ──────────────────────────────────────────────────────────────────────────────
 *
 * Registered tasks:
 *
 *  ┌─ Every 10 min ──  expireOffers()        PENDING offers past expiry_date
 *  ├─ Every 10 min ──  expireJobs()           ACTIVE/PAUSED jobs past expires_at
 *  ├─ Every hour   ──  sendInterviewReminders() 24h-before email+notification
 *  ├─ 09:00 daily  ──  sendOfferExpiryReminders() offers expiring tomorrow
 *  └─ 02:00 daily  ──  cleanupOldNotifications() prune read notifications > 90 days
 *
 * All tasks are wrapped in try/catch — a failing task never crashes the server.
 */

const cron   = require('node-cron');
const pool   = require('../config/db');
const logger = require('../utils/logger');

// Lazy-requires avoid circular-import issues at module-load time
const getEmailQueue = () => require('./emailQueue').addEmailJob;
const getNotifQueue = () => require('./notificationQueue').queueNotification;

// ── Helpers ───────────────────────────────────────────────────────────────────
function fmtDate(date, opts) {
  // toLocaleString (not toLocaleDateString) — the latter ignores hour/minute options
  return new Date(date).toLocaleString('en-GB', opts || {
    weekday: 'long', day: 'numeric', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

// ── Task 1: Expire offers ─────────────────────────────────────────────────────
async function expireOffers() {
  try {
    const result = await pool.query(
      `UPDATE offers
          SET status = 'EXPIRED', updated_at = NOW()
        WHERE status = 'PENDING' AND expiry_date < CURRENT_DATE
        RETURNING offer_id, application_id, job_id, candidate_id`
    );
    if (!result.rowCount) return;

    logger.info(`[Scheduler] expireOffers — ${result.rowCount} offer(s) expired`);

    // Notify each candidate and their employer team
    const addEmail = getEmailQueue();
    const queueN   = getNotifQueue();

    for (const row of result.rows) {
      // Resolve details
      const details = await pool.query(
        `SELECT j.job_title, j.employer_id,
                u.name AS candidate_name, u.email AS candidate_email, u.id AS candidate_user_id
         FROM jobs j
         JOIN candidates c ON c.candidate_id = $1
         JOIN users u ON u.id = c.user_id
         WHERE j.job_id = $2`,
        [row.candidate_id, row.job_id]
      );
      if (!details.rows[0]) continue;
      const { job_title, employer_id, candidate_name, candidate_email, candidate_user_id } = details.rows[0];

      // In-app notification → candidate
      await queueN({
        recipient_id: candidate_user_id,
        type : 'SYSTEM',
        title: `⏰ Offer expired — ${job_title}`,
        body : `Your offer for <strong>${job_title}</strong> has expired without a response.`,
        meta : { offer_id: row.offer_id, job_id: row.job_id, application_id: row.application_id },
      }).catch(e => logger.error('[Scheduler] expireOffers notify error:', e.message));

      // Email → candidate
      await addEmail({
        to      : candidate_email,
        subject : `Offer expired — ${job_title}`,
        html    : `<p>Hi ${candidate_name},</p><p>Your offer for <strong>${job_title}</strong> has expired as it was not responded to before the deadline.</p><p>If you are still interested in this position, please contact the employer directly.</p>`,
        text    : `Hi ${candidate_name},\n\nYour offer for ${job_title} has expired.`,
      }).catch(e => logger.error('[Scheduler] expireOffers email error:', e.message));
    }
  } catch (err) {
    logger.error('[Scheduler] expireOffers failed:', err.message);
  }
}

// ── Task 2: Expire jobs ───────────────────────────────────────────────────────
async function expireJobs() {
  try {
    const result = await pool.query(
      `UPDATE jobs
          SET status = 'EXPIRED', updated_at = NOW()
        WHERE status IN ('ACTIVE', 'PAUSED')
          AND expiry_date IS NOT NULL
          AND expiry_date < CURRENT_DATE
        RETURNING job_id, job_title, employer_id`
    );
    if (!result.rowCount) return;

    logger.info(`[Scheduler] expireJobs — ${result.rowCount} job(s) expired`);

    const { queueTeamNotification } = require('./notificationQueue');

    for (const row of result.rows) {
      await queueTeamNotification(row.employer_id, {
        type : 'SYSTEM',
        title: `📋 Job posting expired — ${row.job_title}`,
        body : `The job posting <strong>${row.job_title}</strong> has automatically expired and is no longer visible to candidates.`,
        meta : { job_id: row.job_id },
      }).catch(e => logger.error('[Scheduler] expireJobs notify error:', e.message));
    }
  } catch (err) {
    logger.error('[Scheduler] expireJobs failed:', err.message);
  }
}

// ── Task 3: Interview reminders (24 h before) ─────────────────────────────────
async function sendInterviewReminders() {
  try {
    // Find SCHEDULED interviews in the 23–25 h window that haven't been reminded
    const result = await pool.query(
      `SELECT is_.interview_id, is_.scheduled_at, is_.interview_type, is_.meeting_link,
              j.job_title,
              u.name AS candidate_name, u.email AS candidate_email, u.id AS candidate_user_id,
              a.application_id
       FROM interview_schedule is_
       JOIN applications a  ON a.application_id = is_.application_id
       JOIN jobs j          ON j.job_id = a.job_id
       JOIN candidates c    ON c.candidate_id = a.candidate_id
       JOIN users u         ON u.id = c.user_id
       WHERE is_.status = 'SCHEDULED'
         AND is_.reminder_sent = FALSE
         AND is_.scheduled_at BETWEEN NOW() + INTERVAL '23 hours'
                                  AND NOW() + INTERVAL '25 hours'`
    );
    if (!result.rowCount) return;

    logger.info(`[Scheduler] sendInterviewReminders — ${result.rowCount} reminder(s) to send`);

    const addEmail = getEmailQueue();
    const queueN   = getNotifQueue();

    for (const row of result.rows) {
      const dateFmt  = fmtDate(row.scheduled_at);
      const modeLabel = (row.interview_type || 'VIDEO').toLowerCase();

      // Email reminder
      await addEmail({
        to      : row.candidate_email,
        subject : `Reminder: Your interview tomorrow — ${row.job_title}`,
        html    : `
          <h2>Hi ${row.candidate_name},</h2>
          <p>This is a reminder that your <strong>${modeLabel}</strong> interview for
             <strong>${row.job_title}</strong> is scheduled for <strong>${dateFmt}</strong>.</p>
          ${row.meeting_link
            ? `<p><a href="${row.meeting_link}" style="background:#1F3864;color:#fff;padding:12px 24px;border-radius:6px;text-decoration:none;display:inline-block;">Join Meeting</a></p>`
            : ''}
          <p style="color:#888;font-size:13px">Please be on time and prepared. Good luck!</p>`,
        text    : `Hi ${row.candidate_name},\n\nReminder: ${modeLabel} interview for ${row.job_title}\nDate: ${dateFmt}${row.meeting_link ? '\nJoin: ' + row.meeting_link : ''}\n\nGood luck!`,
      }).catch(e => logger.error('[Scheduler] interview email error:', e.message));

      // In-app notification
      await queueN({
        recipient_id: row.candidate_user_id,
        type : 'INTERVIEW_SCHEDULED',
        title: `⏰ Interview reminder — ${row.job_title}`,
        body : `Your ${modeLabel} interview is <strong>tomorrow at ${new Date(row.scheduled_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</strong>.${row.meeting_link ? ' Your join link is ready.' : ''}`,
        meta : { interview_id: row.interview_id, application_id: row.application_id, meeting_link: row.meeting_link || null },
      }).catch(e => logger.error('[Scheduler] interview notif error:', e.message));

      // Mark reminder sent
      await pool.query(
        'UPDATE interview_schedule SET reminder_sent = TRUE, reminder_sent_at = NOW() WHERE interview_id = $1',
        [row.interview_id]
      );
    }
  } catch (err) {
    logger.error('[Scheduler] sendInterviewReminders failed:', err.message);
  }
}

// ── Task 4: Offer expiry reminders (expiring tomorrow) ────────────────────────
async function sendOfferExpiryReminders() {
  try {
    const result = await pool.query(
      `SELECT o.offer_id, o.application_id, o.job_id, o.expiry_date,
              j.job_title,
              u.name AS candidate_name, u.email AS candidate_email, u.id AS candidate_user_id
       FROM offers o
       JOIN jobs j       ON j.job_id       = o.job_id
       JOIN candidates c ON c.candidate_id = o.candidate_id
       JOIN users u      ON u.id           = c.user_id
       WHERE o.status = 'PENDING'
         AND o.offer_reminder_sent = FALSE
         AND o.expiry_date = CURRENT_DATE + INTERVAL '1 day'`
    );
    if (!result.rowCount) return;

    logger.info(`[Scheduler] sendOfferExpiryReminders — ${result.rowCount} reminder(s) to send`);

    const addEmail = getEmailQueue();
    const queueN   = getNotifQueue();
    const offerUrl = process.env.PLATFORM_URL || 'http://localhost:5000';

    for (const row of result.rows) {
      const expiryFmt = new Date(row.expiry_date).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
      const offerLink = `${offerUrl}/offers/${row.application_id}`;

      // Email
      await addEmail({
        to      : row.candidate_email,
        subject : `Offer expiring tomorrow — ${row.job_title}`,
        html    : `
          <h2>Hi ${row.candidate_name},</h2>
          <p>Your offer for <strong>${row.job_title}</strong> is expiring <strong>tomorrow (${expiryFmt})</strong>.</p>
          <p>Please log in to accept or decline before the deadline.</p>
          <p><a href="${offerLink}" style="background:#1F3864;color:#fff;padding:12px 24px;border-radius:6px;text-decoration:none;display:inline-block;">View Offer</a></p>`,
        text    : `Hi ${row.candidate_name},\n\nYour offer for ${row.job_title} expires tomorrow (${expiryFmt}).\n\nView it here: ${offerLink}`,
      }).catch(e => logger.error('[Scheduler] offer expiry email error:', e.message));

      // In-app notification
      await queueN({
        recipient_id: row.candidate_user_id,
        type : 'OFFER_RECEIVED',
        title: `⚠️ Offer expiring tomorrow — ${row.job_title}`,
        body : `Your offer for <strong>${row.job_title}</strong> expires <strong>tomorrow</strong>. Please respond before it lapses.`,
        meta : { offer_id: row.offer_id, job_id: row.job_id, application_id: row.application_id },
      }).catch(e => logger.error('[Scheduler] offer expiry notif error:', e.message));

      // Mark reminder sent
      await pool.query(
        'UPDATE offers SET offer_reminder_sent = TRUE, offer_reminder_sent_at = NOW() WHERE offer_id = $1',
        [row.offer_id]
      );
    }
  } catch (err) {
    logger.error('[Scheduler] sendOfferExpiryReminders failed:', err.message);
  }
}

// ── Task 5: Prune old read notifications ──────────────────────────────────────
async function cleanupOldNotifications() {
  try {
    const result = await pool.query(
      `DELETE FROM notifications
        WHERE is_read = TRUE
          AND created_at < NOW() - INTERVAL '90 days'`
    );
    if (result.rowCount > 0)
      logger.info(`[Scheduler] cleanupOldNotifications — deleted ${result.rowCount} old notification(s)`);
  } catch (err) {
    logger.error('[Scheduler] cleanupOldNotifications failed:', err.message);
  }
}

// ── Register all cron schedules ───────────────────────────────────────────────
function initScheduler() {
  // Every 10 minutes — auto-expire offers and jobs
  cron.schedule('*/10 * * * *', () => {
    expireOffers();
    expireJobs();
  });

  // Every hour — interview 24 h reminders
  cron.schedule('0 * * * *', () => {
    sendInterviewReminders();
  });

  // Daily 09:00 — offer expiry warnings
  cron.schedule('0 9 * * *', () => {
    sendOfferExpiryReminders();
  });

  // Daily 02:00 — prune old read notifications
  cron.schedule('0 2 * * *', () => {
    cleanupOldNotifications();
  });

  logger.info('[Scheduler] ✓ Cron tasks registered: expiry-check(*/10m), interview-reminders(1h), offer-expiry-reminders(09:00), notification-cleanup(02:00)');
}

module.exports = {
  initScheduler,
  // Exported for manual invocation / testing
  expireOffers,
  expireJobs,
  sendInterviewReminders,
  sendOfferExpiryReminders,
  cleanupOldNotifications,
};
