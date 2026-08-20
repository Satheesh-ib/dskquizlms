'use strict';
const pool    = require('../config/db');
const bcrypt  = require('bcrypt');
const jwt     = require('jsonwebtoken');
const crypto  = require('crypto');
const { sendMail, templates } = require('../config/email');

const BCRYPT_ROUNDS = parseInt(process.env.BCRYPT_ROUNDS || '10');
const JWT_EXPIRES   = process.env.JWT_EXPIRES_IN || '8h';

// ── Helpers ──────────────────────────────────────────────────────────────────
function signToken(user) {
  return jwt.sign(
    {
      id:           user.id,
      email:        user.email,
      role:         user.role,
      role_extended: user.role_extended || 'CANDIDATE',
      employer_id:  user.employer_id || null,
    },
    process.env.JWT_SECRET,
    { expiresIn: JWT_EXPIRES }
  );
}

function genVerifyToken() {
  return crypto.randomBytes(32).toString('hex');
}

function verifyLink(token) {
  const base = process.env.APP_URL || 'http://localhost:5000';
  return `${base}/verify-email.html?token=${token}`;
}

// ── POST /api/auth/register  (CANDIDATE self-signup) ─────────────────────────
const register = async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password)
    return res.status(400).json({ error: 'Name, email and password are required.' });
  if (password.length < 6)
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });

  try {
    const existing = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0)
      return res.status(409).json({ error: 'Email already registered.' });

    const hashedPassword = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const token           = genVerifyToken();
    const expires         = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 h

    const result = await pool.query(
      `INSERT INTO users (username, name, email, password, role, role_extended,
                          email_verified, email_verify_token, email_verify_expires, created_at)
       VALUES ($1, $2, $3, $4, 'USER', 'CANDIDATE', FALSE, $5, $6, NOW())
       RETURNING id, name, email, role, role_extended, created_at`,
      [email, name, email, hashedPassword, token, expires]
    );

    const newUser = result.rows[0];

    // Auto-grant chapter access (quiz-lms legacy)
    await pool.query(
      `INSERT INTO user_chapter_access (user_id, chapter_id) VALUES ($1, 1)
       ON CONFLICT (user_id, chapter_id) DO NOTHING`,
      [newUser.id]
    );

    // Send verification email (non-blocking)
    sendMail({ to: email, ...templates.emailVerification({ name, verifyLink: verifyLink(token) }) });

    res.status(201).json({
      message: 'Account created. Please check your email to verify your address before logging in.',
      email_verification_required: true,
    });
  } catch (err) {
    console.error('Register error:', err.message);
    res.status(500).json({ error: 'Server error during registration.' });
  }
};

// ── POST /api/auth/register-candidate  (full candidate profile flow) ─────────
const registerCandidate = async (req, res) => {
  const { name, email, password, phone } = req.body;
  if (!name || !email || !password)
    return res.status(400).json({ error: 'Name, email and password are required.' });
  if (password.length < 6)
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const existing = await client.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Email already registered.' });
    }

    const hashedPassword = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const vToken          = genVerifyToken();
    const vExpires        = new Date(Date.now() + 24 * 60 * 60 * 1000);

    const userResult = await client.query(
      `INSERT INTO users (username, name, email, password, phone, role, role_extended,
                          email_verified, email_verify_token, email_verify_expires, created_at)
       VALUES ($1, $2, $3, $4, $5, 'USER', 'CANDIDATE', FALSE, $6, $7, NOW())
       RETURNING id, name, email, phone, role, role_extended, created_at`,
      [email, name, email, hashedPassword, phone || null, vToken, vExpires]
    );

    const newUser = userResult.rows[0];

    // Create stub candidate profile
    await client.query(
      `INSERT INTO candidates (user_id, first_name, last_name, mobile, created_at)
       VALUES ($1, $2, $3, $4, NOW())`,
      [newUser.id, name.split(' ')[0], name.split(' ').slice(1).join(' ') || '', phone || null]
    );

    // Chapter access (quiz-lms legacy)
    await client.query(
      `INSERT INTO user_chapter_access (user_id, chapter_id) VALUES ($1, 1)
       ON CONFLICT (user_id, chapter_id) DO NOTHING`,
      [newUser.id]
    );

    await client.query('COMMIT');

    // Send verification email (non-blocking)
    sendMail({ to: email, ...templates.emailVerification({ name, verifyLink: verifyLink(vToken) }) });

    res.status(201).json({
      message: 'Account created. Please check your email to verify your address before logging in.',
      email_verification_required: true,
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('registerCandidate error:', err.message);
    res.status(500).json({ error: 'Server error during registration.' });
  } finally {
    client.release();
  }
};

// ── POST /api/auth/register-employer  (employer admin registration) ───────────
const registerEmployer = async (req, res) => {
  const { name, email, password, phone, company_name, company_size_code, industry_code, website } = req.body;
  if (!name || !email || !password || !company_name)
    return res.status(400).json({ error: 'Name, email, password and company_name are required.' });
  if (password.length < 6)
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const existing = await client.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Email already registered.' });
    }

    // Find or use FREE plan id
    const planResult = await client.query(`SELECT plan_id FROM subscription_plans WHERE plan_code='FREE' LIMIT 1`);
    const freePlanId = planResult.rows[0]?.plan_id || null;

    // Create employer
    const empResult = await client.query(
      `INSERT INTO employers (company_name, industry_code, company_size_code, website, subscription_plan_id, verification_status, created_at)
       VALUES ($1, $2, $3, $4, $5, 'PENDING', NOW())
       RETURNING employer_id`,
      [company_name, industry_code || null, company_size_code || null, website || null, freePlanId]
    );
    const employer_id = empResult.rows[0].employer_id;

    // Create subscription record (only if a FREE plan exists)
    if (freePlanId) {
      await client.query(
        `INSERT INTO employer_subscriptions (employer_id, plan_id, start_date, status)
         VALUES ($1, $2, CURRENT_DATE, 'ACTIVE')`,
        [employer_id, freePlanId]
      );
    }

    const hashedPassword = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const vToken          = genVerifyToken();
    const vExpires        = new Date(Date.now() + 24 * 60 * 60 * 1000);

    const userResult = await client.query(
      `INSERT INTO users (username, name, email, password, phone, role, role_extended, employer_id,
                          email_verified, email_verify_token, email_verify_expires, created_at)
       VALUES ($1, $2, $3, $4, $5, 'ADMIN', 'EMPLOYER_ADMIN', $6, FALSE, $7, $8, NOW())
       RETURNING id, name, email, role, role_extended, employer_id, created_at`,
      [email, name, email, hashedPassword, phone || null, employer_id, vToken, vExpires]
    );
    const newUser = userResult.rows[0];

    await client.query('COMMIT');

    // Send verification email (non-blocking)
    sendMail({ to: email, ...templates.emailVerification({ name, verifyLink: verifyLink(vToken) }) });

    res.status(201).json({
      message: 'Employer account created. Please verify your email address to continue.',
      email_verification_required: true,
      employer: { employer_id, company_name, verification_status: 'PENDING' },
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('registerEmployer error:', err.message, err.detail || '', err.constraint || '');
    res.status(500).json({ error: 'Server error during registration.' });
  } finally {
    client.release();
  }
};

// ── POST /api/auth/admin-create  (ADMIN only — pre-verified, skip email check) ─
const adminCreateUser = async (req, res) => {
  const { name, email, password, role, role_extended, employer_id } = req.body;
  if (!name || !email || !password)
    return res.status(400).json({ error: 'Name, email and password are required.' });

  const VALID_ROLES_EXT = [
    'PLATFORM_ADMIN','VERIFICATION_OPS','FINANCE_ADMIN','SUPPORT_USER',
    'EMPLOYER_ADMIN','RECRUITER','HIRING_MANAGER','INTERVIEWER','CANDIDATE'
  ];

  const extRole  = role_extended && VALID_ROLES_EXT.includes(role_extended) ? role_extended : 'CANDIDATE';
  const legRole  = ['PLATFORM_ADMIN','VERIFICATION_OPS','FINANCE_ADMIN','SUPPORT_USER'].includes(extRole) ? 'ADMIN' : 'USER';

  try {
    const existing = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0)
      return res.status(409).json({ error: 'Email already registered.' });

    const hashedPassword = await bcrypt.hash(password, BCRYPT_ROUNDS);
    // Admin-created accounts are pre-verified — no email verification step
    const result = await pool.query(
      `INSERT INTO users (username, name, email, password, role, role_extended, employer_id,
                          email_verified, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE, NOW())
       RETURNING id, name, email, role, role_extended, employer_id, created_at`,
      [email, name, email, hashedPassword, legRole, extRole, employer_id || null]
    );

    if (extRole === 'CANDIDATE') {
      await pool.query(
        `INSERT INTO user_chapter_access (user_id, chapter_id) VALUES ($1, 1)
         ON CONFLICT (user_id, chapter_id) DO NOTHING`,
        [result.rows[0].id]
      );
    }

    res.status(201).json({ message: 'User created successfully.', user: result.rows[0] });
  } catch (err) {
    console.error('Admin create user error:', err.message);
    res.status(500).json({ error: 'Server error during user creation.' });
  }
};

// ── POST /api/auth/login ─────────────────────────────────────────────────────
const login = async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password)
    return res.status(400).json({ error: 'Email and password are required.' });

  try {
    const result = await pool.query(
      `SELECT id, name, email, password, role, role_extended, employer_id,
              status, deleted_at, email_verified
       FROM users WHERE email = $1`,
      [email]
    );

    if (result.rows.length === 0)
      return res.status(401).json({ error: 'Invalid email or password.' });

    const user = result.rows[0];

    if (user.deleted_at)
      return res.status(401).json({ error: 'Account has been deactivated.' });

    if (user.status && user.status !== 'ACTIVE')
      return res.status(401).json({ error: 'Account is not active.' });

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch)
      return res.status(401).json({ error: 'Invalid email or password.' });

    // Email must be verified before login is allowed
    if (!user.email_verified) {
      return res.status(403).json({
        error: 'Please verify your email address before logging in.',
        email_not_verified: true,
        email: user.email,
      });
    }

    // Update last_login_at
    await pool.query('UPDATE users SET last_login_at = NOW() WHERE id = $1', [user.id]);

    const token = signToken(user);

    res.status(200).json({
      message: 'Login successful.',
      token,
      user: {
        id:           user.id,
        name:         user.name,
        email:        user.email,
        role:         user.role,
        role_extended: user.role_extended || (user.role === 'ADMIN' ? 'PLATFORM_ADMIN' : 'CANDIDATE'),
        employer_id:  user.employer_id || null,
      },
    });
  } catch (err) {
    console.error('Login error:', err.message);
    res.status(500).json({ error: 'Server error during login.' });
  }
};

// ── GET /api/auth/verify-email/:token ────────────────────────────────────────
const verifyEmail = async (req, res) => {
  const { token } = req.params;
  if (!token) return res.status(400).json({ error: 'Verification token is required.' });

  try {
    const result = await pool.query(
      `SELECT id, name, email, email_verified, email_verify_expires
       FROM users
       WHERE email_verify_token = $1 AND deleted_at IS NULL`,
      [token]
    );

    if (result.rows.length === 0)
      return res.status(400).json({ error: 'Invalid or expired verification link.' });

    const user = result.rows[0];

    if (user.email_verified)
      return res.status(200).json({ message: 'Email already verified. You can log in.' });

    if (new Date() > new Date(user.email_verify_expires))
      return res.status(400).json({
        error: 'Verification link has expired. Please request a new one.',
        expired: true,
        email: user.email,
      });

    await pool.query(
      `UPDATE users
       SET email_verified = TRUE, email_verify_token = NULL, email_verify_expires = NULL
       WHERE id = $1`,
      [user.id]
    );

    res.status(200).json({ message: 'Email verified successfully. You can now log in.' });
  } catch (err) {
    console.error('verifyEmail error:', err.message);
    res.status(500).json({ error: 'Server error during verification.' });
  }
};

// ── POST /api/auth/resend-verification ───────────────────────────────────────
const resendVerification = async (req, res) => {
  const { email } = req.body;
  if (!email) return res.status(400).json({ error: 'Email is required.' });

  try {
    const result = await pool.query(
      `SELECT id, name, email, email_verified FROM users WHERE email = $1 AND deleted_at IS NULL`,
      [email]
    );

    // Always return 200 to avoid user enumeration
    if (result.rows.length === 0)
      return res.status(200).json({ message: 'If that email exists, a verification link has been sent.' });

    const user = result.rows[0];

    if (user.email_verified)
      return res.status(200).json({ message: 'Email is already verified. Please log in.' });

    // Generate fresh token
    const newToken   = genVerifyToken();
    const newExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);

    await pool.query(
      `UPDATE users SET email_verify_token = $1, email_verify_expires = $2 WHERE id = $3`,
      [newToken, newExpires, user.id]
    );

    sendMail({
      to: user.email,
      ...templates.emailVerification({ name: user.name, verifyLink: verifyLink(newToken) }),
    });

    res.status(200).json({ message: 'Verification email sent. Please check your inbox.' });
  } catch (err) {
    console.error('resendVerification error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/auth/me ─────────────────────────────────────────────────────────
const getMe = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, name, email, phone, role, role_extended, employer_id, status, created_at, last_login_at
       FROM users WHERE id = $1`,
      [req.user.id]
    );
    if (result.rows.length === 0)
      return res.status(404).json({ error: 'User not found.' });
    res.json({ user: result.rows[0] });
  } catch (err) {
    console.error('GetMe error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/auth/users  (admin: list all users) ─────────────────────────────
const getAllUsers = async (req, res) => {
  try {
    const { role_extended, page = 1, limit = 50 } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);

    let query = `SELECT id, name, email, phone, role, role_extended, employer_id, status, created_at, last_login_at
                 FROM users WHERE deleted_at IS NULL`;
    const params = [];

    if (role_extended) {
      params.push(role_extended);
      query += ` AND role_extended = $${params.length}`;
    }

    query += ` ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(parseInt(limit), offset);

    const result = await pool.query(query, params);
    const countResult = await pool.query(
      `SELECT COUNT(*) FROM users WHERE deleted_at IS NULL${role_extended ? ` AND role_extended = '${role_extended}'` : ''}`
    );

    res.json({
      users: result.rows,
      pagination: { page: parseInt(page), limit: parseInt(limit), total: parseInt(countResult.rows[0].count) }
    });
  } catch (err) {
    console.error('GetAllUsers error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── Helpers ───────────────────────────────────────────────────────────────────
const APP_URL      = process.env.PLATFORM_URL || 'http://localhost:5000';
const PLATFORM_NAME = process.env.PLATFORM_NAME || 'JobConnect';

function resetLink(token, portal) {
  // portal: candidate | employer | admin (drives back-to-login redirect after reset)
  return `${APP_URL}/forgot-password.html?token=${token}${portal ? '&portal=' + portal : ''}`;
}

// ── POST /api/auth/forgot-password ────────────────────────────────────────────
// Works for all user types. Accepts { email, portal? }
const forgotPassword = async (req, res) => {
  const { email, portal } = req.body;
  if (!email) return res.status(400).json({ error: 'Email is required.' });

  // Always return 200 to prevent email enumeration
  res.json({ message: 'If that email is registered, a reset link has been sent.' });

  // Fire and forget — don't block the response
  setImmediate(async () => {
    try {
      const r = await pool.query(
        `SELECT id, name, email, status, deleted_at FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1`,
        [email.trim()]
      );
      if (!r.rows[0] || r.rows[0].deleted_at) return; // silently ignore unknown emails

      const user  = r.rows[0];
      const token = crypto.randomBytes(32).toString('hex');
      const expires = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

      await pool.query(
        `UPDATE users SET pw_reset_token = $1, pw_reset_expires = $2 WHERE id = $3`,
        [token, expires, user.id]
      );

      const link = resetLink(token, portal || '');
      const tpl  = templates.passwordReset({ name: user.name || user.email, resetLink: link });
      await sendMail({ to: user.email, ...tpl });
    } catch (err) {
      console.error('forgotPassword background error:', err.message);
    }
  });
};

// ── POST /api/auth/reset-password ─────────────────────────────────────────────
// Accepts { token, password }
const resetPassword = async (req, res) => {
  const { token, password } = req.body;
  if (!token)    return res.status(400).json({ error: 'Reset token is required.' });
  if (!password) return res.status(400).json({ error: 'New password is required.' });
  if (password.length < 6)
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });

  try {
    const r = await pool.query(
      `SELECT id, name, email FROM users
       WHERE pw_reset_token = $1 AND pw_reset_expires > NOW() AND deleted_at IS NULL`,
      [token]
    );
    if (!r.rows[0])
      return res.status(400).json({ error: 'This reset link is invalid or has expired. Please request a new one.' });

    const user = r.rows[0];
    const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);

    await pool.query(
      `UPDATE users
       SET password = $1, pw_reset_token = NULL, pw_reset_expires = NULL, email_verified = TRUE
       WHERE id = $2`,
      [hash, user.id]
    );

    res.json({ message: 'Password updated successfully. You can now log in with your new password.' });
  } catch (err) {
    console.error('resetPassword error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── POST /api/auth/forgot-username ────────────────────────────────────────────
// Sends the user their login email + username (if different) to their inbox.
// Accepts { email }
const forgotUsername = async (req, res) => {
  const { email } = req.body;
  if (!email) return res.status(400).json({ error: 'Email is required.' });

  res.json({ message: 'If that email is registered, your login details have been sent.' });

  setImmediate(async () => {
    try {
      const r = await pool.query(
        `SELECT id, name, email, username, role_extended, deleted_at FROM users
         WHERE LOWER(email) = LOWER($1) LIMIT 1`,
        [email.trim()]
      );
      if (!r.rows[0] || r.rows[0].deleted_at) return;

      const user = r.rows[0];
      const portalName = {
        CANDIDATE: 'Candidate Portal',
        EMPLOYER_ADMIN: 'Employer Portal', RECRUITER: 'Employer Portal',
        HIRING_MANAGER: 'Employer Portal', INTERVIEWER: 'Employer Portal',
        PLATFORM_ADMIN: 'Admin Panel', FINANCE_ADMIN: 'Admin Panel',
        VERIFICATION_OPS: 'Admin Panel', SUPPORT_USER: 'Admin Panel',
      }[user.role_extended] || PLATFORM_NAME;

      const tpl = templates.forgotUsername({
        name: user.name || user.email,
        email: user.email,
        username: user.username,
        portalName,
      });
      await sendMail({ to: user.email, ...tpl });
    } catch (err) {
      console.error('forgotUsername background error:', err.message);
    }
  });
};

// ── GET /api/auth/verify-reset-token/:token ───────────────────────────────────
// Called by the reset-password page to validate a token before showing the form.
const verifyResetToken = async (req, res) => {
  const { token } = req.params;
  try {
    const r = await pool.query(
      `SELECT id, name, email FROM users
       WHERE pw_reset_token = $1 AND pw_reset_expires > NOW() AND deleted_at IS NULL`,
      [token]
    );
    if (!r.rows[0])
      return res.status(400).json({ valid: false, error: 'This link is invalid or has expired.' });
    res.json({ valid: true, name: r.rows[0].name, email: r.rows[0].email });
  } catch (err) {
    console.error('verifyResetToken error:', err.message);
    res.status(500).json({ valid: false, error: 'Server error.' });
  }
};

// ── POST /api/auth/change-password  (authenticated — any logged-in user) ──────
const changePassword = async (req, res) => {
  const { current_password, new_password } = req.body;
  if (!current_password || !new_password)
    return res.status(400).json({ error: 'current_password and new_password are required.' });
  if (new_password.length < 6)
    return res.status(400).json({ error: 'New password must be at least 6 characters.' });
  if (current_password === new_password)
    return res.status(400).json({ error: 'New password must be different from the current password.' });

  try {
    const r = await pool.query('SELECT id, password FROM users WHERE id = $1 AND deleted_at IS NULL', [req.user.id]);
    if (!r.rows[0]) return res.status(404).json({ error: 'User not found.' });

    const isMatch = await bcrypt.compare(current_password, r.rows[0].password);
    if (!isMatch) return res.status(401).json({ error: 'Current password is incorrect.' });

    const hash = await bcrypt.hash(new_password, BCRYPT_ROUNDS);
    await pool.query('UPDATE users SET password = $1 WHERE id = $2', [hash, req.user.id]);

    res.json({ message: 'Password changed successfully.' });
  } catch (err) {
    console.error('changePassword error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── DELETE /api/auth/users/:id  (admin only — soft delete) ───────────────────
const deleteUser = async (req, res) => {
  const { id } = req.params;
  if (parseInt(id) === req.user.id)
    return res.status(400).json({ error: 'You cannot delete your own account.' });

  try {
    const r = await pool.query(
      'SELECT id, name, role_extended FROM users WHERE id = $1 AND deleted_at IS NULL',
      [id]
    );
    if (!r.rows[0]) return res.status(404).json({ error: 'User not found.' });

    // Only SUPER_ADMIN can delete another admin-tier user
    const targetRole = r.rows[0].role_extended;
    const callerRole = req.user.role_extended;
    const adminTier  = ['SUPER_ADMIN', 'PLATFORM_ADMIN', 'VERIFICATION_OPS', 'FINANCE_ADMIN', 'SUPPORT_USER'];
    if (adminTier.includes(targetRole) && callerRole !== 'SUPER_ADMIN')
      return res.status(403).json({ error: 'Only a Super Admin can delete an admin-tier user.' });

    await pool.query('UPDATE users SET deleted_at = NOW() WHERE id = $1', [id]);
    res.json({ message: `User "${r.rows[0].name}" has been deactivated.` });
  } catch (err) {
    console.error('deleteUser error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── POST /api/auth/admin-create-employer  (admin — creates employer + admin user)
// Body: { company_name*, name*, email*, password*, phone?, industry_code?, company_size_code?, website? }
const adminCreateEmployer = async (req, res) => {
  const { company_name, name, email, password, phone, industry_code, company_size_code, website } = req.body;
  if (!company_name || !name || !email || !password)
    return res.status(400).json({ error: 'company_name, name, email and password are required.' });
  if (password.length < 6)
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const existing = await client.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Email already registered.' });
    }

    // Find FREE plan
    const planRes  = await client.query(`SELECT plan_id FROM subscription_plans WHERE plan_code='FREE' LIMIT 1`);
    const freePlan = planRes.rows[0]?.plan_id || null;

    // Create employer company record
    const empRes = await client.query(
      `INSERT INTO employers (company_name, industry_code, company_size_code, website,
                              subscription_plan_id, verification_status, created_at)
       VALUES ($1, $2, $3, $4, $5, 'PENDING', NOW())
       RETURNING employer_id`,
      [company_name, industry_code || null, company_size_code || null, website || null, freePlan]
    );
    const employer_id = empRes.rows[0].employer_id;

    // Create subscription record
    if (freePlan) {
      await client.query(
        `INSERT INTO employer_subscriptions (employer_id, plan_id, start_date, status)
         VALUES ($1, $2, CURRENT_DATE, 'ACTIVE')`,
        [employer_id, freePlan]
      );
    }

    // Create the EMPLOYER_ADMIN user (pre-verified, no email verification step)
    const hash  = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const userRes = await client.query(
      `INSERT INTO users (username, name, email, password, phone, role, role_extended, employer_id,
                          email_verified, created_at)
       VALUES ($1, $2, $3, $4, $5, 'ADMIN', 'EMPLOYER_ADMIN', $6, TRUE, NOW())
       RETURNING id, name, email, role, role_extended, employer_id, created_at`,
      [email, name, email, hash, phone || null, employer_id]
    );

    await client.query('COMMIT');

    res.status(201).json({
      message: `Employer account created for "${company_name}". User can log in immediately.`,
      user:     userRes.rows[0],
      employer: { employer_id, company_name },
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('adminCreateEmployer error:', err.message, err.detail || '', err.constraint || '');
    const msg = err.constraint === 'employers_industry_code_fkey'   ? 'Invalid industry code — please select from the dropdown.' :
                err.constraint === 'employers_company_size_code_fkey' ? 'Invalid company size — please select from the dropdown.' :
                err.code === '23505' ? 'Email already registered.' :
                'Server error creating employer account.';
    res.status(500).json({ error: msg });
  } finally {
    client.release();
  }
};

module.exports = {
  register, registerCandidate, registerEmployer,
  adminCreateUser, adminCreateEmployer,
  login, getMe, getAllUsers,
  changePassword, deleteUser,
  verifyEmail, resendVerification,
  forgotPassword, resetPassword, forgotUsername, verifyResetToken,
};
