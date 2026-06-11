const pool = require('../config/db');

// ── POST /api/access/grant ──────────────────────────────────────────────────
const grantAccess = async (req, res) => {
  const { user_id, chapter_id } = req.body;

  if (!user_id || !chapter_id) {
    return res.status(400).json({ error: 'user_id and chapter_id are required.' });
  }

  try {
    const userCheck = await pool.query(
      'SELECT id, role FROM users WHERE id = $1', [user_id]
    );
    if (userCheck.rows.length === 0) {
      return res.status(404).json({ error: 'User not found.' });
    }
    if (userCheck.rows[0].role !== 'USER') {
      return res.status(400).json({ error: 'Access can only be granted to students.' });
    }

    const chapterCheck = await pool.query(
      'SELECT id FROM chapters WHERE id = $1', [chapter_id]
    );
    if (chapterCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Chapter not found.' });
    }

    const existing = await pool.query(
      'SELECT id FROM user_chapter_access WHERE user_id = $1 AND chapter_id = $2',
      [user_id, chapter_id]
    );
    if (existing.rows.length > 0) {
      return res.status(409).json({ message: 'Access already granted.' });
    }

    await pool.query(
      'INSERT INTO user_chapter_access(user_id, chapter_id) VALUES($1, $2)',
      [user_id, chapter_id]
    );

    res.status(201).json({ message: 'Access granted successfully.' });
  } catch (err) {
    console.error('Grant access error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── DELETE /api/access/revoke ───────────────────────────────────────────────
const revokeAccess = async (req, res) => {
  const { user_id, chapter_id } = req.body;

  if (!user_id || !chapter_id) {
    return res.status(400).json({ error: 'user_id and chapter_id are required.' });
  }

  try {
    const result = await pool.query(
      'DELETE FROM user_chapter_access WHERE user_id = $1 AND chapter_id = $2 RETURNING id',
      [user_id, chapter_id]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'No such access record found.' });
    }

    res.json({ message: 'Access revoked successfully.' });
  } catch (err) {
    console.error('Revoke access error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/access/user/:user_id ───────────────────────────────────────────
const getUserAccess = async (req, res) => {
  const { user_id } = req.params;

  try {
    const result = await pool.query(
      `SELECT uca.id, uca.chapter_id, c.name AS chapter_name,
              s.id AS subject_id, s.name AS subject_name
       FROM user_chapter_access uca
       JOIN chapters     c ON c.id = uca.chapter_id
       JOIN main_subjects s ON s.id = c.main_subject_id
       WHERE uca.user_id = $1
       ORDER BY s.name, c.name`,
      [user_id]
    );
    res.json({ access: result.rows });
  } catch (err) {
    console.error('Get user access error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/access/all ─────────────────────────────────────────────────────
const getAllAccess = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT uca.id, u.id AS user_id, u.name AS user_name, u.email,
              c.id AS chapter_id, c.name AS chapter_name,
              s.name AS subject_name
       FROM user_chapter_access uca
       JOIN users        u ON u.id = uca.user_id
       JOIN chapters     c ON c.id = uca.chapter_id
       JOIN main_subjects s ON s.id = c.main_subject_id
       ORDER BY u.name, s.name, c.name`
    );
    res.json({ access: result.rows });
  } catch (err) {
    console.error('Get all access error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

module.exports = { grantAccess, revokeAccess, getUserAccess, getAllAccess };
