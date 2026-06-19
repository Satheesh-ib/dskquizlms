'use strict';
const pool        = require('../config/db');
const { sendMail, templates } = require('../config/email');
const { sendNotification }    = require('../utils/notifPrefs');
const crypto      = require('crypto');

// ── Proficiency mapping: score% → level ─────────────────────────────────────
function scoreToProficiency(pct) {
  if (pct >= 85) return 'EXPERT';
  if (pct >= 70) return 'ADVANCED';
  if (pct >= 50) return 'INTERMEDIATE';
  return 'BEGINNER';
}

// ── Update candidate_skills + skill_mastery_history ──────────────────────────
// Called inside an active transaction (client).
async function updateCandidateSkills(client, { attemptId, quizId, candidateId, answerRows, questionsMap }) {
  if (!candidateId) return; // only for real candidate rows

  // Build per-skill stats from answerRows
  // questionsMap: { question_id → { skill_id } }
  const skillStats = {}; // { skill_id → { correct, total } }
  for (const a of answerRows) {
    const skillId = questionsMap[a.question_id];
    if (!skillId) continue;
    if (!skillStats[skillId]) skillStats[skillId] = { correct: 0, total: 0 };
    skillStats[skillId].total++;
    if (a.is_correct) skillStats[skillId].correct++;
  }

  for (const [skillIdStr, stats] of Object.entries(skillStats)) {
    const skillId     = parseInt(skillIdStr);
    const scorePct    = stats.total > 0 ? Math.round((stats.correct / stats.total) * 100) : 0;
    const newProf     = scoreToProficiency(scorePct);

    // Fetch previous proficiency
    const prevRes = await client.query(
      `SELECT id, proficiency FROM candidate_skills
       WHERE candidate_id = $1 AND skill_id = $2`,
      [candidateId, skillId]
    );
    const prevProf = prevRes.rows[0]?.proficiency || null;

    // Upsert candidate_skills
    await client.query(
      `INSERT INTO candidate_skills
         (candidate_id, skill_id, proficiency, quiz_score_percent,
          verified_by_attempt_id, last_assessed_at)
       VALUES ($1, $2, $3, $4, $5, NOW())
       ON CONFLICT (candidate_id, skill_id) DO UPDATE
         SET proficiency             = EXCLUDED.proficiency,
             quiz_score_percent      = EXCLUDED.quiz_score_percent,
             verified_by_attempt_id  = EXCLUDED.verified_by_attempt_id,
             last_assessed_at        = NOW()`,
      [candidateId, skillId, newProf, scorePct, attemptId]
    );

    // Insert mastery history row
    await client.query(
      `INSERT INTO skill_mastery_history
         (candidate_id, skill_id, attempt_id, quiz_id,
          prev_proficiency, new_proficiency, score_percent,
          questions_attempted, questions_correct)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        candidateId, skillId, attemptId, quizId,
        prevProf, newProf, scorePct,
        stats.total, stats.correct,
      ]
    );
  }
}

// ── POST /api/attempt/start ──────────────────────────────────────────────────
const startQuiz = async (req, res) => {
  const { quiz_id, invite_token } = req.body;
  const user_id = req.user.id;
  const role    = req.user.role_extended || req.user.role;

  if (!quiz_id) return res.status(400).json({ error: 'quiz_id is required.' });

  try {
    const quizResult = await pool.query(
      `SELECT q.id, q.name AS title, q.difficulty_level AS difficulty,
              q.pass_percent, q.time_per_question, q.attempt_limit,
              q.randomize_questions, q.show_answers_after,
              q.assessment_type, q.access_tier,
              c.id AS chapter_id
       FROM quizzes q
       JOIN chapters c ON c.id = q.chapter_id
       WHERE q.id = $1 AND (q.status IS NULL OR q.status = 'ACTIVE')`,
      [quiz_id]
    );

    if (quizResult.rows.length === 0)
      return res.status(404).json({ error: 'Quiz not found or inactive.' });

    const quiz = quizResult.rows[0];

    // ── Access control ────────────────────────────────────────────────────────
    if (!['ADMIN', 'PLATFORM_ADMIN', 'VERIFICATION_OPS', 'FINANCE_ADMIN', 'SUPPORT_USER'].includes(role)) {

      // If an invite_token is provided, validate it
      if (invite_token) {
        const { redis, keys } = require('../config/redis');
        const tokenData = await redis.get(keys.quizToken(invite_token));
        if (!tokenData) return res.status(403).json({ error: 'Invalid or expired invite link.' });
        const { candidate_user_id, quiz_id: tokenQuizId } = JSON.parse(tokenData);
        if (candidate_user_id !== user_id || tokenQuizId !== quiz_id)
          return res.status(403).json({ error: 'This invite link does not match your account.' });
      } else if (role === 'CANDIDATE') {
        const assessmentType = quiz.assessment_type || 'LEARNING';

        if (assessmentType === 'SKILL_VALIDATION') {
          // ── Subscription tier gate + quota enforcement ──────────────────
          const tierOrder    = { FREE: 0, BASIC: 1, PREMIUM: 2 };
          const requiredTier = quiz.access_tier || 'FREE';

          // Resolve candidate_id
          const candIdRes  = await pool.query(
            'SELECT candidate_id FROM candidates WHERE user_id = $1', [user_id]
          );
          const gateCandId = candIdRes.rows[0]?.candidate_id ?? null;

          let sub = null;

          if (gateCandId) {
            // Fetch active subscription row
            const subRes = await pool.query(
              `SELECT cs.plan_code, cs.quiz_attempts_used, cs.period_end, cp.quiz_limit
               FROM candidate_subscriptions cs
               JOIN candidate_plans cp ON cp.plan_code = cs.plan_code
               WHERE cs.candidate_id = $1 AND cs.status = 'ACTIVE'`,
              [gateCandId]
            );

            if (subRes.rows.length === 0) {
              // ── Auto-create FREE subscription for first-time candidate ──
              const created = await pool.query(
                `INSERT INTO candidate_subscriptions
                   (candidate_id, plan_code, quiz_attempts_used, period_start, period_end, status)
                 VALUES ($1, 'FREE', 0,
                   date_trunc('month', NOW()),
                   date_trunc('month', NOW()) + INTERVAL '1 month',
                   'ACTIVE')
                 ON CONFLICT (candidate_id) DO UPDATE
                   SET status = 'ACTIVE', updated_at = NOW()
                 RETURNING plan_code, quiz_attempts_used, period_end,
                   (SELECT quiz_limit FROM candidate_plans WHERE plan_code = 'FREE') AS quiz_limit`,
                [gateCandId]
              );
              sub = created.rows[0] || null;
            } else {
              sub = subRes.rows[0];

              // ── Auto-reset if monthly period has rolled over ────────────
              if (sub.period_end && new Date(sub.period_end) < new Date()) {
                const resetRes = await pool.query(
                  `UPDATE candidate_subscriptions
                   SET quiz_attempts_used = 0,
                       period_start = date_trunc('month', NOW()),
                       period_end   = date_trunc('month', NOW()) + INTERVAL '1 month',
                       updated_at   = NOW()
                   WHERE candidate_id = $1 AND status = 'ACTIVE'
                   RETURNING plan_code, quiz_attempts_used, period_end,
                     (SELECT quiz_limit FROM candidate_plans
                      WHERE plan_code = candidate_subscriptions.plan_code) AS quiz_limit`,
                  [gateCandId]
                );
                if (resetRes.rows.length > 0) sub = resetRes.rows[0];
              }
            }
          }

          if (sub) {
            const candidateTier = sub.plan_code || 'FREE';

            // Check tier access
            if ((tierOrder[candidateTier] ?? 0) < (tierOrder[requiredTier] ?? 0)) {
              return res.status(403).json({
                error:         `This quiz requires a ${requiredTier} plan or higher.`,
                upgrade_required: true,
                required_tier: requiredTier,
                current_tier:  candidateTier,
              });
            }

            // Check monthly quota (quiz_limit = -1 → unlimited)
            if (sub.quiz_limit !== -1 && sub.quiz_attempts_used >= sub.quiz_limit) {
              return res.status(403).json({
                error:          `Monthly quiz limit (${sub.quiz_limit}) reached. Upgrade your plan or wait for next period.`,
                quota_exceeded: true,
                current_tier:   candidateTier,
                period_end:     sub.period_end,
              });
            }
          }

        } else {
          // LEARNING / SCREENING (invite-less): check chapter access
          const accessCheck = await pool.query(
            'SELECT id FROM user_chapter_access WHERE user_id = $1 AND chapter_id = $2',
            [user_id, quiz.chapter_id]
          );
          if (accessCheck.rows.length === 0)
            return res.status(403).json({ error: 'You do not have access to this quiz.' });
        }
      } else if (['EMPLOYER_ADMIN','RECRUITER','HIRING_MANAGER','INTERVIEWER'].includes(role)) {
        // Employer roles can start any quiz for testing
      } else {
        return res.status(403).json({ error: 'Access denied.' });
      }
    }

    // ── Check attempt limit ───────────────────────────────────────────────────
    if (quiz.attempt_limit && quiz.attempt_limit > 0) {
      const countRes = await pool.query(
        `SELECT COUNT(*) FROM attempts WHERE user_id = $1 AND quiz_id = $2
         AND (status IS NULL OR status IN ('COMPLETED','EXPIRED','ABANDONED'))`,
        [user_id, quiz_id]
      );
      if (parseInt(countRes.rows[0].count) >= quiz.attempt_limit)
        return res.status(403).json({ error: `Attempt limit (${quiz.attempt_limit}) reached for this quiz.` });
    }

    // ── Check if INVITED attempt exists — update to IN_PROGRESS ──────────────
    const invitedAttempt = await pool.query(
      `SELECT id, deadline_at FROM attempts WHERE user_id = $1 AND quiz_id = $2 AND status = 'INVITED'
       ORDER BY id DESC LIMIT 1`,
      [user_id, quiz_id]
    );

    if (invitedAttempt.rows.length > 0) {
      const attempt = invitedAttempt.rows[0];
      if (attempt.deadline_at && new Date(attempt.deadline_at) < new Date()) {
        await pool.query(`UPDATE attempts SET status = 'EXPIRED' WHERE id = $1`, [attempt.id]);
        return res.status(403).json({ error: 'Quiz deadline has passed. Contact your recruiter to extend.' });
      }
      await pool.query(
        `UPDATE attempts SET status = 'IN_PROGRESS', started_at = NOW() WHERE id = $1`,
        [attempt.id]
      );
    }

    // ── Load questions ────────────────────────────────────────────────────────
    // Always use stable ORDER so case-study groups stay consecutive;
    // randomisation is done in JS after grouping.
    const questionQuery = `
      SELECT q.id, q.question_text, q.question_type, q.explanation,
             q.case_study_id, q.score_weight, q.time_limit_seconds,
             cs.case_title, cs.case_text,
             json_agg(
               json_build_object('id', o.id, 'option_text', o.option_text)
               ORDER BY o.id
             ) AS options
      FROM questions q
      JOIN options o ON o.question_id = q.id
      LEFT JOIN case_studies cs ON cs.id = q.case_study_id
      WHERE q.quiz_id = $1 AND (q.active_flag IS NULL OR q.active_flag = TRUE)
      GROUP BY q.id, cs.case_title, cs.case_text
      ORDER BY q.case_study_id NULLS LAST, q.id`;

    const questionsResult = await pool.query(questionQuery, [quiz_id]);

    // ── Group-aware Fisher-Yates shuffle ────────────────────────────────────
    // Treats each case-study block as an atomic unit so the UI always receives
    // consecutive questions for the same case study.
    let questions = questionsResult.rows;
    if (quiz.randomize_questions) {
      // Separate into case-study groups and standalone questions
      const caseGroups = {};
      const standalone  = [];
      questions.forEach(q => {
        if (q.case_study_id) {
          if (!caseGroups[q.case_study_id]) caseGroups[q.case_study_id] = [];
          caseGroups[q.case_study_id].push(q);
        } else {
          standalone.push(q);
        }
      });

      // Shuffle standalone questions
      for (let i = standalone.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [standalone[i], standalone[j]] = [standalone[j], standalone[i]];
      }

      // Build units: each case-study group is one unit; each standalone is a unit of 1
      const groupArrays = Object.values(caseGroups);
      const units = [...groupArrays, ...standalone.map(q => [q])];

      // Fisher-Yates on units
      for (let i = units.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [units[i], units[j]] = [units[j], units[i]];
      }

      questions = units.flat();
    }

    res.json({
      quiz: {
        id:                quiz.id,
        title:             quiz.title,
        difficulty:        quiz.difficulty,
        pass_percent:      quiz.pass_percent,
        time_per_question: quiz.time_per_question,
        total_questions:   questions.length,
        attempt_limit:     quiz.attempt_limit,
        assessment_type:   quiz.assessment_type || 'LEARNING',
        access_tier:       quiz.access_tier || 'FREE',
      },
      questions,
    });
  } catch (err) {
    console.error('Start quiz error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── POST /api/attempt/submit ─────────────────────────────────────────────────
const submitQuiz = async (req, res) => {
  const { quiz_id, answers, time_taken_seconds, tab_switch_count } = req.body;
  const user_id    = req.user.id;
  const role       = req.user.role_extended || req.user.role;
  const ip_address = req.ip || req.connection?.remoteAddress;

  if (!quiz_id || !answers || !Array.isArray(answers))
    return res.status(400).json({ error: 'quiz_id and answers array are required.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // ── Check for active IN_PROGRESS attempt ──────────────────────────────────
    const activeAttempt = await client.query(
      `SELECT id, deadline_at FROM attempts
       WHERE user_id = $1 AND quiz_id = $2 AND status = 'IN_PROGRESS'
       ORDER BY id DESC LIMIT 1`,
      [user_id, quiz_id]
    );

    // Enforce server-side deadline
    if (activeAttempt.rows.length > 0) {
      const { deadline_at } = activeAttempt.rows[0];
      if (deadline_at && new Date(deadline_at) < new Date()) {
        await client.query(`UPDATE attempts SET status = 'EXPIRED' WHERE id = $1`, [activeAttempt.rows[0].id]);
        await client.query('COMMIT');
        return res.status(403).json({ error: 'Quiz deadline has passed. Attempt marked as expired.' });
      }
    }

    // ── Resolve candidate_id (candidates table, not users.id) ────────────────
    let candidateId = null;
    if (role === 'CANDIDATE') {
      const candRow = await client.query(
        'SELECT candidate_id FROM candidates WHERE user_id = $1', [user_id]
      );
      if (candRow.rows.length > 0) candidateId = candRow.rows[0].candidate_id;
    }

    // ── Fetch quiz meta (assessment_type) ─────────────────────────────────────
    const quizMetaRes = await client.query(
      'SELECT assessment_type FROM quizzes WHERE id = $1', [quiz_id]
    );
    const assessmentType = quizMetaRes.rows[0]?.assessment_type || 'LEARNING';

    // ── Fetch correct answers ─────────────────────────────────────────────────
    const correctResult = await client.query(
      `SELECT o.id AS option_id, o.question_id, q.question_type, q.score_weight, q.skill_id
       FROM options o
       JOIN questions q ON q.id = o.question_id
       WHERE q.quiz_id = $1 AND o.is_correct = TRUE`,
      [quiz_id]
    );

    // questionsMap: { question_id → skill_id } for skill tracking
    const questionsMap = {};
    correctResult.rows.forEach(r => {
      if (r.skill_id) questionsMap[r.question_id] = r.skill_id;
    });

    // correctMap: { question_id → { option_id, question_type, score_weight } }
    const correctMap = {};
    correctResult.rows.forEach(row => {
      correctMap[row.question_id] = {
        option_id:     row.option_id,
        question_type: row.question_type || 'MCQ_SINGLE',
        score_weight:  parseFloat(row.score_weight || 1),
      };
    });

    let total_weight   = 0;
    let earned_weight  = 0;
    const total_marks  = correctResult.rows.length;
    let   marks_obtained = 0;
    const answerRows   = [];

    answers.forEach(({ question_id, selected_option_id, selected_options, text_answer }) => {
      const correct = correctMap[question_id];
      if (!correct) return;

      total_weight += correct.score_weight;
      let is_correct = false;
      let score_earned = 0;

      if (correct.question_type === 'MCQ_SINGLE' || correct.question_type === 'TRUE_FALSE') {
        is_correct = correct.option_id === selected_option_id;
      } else if (correct.question_type === 'MCQ_MULTI') {
        // All correct options must be selected; no partial credit
        const correctIds = correctResult.rows
          .filter(r => r.question_id === question_id)
          .map(r => r.option_id).sort().join(',');
        const selectedIds = Array.isArray(selected_options) ? selected_options.sort().join(',') : '';
        is_correct = correctIds === selectedIds;
      } else if (correct.question_type === 'SHORT_TEXT') {
        is_correct = null; // manual review required
      }

      if (is_correct) {
        score_earned = correct.score_weight;
        earned_weight += correct.score_weight;
        marks_obtained++;
      }

      answerRows.push({
        question_id,
        selected_option_id: selected_option_id || null,
        selected_options:   selected_options ? JSON.stringify(selected_options) : null,
        text_answer:        text_answer || null,
        is_correct,
        score_earned,
      });
    });

    // Unanswered questions
    Object.keys(correctMap).forEach(qid => {
      if (!answerRows.find(a => a.question_id === parseInt(qid))) {
        answerRows.push({
          question_id: parseInt(qid),
          selected_option_id: null,
          selected_options: null,
          text_answer: null,
          is_correct: false,
          score_earned: 0,
        });
      }
    });

    const score_percent = total_marks > 0 ? Math.round((marks_obtained / total_marks) * 100) : 0;

    const countRes   = await client.query(
      `SELECT COUNT(*) FROM attempts WHERE user_id = $1 AND quiz_id = $2`,
      [user_id, quiz_id]
    );
    const attempt_number = parseInt(countRes.rows[0].count) + 1;

    const quizRes      = await client.query('SELECT pass_percent FROM quizzes WHERE id = $1', [quiz_id]);
    const pass_percent = quizRes.rows[0]?.pass_percent || 40;
    const passed       = score_percent >= pass_percent;

    // ── Save attempt summary ──────────────────────────────────────────────────
    let attemptId;
    if (activeAttempt.rows.length > 0) {
      // Update existing IN_PROGRESS attempt
      const upd = await client.query(
        `UPDATE attempts SET
           status = 'COMPLETED', score_percent = $1, marks_obtained = $2, total_marks = $3,
           time_taken_seconds = $4, ip_address = $5, tab_switch_count = $6,
           submitted_at = NOW(), candidate_id = $7
         WHERE id = $8 RETURNING id`,
        [score_percent, marks_obtained, total_marks, time_taken_seconds || null,
         ip_address, tab_switch_count || 0, candidateId, activeAttempt.rows[0].id]
      );
      attemptId = upd.rows[0].id;
    } else {
      // Create new attempt record
      const ins = await client.query(
        `INSERT INTO attempts (user_id, quiz_id, attempt_number, score_percent, marks_obtained,
           total_marks, status, time_taken_seconds, ip_address, tab_switch_count, submitted_at,
           candidate_id)
         VALUES ($1, $2, $3, $4, $5, $6, 'COMPLETED', $7, $8, $9, NOW(), $10)
         RETURNING id`,
        [user_id, quiz_id, attempt_number, score_percent, marks_obtained,
         total_marks, time_taken_seconds || null, ip_address, tab_switch_count || 0, candidateId]
      );
      attemptId = ins.rows[0].id;
    }

    // ── CRITICAL FIX: Persist per-question answers ────────────────────────────
    if (answerRows.length > 0) {
      const valuePlaceholders = answerRows.map((_, i) => {
        const b = i * 6;
        return `($${b+1}, $${b+2}, $${b+3}, $${b+4}, $${b+5}, $${b+6})`;
      }).join(', ');

      const flatValues = answerRows.flatMap(a => [
        attemptId, a.question_id, a.selected_option_id,
        a.is_correct, a.score_earned, a.selected_options,
      ]);

      await client.query(
        `INSERT INTO quiz_attempt_answers (attempt_id, question_id, selected_option_id,
           is_correct, score_earned, selected_options)
         VALUES ${valuePlaceholders}
         ON CONFLICT DO NOTHING`,
        flatValues
      );
    }

    // ── Update candidate skills (SKILL_VALIDATION + SCREENING only) ──────────
    if (candidateId && ['SKILL_VALIDATION', 'SCREENING'].includes(assessmentType)) {
      await updateCandidateSkills(client, {
        attemptId,
        quizId: quiz_id,
        candidateId,
        answerRows,
        questionsMap,
      });
    }

    // ── Increment candidate subscription quiz_attempts_used (upsert-safe) ──────
    if (candidateId && assessmentType === 'SKILL_VALIDATION') {
      await client.query(
        `INSERT INTO candidate_subscriptions
           (candidate_id, plan_code, quiz_attempts_used, period_start, period_end, status)
         VALUES ($1, 'FREE', 1,
           date_trunc('month', NOW()),
           date_trunc('month', NOW()) + INTERVAL '1 month',
           'ACTIVE')
         ON CONFLICT (candidate_id) DO UPDATE
           SET quiz_attempts_used = candidate_subscriptions.quiz_attempts_used + 1,
               updated_at = NOW()`,
        [candidateId]
      );
    }

    // ── ATS gate: check if this is a pass-required quiz on a job ─────────────
    const mapping = await client.query(
      `SELECT jqm.passing_required_flag, a.application_id
       FROM job_quiz_mapping jqm
       JOIN attempts att ON att.id = $1
       LEFT JOIN applications a ON a.application_id = att.application_id
       WHERE jqm.quiz_id = $2 AND jqm.passing_required_flag = TRUE
       LIMIT 1`,
      [attemptId, quiz_id]
    );

    await client.query('COMMIT');

    // Build review map for response (questions with correct answers)
    const reviewMap = {};
    answerRows.forEach(a => {
      reviewMap[a.question_id] = {
        selected_option_id: a.selected_option_id,
        correct_option_id:  correctMap[a.question_id]?.option_id,
        is_correct:         a.is_correct,
        score_earned:       a.score_earned,
      };
    });

    res.json({
      message: 'Quiz submitted successfully.',
      result: { attempt_id: attemptId, attempt_number, marks_obtained, total_marks, score_percent, pass_percent, passed },
      review: reviewMap,
      ats_gate: mapping.rows.length > 0 ? { gate_active: true, passed } : null,
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Submit quiz error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  } finally {
    client.release();
  }
};

// ── GET /api/attempt/history ─────────────────────────────────────────────────
const getHistory = async (req, res) => {
  const user_id = req.user.id;
  try {
    const result = await pool.query(
      `SELECT a.id, a.quiz_id, q.name AS quiz_title, q.difficulty_level AS difficulty,
              c.name AS chapter_name, s.name AS subject_name,
              a.attempt_number, a.score_percent, a.marks_obtained,
              a.total_marks, a.status, a.submitted_at, a.started_at
       FROM attempts a
       JOIN quizzes       q ON q.id = a.quiz_id
       JOIN chapters      c ON c.id = q.chapter_id
       JOIN main_subjects s ON s.id = c.main_subject_id
       WHERE a.user_id = $1
       ORDER BY a.submitted_at DESC NULLS LAST`,
      [user_id]
    );
    res.json({ history: result.rows });
  } catch (err) {
    console.error('History error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/attempt/admin/all ───────────────────────────────────────────────
const getAllAttempts = async (req, res) => {
  try {
    const { quiz_id, status, page = 1, limit = 100 } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);
    const params = [];
    let where = 'WHERE 1=1';

    if (quiz_id)  { params.push(quiz_id);  where += ` AND a.quiz_id = $${params.length}`; }
    if (status)   { params.push(status);   where += ` AND a.status = $${params.length}`; }

    params.push(parseInt(limit), offset);

    const result = await pool.query(
      `SELECT a.id, u.name AS student_name, u.email,
              q.name AS quiz_title, q.difficulty_level AS difficulty,
              c.name AS chapter_name, s.name AS subject_name,
              a.attempt_number, a.score_percent, a.marks_obtained,
              a.total_marks, a.status, a.submitted_at, a.ip_address
       FROM attempts a
       JOIN users         u ON u.id = a.user_id
       JOIN quizzes       q ON q.id = a.quiz_id
       JOIN chapters      c ON c.id = q.chapter_id
       JOIN main_subjects s ON s.id = c.main_subject_id
       ${where}
       ORDER BY a.submitted_at DESC NULLS LAST
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    res.json({ attempts: result.rows });
  } catch (err) {
    console.error('Admin attempts error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/attempt/:id/result ───────────────────────────────────────────────
const getAttemptResult = async (req, res) => {
  const { id } = req.params;
  const role   = req.user.role_extended || req.user.role;

  try {
    const attemptRes = await pool.query(
      `SELECT a.*, q.name AS quiz_title, q.pass_percent, q.assessment_type,
              u.name AS candidate_name, u.email AS candidate_email
       FROM attempts a
       JOIN quizzes q ON q.id = a.quiz_id
       JOIN users   u ON u.id = a.user_id
       WHERE a.id = $1`,
      [id]
    );

    if (attemptRes.rows.length === 0)
      return res.status(404).json({ error: 'Attempt not found.' });

    const attempt        = attemptRes.rows[0];
    const assessmentType = attempt.assessment_type || 'LEARNING';
    const isEmployerRole = ['EMPLOYER_ADMIN','RECRUITER','HIRING_MANAGER','INTERVIEWER'].includes(role);

    // Scope check: candidates can only see their own
    if (role === 'CANDIDATE' && attempt.user_id !== req.user.id)
      return res.status(403).json({ error: 'Access denied.' });

    // Per-question answers
    const answersRes = await pool.query(
      `SELECT qaa.question_id, q.question_text, q.question_type,
              qaa.selected_option_id, qaa.selected_options, qaa.text_answer,
              qaa.is_correct, qaa.score_earned,
              o.option_text AS selected_option_text,
              cor.option_text AS correct_option_text,
              sm.skill_name
       FROM quiz_attempt_answers qaa
       JOIN questions q ON q.id = qaa.question_id
       LEFT JOIN options o   ON o.id = qaa.selected_option_id
       LEFT JOIN options cor ON cor.question_id = q.id AND cor.is_correct = TRUE
       LEFT JOIN skills_master sm ON sm.skill_id = q.skill_id
       WHERE qaa.attempt_id = $1
       ORDER BY qaa.question_id`,
      [id]
    );

    // Per-skill score breakdown
    const skillBreakdown = {};
    answersRes.rows.forEach(a => {
      if (!a.skill_name) return;
      if (!skillBreakdown[a.skill_name]) skillBreakdown[a.skill_name] = { correct: 0, total: 0 };
      skillBreakdown[a.skill_name].total++;
      if (a.is_correct) skillBreakdown[a.skill_name].correct++;
    });

    // Employers only see full Q+A for SKILL_VALIDATION and SCREENING quizzes.
    // For LEARNING quizzes, employers get score + skill_breakdown only (no question/answer detail).
    const includeAnswers = !(isEmployerRole && assessmentType === 'LEARNING');

    res.json({
      attempt: {
        id:              attempt.id,
        quiz_title:      attempt.quiz_title,
        assessment_type: assessmentType,
        candidate:       { name: attempt.candidate_name, email: attempt.candidate_email },
        score_percent:   attempt.score_percent,
        marks_obtained:  attempt.marks_obtained,
        total_marks:     attempt.total_marks,
        pass_percent:    attempt.pass_percent,
        passed:          attempt.score_percent >= attempt.pass_percent,
        status:          attempt.status,
        started_at:      attempt.started_at,
        submitted_at:    attempt.submitted_at,
        time_taken_seconds:  attempt.time_taken_seconds,
        tab_switch_count:    attempt.tab_switch_count,
      },
      answers: includeAnswers ? answersRes.rows : [],
      answers_restricted: !includeAnswers,   // hint to UI why answers is empty
      skill_breakdown: Object.entries(skillBreakdown).map(([skill, data]) => ({
        skill, correct: data.correct, total: data.total,
        percent: Math.round((data.correct / data.total) * 100),
      })),
    });
  } catch (err) {
    console.error('getAttemptResult error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── POST /api/attempt/assign  (recruiter assigns quiz to candidate) ───────────
const assignQuiz = async (req, res) => {
  const { quiz_id, candidate_user_id, job_id, application_id, deadline_hours } = req.body;
  if (!quiz_id || !candidate_user_id)
    return res.status(400).json({ error: 'quiz_id and candidate_user_id are required.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const hours     = parseInt(deadline_hours || process.env.DEFAULT_QUIZ_DEADLINE_HOURS || 72);
    const deadlineAt = new Date(Date.now() + hours * 3600 * 1000);

    const countRes = await client.query(
      'SELECT COUNT(*) FROM attempts WHERE user_id = $1 AND quiz_id = $2',
      [candidate_user_id, quiz_id]
    );
    const attempt_number = parseInt(countRes.rows[0].count) + 1;

    const attemptRes = await client.query(
      `INSERT INTO attempts (user_id, quiz_id, attempt_number, status, application_id, deadline_at, created_by)
       VALUES ($1, $2, $3, 'INVITED', $4, $5, $6)
       RETURNING id`,
      [candidate_user_id, quiz_id, attempt_number, application_id || null, deadlineAt, req.user.id]
    );
    const attempt_id = attemptRes.rows[0].id;

    // Generate secure invite token → store in Redis for 7 days
    const token = crypto.randomBytes(32).toString('hex');
    const { redis, keys } = require('../config/redis');
    await redis.setex(
      keys.quizToken(token),
      7 * 24 * 3600,
      JSON.stringify({ candidate_user_id, quiz_id, attempt_id })
    );

    const inviteLink = `${process.env.PLATFORM_URL || 'http://localhost:5000'}/quiz/start?token=${token}`;

    // Get candidate info for email
    const candidateRes = await client.query(
      'SELECT name, email FROM users WHERE id = $1',
      [candidate_user_id]
    );
    const quizRes = await client.query('SELECT name FROM quizzes WHERE id = $1', [quiz_id]);

    await client.query('COMMIT');

    // Email + in-app → candidate (pref-gated on QUIZ_INVITE)
    if (candidateRes.rows.length > 0 && quizRes.rows.length > 0) {
      const { name: candidateName, email } = candidateRes.rows[0];
      const { name: quizTitle }            = quizRes.rows[0];
      setImmediate(() => sendNotification({
        recipient_id : candidate_user_id,
        notif_type   : 'QUIZ_INVITE',
        title        : `📝 Assessment invitation — ${quizTitle}`,
        body         : `You have been invited to complete <strong>${quizTitle}</strong>. Click to start.`,
        meta         : { quiz_id, attempt_id, invite_link: inviteLink },
        email_to     : email,
        email_tpl    : templates.quizInvite({ candidateName, quizTitle, inviteLink, deadline: deadlineAt }),
      }));
    }

    res.status(201).json({ attempt_id, invite_link: inviteLink, deadline_at: deadlineAt });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('assignQuiz error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  } finally {
    client.release();
  }
};

// ── PATCH /api/attempt/:id/extend ────────────────────────────────────────────
const extendAttempt = async (req, res) => {
  const { id }           = req.params;
  const { new_deadline } = req.body;
  if (!new_deadline) return res.status(400).json({ error: 'new_deadline is required.' });

  try {
    const result = await pool.query(
      `UPDATE attempts SET deadline_at = $1 WHERE id = $2 AND status = 'INVITED'
       RETURNING id, deadline_at, user_id`,
      [new Date(new_deadline), id]
    );
    if (result.rows.length === 0)
      return res.status(404).json({ error: 'Attempt not found or not in INVITED status.' });

    res.json({ message: 'Deadline extended.', attempt: result.rows[0] });
  } catch (err) {
    console.error('extendAttempt error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

module.exports = { startQuiz, submitQuiz, getHistory, getAllAttempts, getAttemptResult, assignQuiz, extendAttempt };
