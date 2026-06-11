const pool = require('../config/db');

// ── POST /api/attempt/start ─────────────────────────────────────────────────
const startQuiz = async (req, res) => {
  const { quiz_id } = req.body;
  const user_id     = req.user.id;

  if (!quiz_id) {
    return res.status(400).json({ error: 'quiz_id is required.' });
  }

  try {
    const quizResult = await pool.query(
      `SELECT q.id, q.name AS title, q.difficulty_level AS difficulty,
              q.pass_percent, q.time_per_question, c.id AS chapter_id
       FROM quizzes q
       JOIN chapters c ON c.id = q.chapter_id
       WHERE q.id = $1`,
      [quiz_id]
    );

    if (quizResult.rows.length === 0) {
      return res.status(404).json({ error: 'Quiz not found.' });
    }

    const quiz = quizResult.rows[0];

    // Access control: students must have chapter access
    if (req.user.role !== 'ADMIN') {
      const accessCheck = await pool.query(
        'SELECT id FROM user_chapter_access WHERE user_id = $1 AND chapter_id = $2',
        [user_id, quiz.chapter_id]
      );
      if (accessCheck.rows.length === 0) {
        return res.status(403).json({ error: 'You do not have access to this quiz.' });
      }
    }

    // Load questions with options and case study info
    const questionsResult = await pool.query(
      `SELECT q.id, q.question_text, q.explanation,
              q.case_study_id,
              cs.case_title, cs.case_text,
              json_agg(
                json_build_object('id', o.id, 'option_text', o.option_text)
                ORDER BY o.id
              ) AS options
       FROM questions q
       JOIN options o ON o.question_id = q.id
       LEFT JOIN case_studies cs ON cs.id = q.case_study_id
       WHERE q.quiz_id = $1
       GROUP BY q.id, cs.case_title, cs.case_text
       ORDER BY q.id`,
      [quiz_id]
    );

    res.json({
      quiz: {
        id:                quiz.id,
        title:             quiz.title,
        difficulty:        quiz.difficulty,
        pass_percent:      quiz.pass_percent,
        time_per_question: quiz.time_per_question,
        total_questions:   questionsResult.rows.length
      },
      questions: questionsResult.rows
    });
  } catch (err) {
    console.error('Start quiz error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── POST /api/attempt/submit ────────────────────────────────────────────────
const submitQuiz = async (req, res) => {
  const { quiz_id, answers } = req.body;
  const user_id = req.user.id;

  if (!quiz_id || !answers || !Array.isArray(answers)) {
    return res.status(400).json({ error: 'quiz_id and answers array are required.' });
  }

  try {
    // Fetch correct option per question
    const correctResult = await pool.query(
      `SELECT o.id AS option_id, o.question_id
       FROM options o
       JOIN questions q ON q.id = o.question_id
       WHERE q.quiz_id = $1 AND o.is_correct = true`,
      [quiz_id]
    );

    // correctMap: { question_id → correct_option_id }
    const correctMap = {};
    correctResult.rows.forEach(row => {
      correctMap[row.question_id] = row.option_id;
    });

    const total_marks = correctResult.rows.length;
    let   marks_obtained = 0;

    // Build per-question review data (not stored — only returned in response)
    const reviewMap = {};
    answers.forEach(({ question_id, selected_option_id }) => {
      const correct_option_id = correctMap[question_id];
      const is_correct = correct_option_id === selected_option_id;
      if (is_correct) marks_obtained++;
      reviewMap[question_id] = {
        selected_option_id,
        correct_option_id,
        is_correct
      };
    });

    // Questions with no answer submitted
    Object.keys(correctMap).forEach(qid => {
      if (!reviewMap[qid]) {
        reviewMap[qid] = {
          selected_option_id: null,
          correct_option_id: correctMap[qid],
          is_correct: false
        };
      }
    });

    const score_percent = total_marks > 0
      ? Math.round((marks_obtained / total_marks) * 100)
      : 0;

    const countRes = await pool.query(
      'SELECT COUNT(*) FROM attempts WHERE user_id = $1 AND quiz_id = $2',
      [user_id, quiz_id]
    );
    const attempt_number = parseInt(countRes.rows[0].count) + 1;

    const quizRes      = await pool.query('SELECT pass_percent FROM quizzes WHERE id = $1', [quiz_id]);
    const pass_percent = quizRes.rows[0]?.pass_percent || 40;
    const passed       = score_percent >= pass_percent;

    // Save only the summary — individual answers are NOT stored
    await pool.query(
      `INSERT INTO attempts (user_id, quiz_id, attempt_number, score_percent, marks_obtained, total_marks, submitted_at)
       VALUES ($1, $2, $3, $4, $5, $6, NOW())`,
      [user_id, quiz_id, attempt_number, score_percent, marks_obtained, total_marks]
    );

    res.json({
      message: 'Quiz submitted successfully.',
      result: { attempt_number, marks_obtained, total_marks, score_percent, pass_percent, passed },
      // Review data — in-memory only, not stored in DB
      review: reviewMap
    });
  } catch (err) {
    console.error('Submit quiz error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/attempt/history ────────────────────────────────────────────────
const getHistory = async (req, res) => {
  const user_id = req.user.id;

  try {
    const result = await pool.query(
      `SELECT a.id, a.quiz_id, q.name AS quiz_title, q.difficulty_level AS difficulty,
              c.name AS chapter_name, s.name AS subject_name,
              a.attempt_number, a.score_percent, a.marks_obtained,
              a.total_marks, a.submitted_at
       FROM attempts a
       JOIN quizzes       q ON q.id = a.quiz_id
       JOIN chapters      c ON c.id = q.chapter_id
       JOIN main_subjects s ON s.id = c.main_subject_id
       WHERE a.user_id = $1
       ORDER BY a.submitted_at DESC`,
      [user_id]
    );
    res.json({ history: result.rows });
  } catch (err) {
    console.error('History error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/attempt/admin/all ──────────────────────────────────────────────
const getAllAttempts = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT a.id, u.name AS student_name, u.email,
              q.name AS quiz_title, q.difficulty_level AS difficulty,
              c.name AS chapter_name, s.name AS subject_name,
              a.attempt_number, a.score_percent, a.marks_obtained,
              a.total_marks, a.submitted_at
       FROM attempts a
       JOIN users         u ON u.id = a.user_id
       JOIN quizzes       q ON q.id = a.quiz_id
       JOIN chapters      c ON c.id = q.chapter_id
       JOIN main_subjects s ON s.id = c.main_subject_id
       ORDER BY a.submitted_at DESC`
    );
    res.json({ attempts: result.rows });
  } catch (err) {
    console.error('Admin attempts error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

module.exports = { startQuiz, submitQuiz, getHistory, getAllAttempts };
