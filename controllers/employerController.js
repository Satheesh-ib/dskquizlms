'use strict';
const pool   = require('../config/db');
const { sendMail, templates } = require('../config/email');

// ── GET /api/employers/me ────────────────────────────────────────────────────
const getMyEmployer = async (req, res) => {
  const employer_id = req.user.employer_id;
  if (!employer_id) return res.status(404).json({ error: 'No employer account linked.' });

  try {
    const result = await pool.query(
      `SELECT e.*,
              sp.plan_name, sp.plan_code, sp.job_limit, sp.seat_limit, sp.contact_credits,
              es.jobs_used, es.searches_used, es.credits_used, es.end_date AS plan_expires,
              ci.city_name AS hq_city_name, co.country_name
       FROM employers e
       LEFT JOIN employer_subscriptions es ON es.employer_id = e.employer_id AND es.status = 'ACTIVE'
       LEFT JOIN subscription_plans sp    ON sp.plan_id = es.plan_id
       LEFT JOIN cities_master ci         ON ci.city_id = e.headquarters_city
       LEFT JOIN countries_master co      ON co.iso2 = e.country_iso2
       WHERE e.employer_id = $1 AND e.deleted_at IS NULL`,
      [employer_id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Employer not found.' });

    // Team members
    const team = await pool.query(
      `SELECT id, name, email, role_extended, status, created_at
       FROM users WHERE employer_id = $1 AND deleted_at IS NULL ORDER BY created_at`,
      [employer_id]
    );

    res.json({ employer: result.rows[0], team: team.rows });
  } catch (err) {
    console.error('getMyEmployer error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── PUT /api/employers/me ────────────────────────────────────────────────────
const updateMyEmployer = async (req, res) => {
  const employer_id = req.user.employer_id;
  if (!employer_id) return res.status(404).json({ error: 'No employer account linked.' });

  const {
    company_name, website, description, linkedin_url,
    established_year, industry_code, company_size_code,
    headquarters_city, country_iso2, cin_number, gstin,
    contact_email, contact_phone, contact_person,
  } = req.body;

  try {
    await pool.query(
      `UPDATE employers SET
         company_name      = COALESCE($1,  company_name),
         website           = COALESCE($2,  website),
         description       = COALESCE($3,  description),
         linkedin_url      = COALESCE($4,  linkedin_url),
         established_year  = COALESCE($5,  established_year),
         industry_code     = COALESCE($6,  industry_code),
         company_size_code = COALESCE($7,  company_size_code),
         headquarters_city = COALESCE($8,  headquarters_city),
         country_iso2      = COALESCE($9,  country_iso2),
         cin_number        = COALESCE($10, cin_number),
         gstin             = COALESCE($11, gstin),
         contact_email     = COALESCE($12, contact_email),
         contact_phone     = COALESCE($13, contact_phone),
         contact_person    = COALESCE($14, contact_person),
         updated_at        = NOW()
       WHERE employer_id = $15`,
      [company_name, website, description, linkedin_url, established_year,
       industry_code, company_size_code, headquarters_city, country_iso2,
       cin_number, gstin, contact_email || null, contact_phone || null,
       contact_person || null, employer_id]
    );
    res.json({ message: 'Employer profile updated.' });
  } catch (err) {
    console.error('updateMyEmployer error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── POST /api/employers/me/logo ───────────────────────────────────────────────
const uploadLogo = async (req, res) => {
  const employer_id = req.user.employer_id;
  if (!req.file) return res.status(400).json({ error: 'Logo file is required.' });

  try {
    const logo_url = `/uploads/logos/${req.file.filename}`;
    await pool.query('UPDATE employers SET logo_url = $1, updated_at = NOW() WHERE employer_id = $2',
      [logo_url, employer_id]);
    res.json({ message: 'Logo uploaded.', logo_url });
  } catch (err) {
    console.error('uploadLogo error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── POST /api/employers/me/docs ───────────────────────────────────────────────
const uploadVerificationDoc = async (req, res) => {
  const employer_id = req.user.employer_id;
  if (!req.file) return res.status(400).json({ error: 'Document file is required.' });

  const { doc_type } = req.body;
  if (!doc_type) return res.status(400).json({ error: 'doc_type is required (e.g. GST_CERTIFICATE).' });

  try {
    const file_url = `/uploads/employer_docs/${req.file.filename}`;
    const result = await pool.query(
      `INSERT INTO employer_verification_docs (employer_id, doc_type, file_url, uploaded_by, status)
       VALUES ($1, $2, $3, $4, 'PENDING') RETURNING doc_id`,
      [employer_id, doc_type, file_url, req.user.id]
    );
    res.status(201).json({ message: 'Document uploaded. Pending review.', doc_id: result.rows[0].doc_id, file_url });
  } catch (err) {
    console.error('uploadVerificationDoc error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── POST /api/employers/me/team ───────────────────────────────────────────────
const inviteTeamMember = async (req, res) => {
  const employer_id = req.user.employer_id;
  const { name, email, role_extended } = req.body;

  const EMPLOYER_ROLES = ['EMPLOYER_ADMIN','RECRUITER','HIRING_MANAGER','INTERVIEWER'];
  if (!name || !email || !role_extended)
    return res.status(400).json({ error: 'name, email and role_extended are required.' });
  if (!EMPLOYER_ROLES.includes(role_extended))
    return res.status(400).json({ error: `Invalid role. Must be one of: ${EMPLOYER_ROLES.join(', ')}` });

  try {
    // Check seat limit
    const planRes = await pool.query(
      `SELECT sp.seat_limit, COUNT(u.id) AS seats_used
       FROM employer_subscriptions es
       JOIN subscription_plans sp ON sp.plan_id = es.plan_id
       LEFT JOIN users u ON u.employer_id = $1 AND u.deleted_at IS NULL AND u.status = 'ACTIVE'
       WHERE es.employer_id = $1 AND es.status = 'ACTIVE'
       GROUP BY sp.seat_limit LIMIT 1`,
      [employer_id]
    );
    if (planRes.rows.length > 0) {
      const { seat_limit, seats_used } = planRes.rows[0];
      if (parseInt(seats_used) >= parseInt(seat_limit))
        return res.status(402).json({ error: 'Seat limit reached. Upgrade your plan to add more team members.' });
    }

    const existing = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0)
      return res.status(409).json({ error: 'Email already registered.' });

    // Generate temp password
    const crypto = require('crypto');
    const tempPass = crypto.randomBytes(8).toString('hex');
    const bcrypt   = require('bcrypt');
    const hashed   = await bcrypt.hash(tempPass, 10);
    const legRole  = role_extended === 'INTERVIEWER' ? 'USER' : 'ADMIN';

    const result = await pool.query(
      `INSERT INTO users (username, name, email, password, role, role_extended, employer_id, created_by, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'ACTIVE') RETURNING id, name, email, role_extended`,
      [email, name, email, hashed, legRole, role_extended, employer_id, req.user.id]
    );

    // Send invite email (stub if no SMTP)
    sendMail({
      to:      email,
      subject: `You have been added to your team on JobConnect`,
      html:    `<p>Hi ${name},</p><p>You have been added as <strong>${role_extended}</strong>.</p><p>Login: ${email}<br>Temporary password: <strong>${tempPass}</strong><br>Please change your password after first login.</p>`,
      text:    `Hi ${name}, you have been added as ${role_extended}. Email: ${email} | Temp password: ${tempPass}`,
    });

    res.status(201).json({ message: 'Team member invited.', user: result.rows[0], temp_password: tempPass });
  } catch (err) {
    console.error('inviteTeamMember error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── DELETE /api/employers/me/team/:user_id ───────────────────────────────────
const removeTeamMember = async (req, res) => {
  const employer_id = req.user.employer_id;
  try {
    const result = await pool.query(
      `UPDATE users SET deleted_at = NOW(), status = 'DEACTIVATED'
       WHERE id = $1 AND employer_id = $2 AND id != $3 RETURNING id`,
      [req.params.user_id, employer_id, req.user.id]
    );
    if (result.rows.length === 0)
      return res.status(404).json({ error: 'Team member not found or cannot remove yourself.' });
    res.json({ message: 'Team member removed.' });
  } catch (err) {
    console.error('removeTeamMember error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/employers  (PLATFORM_ADMIN — list all employers) ────────────────
const listEmployers = async (req, res) => {
  const { verification_status, page = 1, limit = 50 } = req.query;
  const offset = (parseInt(page) - 1) * parseInt(limit);

  try {
    const params  = [parseInt(limit), offset];
    let   where   = 'WHERE e.deleted_at IS NULL';
    if (verification_status) {
      params.unshift(verification_status);
      where += ` AND e.verification_status = $1`;
    }

    const result = await pool.query(
      `SELECT e.employer_id, e.company_name, e.industry_code, e.verification_status,
              e.website, e.status, e.created_at, e.verified_at, e.rejection_reason,
              sp.plan_name, sp.plan_code,
              u.email AS admin_email,
              (SELECT COUNT(*) FROM jobs WHERE employer_id = e.employer_id AND status = 'ACTIVE') AS active_jobs
       FROM employers e
       LEFT JOIN employer_subscriptions es ON es.employer_id = e.employer_id AND es.status = 'ACTIVE'
       LEFT JOIN subscription_plans sp     ON sp.plan_id = COALESCE(es.plan_id, e.subscription_plan_id)
       LEFT JOIN users u ON u.employer_id  = e.employer_id AND u.role_extended = 'EMPLOYER_ADMIN'
       ${where}
       ORDER BY
         CASE e.verification_status WHEN 'PENDING' THEN 0 WHEN 'UNDER_REVIEW' THEN 1 ELSE 2 END,
         e.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    res.json({ employers: result.rows, page: parseInt(page), limit: parseInt(limit) });
  } catch (err) {
    console.error('listEmployers error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── PATCH /api/employers/:employer_id/verify  (PLATFORM_ADMIN / VERIF_OPS) ───
const verifyEmployer = async (req, res) => {
  const { employer_id } = req.params;
  // Accept either 'action' or 'verification_status' as the field name
  const action           = req.body.action || req.body.verification_status;
  const { rejection_reason, notes } = req.body;

  const VALID_ACTIONS = ['VERIFIED', 'REJECTED', 'UNDER_REVIEW'];
  if (!VALID_ACTIONS.includes(action))
    return res.status(400).json({ error: `action must be one of: ${VALID_ACTIONS.join(', ')}.` });
  if (action === 'REJECTED' && !rejection_reason)
    return res.status(400).json({ error: 'rejection_reason is required when rejecting.' });

  try {
    // Fetch employer + admin user in parallel
    const [result, adminRes] = await Promise.all([
      pool.query(
        ['VERIFIED','REJECTED'].includes(action)
          ? `UPDATE employers SET verification_status=$1, verified_by=$2, verified_at=NOW(), rejection_reason=$3, updated_at=NOW()
             WHERE employer_id=$4 AND deleted_at IS NULL RETURNING employer_id, company_name, verification_status`
          : `UPDATE employers SET verification_status=$1, verified_by=$2, rejection_reason=$3, updated_at=NOW()
             WHERE employer_id=$4 AND deleted_at IS NULL RETURNING employer_id, company_name, verification_status`,
        [action, req.user.id, rejection_reason || null, employer_id]
      ),
      pool.query(
        `SELECT u.id AS user_id, u.name, u.email
         FROM users u WHERE u.employer_id = $1 AND u.role_extended = 'EMPLOYER_ADMIN' LIMIT 1`,
        [employer_id]
      ),
    ]);

    if (result.rows.length === 0) return res.status(404).json({ error: 'Employer not found.' });
    const employer  = result.rows[0];
    const adminUser = adminRes.rows[0];

    if (adminUser) {
      const notifTitle = action === 'VERIFIED'
        ? `Your employer account has been verified — ${employer.company_name}`
        : action === 'REJECTED'
          ? `Verification rejected — ${employer.company_name}`
          : `Your account is under review — ${employer.company_name}`;

      const notifBody = action === 'VERIFIED'
        ? 'Congratulations! Your account has been verified. You can now post jobs and access all recruiter features.'
        : action === 'REJECTED'
          ? `Your verification was rejected. Reason: ${rejection_reason}. Please update your documents and re-apply.`
          : 'Your account is currently under review by our team. We will notify you once the review is complete.';

      // In-app notification
      await pool.query(
        `INSERT INTO notifications (recipient_id, type, title, body, meta, channel, created_at)
         VALUES ($1, $2, $3, $4, $5, 'IN_APP', NOW())`,
        [
          adminUser.user_id,
          'EMPLOYER_VERIFICATION',
          notifTitle,
          notifBody,
          JSON.stringify({ employer_id, action, rejection_reason: rejection_reason || null }),
        ]
      );

      // Email
      try {
        if (action === 'VERIFIED') {
          const tmpl = templates.employerVerified({ adminName: adminUser.name, companyName: employer.company_name });
          await sendMail({ to: adminUser.email, ...tmpl });
        } else if (action === 'REJECTED') {
          const tmpl = templates.employerRejected({ adminName: adminUser.name, companyName: employer.company_name, reason: rejection_reason });
          await sendMail({ to: adminUser.email, ...tmpl });
        }
        // UNDER_REVIEW: no separate email template needed (notification is enough)
      } catch (emailErr) {
        console.error('verifyEmployer email error (non-fatal):', emailErr.message);
      }
    }

    const msgMap = { VERIFIED: 'verified', REJECTED: 'rejected', UNDER_REVIEW: 'moved to under review' };
    res.json({ message: `Employer ${msgMap[action]}.`, employer });
  } catch (err) {
    console.error('verifyEmployer error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

module.exports = {
  getMyEmployer, updateMyEmployer, uploadLogo,
  uploadVerificationDoc, inviteTeamMember, removeTeamMember,
  listEmployers, verifyEmployer,
};
