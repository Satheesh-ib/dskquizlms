'use strict';
const pool = require('../config/db');

// ── GET /api/assessment-analytics/platform  (PLATFORM_ADMIN) ─────────────────
// Overall: per-quiz pass rates, attempt volumes, low-pass-rate highlights
const getPlatformOverview = async (req, res) => {
  const { type, days = 90 } = req.query;  // type filter: SCREENING|LEARNING|SKILL_VALIDATION
  try {
    const typeFilter = type ? `AND q.assessment_type = '${type.toUpperCase()}'` : '';
    const since      = `NOW() - INTERVAL '${parseInt(days)} days'`;

    // ── Per-quiz summary ───────────────────────────────────────────────────────
    const quizStats = await pool.query(`
      SELECT
        q.id           AS quiz_id,
        q.name         AS quiz_name,
        q.pass_percent,
        q.assessment_type,
        COALESCE(e.company_name, 'Platform') AS owner,
        COUNT(a.id)                          AS total_attempts,
        COUNT(a.id) FILTER (WHERE a.status = 'COMPLETED')                       AS completed,
        COUNT(a.id) FILTER (WHERE a.status IN ('EXPIRED','ABANDONED'))           AS lapsed,
        COUNT(a.id) FILTER (WHERE a.status = 'INVITED' OR a.status = 'IN_PROGRESS') AS pending,
        ROUND(AVG(a.score_percent) FILTER (WHERE a.status = 'COMPLETED'))        AS avg_score,
        COUNT(a.id) FILTER (
          WHERE a.status = 'COMPLETED' AND a.score_percent >= q.pass_percent)    AS passed,
        ROUND(
          100.0 * COUNT(a.id) FILTER (WHERE a.status = 'COMPLETED' AND a.score_percent >= q.pass_percent)
          / NULLIF(COUNT(a.id) FILTER (WHERE a.status = 'COMPLETED'), 0)
        )                                                                         AS pass_rate,
        ROUND(AVG(a.time_taken_seconds) FILTER (WHERE a.status = 'COMPLETED') / 60.0, 1) AS avg_duration_min
      FROM quizzes q
      LEFT JOIN attempts a  ON a.quiz_id = q.id
                            AND (a.submitted_at >= ${since} OR a.submitted_at IS NULL)
      LEFT JOIN employers e ON e.employer_id = q.employer_id
      WHERE q.status = 'ACTIVE' ${typeFilter}
      GROUP BY q.id, q.name, q.pass_percent, q.assessment_type, e.company_name
      HAVING COUNT(a.id) > 0
      ORDER BY total_attempts DESC
      LIMIT 100
    `);

    // ── Attempt trend (weekly buckets, last N days) ────────────────────────────
    const trend = await pool.query(`
      SELECT
        TO_CHAR(DATE_TRUNC('week', a.submitted_at), 'YYYY-MM-DD') AS week,
        COUNT(*)                                                     AS attempts,
        COUNT(*) FILTER (WHERE a.score_percent >= q.pass_percent)   AS passed,
        ROUND(AVG(a.score_percent))                                  AS avg_score
      FROM attempts a
      JOIN quizzes q ON q.id = a.quiz_id
      WHERE a.status = 'COMPLETED'
        AND a.submitted_at >= ${since}
        ${typeFilter}
      GROUP BY DATE_TRUNC('week', a.submitted_at)
      ORDER BY week
    `);

    // ── Platform KPIs ──────────────────────────────────────────────────────────
    const kpiRes = await pool.query(`
      SELECT
        COUNT(DISTINCT q.id)                                            AS total_quizzes,
        COUNT(a.id)                                                     AS total_attempts,
        COUNT(a.id) FILTER (WHERE a.status = 'COMPLETED')              AS completed,
        ROUND(AVG(a.score_percent) FILTER (WHERE a.status = 'COMPLETED')) AS platform_avg_score,
        ROUND(
          100.0 * COUNT(a.id) FILTER (WHERE a.status = 'COMPLETED' AND a.score_percent >= q.pass_percent)
          / NULLIF(COUNT(a.id) FILTER (WHERE a.status = 'COMPLETED'), 0)
        )                                                               AS platform_pass_rate,
        COUNT(DISTINCT a.user_id) FILTER (WHERE a.status = 'COMPLETED') AS unique_candidates
      FROM quizzes q
      LEFT JOIN attempts a ON a.quiz_id = q.id AND a.submitted_at >= ${since}
      WHERE q.status = 'ACTIVE' ${typeFilter}
    `);

    res.json({
      kpi:        kpiRes.rows[0],
      quizzes:    quizStats.rows,
      trend:      trend.rows,
    });
  } catch (err) {
    console.error('getPlatformOverview error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/assessment-analytics/failures  (PLATFORM_ADMIN) ─────────────────
// Most-missed questions platform-wide, with example quiz context
const getCommonFailures = async (req, res) => {
  const { quiz_id, min_attempts = 3, limit = 30 } = req.query;
  const quizFilter = quiz_id ? `AND q.id = ${parseInt(quiz_id)}` : '';
  try {
    const result = await pool.query(`
      SELECT
        qn.id            AS question_id,
        LEFT(qn.question_text, 200) AS question_text,
        qn.question_type,
        q.id             AS quiz_id,
        q.name           AS quiz_name,
        q.assessment_type,
        COUNT(qaa.id)                                       AS total_answers,
        COUNT(qaa.id) FILTER (WHERE qaa.is_correct = TRUE)  AS correct_count,
        COUNT(qaa.id) FILTER (WHERE qaa.is_correct = FALSE) AS wrong_count,
        ROUND(
          100.0 * COUNT(qaa.id) FILTER (WHERE qaa.is_correct = FALSE)
          / NULLIF(COUNT(qaa.id), 0)
        )                                                   AS failure_rate,
        -- Most-chosen wrong option text
        (
          SELECT o.option_text
          FROM options o
          WHERE o.id IN (
            SELECT qaa2.selected_option_id
            FROM quiz_attempt_answers qaa2
            WHERE qaa2.question_id = qn.id AND qaa2.is_correct = FALSE
              AND qaa2.selected_option_id IS NOT NULL
            GROUP BY qaa2.selected_option_id
            ORDER BY COUNT(*) DESC
            LIMIT 1
          )
          LIMIT 1
        ) AS most_chosen_wrong_option
      FROM quiz_attempt_answers qaa
      JOIN questions qn ON qn.id = qaa.question_id
      JOIN quizzes   q  ON q.id  = qn.quiz_id
      WHERE qaa.is_correct IS NOT NULL ${quizFilter}
      GROUP BY qn.id, qn.question_text, qn.question_type, q.id, q.name, q.assessment_type
      HAVING COUNT(qaa.id) >= $1
      ORDER BY failure_rate DESC, total_answers DESC
      LIMIT $2
    `, [parseInt(min_attempts), parseInt(limit)]);

    res.json({ failures: result.rows });
  } catch (err) {
    console.error('getCommonFailures error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/assessment-analytics/quiz/:quiz_id  (admin or quiz owner) ────────
// Score distribution + per-question breakdown for one quiz
const getQuizDrilldown = async (req, res) => {
  const { quiz_id } = req.params;
  const { days = 90 } = req.query;
  const since = `NOW() - INTERVAL '${parseInt(days)} days'`;

  try {
    // Access check: employer must own the quiz, admin can see all
    const quizRes = await pool.query(
      'SELECT id, name, pass_percent, assessment_type, employer_id FROM quizzes WHERE id = $1',
      [quiz_id]
    );
    if (!quizRes.rows[0]) return res.status(404).json({ error: 'Quiz not found.' });
    const quiz = quizRes.rows[0];

    const caller = req.user;
    const adminRoles = ['PLATFORM_ADMIN','FINANCE_ADMIN','VERIFICATION_OPS'];
    if (!adminRoles.includes(caller.role_extended) &&
        quiz.employer_id && quiz.employer_id !== caller.employer_id) {
      return res.status(403).json({ error: 'Access denied.' });
    }

    // Score distribution in 20-point bands
    const distribution = await pool.query(`
      SELECT
        CASE
          WHEN score_percent < 20 THEN '0–19'
          WHEN score_percent < 40 THEN '20–39'
          WHEN score_percent < 60 THEN '40–59'
          WHEN score_percent < 80 THEN '60–79'
          ELSE '80–100'
        END  AS band,
        COUNT(*) AS count
      FROM attempts
      WHERE quiz_id = $1 AND status = 'COMPLETED'
        AND submitted_at >= ${since}
      GROUP BY band
      ORDER BY band
    `, [quiz_id]);

    // Per-question failure analysis
    const questions = await pool.query(`
      SELECT
        qn.id            AS question_id,
        LEFT(qn.question_text, 300) AS question_text,
        qn.question_type,
        COUNT(qaa.id)                                        AS total_answers,
        COUNT(qaa.id) FILTER (WHERE qaa.is_correct = TRUE)  AS correct_count,
        COUNT(qaa.id) FILTER (WHERE qaa.is_correct = FALSE) AS wrong_count,
        ROUND(
          100.0 * COUNT(qaa.id) FILTER (WHERE qaa.is_correct = FALSE)
          / NULLIF(COUNT(qaa.id), 0)
        )                                                    AS failure_rate,
        ROUND(AVG(qaa.time_taken_seconds))                   AS avg_time_sec
      FROM questions qn
      JOIN quiz_attempt_answers qaa ON qaa.question_id = qn.id
      JOIN attempts a ON a.id = qaa.attempt_id
        AND a.submitted_at >= ${since}
      WHERE qn.quiz_id = $1 AND qaa.is_correct IS NOT NULL
      GROUP BY qn.id, qn.question_text, qn.question_type
      ORDER BY failure_rate DESC NULLS LAST
    `, [quiz_id]);

    // Summary stats
    const summary = await pool.query(`
      SELECT
        COUNT(*)                                              AS total_attempts,
        COUNT(*) FILTER (WHERE status = 'COMPLETED')         AS completed,
        COUNT(*) FILTER (WHERE status IN ('EXPIRED','ABANDONED')) AS lapsed,
        ROUND(AVG(score_percent) FILTER (WHERE status = 'COMPLETED')) AS avg_score,
        MIN(score_percent) FILTER (WHERE status = 'COMPLETED') AS min_score,
        MAX(score_percent) FILTER (WHERE status = 'COMPLETED') AS max_score,
        COUNT(*) FILTER (WHERE status = 'COMPLETED' AND score_percent >= $2) AS passed,
        ROUND(AVG(time_taken_seconds) FILTER (WHERE status = 'COMPLETED') / 60.0, 1) AS avg_duration_min
      FROM attempts
      WHERE quiz_id = $1 AND submitted_at >= ${since}
    `, [quiz_id, quiz.pass_percent]);

    res.json({
      quiz,
      summary:      summary.rows[0],
      distribution: distribution.rows,
      questions:    questions.rows,
    });
  } catch (err) {
    console.error('getQuizDrilldown error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/assessment-analytics/employer  (employer roles) ──────────────────
// Per-job screening quiz stats scoped to this employer
const getEmployerAssessmentStats = async (req, res) => {
  const employer_id = req.user.employer_id;
  if (!employer_id) return res.status(400).json({ error: 'Employer account required.' });
  const { days = 90 } = req.query;
  const since = `NOW() - INTERVAL '${parseInt(days)} days'`;

  try {
    const result = await pool.query(`
      SELECT
        j.job_id,
        j.job_title,
        j.status AS job_status,
        q.id     AS quiz_id,
        q.name   AS quiz_name,
        q.pass_percent,
        jqm.passing_required_flag,
        COUNT(DISTINCT a.id)                                               AS total_attempts,
        COUNT(DISTINCT a.id) FILTER (WHERE a.status = 'COMPLETED')        AS completed,
        COUNT(DISTINCT a.id) FILTER (WHERE a.status IN ('EXPIRED','ABANDONED')) AS lapsed,
        COUNT(DISTINCT a.id) FILTER (WHERE a.status IN ('INVITED','IN_PROGRESS')) AS pending,
        ROUND(AVG(a.score_percent) FILTER (WHERE a.status = 'COMPLETED')) AS avg_score,
        COUNT(DISTINCT a.id) FILTER (
          WHERE a.status = 'COMPLETED' AND a.score_percent >= q.pass_percent
        )                                                                  AS passed,
        ROUND(
          100.0 * COUNT(DISTINCT a.id) FILTER (
            WHERE a.status = 'COMPLETED' AND a.score_percent >= q.pass_percent)
          / NULLIF(COUNT(DISTINCT a.id) FILTER (WHERE a.status = 'COMPLETED'), 0)
        )                                                                  AS pass_rate
      FROM jobs j
      JOIN job_quiz_mapping jqm ON jqm.job_id = j.job_id
      JOIN quizzes q            ON q.id        = jqm.quiz_id
      LEFT JOIN attempts a      ON a.quiz_id   = q.id
        AND a.application_id IN (SELECT application_id FROM applications WHERE job_id = j.job_id)
        AND (a.submitted_at >= ${since} OR a.submitted_at IS NULL)
      WHERE j.employer_id = $1 AND j.deleted_at IS NULL
      GROUP BY j.job_id, j.job_title, j.status, q.id, q.name, q.pass_percent, jqm.passing_required_flag
      ORDER BY j.job_id, total_attempts DESC
    `, [employer_id]);

    // KPIs for the employer
    const kpi = await pool.query(`
      SELECT
        COUNT(DISTINCT jqm.job_id)                               AS jobs_with_quiz,
        COUNT(DISTINCT a.id)                                     AS total_attempts,
        COUNT(DISTINCT a.id) FILTER (WHERE a.status='COMPLETED') AS completed,
        ROUND(AVG(a.score_percent) FILTER (WHERE a.status='COMPLETED')) AS avg_score,
        ROUND(
          100.0 * COUNT(DISTINCT a.id) FILTER (
            WHERE a.status='COMPLETED' AND a.score_percent >= q.pass_percent)
          / NULLIF(COUNT(DISTINCT a.id) FILTER (WHERE a.status='COMPLETED'), 0)
        )                                                        AS pass_rate
      FROM jobs j
      JOIN job_quiz_mapping jqm ON jqm.job_id = j.job_id
      JOIN quizzes q            ON q.id        = jqm.quiz_id
      LEFT JOIN attempts a      ON a.quiz_id   = q.id
        AND a.application_id IN (SELECT application_id FROM applications WHERE job_id = j.job_id)
        AND a.submitted_at >= ${since}
      WHERE j.employer_id = $1 AND j.deleted_at IS NULL
    `, [employer_id]);

    res.json({ kpi: kpi.rows[0], jobs: result.rows });
  } catch (err) {
    console.error('getEmployerAssessmentStats error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/assessment-analytics/employer/job/:job_id  (employer) ────────────
// Detailed per-candidate scores + question failures for one job's screening quiz
const getJobAssessmentDetail = async (req, res) => {
  const { job_id } = req.params;
  const employer_id = req.user.employer_id;
  const adminRoles  = ['PLATFORM_ADMIN','FINANCE_ADMIN','VERIFICATION_OPS'];
  const { days = 90 } = req.query;
  const since = `NOW() - INTERVAL '${parseInt(days)} days'`;

  try {
    // Scope check
    const jobRes = await pool.query(
      'SELECT job_id, job_title, employer_id FROM jobs WHERE job_id = $1 AND deleted_at IS NULL',
      [job_id]
    );
    if (!jobRes.rows[0]) return res.status(404).json({ error: 'Job not found.' });
    if (!adminRoles.includes(req.user.role_extended) && jobRes.rows[0].employer_id !== employer_id)
      return res.status(403).json({ error: 'Access denied.' });

    // Which quiz(zes) are mapped to this job?
    const mappings = await pool.query(`
      SELECT jqm.id, jqm.quiz_id, q.name AS quiz_name, q.pass_percent, jqm.passing_required_flag
      FROM job_quiz_mapping jqm
      JOIN quizzes q ON q.id = jqm.quiz_id
      WHERE jqm.job_id = $1
    `, [job_id]);

    if (!mappings.rows.length)
      return res.json({ job: jobRes.rows[0], mappings: [], candidates: [], failures: [] });

    const quizIds = mappings.rows.map(m => m.quiz_id);

    // Per-candidate scores for this job's applications
    const candidates = await pool.query(`
      SELECT
        u.name   AS candidate_name,
        u.email  AS candidate_email,
        a2.application_id,
        a2.status AS application_status,
        q.id     AS quiz_id,
        q.name   AS quiz_name,
        q.pass_percent,
        att.id   AS attempt_id,
        att.score_percent,
        att.status AS attempt_status,
        att.submitted_at,
        att.time_taken_seconds,
        CASE WHEN att.score_percent >= q.pass_percent THEN TRUE ELSE FALSE END AS passed
      FROM applications a2
      JOIN candidates c ON c.candidate_id = a2.candidate_id
      JOIN users u      ON u.id = c.user_id
      JOIN attempts att ON att.application_id = a2.application_id
        AND att.quiz_id = ANY($2)
        AND (att.submitted_at >= ${since} OR att.submitted_at IS NULL)
      JOIN quizzes q    ON q.id = att.quiz_id
      WHERE a2.job_id = $1 AND a2.deleted_at IS NULL
      ORDER BY att.score_percent DESC NULLS LAST, att.submitted_at DESC
    `, [job_id, quizIds]);

    // Most-failed questions for this job's quizzes
    const failures = await pool.query(`
      SELECT
        qn.id            AS question_id,
        LEFT(qn.question_text, 250) AS question_text,
        q.name           AS quiz_name,
        COUNT(qaa.id)                                         AS total_answers,
        COUNT(qaa.id) FILTER (WHERE qaa.is_correct = FALSE)  AS wrong_count,
        ROUND(
          100.0 * COUNT(qaa.id) FILTER (WHERE qaa.is_correct = FALSE)
          / NULLIF(COUNT(qaa.id), 0)
        )                                                     AS failure_rate
      FROM quiz_attempt_answers qaa
      JOIN attempts att ON att.id = qaa.attempt_id
        AND att.application_id IN (
          SELECT application_id FROM applications WHERE job_id = $1 AND deleted_at IS NULL)
        AND att.submitted_at >= ${since}
      JOIN questions qn ON qn.id = qaa.question_id
      JOIN quizzes   q  ON q.id  = qn.quiz_id AND q.id = ANY($2)
      WHERE qaa.is_correct IS NOT NULL
      GROUP BY qn.id, qn.question_text, q.name
      HAVING COUNT(qaa.id) >= 2
      ORDER BY failure_rate DESC, total_answers DESC
      LIMIT 15
    `, [job_id, quizIds]);

    res.json({
      job:        jobRes.rows[0],
      mappings:   mappings.rows,
      candidates: candidates.rows,
      failures:   failures.rows,
    });
  } catch (err) {
    console.error('getJobAssessmentDetail error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

module.exports = {
  getPlatformOverview,
  getCommonFailures,
  getQuizDrilldown,
  getEmployerAssessmentStats,
  getJobAssessmentDetail,
};
