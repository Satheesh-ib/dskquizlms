'use strict';
const pool = require('../config/db');

// ── GET /api/assessments/application/:application_id ─────────────────────────
// Returns all quiz attempt summaries for a given application.
// Employer visibility rules:
//   LEARNING      → score + skill_breakdown only  (no per-question answers)
//   SKILL_VALIDATION / SCREENING → full Q+A + score + skill_breakdown
exports.getApplicationAssessments = async (req, res) => {
  const { application_id } = req.params;
  const role  = req.user.role_extended || req.user.role;
  const empId = req.user.employer_id;

  try {
    // Verify the caller has access to this application's employer
    if (!['PLATFORM_ADMIN', 'ADMIN'].includes(role)) {
      const appCheck = await pool.query(
        `SELECT a.application_id, j.employer_id
         FROM applications a
         JOIN jobs j ON j.job_id = a.job_id
         WHERE a.application_id = $1`,
        [application_id]
      );
      if (appCheck.rows.length === 0)
        return res.status(404).json({ error: 'Application not found.' });
      if (appCheck.rows[0].employer_id !== empId)
        return res.status(403).json({ error: 'Access denied.' });
    }

    // Fetch all completed attempts linked to this application
    const attRes = await pool.query(
      `SELECT att.id AS attempt_id, att.quiz_id, att.user_id,
              att.score_percent, att.marks_obtained, att.total_marks,
              att.pass_percent, att.status, att.submitted_at,
              att.time_taken_seconds, att.tab_switch_count,
              q.name AS quiz_title, q.assessment_type,
              u.name AS candidate_name
       FROM attempts att
       JOIN quizzes q ON q.id = att.quiz_id
       JOIN users   u ON u.id = att.user_id
       WHERE att.application_id = $1 AND att.status = 'COMPLETED'
       ORDER BY att.submitted_at DESC`,
      [application_id]
    );

    if (attRes.rows.length === 0) {
      return res.json({ assessments: [] });
    }

    const isEmployerRole = !['PLATFORM_ADMIN', 'ADMIN'].includes(role);
    const assessments = [];

    for (const att of attRes.rows) {
      const includeAnswers = !(isEmployerRole && att.assessment_type === 'LEARNING');

      // Fetch per-question answers (if needed)
      let answers = [];
      if (includeAnswers) {
        const answersRes = await pool.query(
          `SELECT qaa.question_id, q.question_text, q.question_type,
                  qaa.selected_option_id, qaa.is_correct, qaa.score_earned,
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
          [att.attempt_id]
        );
        answers = answersRes.rows;
      }

      // Skill breakdown (always returned)
      const skillBreakdown = {};
      // Use the view when answers are restricted, direct from qaa otherwise
      const sbRes = await pool.query(
        `SELECT vs.skill_name, vs.skill_score_percent AS percent,
                vs.questions_correct AS correct, vs.questions_attempted AS total,
                vs.proficiency_level
         FROM vw_skill_scores vs
         WHERE vs.attempt_id = $1`,
        [att.attempt_id]
      );

      assessments.push({
        attempt_id:          att.attempt_id,
        quiz_id:             att.quiz_id,
        quiz_title:          att.quiz_title,
        assessment_type:     att.assessment_type,
        candidate_name:      att.candidate_name,
        score_percent:       att.score_percent,
        marks_obtained:      att.marks_obtained,
        total_marks:         att.total_marks,
        pass_percent:        att.pass_percent,
        passed:              att.score_percent >= att.pass_percent,
        status:              att.status,
        submitted_at:        att.submitted_at,
        time_taken_seconds:  att.time_taken_seconds,
        tab_switch_count:    att.tab_switch_count,
        answers,
        answers_restricted: !includeAnswers,
        skill_breakdown:    sbRes.rows,
      });
    }

    res.json({ assessments });
  } catch (err) {
    console.error('getApplicationAssessments error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};
