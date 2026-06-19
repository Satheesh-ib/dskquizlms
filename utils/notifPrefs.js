'use strict';
/**
 * Notification preference helpers
 * ──────────────────────────────────────────────────────────────────────────────
 * Defines the catalog of notification types and provides:
 *   getPrefsMap(user_id)          → { TYPE: { email, inapp }, … }
 *   checkPref(user_id, type, ch)  → Boolean  (true = send, false = suppressed)
 *   sendNotification(opts)        → unified email+inapp with pref guard
 */

const pool   = require('../config/db');
const logger = require('./logger');

// ── Catalog ───────────────────────────────────────────────────────────────────
// audience: 'CANDIDATE' | 'EMPLOYER' | 'BOTH'
// transactional: true  → always sent regardless of prefs (e.g. password reset)
const NOTIF_CATALOG = [
  // ── Candidate ──────────────────────────────────────────────────────────────
  { type: 'APPLICATION_STATUS',   audience: 'CANDIDATE', label: 'Application status updates',
    desc: 'When your application moves to a new stage or is received by the employer.' },
  { type: 'OFFER_RECEIVED',       audience: 'CANDIDATE', label: 'Offer letters',
    desc: 'When an employer extends a job offer to you.' },
  { type: 'INTERVIEW_SCHEDULED',  audience: 'CANDIDATE', label: 'Interview invitations',
    desc: 'When an interview is scheduled or rescheduled for your application.' },
  { type: 'QUIZ_INVITE',          audience: 'CANDIDATE', label: 'Assessment invitations',
    desc: 'When you are invited to complete a quiz or skills assessment.' },
  { type: 'JOB_INVITE',           audience: 'CANDIDATE', label: 'Job invitations',
    desc: 'When an employer personally invites you to apply for a role.' },
  { type: 'REMINDERS',            audience: 'CANDIDATE', label: 'Reminders',
    desc: 'Interview day reminders and offer expiry alerts.' },

  // ── Employer ───────────────────────────────────────────────────────────────
  { type: 'APPLICATION_RECEIVED', audience: 'EMPLOYER', label: 'New applications',
    desc: 'When a candidate applies for one of your jobs.' },
  { type: 'OFFER_RESPONSE',       audience: 'EMPLOYER', label: 'Offer responses',
    desc: 'When a candidate accepts or declines your job offer.' },
  { type: 'INTERVIEW_SCHEDULED',  audience: 'EMPLOYER', label: 'Interview confirmations',
    desc: 'Confirmations when interviews are booked or rescheduled.' },
  { type: 'SYSTEM',               audience: 'EMPLOYER', label: 'System & account alerts',
    desc: 'Account verification status, subscription renewals, and billing updates.' },
];

// Default — both channels on for everything
const DEFAULT_PREFS = { email: true, inapp: true };

// ── Build a full prefs map for a user ─────────────────────────────────────────
async function getPrefsMap(user_id) {
  const result = await pool.query(
    'SELECT notif_type, email_enabled, inapp_enabled FROM notification_preferences WHERE user_id = $1',
    [user_id]
  );
  const map = {};
  for (const r of result.rows) {
    map[r.notif_type] = { email: r.email_enabled, inapp: r.inapp_enabled };
  }
  return map;
}

// ── Single pref check (defaults to true if no row) ───────────────────────────
async function checkPref(user_id, notif_type, channel) {
  if (!user_id || !notif_type) return true;
  const result = await pool.query(
    `SELECT email_enabled, inapp_enabled FROM notification_preferences
     WHERE user_id = $1 AND notif_type = $2`,
    [user_id, notif_type]
  );
  if (!result.rows[0]) return true;   // no row = both enabled (default)
  return channel === 'email' ? result.rows[0].email_enabled : result.rows[0].inapp_enabled;
}

// ── Upsert a batch of preferences ────────────────────────────────────────────
async function savePrefs(user_id, prefs) {
  // prefs: [{ notif_type, email_enabled, inapp_enabled }, …]
  for (const p of prefs) {
    await pool.query(
      `INSERT INTO notification_preferences (user_id, notif_type, email_enabled, inapp_enabled, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (user_id, notif_type)
       DO UPDATE SET email_enabled = EXCLUDED.email_enabled,
                     inapp_enabled = EXCLUDED.inapp_enabled,
                     updated_at    = NOW()`,
      [user_id, p.notif_type, p.email_enabled !== false, p.inapp_enabled !== false]
    );
  }
}

// ── Unified send: checks prefs then fires email and/or in-app ─────────────────
/**
 * @param {object}  opts
 * @param {number}  opts.recipient_id    — users.id to notify (and check prefs for)
 * @param {string}  opts.notif_type      — catalog type, e.g. 'OFFER_RECEIVED'
 * @param {string}  opts.title           — in-app notification title
 * @param {string}  [opts.body]          — in-app body (HTML)
 * @param {object}  [opts.meta]          — in-app meta payload
 * @param {string}  [opts.email_to]      — recipient email address
 * @param {object}  [opts.email_tpl]     — { subject, html, text } from templates.*()
 * @param {boolean} [opts.transactional] — if true, skip pref check (always send)
 */
async function sendNotification(opts) {
  const {
    recipient_id, notif_type,
    title, body = null, meta = {},
    email_to, email_tpl,
    transactional = false,
  } = opts;

  if (!recipient_id || !notif_type) return;

  let emailOn = true;
  let inappOn = true;

  if (!transactional) {
    // Load both prefs in one query
    const prefRes = await pool.query(
      `SELECT email_enabled, inapp_enabled FROM notification_preferences
       WHERE user_id = $1 AND notif_type = $2`,
      [recipient_id, notif_type]
    ).catch(() => ({ rows: [] }));

    if (prefRes.rows[0]) {
      emailOn = prefRes.rows[0].email_enabled;
      inappOn = prefRes.rows[0].inapp_enabled;
    }
    // No row = defaults (both true)
  }

  // ── Send email ───────────────────────────────────────────────────────────
  if (emailOn && email_to && email_tpl) {
    const { sendMail } = require('../config/email');
    setImmediate(() => {
      sendMail({ to: email_to, ...email_tpl }).catch(err =>
        logger.error('[sendNotification] email failed:', err.message)
      );
    });
  }

  // ── Send in-app ──────────────────────────────────────────────────────────
  if (inappOn && title) {
    const { createNotification } = require('./notify');
    setImmediate(() => {
      createNotification({ recipient_id, type: notif_type, title, body, meta });
    });
  }
}

module.exports = { NOTIF_CATALOG, DEFAULT_PREFS, getPrefsMap, checkPref, savePrefs, sendNotification };
