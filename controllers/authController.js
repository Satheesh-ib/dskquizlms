const pool = require('../config/db');
const bcrypt = require('bcrypt');
const jwt    = require('jsonwebtoken');

// ── POST /api/auth/register  (PUBLIC — self-signup, always creates USER role) ──
const register = async (req, res) => {
  const { name, email, password } = req.body;

  if (!name || !email || !password) {
    return res.status(400).json({ error: 'Name, email and password are required.' });
  }

  if (password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }

  try {
    const existing = await pool.query(
      'SELECT id FROM users WHERE email = $1', [email]
    );
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: 'Email already registered.' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const result = await pool.query(
      `INSERT INTO users (username, name, email, password, role, created_at)
       VALUES ($1, $2, $3, $4, 'USER', NOW())
       RETURNING id, name, email, role, created_at`,
      [name, name, email, hashedPassword]
    );

    const newUserId = result.rows[0].id;

    // Auto-grant access to Accounts → Basics (chapter_id = 1) for all new users
    await pool.query(
      `INSERT INTO user_chapter_access (user_id, chapter_id)
       VALUES ($1, 1)
       ON CONFLICT (user_id, chapter_id) DO NOTHING`,
      [newUserId]
    );

    res.status(201).json({
      message: 'Account created successfully.',
      user: result.rows[0]
    });
  } catch (err) {
    console.error('Register error:', err.message);
    res.status(500).json({ error: 'Server error during registration.' });
  }
};

// ── POST /api/auth/admin-create  (ADMIN only — can create any role) ──────────
const adminCreateUser = async (req, res) => {
  const { name, email, password, role } = req.body;

  if (!name || !email || !password) {
    return res.status(400).json({ error: 'Name, email and password are required.' });
  }

  const validRoles = ['ADMIN', 'USER'];
  const userRole   = role && validRoles.includes(role.toUpperCase())
    ? role.toUpperCase() : 'USER';

  try {
    const existing = await pool.query(
      'SELECT id FROM users WHERE email = $1', [email]
    );
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: 'Email already registered.' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const result = await pool.query(
      `INSERT INTO users (username, name, email, password, role, created_at)
       VALUES ($1, $2, $3, $4, $5, NOW())
       RETURNING id, name, email, role, created_at`,
      [name, name, email, hashedPassword, userRole]
    );

    const newUserId = result.rows[0].id;

    // Auto-grant access to Accounts → Basics (chapter_id = 1) for all new users
    if (userRole === 'USER') {
      await pool.query(
        `INSERT INTO user_chapter_access (user_id, chapter_id)
         VALUES ($1, 1)
         ON CONFLICT (user_id, chapter_id) DO NOTHING`,
        [newUserId]
      );
    }

    res.status(201).json({
      message: 'User created successfully.',
      user: result.rows[0]
    });
  } catch (err) {
    console.error('Admin create user error:', err.message);
    res.status(500).json({ error: 'Server error during user creation.' });
  }
};

// ── POST /api/auth/login ────────────────────────────────────────────────────
const login = async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }

  try {
    const result = await pool.query(
      'SELECT * FROM users WHERE email = $1', [email]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const user    = result.rows[0];
    const isMatch = await bcrypt.compare(password, user.password);

    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: '8h' }
    );

    res.status(200).json({
      message: 'Login successful.',
      token,
      user: { id: user.id, name: user.name, email: user.email, role: user.role }
    });
  } catch (err) {
    console.error('Login error:', err.message);
    res.status(500).json({ error: 'Server error during login.' });
  }
};

// ── GET /api/auth/me ────────────────────────────────────────────────────────
const getMe = async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, name, email, role, created_at FROM users WHERE id = $1',
      [req.user.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'User not found.' });
    }
    res.json({ user: result.rows[0] });
  } catch (err) {
    console.error('GetMe error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/auth/users  (admin: list all users) ────────────────────────────
const getAllUsers = async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, name, email, role, created_at FROM users ORDER BY created_at DESC'
    );
    res.json({ users: result.rows });
  } catch (err) {
    console.error('GetAllUsers error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

module.exports = { register, adminCreateUser, login, getMe, getAllUsers };
