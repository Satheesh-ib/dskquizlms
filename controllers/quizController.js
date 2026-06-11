const pool = require('../config/db');

// ── GET /api/quizzes  (admin: all quizzes) ──────────────────────────────────
exports.getAllQuizzes = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT q.id, q.name AS title, q.difficulty_level AS difficulty,
              q.pass_percent, q.time_per_question, q.total_questions,
              c.name AS chapter_name, s.name AS subject_name
       FROM quizzes q
       JOIN chapters      c ON c.id = q.chapter_id
       JOIN main_subjects s ON s.id = c.main_subject_id
       ORDER BY s.name, c.name, q.name`
    );
    res.json({ quizzes: result.rows });
  } catch (err) {
    console.error('Get all quizzes error:', err.message);
    res.status(500).json({ error: 'Error fetching quizzes.' });
  }
};

// ── GET /api/quizzes/my  (student: accessible quizzes) ─────────────────────
exports.getQuizzesForUser = async (req, res) => {
  const user_id = req.user.id;
  try {
    const result = await pool.query(
      `SELECT DISTINCT q.id, q.name AS title, q.difficulty_level AS difficulty,
              q.pass_percent, q.time_per_question, q.total_questions,
              c.name AS chapter_name, s.name AS subject_name
       FROM quizzes q
       JOIN chapters           c   ON c.id = q.chapter_id
       JOIN main_subjects      s   ON s.id = c.main_subject_id
       JOIN user_chapter_access uca ON uca.chapter_id = c.id AND uca.user_id = $1
       ORDER BY s.name, c.name, q.name`,
      [user_id]
    );
    res.json({ quizzes: result.rows });
  } catch (err) {
    console.error('Get user quizzes error:', err.message);
    res.status(500).json({ error: 'Error fetching quizzes.' });
  }
};

// ── PATCH /api/quizzes/:id  (admin: edit quiz metadata) ────────────────────
exports.updateQuiz = async (req, res) => {
  const { id } = req.params;
  const { title, difficulty_level, pass_percent, time_per_question } = req.body;

  if (!title && !difficulty_level && !pass_percent && !time_per_question) {
    return res.status(400).json({ error: 'At least one field is required to update.' });
  }

  try {
    // Check quiz exists
    const check = await pool.query('SELECT id FROM quizzes WHERE id = $1', [id]);
    if (check.rows.length === 0) {
      return res.status(404).json({ error: 'Quiz not found.' });
    }

    const validDifficulties = ['EASY', 'MEDIUM', 'HARD', 'CASESTUDY'];
    if (difficulty_level && !validDifficulties.includes(difficulty_level.toUpperCase())) {
      return res.status(400).json({ error: 'Invalid difficulty. Use EASY/MEDIUM/HARD/CASESTUDY.' });
    }

    // Build dynamic update query
    const fields = [];
    const values = [];
    let   idx    = 1;

    if (title)            { fields.push(`name = $${idx++}`);             values.push(title); }
    if (difficulty_level) { fields.push(`difficulty_level = $${idx++}`); values.push(difficulty_level.toUpperCase()); }
    if (pass_percent)     { fields.push(`pass_percent = $${idx++}`);     values.push(Number(pass_percent)); }
    if (time_per_question){ fields.push(`time_per_question = $${idx++}`);values.push(Number(time_per_question)); }

    values.push(id);
    const result = await pool.query(
      `UPDATE quizzes SET ${fields.join(', ')} WHERE id = $${idx} RETURNING *`,
      values
    );

    res.json({ message: 'Quiz updated successfully.', quiz: result.rows[0] });
  } catch (err) {
    console.error('Update quiz error:', err.message);
    res.status(500).json({ error: 'Error updating quiz.' });
  }
};

// ── DELETE /api/quizzes/:id  (admin: delete quiz + all related data) ────────
// Deletes: case_studies → options → questions → quizzes (cascade order)
exports.deleteQuiz = async (req, res) => {
  const { id } = req.params;

  try {
    // Check quiz exists
    const check = await pool.query(
      'SELECT q.id, q.name AS title FROM quizzes q WHERE q.id = $1', [id]
    );
    if (check.rows.length === 0) {
      return res.status(404).json({ error: 'Quiz not found.' });
    }
    const quizTitle = check.rows[0].title;

    // Get all question IDs for this quiz
    const questions = await pool.query(
      'SELECT id FROM questions WHERE quiz_id = $1', [id]
    );
    const questionIds = questions.rows.map(q => q.id);

    if (questionIds.length > 0) {
      // Delete options for all questions
      await pool.query(
        'DELETE FROM options WHERE question_id = ANY($1::int[])', [questionIds]
      );
      // Delete questions
      await pool.query('DELETE FROM questions WHERE quiz_id = $1', [id]);
    }

    // Delete case studies linked to this quiz
    await pool.query('DELETE FROM case_studies WHERE quiz_id = $1', [id]);

    // Delete attempts linked to this quiz
    await pool.query('DELETE FROM attempts WHERE quiz_id = $1', [id]);

    // Delete access records? No — chapter access stays (not quiz-specific)

    // Finally delete the quiz
    await pool.query('DELETE FROM quizzes WHERE id = $1', [id]);

    res.json({
      message: `Quiz "${quizTitle}" and all its questions, options and case studies deleted successfully.`
    });
  } catch (err) {
    console.error('Delete quiz error:', err.message);
    res.status(500).json({ error: 'Error deleting quiz.' });
  }
};

// ── DELETE /api/quizzes/:id/questions  (admin: clear questions before re-upload) ──
exports.clearQuizQuestions = async (req, res) => {
  const { id } = req.params;

  try {
    const check = await pool.query('SELECT id FROM quizzes WHERE id = $1', [id]);
    if (check.rows.length === 0) {
      return res.status(404).json({ error: 'Quiz not found.' });
    }

    const questions = await pool.query(
      'SELECT id FROM questions WHERE quiz_id = $1', [id]
    );
    const questionIds = questions.rows.map(q => q.id);

    if (questionIds.length > 0) {
      await pool.query(
        'DELETE FROM options WHERE question_id = ANY($1::int[])', [questionIds]
      );
      await pool.query('DELETE FROM questions WHERE quiz_id = $1', [id]);
    }

    await pool.query('DELETE FROM case_studies WHERE quiz_id = $1', [id]);

    // Reset total_questions counter
    await pool.query('UPDATE quizzes SET total_questions = 0 WHERE id = $1', [id]);

    res.json({ message: 'All questions cleared. Ready for re-upload.' });
  } catch (err) {
    console.error('Clear quiz questions error:', err.message);
    res.status(500).json({ error: 'Error clearing questions.' });
  }
};
