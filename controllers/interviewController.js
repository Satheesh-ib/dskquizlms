'use strict';
const pool   = require('../config/db');
const crypto = require('crypto');
const { sendMail, templates }  = require('../config/email');
const { createNotification }   = require('../utils/notify');
const { sendNotification }     = require('../utils/notifPrefs');

// ── POST /api/interviews ──────────────────────────────────────────────────────
const scheduleInterview = async (req, res) => {
  const {
    application_id, stage_id, interview_type, scheduled_at,
    duration_minutes, meeting_link, location, interviewer_ids,
  } = req.body;

  if (!application_id || !scheduled_at)
    return res.status(400).json({ error: 'application_id and scheduled_at are required.' });

  try {
    const appRes = await pool.query(
      `SELECT a.*, j.job_title, j.employer_id, j.job_id,
              c.first_name, c.last_name,
              u.id AS candidate_user_id,
              u.email AS candidate_email, u.name AS candidate_name
       FROM applications a
       JOIN jobs j ON j.job_id = a.job_id
       JOIN candidates c ON c.candidate_id = a.candidate_id
       JOIN users u ON u.id = c.user_id
       WHERE a.application_id = $1`,
      [application_id]
    );
    if (!appRes.rows[0]) return res.status(404).json({ error: 'Application not found.' });

    const app = appRes.rows[0];
    if (req.user.role_extended !== 'PLATFORM_ADMIN' && app.employer_id !== req.user.employer_id)
      return res.status(403).json({ error: 'Access denied.' });

    const feedback_token = crypto.randomBytes(24).toString('hex');

    const result = await pool.query(
      `INSERT INTO interview_schedule (application_id, stage_id, interview_type, scheduled_at,
         duration_minutes, meeting_link, location, interviewer_ids, feedback_token, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING interview_id`,
      [application_id, stage_id||null, interview_type||'VIDEO', scheduled_at,
       duration_minutes||60, meeting_link||null, location||null,
       JSON.stringify(interviewer_ids||[]), feedback_token, req.user.id]
    );
    const interview_id    = result.rows[0].interview_id;
    const feedback_link   = `${process.env.PLATFORM_URL}/interview/feedback/${feedback_token}`;

    await pool.query(
      'UPDATE interview_schedule SET candidate_notified = TRUE WHERE interview_id = $1', [interview_id]
    );

    // Email + in-app → candidate (pref-gated on INTERVIEW_SCHEDULED)
    const interviewFmt = new Date(scheduled_at).toLocaleDateString('en-GB',
      { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    setImmediate(() => sendNotification({
      recipient_id : app.candidate_user_id,
      notif_type   : 'INTERVIEW_SCHEDULED',
      title        : `📅 Interview scheduled — ${app.job_title}`,
      body         : `Your ${(interview_type || 'VIDEO').toLowerCase()} interview is on <strong>${interviewFmt}</strong>.${meeting_link ? ' Join link is ready.' : ''}`,
      meta         : {
        application_id, interview_id,
        job_id       : app.job_id,
        scheduled_at,
        meeting_link : meeting_link || null,
      },
      email_to  : app.candidate_email,
      email_tpl : templates.interviewScheduled({
        candidateName : app.candidate_name,
        jobTitle      : app.job_title,
        interviewDate : scheduled_at,
        interviewMode : interview_type || 'VIDEO',
        meetLink      : meeting_link,
      }),
    }));

    res.status(201).json({ interview_id, feedback_link, feedback_token });
  } catch (err) {
    console.error('scheduleInterview error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/interviews/application/:app_id ───────────────────────────────────
const getInterviewsByApplication = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT is.*, u.name AS scheduled_by_name
       FROM interview_schedule is_
       LEFT JOIN users u ON u.id = is_.created_by
       WHERE is_.application_id = $1 ORDER BY is_.scheduled_at`,
      [req.params.app_id]
    );
    res.json({ interviews: result.rows });
  } catch (err) {
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/interviews/feedback/:token  (tokenised — no auth required) ──────
const getInterviewByToken = async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT is_.interview_id, is_.interview_type, is_.scheduled_at,
              is_.duration_minutes, is_.meeting_link, is_.status,
              j.job_title,
              u.name AS candidate_name,
              EXISTS (
                SELECT 1 FROM interview_feedback f WHERE f.interview_id = is_.interview_id
              ) AS has_feedback
       FROM interview_schedule is_
       JOIN applications a  ON a.application_id = is_.application_id
       JOIN jobs j          ON j.job_id         = a.job_id
       JOIN candidates c    ON c.candidate_id   = a.candidate_id
       JOIN users u         ON u.id             = c.user_id
       WHERE is_.feedback_token = $1`,
      [req.params.token]
    );
    if (!r.rows[0]) return res.status(404).json({ error: 'Invalid or expired feedback link.' });
    res.json({ interview: r.rows[0] });
  } catch (err) {
    console.error('getInterviewByToken error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── POST /api/interviews/:id/feedback  (tokenised — no auth required) ─────────
const submitFeedback = async (req, res) => {
  const { token } = req.params;
  const {
    overall_rating, technical_rating, communication_rating,
    recommendation, strengths, improvements, notes,
  } = req.body;

  try {
    const ivRes = await pool.query(
      'SELECT interview_id, status FROM interview_schedule WHERE feedback_token = $1', [token]
    );
    if (!ivRes.rows[0]) return res.status(404).json({ error: 'Invalid or expired feedback link.' });
    const { interview_id, status } = ivRes.rows[0];
    if (status === 'CANCELLED') return res.status(400).json({ error: 'This interview was cancelled.' });

    const existing = await pool.query(
      'SELECT feedback_id FROM interview_feedback WHERE interview_id = $1', [interview_id]
    );
    if (existing.rows[0]) return res.status(409).json({ error: 'Feedback already submitted for this interview.' });

    await pool.query(
      `INSERT INTO interview_feedback (interview_id, overall_rating, technical_rating,
         communication_rating, recommendation, strengths, improvements, notes, submitted_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW())`,
      [interview_id, overall_rating, technical_rating||null, communication_rating||null,
       recommendation||'NEUTRAL', strengths||null, improvements||null, notes||null]
    );
    await pool.query(
      'UPDATE interview_schedule SET status = \'COMPLETED\' WHERE interview_id = $1', [interview_id]
    );
    res.json({ message: 'Feedback submitted. Thank you.' });
  } catch (err) {
    console.error('submitFeedback error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── PATCH /api/interviews/:id  (reschedule / cancel) ─────────────────────────
const updateInterview = async (req, res) => {
  const { scheduled_at, meeting_link, status } = req.body;
  try {
    await pool.query(
      `UPDATE interview_schedule SET
         scheduled_at  = COALESCE($1, scheduled_at),
         meeting_link  = COALESCE($2, meeting_link),
         status        = COALESCE($3, status),
         updated_at    = NOW()
       WHERE interview_id = $4`,
      [scheduled_at||null, meeting_link||null, status||null, req.params.id]
    );
    res.json({ message: 'Interview updated.' });
  } catch (err) {
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/interviews  (employer — all interviews scoped to their jobs) ─────
const getEmployerInterviews = async (req, res) => {
  try {
    const { status, job_id } = req.query;
    const where = ['j.employer_id = $1'];
    const params = [req.user.employer_id];
    let idx = 2;

    if (status) { where.push(`is_.status = $${idx++}`); params.push(status); }
    if (job_id) { where.push(`j.job_id   = $${idx++}`); params.push(job_id); }

    const result = await pool.query(
      `SELECT is_.interview_id, is_.application_id, is_.interview_type, is_.scheduled_at,
              is_.duration_minutes, is_.meeting_link, is_.location, is_.status,
              is_.interviewer_ids, is_.feedback_token, is_.created_at,
              j.job_title, j.job_id,
              u.name AS candidate_name,
              sch.name AS scheduled_by_name,
              EXISTS (
                SELECT 1 FROM interview_feedback f WHERE f.interview_id = is_.interview_id
              ) AS has_feedback
       FROM interview_schedule is_
       JOIN applications a  ON a.application_id = is_.application_id
       JOIN jobs j          ON j.job_id         = a.job_id
       JOIN candidates c    ON c.candidate_id   = a.candidate_id
       JOIN users u         ON u.id             = c.user_id
       LEFT JOIN users sch  ON sch.id           = is_.created_by
       WHERE ${where.join(' AND ')}
       ORDER BY is_.scheduled_at DESC`,
      params
    );
    res.json({ interviews: result.rows });
  } catch (err) {
    console.error('getEmployerInterviews error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

module.exports = { scheduleInterview, getInterviewsByApplication, submitFeedback, updateInterview, getEmployerInterviews, getInterviewByToken };
