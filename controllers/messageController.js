'use strict';
const pool = require('../config/db');

// ── Roles that count as "employer side" ──────────────────────────────────────
const EMPLOYER_ROLES   = ['EMPLOYER_ADMIN','RECRUITER','HIRING_MANAGER','INTERVIEWER','PLATFORM_ADMIN'];
const SUPER_ADMIN_ROLE = 'SUPER_ADMIN';
const isEmployerRole   = r => EMPLOYER_ROLES.includes(r) || r === SUPER_ADMIN_ROLE;

// ── Shared: verify caller has access to this application ─────────────────────
// Returns { application_id, candidate_id, job employer_id } or throws.
async function assertAccess(applicationId, user) {
  const r = await pool.query(
    `SELECT a.application_id, a.candidate_id, a.job_id,
            j.employer_id,
            c.user_id AS candidate_user_id
     FROM applications a
     JOIN jobs j ON j.job_id = a.job_id
     JOIN candidates c ON c.candidate_id = a.candidate_id
     WHERE a.application_id = $1 AND a.deleted_at IS NULL`,
    [applicationId]
  );
  if (!r.rows[0]) { const e = new Error('Application not found.'); e.status = 404; throw e; }

  const app = r.rows[0];

  if (user.role_extended === 'SUPER_ADMIN' || user.role_extended === 'PLATFORM_ADMIN') return app;

  if (user.role_extended === 'CANDIDATE') {
    // Candidate must own this application (cast both to int — DB returns bigint as string)
    if (parseInt(app.candidate_user_id) !== parseInt(user.id)) {
      const e = new Error('Access denied.'); e.status = 403; throw e;
    }
  } else if (isEmployerRole(user.role_extended)) {
    // Employer-side user must belong to the same employer
    if (parseInt(user.employer_id) !== parseInt(app.employer_id)) {
      const e = new Error('Access denied.'); e.status = 403; throw e;
    }
  } else {
    const e = new Error('Access denied.'); e.status = 403; throw e;
  }

  return app;
}

// ── GET /api/messages/:application_id ─────────────────────────────────────────
// Returns full thread + unread count for the caller
const getThread = async (req, res) => {
  const { application_id } = req.params;
  try {
    await assertAccess(application_id, req.user);

    const msgs = await pool.query(
      `SELECT m.message_id, m.body, m.sender_role, m.created_at, m.read_at,
              u.name AS sender_name, m.sender_id
       FROM application_messages m
       JOIN users u ON u.id = m.sender_id
       WHERE m.application_id = $1
       ORDER BY m.created_at ASC`,
      [application_id]
    );

    // Count unread messages NOT sent by the current user (cast both to int for safe comparison)
    const myId = parseInt(req.user.id);
    const unread = msgs.rows.filter(m => !m.read_at && parseInt(m.sender_id) !== myId).length;

    res.json({ messages: msgs.rows, unread });
  } catch (err) {
    console.error('getThread error:', err.message);
    res.status(err.status || 500).json({ error: err.message || 'Server error.' });
  }
};

// ── POST /api/messages/:application_id ────────────────────────────────────────
const sendMessage = async (req, res) => {
  const { application_id } = req.params;
  const { body } = req.body;
  if (!body || !body.trim())
    return res.status(400).json({ error: 'Message body is required.' });

  try {
    const app = await assertAccess(application_id, req.user);

    const r = await pool.query(
      `INSERT INTO application_messages
         (application_id, sender_id, sender_role, body, created_at)
       VALUES ($1, $2, $3, $4, NOW())
       RETURNING message_id, body, sender_role, created_at, read_at`,
      [application_id, req.user.id, req.user.role_extended, body.trim()]
    );

    const msg = r.rows[0];
    // Attach sender name
    msg.sender_name = req.user.name || req.user.email;
    msg.sender_id   = parseInt(req.user.id);

    res.status(201).json({ message: 'Message sent.', data: msg });
  } catch (err) {
    console.error('sendMessage error:', err.message);
    res.status(err.status || 500).json({ error: err.message || 'Server error.' });
  }
};

// ── PATCH /api/messages/:application_id/read ──────────────────────────────────
// Marks all messages in the thread NOT sent by the current user as read
const markRead = async (req, res) => {
  const { application_id } = req.params;
  try {
    await assertAccess(application_id, req.user);

    await pool.query(
      `UPDATE application_messages
       SET read_at = NOW()
       WHERE application_id = $1
         AND sender_id <> $2
         AND read_at IS NULL`,
      [application_id, req.user.id]
    );

    res.json({ message: 'Marked as read.' });
  } catch (err) {
    console.error('markRead error:', err.message);
    res.status(err.status || 500).json({ error: err.message || 'Server error.' });
  }
};

// ── GET /api/messages/unread-counts ──────────────────────────────────────────
// Returns unread counts grouped by application_id for the caller
// Used by the employer portal to badge applications with unread messages
const getUnreadCounts = async (req, res) => {
  try {
    let rows;
    if (req.user.role_extended === 'CANDIDATE') {
      // Candidate: count unread on their own applications (messages from employer side)
      const cRes = await pool.query(
        'SELECT candidate_id FROM candidates WHERE user_id = $1', [req.user.id]
      );
      if (!cRes.rows[0]) return res.json({ counts: [] });
      const cid = cRes.rows[0].candidate_id;

      const r = await pool.query(
        `SELECT m.application_id, COUNT(*) AS unread
         FROM application_messages m
         JOIN applications a ON a.application_id = m.application_id
         WHERE a.candidate_id = $1
           AND m.sender_id <> $2
           AND m.read_at IS NULL
         GROUP BY m.application_id`,
        [cid, req.user.id]
      );
      rows = r.rows;
    } else if (isEmployerRole(req.user.role_extended)) {
      // Employer side: count unread on their employer's applications (messages from candidates)
      const empId = req.user.employer_id;
      const isFullAdmin = req.user.role_extended === 'SUPER_ADMIN' || req.user.role_extended === 'PLATFORM_ADMIN';
      if (!empId && !isFullAdmin)
        return res.json({ counts: [] });

      const empFilter = isFullAdmin ? '' : 'AND j.employer_id = $2';
      const params    = isFullAdmin ? [req.user.id] : [req.user.id, empId];

      const r = await pool.query(
        `SELECT m.application_id, COUNT(*) AS unread
         FROM application_messages m
         JOIN applications a ON a.application_id = m.application_id
         JOIN jobs j ON j.job_id = a.job_id
         WHERE m.sender_id <> $1
           AND m.read_at IS NULL
           ${empFilter}
         GROUP BY m.application_id`,
        params
      );
      rows = r.rows;
    } else {
      return res.json({ counts: [] });
    }

    res.json({ counts: rows.map(r => ({ application_id: r.application_id, unread: parseInt(r.unread) })) });
  } catch (err) {
    console.error('getUnreadCounts error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

module.exports = { getThread, sendMessage, markRead, getUnreadCounts };
