'use strict';
const pool = require('../config/db');

// ── GET /api/jobs/:job_id/quiz-mappings ────────────────────────────────────────
exports.listMappings = async (req, res) => {
  const { job_id } = req.params;
  const role  = req.user.role_extended || req.user.role;
  const empId = req.user.employer_id;

  try {
    // Ownership check (skip for platform admin)
    if (!['PLATFORM_ADMIN', 'ADMIN'].includes(role)) {
      const jobCheck = await pool.query(
        'SELECT employer_id FROM jobs WHERE job_id = $1', [job_id]
      );
      if (!jobCheck.rows[0] || jobCheck.rows[0].employer_id !== empId)
        return res.status(403).json({ error: 'Access denied.' });
    }

    const result = await pool.query(
      `SELECT jqm.id, jqm.quiz_id, jqm.stage_id, jqm.auto_assign_flag,
              jqm.passing_required_flag, jqm.deadline_hours,
              q.name AS quiz_title, q.assessment_type, q.difficulty_level,
              q.total_questions, q.pass_percent,
              ws.stage_name
       FROM job_quiz_mapping jqm
       JOIN quizzes q ON q.id = jqm.quiz_id
       LEFT JOIN workflow_stages ws ON ws.stage_id = jqm.stage_id
       WHERE jqm.job_id = $1
       ORDER BY jqm.id`,
      [job_id]
    );
    res.json({ mappings: result.rows });
  } catch (err) {
    console.error('listMappings error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── POST /api/jobs/:job_id/quiz-mappings ───────────────────────────────────────
exports.createMapping = async (req, res) => {
  const { job_id } = req.params;
  const { quiz_id, stage_id, auto_assign_flag, passing_required_flag, deadline_hours } = req.body;
  const role  = req.user.role_extended || req.user.role;
  const empId = req.user.employer_id;

  if (!quiz_id) return res.status(400).json({ error: 'quiz_id is required.' });

  try {
    // Ownership check
    if (!['PLATFORM_ADMIN', 'ADMIN'].includes(role)) {
      const jobCheck = await pool.query(
        'SELECT employer_id FROM jobs WHERE job_id = $1', [job_id]
      );
      if (!jobCheck.rows[0] || jobCheck.rows[0].employer_id !== empId)
        return res.status(403).json({ error: 'Access denied.' });
    }

    const result = await pool.query(
      `INSERT INTO job_quiz_mapping
         (job_id, quiz_id, stage_id, auto_assign_flag, passing_required_flag, deadline_hours, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (job_id, quiz_id) DO UPDATE
         SET stage_id             = EXCLUDED.stage_id,
             auto_assign_flag     = EXCLUDED.auto_assign_flag,
             passing_required_flag = EXCLUDED.passing_required_flag,
             deadline_hours       = EXCLUDED.deadline_hours
       RETURNING *`,
      [
        job_id, quiz_id, stage_id || null,
        auto_assign_flag ?? false,
        passing_required_flag ?? false,
        deadline_hours ?? 72,
        req.user.id,
      ]
    );
    res.status(201).json({ mapping: result.rows[0] });
  } catch (err) {
    console.error('createMapping error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── PATCH /api/jobs/:job_id/quiz-mappings/:mapping_id ─────────────────────────
exports.updateMapping = async (req, res) => {
  const { job_id, mapping_id } = req.params;
  const { stage_id, auto_assign_flag, passing_required_flag, deadline_hours } = req.body;
  const role  = req.user.role_extended || req.user.role;
  const empId = req.user.employer_id;

  try {
    // Ownership check
    if (!['PLATFORM_ADMIN', 'ADMIN'].includes(role)) {
      const jobCheck = await pool.query(
        'SELECT employer_id FROM jobs WHERE job_id = $1', [job_id]
      );
      if (!jobCheck.rows[0] || jobCheck.rows[0].employer_id !== empId)
        return res.status(403).json({ error: 'Access denied.' });
    }

    const result = await pool.query(
      `UPDATE job_quiz_mapping
       SET stage_id              = COALESCE($1, stage_id),
           auto_assign_flag      = COALESCE($2, auto_assign_flag),
           passing_required_flag = COALESCE($3, passing_required_flag),
           deadline_hours        = COALESCE($4, deadline_hours)
       WHERE id = $5 AND job_id = $6
       RETURNING *`,
      [stage_id, auto_assign_flag, passing_required_flag, deadline_hours, mapping_id, job_id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Mapping not found.' });
    res.json({ mapping: result.rows[0] });
  } catch (err) {
    console.error('updateMapping error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── DELETE /api/jobs/:job_id/quiz-mappings/:mapping_id ────────────────────────
exports.deleteMapping = async (req, res) => {
  const { job_id, mapping_id } = req.params;
  const role  = req.user.role_extended || req.user.role;
  const empId = req.user.employer_id;

  try {
    // Ownership check
    if (!['PLATFORM_ADMIN', 'ADMIN'].includes(role)) {
      const jobCheck = await pool.query(
        'SELECT employer_id FROM jobs WHERE job_id = $1', [job_id]
      );
      if (!jobCheck.rows[0] || jobCheck.rows[0].employer_id !== empId)
        return res.status(403).json({ error: 'Access denied.' });
    }

    const result = await pool.query(
      'DELETE FROM job_quiz_mapping WHERE id = $1 AND job_id = $2 RETURNING id',
      [mapping_id, job_id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Mapping not found.' });
    res.json({ message: 'Quiz mapping removed.' });
  } catch (err) {
    console.error('deleteMapping error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};
