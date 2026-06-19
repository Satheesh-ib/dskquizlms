'use strict';
const pool = require('../config/db');
const { sendMail, templates }             = require('../config/email');
const { createNotification, notifyEmployerTeam } = require('../utils/notify');
const { sendNotification }                = require('../utils/notifPrefs');

// ── POST /api/applications  (candidate applies to a job) ─────────────────────
const applyToJob = async (req, res) => {
  const { job_id, document_id, cover_letter, screening_answers } = req.body;
  if (!job_id) return res.status(400).json({ error: 'job_id is required.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Get candidate_id
    const cRes = await client.query(
      'SELECT candidate_id FROM candidates WHERE user_id = $1 AND deleted_at IS NULL', [req.user.id]
    );
    if (!cRes.rows[0]) return res.status(400).json({ error: 'Complete your candidate profile before applying.' });
    const candidate_id = cRes.rows[0].candidate_id;

    // Check job is open
    const jobRes = await client.query(
      `SELECT job_id, status, employer_id, job_title, workflow_template_id FROM jobs WHERE job_id = $1`,
      [job_id]
    );
    if (!jobRes.rows[0] || jobRes.rows[0].status !== 'ACTIVE')
      return res.status(400).json({ error: 'This job is not accepting applications.' });

    const job = jobRes.rows[0];

    // Get first stage of workflow
    const templateId = job.workflow_template_id || (await getDefaultTemplateId(client));
    const firstStage = await client.query(
      `SELECT stage_id FROM workflow_stages WHERE workflow_template_id = $1 ORDER BY sort_order LIMIT 1`,
      [templateId]
    );
    const stage_id = firstStage.rows[0]?.stage_id || null;

    const appRes = await client.query(
      `INSERT INTO applications (job_id, candidate_id, document_id, current_stage_id, cover_letter, applied_at)
       VALUES ($1,$2,$3,$4,$5,NOW()) RETURNING application_id`,
      [job_id, candidate_id, document_id||null, stage_id, cover_letter||null]
    );
    const application_id = appRes.rows[0].application_id;

    // Save stage history
    await client.query(
      `INSERT INTO application_stage_history (application_id, from_stage_id, to_stage_id, moved_by, note, moved_at)
       VALUES ($1, NULL, $2, $3, 'Application received', NOW())`,
      [application_id, stage_id, req.user.id]
    );

    // Save screening answers
    if (Array.isArray(screening_answers)) {
      for (const ans of screening_answers) {
        await client.query(
          `INSERT INTO application_screening_answers (application_id, question_id, answer_text)
           VALUES ($1,$2,$3)`,
          [application_id, ans.question_id, ans.answer_text]
        );
      }
    }

    // Increment application count on job
    await client.query(
      'UPDATE jobs SET application_count = application_count + 1 WHERE job_id = $1', [job_id]
    );

    // Auto-assign quizzes configured for the first stage
    if (stage_id) {
      const autoRes = await client.query(
        `SELECT quiz_id, deadline_hours FROM job_quiz_mapping
         WHERE job_id = $1 AND stage_id = $2 AND auto_assign_flag = TRUE`,
        [job_id, stage_id]
      );
      for (const m of autoRes.rows) {
        const { assignQuiz } = require('./attemptController');
        setImmediate(async () => {
          try {
            const fakeReq = {
              body: { quiz_id: m.quiz_id, candidate_user_id: req.user.id,
                      job_id, application_id, deadline_hours: m.deadline_hours },
              user: req.user,
            };
            const fakeRes = { status: () => fakeRes, json: (d) => console.log('[AutoAssign] Applied:', d) };
            await assignQuiz(fakeReq, fakeRes);
          } catch (e) { console.error('[AutoAssign apply] Failed:', e.message); }
        });
      }
    }

    await client.query('COMMIT');

    // Send email + in-app notifications (non-blocking)
    const userRes = await pool.query('SELECT name, email FROM users WHERE id = $1', [req.user.id]);
    const empRes  = await pool.query('SELECT company_name FROM employers WHERE employer_id = $1', [job.employer_id]);
    const candidateName = userRes.rows[0]?.name  || 'Candidate';
    const companyName   = empRes.rows[0]?.company_name || 'the employer';

    // Candidate: email + in-app (pref-gated on APPLICATION_STATUS)
    if (userRes.rows[0]) {
      setImmediate(() => sendNotification({
        recipient_id : req.user.id,
        notif_type   : 'APPLICATION_STATUS',
        title        : `Application received — ${job.job_title}`,
        body         : `Your application to ${companyName} is under review. We'll notify you of any updates.`,
        meta         : { job_id: job.job_id, application_id },
        email_to     : userRes.rows[0].email,
        email_tpl    : templates.applicationReceived({ candidateName, jobTitle: job.job_title, employerName: companyName }),
      }));
    }

    // Employer team: in-app (pref-gated on APPLICATION_RECEIVED)
    // Fan-out: get team members then send per-user pref-gated notifications
    setImmediate(async () => {
      try {
        const teamRes = await pool.query(
          'SELECT id FROM users WHERE employer_id = $1 AND deleted_at IS NULL', [job.employer_id]
        );
        for (const member of teamRes.rows) {
          await sendNotification({
            recipient_id : member.id,
            notif_type   : 'APPLICATION_RECEIVED',
            title        : `New application — ${job.job_title}`,
            body         : `${candidateName} has applied for this position.`,
            meta         : { job_id: job.job_id, application_id },
            // No email for employer team on new application by default
          });
        }
      } catch (e) {
        console.error('[applyToJob] team notify error:', e.message);
      }
    });

    res.status(201).json({ message: 'Application submitted.', application_id });
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') return res.status(409).json({ error: 'You have already applied to this job.' });
    console.error('applyToJob error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  } finally {
    client.release();
  }
};

// ── GET /api/applications/my  (candidate — own applications) ─────────────────
const getMyApplications = async (req, res) => {
  const { status, page = 1, limit = 20 } = req.query;
  const offset = (parseInt(page) - 1) * parseInt(limit);

  try {
    const cRes = await pool.query(
      'SELECT candidate_id FROM candidates WHERE user_id = $1', [req.user.id]
    );
    if (!cRes.rows[0]) return res.json({ applications: [] });
    const candidate_id = cRes.rows[0].candidate_id;

    const params  = [candidate_id];
    let   where   = 'WHERE a.candidate_id = $1 AND a.deleted_at IS NULL';
    if (status) { params.push(status); where += ` AND a.status = $${params.length}`; }
    params.push(parseInt(limit), offset);

    const result = await pool.query(
      `SELECT a.application_id, a.status, a.applied_at, a.last_stage_moved_at,
              j.job_title, j.work_mode, j.employment_type,
              e.company_name, e.logo_url,
              ws.stage_name AS current_stage, ws.stage_type
       FROM applications a
       JOIN jobs j ON j.job_id = a.job_id
       JOIN employers e ON e.employer_id = j.employer_id
       LEFT JOIN workflow_stages ws ON ws.stage_id = a.current_stage_id
       ${where}
       ORDER BY a.applied_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    res.json({ applications: result.rows });
  } catch (err) {
    console.error('getMyApplications error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/applications/job/:job_id  (recruiter — applicants for a job) ────
const getApplicationsByJob = async (req, res) => {
  const { job_id } = req.params;
  const { stage_id, status, page = 1, limit = 50 } = req.query;
  const offset = (parseInt(page) - 1) * parseInt(limit);
  const employer_id = req.user.employer_id;

  try {
    // Scope check
    const jobCheck = await pool.query(
      'SELECT job_id FROM jobs WHERE job_id = $1 AND (employer_id = $2 OR $3 = \'PLATFORM_ADMIN\')',
      [job_id, employer_id, req.user.role_extended]
    );
    if (!jobCheck.rows[0]) return res.status(403).json({ error: 'Access denied.' });

    const params  = [job_id];
    let   where   = 'WHERE a.job_id = $1 AND a.deleted_at IS NULL';
    if (stage_id) { params.push(stage_id); where += ` AND a.current_stage_id = $${params.length}`; }
    if (status)   { params.push(status);   where += ` AND a.status = $${params.length}`; }
    params.push(parseInt(limit), offset);

    const result = await pool.query(
      `SELECT a.application_id, a.status, a.is_starred, a.applied_at, a.last_stage_moved_at,
              c.candidate_id, c.first_name, c.last_name, c.headline, c.total_experience_years,
              c.current_ctc_lpa, c.notice_period_days, c.profile_completeness,
              u.email AS candidate_email,
              ws.stage_name AS current_stage, ws.stage_type,
              (SELECT json_agg(json_build_object('score_percent', att.score_percent, 'passed_flag', att.score_percent >= q.pass_percent, 'quiz_title', q.name))
               FROM attempts att JOIN quizzes q ON q.id = att.quiz_id
               WHERE att.application_id = a.application_id AND att.status = 'COMPLETED'
              ) AS quiz_scores
       FROM applications a
       JOIN candidates c ON c.candidate_id = a.candidate_id
       JOIN users u ON u.id = c.user_id
       LEFT JOIN workflow_stages ws ON ws.stage_id = a.current_stage_id
       ${where}
       ORDER BY a.is_starred DESC, a.applied_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    res.json({ applications: result.rows });
  } catch (err) {
    console.error('getApplicationsByJob error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── PATCH /api/applications/:id/stage  (move to next ATS stage) ──────────────
const moveStage = async (req, res) => {
  const { id }          = req.params;
  let { to_stage_id, stage_name, note } = req.body;
  if (!to_stage_id && !stage_name) return res.status(400).json({ error: 'to_stage_id or stage_name is required.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const appRes = await client.query(
      `SELECT a.*, j.employer_id, j.job_title, c.candidate_id,
              u.name AS candidate_name, u.email AS candidate_email,
              u2.id AS candidate_user_id
       FROM applications a
       JOIN jobs j ON j.job_id = a.job_id
       JOIN candidates c ON c.candidate_id = a.candidate_id
       JOIN users u2 ON u2.id = c.user_id
       JOIN users u ON u.id = c.user_id
       WHERE a.application_id = $1 AND a.deleted_at IS NULL`,
      [id]
    );
    if (!appRes.rows[0]) return res.status(404).json({ error: 'Application not found.' });

    const app = appRes.rows[0];
    const employer_id = req.user.employer_id;
    const role        = req.user.role_extended;

    if (role !== 'PLATFORM_ADMIN' && app.employer_id !== employer_id)
      return res.status(403).json({ error: 'Access denied.' });

    // Resolve stage_name → to_stage_id if needed
    if (!to_stage_id && stage_name) {
      const sRes = await client.query(
        `SELECT ws.stage_id FROM workflow_stages ws
         JOIN workflow_stages cur ON cur.workflow_template_id = ws.workflow_template_id
         WHERE ws.stage_name = $1 AND cur.stage_id = $2 LIMIT 1`,
        [stage_name, app.current_stage_id]
      );
      if (sRes.rows[0]) {
        to_stage_id = sRes.rows[0].stage_id;
      } else {
        const fallback = await client.query(
          'SELECT stage_id FROM workflow_stages WHERE stage_name = $1 ORDER BY stage_id LIMIT 1',
          [stage_name]
        );
        if (!fallback.rows[0]) { await client.query('ROLLBACK'); return res.status(400).json({ error: `Stage "${stage_name}" not found.` }); }
        to_stage_id = fallback.rows[0].stage_id;
      }
    }

    // Get target stage info
    const stageRes = await client.query(
      'SELECT * FROM workflow_stages WHERE stage_id = $1', [to_stage_id]
    );
    if (!stageRes.rows[0]) return res.status(400).json({ error: 'Invalid stage.' });
    const targetStage = stageRes.rows[0];

    // ── Quiz gate check ───────────────────────────────────────────────────────
    const gateRes = await client.query(
      `SELECT jqm.quiz_id, jqm.passing_required_flag, q.name AS quiz_title
       FROM job_quiz_mapping jqm
       JOIN quizzes q ON q.id = jqm.quiz_id
       WHERE jqm.job_id = $1 AND jqm.stage_id = $2 AND jqm.passing_required_flag = TRUE`,
      [app.job_id, app.current_stage_id]
    );

    for (const gate of gateRes.rows) {
      const passedRes = await client.query(
        `SELECT id FROM attempts WHERE application_id = $1 AND quiz_id = $2
         AND status = 'COMPLETED' AND score_percent >= (SELECT pass_percent FROM quizzes WHERE id = $2)`,
        [id, gate.quiz_id]
      );
      if (passedRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(422).json({
          error:      `Candidate must pass "${gate.quiz_title}" before advancing.`,
          quiz_gate:  { quiz_id: gate.quiz_id, quiz_title: gate.quiz_title },
          override_available: true,
        });
      }
    }

    // ── Move stage ────────────────────────────────────────────────────────────
    await client.query(
      `UPDATE applications SET current_stage_id = $1, last_stage_moved_at = NOW()
       WHERE application_id = $2`,
      [to_stage_id, id]
    );

    await client.query(
      `INSERT INTO application_stage_history (application_id, from_stage_id, to_stage_id, moved_by, note, moved_at)
       VALUES ($1,$2,$3,$4,$5,NOW())`,
      [id, app.current_stage_id, to_stage_id, req.user.id, note || null]
    );

    // If HIRED → update application status
    if (targetStage.stage_type === 'HIRED') {
      await client.query(`UPDATE applications SET status = 'HIRED' WHERE application_id = $1`, [id]);
    }
    if (targetStage.stage_type === 'REJECTED') {
      await client.query(`UPDATE applications SET status = 'REJECTED' WHERE application_id = $1`, [id]);
    }

    // ── Auto-assign quiz if configured for new stage ──────────────────────────
    const autoAssignRes = await client.query(
      `SELECT jqm.quiz_id, jqm.deadline_hours FROM job_quiz_mapping jqm
       WHERE jqm.job_id = $1 AND jqm.stage_id = $2 AND jqm.auto_assign_flag = TRUE`,
      [app.job_id, to_stage_id]
    );
    for (const mapping of autoAssignRes.rows) {
      // Fire quiz assignment (non-blocking)
      const { assignQuiz } = require('./attemptController');
      setImmediate(async () => {
        try {
          const fakeReq = {
            body: {
              quiz_id: mapping.quiz_id,
              candidate_user_id: app.candidate_user_id,
              job_id: app.job_id,
              application_id: parseInt(id),
              deadline_hours: mapping.deadline_hours,
            },
            user: req.user,
          };
          const fakeRes = {
            status: () => fakeRes,
            json:   (d) => console.log('[AutoAssign] Quiz assigned:', d),
          };
          await assignQuiz(fakeReq, fakeRes);
        } catch (e) {
          console.error('[AutoAssign] Failed:', e.message);
        }
      });
    }

    await client.query('COMMIT');

    // ── Email + in-app → candidate (pref-gated on APPLICATION_STATUS) ─────────
    const stageEmoji = {
      HIRED:    '🎉', REJECTED: '😔', SHORTLISTED: '⭐',
      OFFER:    '📄', INTERVIEW: '📅',
    };
    const emoji = stageEmoji[targetStage.stage_type] || '📋';
    setImmediate(() => sendNotification({
      recipient_id : app.candidate_user_id,
      notif_type   : 'APPLICATION_STATUS',
      title        : `${emoji} Application update — ${app.job_title}`,
      body         : `Your application has moved to <strong>${targetStage.stage_name}</strong>.${note ? ' ' + note : ''}`,
      meta         : {
        application_id : parseInt(id),
        job_id         : app.job_id,
        stage_name     : targetStage.stage_name,
        stage_type     : targetStage.stage_type,
      },
      email_to  : app.candidate_email,
      email_tpl : templates.stageUpdate({
        candidateName : app.candidate_name,
        jobTitle      : app.job_title,
        stageName     : targetStage.stage_name,
        message       : note,
      }),
    }));

    res.json({ message: `Application moved to "${targetStage.stage_name}".`, stage: targetStage });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('moveStage error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  } finally {
    client.release();
  }
};

// ── PATCH /api/applications/:id/star ─────────────────────────────────────────
const starApplication = async (req, res) => {
  const { starred } = req.body;
  try {
    await pool.query(
      'UPDATE applications SET is_starred = $1 WHERE application_id = $2',
      [starred !== false, req.params.id]
    );
    res.json({ message: 'Application updated.' });
  } catch (err) {
    console.error('starApplication error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── PATCH /api/applications/:id/withdraw  (candidate withdraws) ───────────────
const withdrawApplication = async (req, res) => {
  try {
    const cRes = await pool.query(
      'SELECT candidate_id FROM candidates WHERE user_id = $1', [req.user.id]
    );
    if (!cRes.rows[0]) return res.status(404).json({ error: 'Profile not found.' });

    const result = await pool.query(
      `UPDATE applications SET status = 'WITHDRAWN', deleted_at = NOW()
       WHERE application_id = $1 AND candidate_id = $2 AND status = 'ACTIVE' RETURNING application_id`,
      [req.params.id, cRes.rows[0].candidate_id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Application not found or already closed.' });
    res.json({ message: 'Application withdrawn.' });
  } catch (err) {
    console.error('withdrawApplication error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/applications/:id/history  (stage movement audit) ─────────────────
const getStageHistory = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT ash.*, wf.stage_name AS from_stage, wt.stage_name AS to_stage,
              u.name AS moved_by_name
       FROM application_stage_history ash
       LEFT JOIN workflow_stages wf ON wf.stage_id = ash.from_stage_id
       LEFT JOIN workflow_stages wt ON wt.stage_id = ash.to_stage_id
       LEFT JOIN users u ON u.id = ash.moved_by
       WHERE ash.application_id = $1 ORDER BY ash.moved_at`,
      [req.params.id]
    );
    res.json({ history: result.rows });
  } catch (err) {
    console.error('getStageHistory error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/applications/:id  (candidate — own application detail + history) ─
const getApplicationDetail = async (req, res) => {
  try {
    const cRes = await pool.query('SELECT candidate_id FROM candidates WHERE user_id=$1',[req.user.id]);
    if (!cRes.rows[0]) return res.status(404).json({ error:'Profile not found.' });

    const result = await pool.query(
      `SELECT a.application_id, a.status, a.applied_at, a.cover_letter,
              j.job_title, j.description AS job_description, j.work_mode, j.employment_type,
              j.min_exp_years, j.max_exp_years, j.is_salary_disclosed, j.min_salary_lpa, j.max_salary_lpa,
              j.application_deadline,
              e.company_name, e.logo_url, e.website, e.description AS company_description,
              ws.stage_name AS current_stage, ws.stage_type
       FROM applications a
       JOIN jobs j ON j.job_id = a.job_id
       JOIN employers e ON e.employer_id = j.employer_id
       LEFT JOIN workflow_stages ws ON ws.stage_id = a.current_stage_id
       WHERE a.application_id=$1 AND a.candidate_id=$2`,
      [req.params.id, cRes.rows[0].candidate_id]
    );
    if (!result.rows[0]) return res.status(404).json({ error:'Application not found.' });

    const history = await pool.query(
      `SELECT ash.moved_at, ash.note,
              ws1.stage_name AS from_stage, ws2.stage_name AS to_stage
       FROM application_stage_history ash
       LEFT JOIN workflow_stages ws1 ON ws1.stage_id = ash.from_stage_id
       LEFT JOIN workflow_stages ws2 ON ws2.stage_id = ash.to_stage_id
       WHERE ash.application_id=$1 ORDER BY ash.moved_at ASC`,
      [req.params.id]
    );

    res.json({ application: result.rows[0], history: history.rows });
  } catch (err) {
    console.error('getApplicationDetail:', err.message);
    res.status(500).json({ error:'Server error.' });
  }
};

// ── GET /api/applications/:id  (employer view of single application) ──────────
const getApplicationForEmployer = async (req, res) => {
  try {
    const employer_id = req.user.employer_id;
    const role        = req.user.role_extended;

    const result = await pool.query(
      `SELECT a.application_id, a.status, a.is_starred, a.applied_at, a.cover_letter,
              a.recruiter_note, a.last_stage_moved_at, a.job_id,
              CONCAT(c.first_name, ' ', c.last_name) AS candidate_name,
              c.candidate_id, c.headline, c.total_experience_years AS total_exp,
              c.current_ctc_lpa, c.expected_ctc_lpa, c.notice_period_days,
              ci.city_name AS candidate_city,
              u.email AS candidate_email,
              j.job_title, j.employer_id,
              ws.stage_name, ws.stage_id AS current_stage_id,
              (SELECT cd.file_url FROM candidate_documents cd WHERE cd.candidate_id = c.candidate_id AND cd.document_type = 'RESUME' ORDER BY cd.uploaded_at DESC LIMIT 1) AS document_url
       FROM applications a
       JOIN candidates c ON c.candidate_id = a.candidate_id
       JOIN users u ON u.id = c.user_id
       JOIN jobs j ON j.job_id = a.job_id
       LEFT JOIN cities_master ci ON ci.city_id = c.current_city_id
       LEFT JOIN workflow_stages ws ON ws.stage_id = a.current_stage_id
       WHERE a.application_id = $1 AND a.deleted_at IS NULL`,
      [req.params.id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Application not found.' });
    const app = result.rows[0];
    if (role !== 'PLATFORM_ADMIN' && app.employer_id !== employer_id)
      return res.status(403).json({ error: 'Access denied.' });

    const history = await pool.query(
      `SELECT ash.moved_at, ash.note,
              ws1.stage_name AS from_stage, ws2.stage_name AS to_stage
       FROM application_stage_history ash
       LEFT JOIN workflow_stages ws1 ON ws1.stage_id = ash.from_stage_id
       LEFT JOIN workflow_stages ws2 ON ws2.stage_id = ash.to_stage_id
       WHERE ash.application_id = $1 ORDER BY ash.moved_at ASC`,
      [req.params.id]
    );

    res.json({ application: app, stage_history: history.rows });
  } catch (err) {
    console.error('getApplicationForEmployer error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── Helper ────────────────────────────────────────────────────────────────────
async function getDefaultTemplateId(client) {
  const r = await client.query('SELECT workflow_template_id FROM workflow_templates WHERE is_default = TRUE LIMIT 1');
  return r.rows[0]?.workflow_template_id;
}

// ── Verify recruiter can access this application ──────────────────────────────
async function assertRecruiterAccess(applicationId, user) {
  const r = await pool.query(
    `SELECT j.employer_id FROM applications a
     JOIN jobs j ON j.job_id = a.job_id
     WHERE a.application_id = $1 AND a.deleted_at IS NULL`,
    [applicationId]
  );
  if (!r.rows[0]) throw Object.assign(new Error('Application not found.'), { status: 404 });
  if (user.role_extended !== 'PLATFORM_ADMIN' && r.rows[0].employer_id !== user.employer_id)
    throw Object.assign(new Error('Access denied.'), { status: 403 });
}

// ── GET /api/applications/:id/notes ──────────────────────────────────────────
const getNotes = async (req, res) => {
  try {
    await assertRecruiterAccess(req.params.id, req.user);

    const result = await pool.query(
      `SELECT n.note_id, n.note_text, n.is_pinned, n.created_at, n.updated_at,
              n.author_id,
              u.name AS author_name, u.role_extended AS author_role,
              ws.stage_name
       FROM application_notes n
       JOIN users u ON u.id = n.author_id
       LEFT JOIN workflow_stages ws ON ws.stage_id = n.stage_id
       WHERE n.application_id = $1 AND n.deleted_at IS NULL
       ORDER BY n.is_pinned DESC, n.created_at ASC`,
      [req.params.id]
    );
    res.json({ notes: result.rows });
  } catch (err) {
    console.error('getNotes error:', err.message);
    res.status(err.status || 500).json({ error: err.message || 'Server error.' });
  }
};

// ── POST /api/applications/:id/notes ─────────────────────────────────────────
const addNote = async (req, res) => {
  const { note_text, stage_id, is_pinned = false } = req.body;
  if (!note_text || !note_text.trim())
    return res.status(400).json({ error: 'note_text is required.' });

  try {
    await assertRecruiterAccess(req.params.id, req.user);

    const result = await pool.query(
      `INSERT INTO application_notes
         (application_id, author_id, stage_id, note_text, is_pinned, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, NOW(), NOW())
       RETURNING note_id, note_text, is_pinned, stage_id, created_at, updated_at`,
      [req.params.id, req.user.id, stage_id || null, note_text.trim(), !!is_pinned]
    );

    // Also update the legacy recruiter_note field with the latest note text
    await pool.query(
      `UPDATE applications SET recruiter_note = $1 WHERE application_id = $2`,
      [note_text.trim(), req.params.id]
    );

    // Fetch full note with author name
    const note = await pool.query(
      `SELECT n.note_id, n.note_text, n.is_pinned, n.created_at, n.updated_at,
              n.author_id, u.name AS author_name, u.role_extended AS author_role,
              ws.stage_name
       FROM application_notes n
       JOIN users u ON u.id = n.author_id
       LEFT JOIN workflow_stages ws ON ws.stage_id = n.stage_id
       WHERE n.note_id = $1`,
      [result.rows[0].note_id]
    );

    res.status(201).json({ message: 'Note added.', note: note.rows[0] });
  } catch (err) {
    console.error('addNote error:', err.message);
    res.status(err.status || 500).json({ error: err.message || 'Server error.' });
  }
};

// ── PATCH /api/applications/:id/notes/:note_id ───────────────────────────────
const editNote = async (req, res) => {
  const { note_text, is_pinned } = req.body;
  if (note_text !== undefined && !note_text.trim())
    return res.status(400).json({ error: 'note_text cannot be empty.' });

  try {
    await assertRecruiterAccess(req.params.id, req.user);

    // Only the author can edit (unless PLATFORM_ADMIN / EMPLOYER_ADMIN)
    const existing = await pool.query(
      `SELECT author_id FROM application_notes
       WHERE note_id = $1 AND application_id = $2 AND deleted_at IS NULL`,
      [req.params.note_id, req.params.id]
    );
    if (!existing.rows[0]) return res.status(404).json({ error: 'Note not found.' });

    const canEdit = ['PLATFORM_ADMIN', 'EMPLOYER_ADMIN'].includes(req.user.role_extended)
                    || existing.rows[0].author_id === req.user.id;
    if (!canEdit) return res.status(403).json({ error: 'You can only edit your own notes.' });

    const updates = [];
    const params  = [];
    if (note_text  !== undefined) { params.push(note_text.trim()); updates.push(`note_text = $${params.length}`); }
    if (is_pinned  !== undefined) { params.push(!!is_pinned);      updates.push(`is_pinned = $${params.length}`); }
    if (!updates.length) return res.status(400).json({ error: 'Nothing to update.' });

    params.push(new Date(), req.params.note_id, req.params.id);
    updates.push(`updated_at = $${params.length - 2}`);

    await pool.query(
      `UPDATE application_notes SET ${updates.join(', ')}
       WHERE note_id = $${params.length - 1} AND application_id = $${params.length}`,
      params
    );

    const note = await pool.query(
      `SELECT n.note_id, n.note_text, n.is_pinned, n.created_at, n.updated_at,
              n.author_id, u.name AS author_name, u.role_extended AS author_role,
              ws.stage_name
       FROM application_notes n
       JOIN users u ON u.id = n.author_id
       LEFT JOIN workflow_stages ws ON ws.stage_id = n.stage_id
       WHERE n.note_id = $1`,
      [req.params.note_id]
    );
    res.json({ message: 'Note updated.', note: note.rows[0] });
  } catch (err) {
    console.error('editNote error:', err.message);
    res.status(err.status || 500).json({ error: err.message || 'Server error.' });
  }
};

// ── DELETE /api/applications/:id/notes/:note_id ───────────────────────────────
const deleteNote = async (req, res) => {
  try {
    await assertRecruiterAccess(req.params.id, req.user);

    const existing = await pool.query(
      `SELECT author_id FROM application_notes
       WHERE note_id = $1 AND application_id = $2 AND deleted_at IS NULL`,
      [req.params.note_id, req.params.id]
    );
    if (!existing.rows[0]) return res.status(404).json({ error: 'Note not found.' });

    const canDelete = ['PLATFORM_ADMIN', 'EMPLOYER_ADMIN'].includes(req.user.role_extended)
                      || existing.rows[0].author_id === req.user.id;
    if (!canDelete) return res.status(403).json({ error: 'You can only delete your own notes.' });

    await pool.query(
      `UPDATE application_notes SET deleted_at = NOW()
       WHERE note_id = $1 AND application_id = $2`,
      [req.params.note_id, req.params.id]
    );
    res.json({ message: 'Note deleted.' });
  } catch (err) {
    console.error('deleteNote error:', err.message);
    res.status(err.status || 500).json({ error: err.message || 'Server error.' });
  }
};

// ── PATCH /api/applications/:id/recruiter-note  (quick single-field update) ───
const updateRecruiterNote = async (req, res) => {
  const { recruiter_note } = req.body;
  if (recruiter_note === undefined)
    return res.status(400).json({ error: 'recruiter_note is required.' });
  try {
    await assertRecruiterAccess(req.params.id, req.user);
    await pool.query(
      `UPDATE applications SET recruiter_note = $1 WHERE application_id = $2`,
      [recruiter_note || null, req.params.id]
    );
    res.json({ message: 'Note saved.' });
  } catch (err) {
    console.error('updateRecruiterNote error:', err.message);
    res.status(err.status || 500).json({ error: err.message || 'Server error.' });
  }
};

module.exports = {
  applyToJob, getMyApplications, getApplicationsByJob,
  getApplicationDetail, getApplicationForEmployer,
  moveStage, starApplication, withdrawApplication, getStageHistory,
  getNotes, addNote, editNote, deleteNote, updateRecruiterNote,
};
