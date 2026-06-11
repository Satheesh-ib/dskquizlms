const pool = require('../config/db');

// ── POST /api/chapters ──────────────────────────────────────────────────────
exports.createChapter = async (req, res) => {
  const { subject_id, name } = req.body;

  if (!subject_id || !name) {
    return res.status(400).json({ error: 'subject_id and name are required.' });
  }

  try {
    // Verify subject exists
    const subCheck = await pool.query(
      'SELECT id FROM main_subjects WHERE id = $1', [subject_id]
    );
    if (subCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Subject not found.' });
    }

    // Prevent duplicate chapter under same subject
    const existing = await pool.query(
      'SELECT id FROM chapters WHERE main_subject_id = $1 AND LOWER(name) = LOWER($2)',
      [subject_id, name]
    );
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: 'Chapter already exists under this subject.' });
    }

    const result = await pool.query(
      'INSERT INTO chapters(main_subject_id, name) VALUES($1, $2) RETURNING *',
      [subject_id, name]
    );
    res.status(201).json({ message: 'Chapter created.', chapter: result.rows[0] });
  } catch (err) {
    console.error('Create chapter error:', err.message);
    res.status(500).json({ error: 'Error creating chapter.' });
  }
};

// ── GET /api/chapters ───────────────────────────────────────────────────────
exports.getChapters = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT c.id, c.name, c.main_subject_id AS subject_id,
              s.name AS subject_name
       FROM chapters c
       JOIN main_subjects s ON s.id = c.main_subject_id
       ORDER BY s.name, c.name`
    );
    res.json({ chapters: result.rows });
  } catch (err) {
    console.error('Get chapters error:', err.message);
    res.status(500).json({ error: 'Error fetching chapters.' });
  }
};
