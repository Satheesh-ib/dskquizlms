const pool = require('../config/db');

// ── POST /api/subjects ──────────────────────────────────────────────────────
exports.createSubject = async (req, res) => {
  const { name } = req.body;

  if (!name) {
    return res.status(400).json({ error: 'Subject name is required.' });
  }

  try {
    const existing = await pool.query(
      'SELECT id FROM main_subjects WHERE LOWER(name) = LOWER($1)', [name]
    );
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: 'Subject already exists.' });
    }

    const result = await pool.query(
      'INSERT INTO main_subjects(name) VALUES($1) RETURNING *', [name]
    );
    res.status(201).json({ message: 'Subject created.', subject: result.rows[0] });
  } catch (err) {
    console.error('Create subject error:', err.message);
    res.status(500).json({ error: 'Error creating subject.' });
  }
};

// ── GET /api/subjects ───────────────────────────────────────────────────────
exports.getSubjects = async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT * FROM main_subjects ORDER BY name'
    );
    res.json({ subjects: result.rows });
  } catch (err) {
    console.error('Get subjects error:', err.message);
    res.status(500).json({ error: 'Error fetching subjects.' });
  }
};
