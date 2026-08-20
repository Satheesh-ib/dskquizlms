'use strict';
const pool              = require('../config/db');
const path              = require('path');
const fs                = require('fs');
const { sendMail, templates } = require('../config/email');
const { sendNotification }    = require('../utils/notifPrefs');

// ── GET /api/candidates/me ───────────────────────────────────────────────────
const getMyProfile = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT c.*,
              u.email, u.phone AS user_phone,
              ci.city_name AS current_city_name,
              co.country_name AS current_country_name
       FROM candidates c
       JOIN users u ON u.id = c.user_id
       LEFT JOIN cities_master ci ON ci.city_id = c.current_city_id
       LEFT JOIN countries_master co ON co.iso2 = c.current_country_iso2
       WHERE c.user_id = $1 AND c.deleted_at IS NULL`,
      [req.user.id]
    );

    if (result.rows.length === 0)
      return res.status(404).json({ error: 'Candidate profile not found.' });

    const candidate = result.rows[0];

    // Fetch skills
    const skills = await pool.query(
      `SELECT cs.skill_id, sm.skill_name, sm.skill_category, cs.proficiency, cs.years_exp, cs.is_primary
       FROM candidate_skills cs
       JOIN skills_master sm ON sm.skill_id = cs.skill_id
       WHERE cs.candidate_id = $1 ORDER BY cs.is_primary DESC, sm.skill_name`,
      [candidate.candidate_id]
    );

    // Fetch education
    const education = await pool.query(
      `SELECT ce.*, elm.level_name AS education_level_name, sm.stream_name
       FROM candidate_education ce
       LEFT JOIN education_levels_master elm ON elm.record_code = ce.education_level
       LEFT JOIN streams_master sm ON sm.stream_code = ce.stream_code
       WHERE ce.candidate_id = $1 ORDER BY ce.end_year DESC NULLS LAST`,
      [candidate.candidate_id]
    );

    // Fetch experience
    const experience = await pool.query(
      `SELECT * FROM candidate_experience
       WHERE candidate_id = $1 ORDER BY is_current DESC, start_date DESC NULLS LAST`,
      [candidate.candidate_id]
    );

    // Fetch documents
    const documents = await pool.query(
      `SELECT document_id, document_type, file_name, file_url, is_primary, uploaded_at
       FROM candidate_documents WHERE candidate_id = $1 ORDER BY is_primary DESC, uploaded_at DESC`,
      [candidate.candidate_id]
    );

    // Fetch certifications
    const certifications = await pool.query(
      `SELECT cc.*, ctm.cert_type_name
       FROM candidate_certifications cc
       LEFT JOIN certification_types_master ctm ON ctm.cert_type_code = cc.cert_type_code
       WHERE cc.candidate_id = $1
       ORDER BY cc.issued_date DESC NULLS LAST, cc.created_at DESC`,
      [candidate.candidate_id]
    );

    res.json({
      profile:          candidate,
      skills:           skills.rows,
      education:        education.rows,
      experience:       experience.rows,
      documents:        documents.rows,
      certifications:   certifications.rows,
    });
  } catch (err) {
    console.error('getMyProfile error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── PUT /api/candidates/me ───────────────────────────────────────────────────
const updateMyProfile = async (req, res) => {
  const {
    first_name, last_name, mobile, date_of_birth, gender,
    headline, summary, current_city_id, current_country_iso2,
    visa_type_code, total_experience_years, current_ctc_lpa,
    expected_ctc_lpa, notice_period_days, is_actively_looking,
    linkedin_url, github_url, portfolio_url,
  } = req.body;

  try {
    const existing = await pool.query(
      'SELECT candidate_id FROM candidates WHERE user_id = $1 AND deleted_at IS NULL',
      [req.user.id]
    );
    if (existing.rows.length === 0)
      return res.status(404).json({ error: 'Candidate profile not found.' });

    const candidate_id = existing.rows[0].candidate_id;

    await pool.query(
      `UPDATE candidates SET
         first_name = COALESCE($1, first_name),
         last_name  = COALESCE($2, last_name),
         mobile     = COALESCE($3, mobile),
         date_of_birth = COALESCE($4, date_of_birth),
         gender     = COALESCE($5, gender),
         headline   = COALESCE($6, headline),
         summary    = COALESCE($7, summary),
         current_city_id = COALESCE($8, current_city_id),
         current_country_iso2 = COALESCE($9, current_country_iso2),
         visa_type_code = COALESCE($10, visa_type_code),
         total_experience_years = COALESCE($11, total_experience_years),
         current_ctc_lpa  = COALESCE($12, current_ctc_lpa),
         expected_ctc_lpa = COALESCE($13, expected_ctc_lpa),
         notice_period_days = COALESCE($14, notice_period_days),
         is_actively_looking = COALESCE($15, is_actively_looking),
         linkedin_url  = COALESCE($16, linkedin_url),
         github_url    = COALESCE($17, github_url),
         portfolio_url = COALESCE($18, portfolio_url),
         updated_at    = NOW()
       WHERE candidate_id = $19`,
      [first_name, last_name, mobile, date_of_birth, gender,
       headline, summary, current_city_id, current_country_iso2,
       visa_type_code, total_experience_years, current_ctc_lpa,
       expected_ctc_lpa, notice_period_days, is_actively_looking,
       linkedin_url, github_url, portfolio_url, candidate_id]
    );

    // Recompute completeness score
    await updateCompleteness(candidate_id);

    res.json({ message: 'Profile updated successfully.' });
  } catch (err) {
    console.error('updateMyProfile error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── POST /api/candidates/me/skills ───────────────────────────────────────────
const addSkill = async (req, res) => {
  const { skill_id, proficiency, years_exp, is_primary } = req.body;
  if (!skill_id) return res.status(400).json({ error: 'skill_id is required.' });

  try {
    const c = await pool.query(
      'SELECT candidate_id FROM candidates WHERE user_id = $1 AND deleted_at IS NULL', [req.user.id]
    );
    if (!c.rows[0]) return res.status(404).json({ error: 'Profile not found.' });

    await pool.query(
      `INSERT INTO candidate_skills (candidate_id, skill_id, proficiency, years_exp, is_primary)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (candidate_id, skill_id) DO UPDATE
         SET proficiency = EXCLUDED.proficiency,
             years_exp   = EXCLUDED.years_exp,
             is_primary  = EXCLUDED.is_primary`,
      [c.rows[0].candidate_id, skill_id, proficiency || null, years_exp || null, is_primary || false]
    );

    await updateCompleteness(c.rows[0].candidate_id);
    res.status(201).json({ message: 'Skill added.' });
  } catch (err) {
    console.error('addSkill error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── DELETE /api/candidates/me/skills/:skill_id ───────────────────────────────
const removeSkill = async (req, res) => {
  try {
    const c = await pool.query(
      'SELECT candidate_id FROM candidates WHERE user_id = $1', [req.user.id]
    );
    if (!c.rows[0]) return res.status(404).json({ error: 'Profile not found.' });
    await pool.query(
      'DELETE FROM candidate_skills WHERE candidate_id = $1 AND skill_id = $2',
      [c.rows[0].candidate_id, req.params.skill_id]
    );
    res.json({ message: 'Skill removed.' });
  } catch (err) {
    console.error('removeSkill error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── POST /api/candidates/me/education ────────────────────────────────────────
const addEducation = async (req, res) => {
  const { institution_name, education_level, stream_code, degree_name,
          start_year, end_year, is_current, grade, country_iso2 } = req.body;
  if (!institution_name) return res.status(400).json({ error: 'institution_name is required.' });

  try {
    const c = await pool.query(
      'SELECT candidate_id FROM candidates WHERE user_id = $1 AND deleted_at IS NULL', [req.user.id]
    );
    if (!c.rows[0]) return res.status(404).json({ error: 'Profile not found.' });

    const result = await pool.query(
      `INSERT INTO candidate_education (candidate_id, institution_name, education_level,
         stream_code, degree_name, start_year, end_year, is_current, grade, country_iso2)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING education_id`,
      [c.rows[0].candidate_id, institution_name, education_level || null, stream_code || null,
       degree_name || null, start_year || null, end_year || null,
       is_current || false, grade || null, country_iso2 || null]
    );

    await updateCompleteness(c.rows[0].candidate_id);
    res.status(201).json({ message: 'Education added.', education_id: result.rows[0].education_id });
  } catch (err) {
    console.error('addEducation error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── POST /api/candidates/me/experience ───────────────────────────────────────
const addExperience = async (req, res) => {
  const { company_name, job_title, employment_type, function_code, dept_code,
          city_id, country_iso2, start_date, end_date, is_current, description } = req.body;
  if (!company_name || !job_title)
    return res.status(400).json({ error: 'company_name and job_title are required.' });

  try {
    const c = await pool.query(
      'SELECT candidate_id FROM candidates WHERE user_id = $1 AND deleted_at IS NULL', [req.user.id]
    );
    if (!c.rows[0]) return res.status(404).json({ error: 'Profile not found.' });

    const result = await pool.query(
      `INSERT INTO candidate_experience (candidate_id, company_name, job_title,
         employment_type, function_code, dept_code, city_id, country_iso2,
         start_date, end_date, is_current, description)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING experience_id`,
      [c.rows[0].candidate_id, company_name, job_title, employment_type || null,
       function_code || null, dept_code || null, city_id || null, country_iso2 || null,
       start_date || null, end_date || null, is_current || false, description || null]
    );

    await updateCompleteness(c.rows[0].candidate_id);
    res.status(201).json({ message: 'Experience added.', experience_id: result.rows[0].experience_id });
  } catch (err) {
    console.error('addExperience error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── POST /api/candidates/me/resume  (upload + trigger parser) ────────────────
const uploadResume = async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Resume file is required.' });

  try {
    const c = await pool.query(
      'SELECT candidate_id FROM candidates WHERE user_id = $1 AND deleted_at IS NULL', [req.user.id]
    );
    if (!c.rows[0]) return res.status(404).json({ error: 'Candidate profile not found.' });

    const candidate_id = c.rows[0].candidate_id;
    const file_url     = `/uploads/resumes/${req.file.filename}`;
    const file_size_kb = Math.round(req.file.size / 1024);

    // Remove old primary resume flag
    await pool.query(
      'UPDATE candidate_documents SET is_primary = FALSE WHERE candidate_id = $1 AND document_type = $2',
      [candidate_id, 'RESUME']
    );

    const docResult = await pool.query(
      `INSERT INTO candidate_documents (candidate_id, document_type, file_name, file_url, file_size_kb, mime_type, is_primary)
       VALUES ($1, 'RESUME', $2, $3, $4, $5, TRUE) RETURNING document_id`,
      [candidate_id, req.file.originalname, file_url, file_size_kb, req.file.mimetype]
    );

    const document_id = docResult.rows[0].document_id;

    // Create parser_results record
    const parseResult = await pool.query(
      `INSERT INTO parser_results (candidate_id, document_id, status, created_at)
       VALUES ($1, $2, 'PENDING', NOW()) RETURNING parse_id`,
      [candidate_id, document_id]
    );
    const parse_id = parseResult.rows[0].parse_id;

    // Queue parsing job (async)
    try {
      const { resumeParserQueue } = require('../queues/parserQueue');
      await resumeParserQueue.add({ candidate_id, document_id, parse_id, file_url, mime_type: req.file.mimetype });
    } catch (qErr) {
      // If queue unavailable, run synchronously in background
      console.warn('[Resume] Queue unavailable, running parser sync:', qErr.message);
      const { parseResume } = require('../services/parserService');
      setImmediate(() => parseResume({ candidate_id, document_id, parse_id, file_url, mime_type: req.file.mimetype }));
    }

    res.status(201).json({
      message:     'Resume uploaded. Parsing in progress.',
      document_id,
      parse_id,
      file_url,
    });
  } catch (err) {
    console.error('uploadResume error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/candidates/me/parse-result/:parse_id ────────────────────────────
const getParseResult = async (req, res) => {
  try {
    const c = await pool.query(
      'SELECT candidate_id FROM candidates WHERE user_id = $1', [req.user.id]
    );
    if (!c.rows[0]) return res.status(404).json({ error: 'Profile not found.' });

    const result = await pool.query(
      `SELECT * FROM parser_results WHERE parse_id = $1 AND candidate_id = $2`,
      [req.params.parse_id, c.rows[0].candidate_id]
    );

    if (result.rows.length === 0)
      return res.status(404).json({ error: 'Parse result not found.' });

    res.json({ parse_result: result.rows[0] });
  } catch (err) {
    console.error('getParseResult error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── PATCH /api/candidates/me/education/:id ───────────────────────────────────
const updateEducation = async (req, res) => {
  const { institution_name, education_level, stream_code, degree_name,
          start_year, end_year, is_current, grade, country_iso2 } = req.body;
  try {
    const c = await pool.query('SELECT candidate_id FROM candidates WHERE user_id=$1 AND deleted_at IS NULL',[req.user.id]);
    if (!c.rows[0]) return res.status(404).json({ error:'Profile not found.' });
    const r = await pool.query(
      `UPDATE candidate_education SET
         institution_name = COALESCE($1, institution_name),
         education_level  = COALESCE($2, education_level),
         stream_code      = COALESCE($3, stream_code),
         degree_name      = COALESCE($4, degree_name),
         start_year       = COALESCE($5, start_year),
         end_year         = COALESCE($6, end_year),
         is_current       = COALESCE($7, is_current),
         grade            = COALESCE($8, grade),
         country_iso2     = COALESCE($9, country_iso2)
       WHERE education_id=$10 AND candidate_id=$11 RETURNING education_id`,
      [institution_name||null, education_level||null, stream_code||null, degree_name||null,
       start_year||null, end_year||null, is_current??null, grade||null, country_iso2||null,
       req.params.id, c.rows[0].candidate_id]
    );
    if (!r.rows[0]) return res.status(404).json({ error:'Education entry not found.' });
    res.json({ message:'Education updated.' });
  } catch (err) { console.error('updateEducation:',err.message); res.status(500).json({ error:'Server error.' }); }
};

// ── DELETE /api/candidates/me/education/:id ───────────────────────────────────
const deleteEducation = async (req, res) => {
  try {
    const c = await pool.query('SELECT candidate_id FROM candidates WHERE user_id=$1',[req.user.id]);
    if (!c.rows[0]) return res.status(404).json({ error:'Profile not found.' });
    const r = await pool.query(
      'DELETE FROM candidate_education WHERE education_id=$1 AND candidate_id=$2 RETURNING education_id',
      [req.params.id, c.rows[0].candidate_id]
    );
    if (!r.rows[0]) return res.status(404).json({ error:'Education entry not found.' });
    await updateCompleteness(c.rows[0].candidate_id);
    res.json({ message:'Education deleted.' });
  } catch (err) { res.status(500).json({ error:'Server error.' }); }
};

// ── PATCH /api/candidates/me/experience/:id ───────────────────────────────────
const updateExperience = async (req, res) => {
  const { company_name, job_title, employment_type, function_code, dept_code,
          city_id, country_iso2, start_date, end_date, is_current, description } = req.body;
  try {
    const c = await pool.query('SELECT candidate_id FROM candidates WHERE user_id=$1 AND deleted_at IS NULL',[req.user.id]);
    if (!c.rows[0]) return res.status(404).json({ error:'Profile not found.' });
    const r = await pool.query(
      `UPDATE candidate_experience SET
         company_name    = COALESCE($1, company_name),
         job_title       = COALESCE($2, job_title),
         employment_type = COALESCE($3, employment_type),
         function_code   = COALESCE($4, function_code),
         dept_code       = COALESCE($5, dept_code),
         city_id         = COALESCE($6, city_id),
         country_iso2    = COALESCE($7, country_iso2),
         start_date      = COALESCE($8, start_date),
         end_date        = COALESCE($9, end_date),
         is_current      = COALESCE($10, is_current),
         description     = COALESCE($11, description)
       WHERE experience_id=$12 AND candidate_id=$13 RETURNING experience_id`,
      [company_name||null, job_title||null, employment_type||null, function_code||null,
       dept_code||null, city_id||null, country_iso2||null, start_date||null, end_date||null,
       is_current??null, description||null, req.params.id, c.rows[0].candidate_id]
    );
    if (!r.rows[0]) return res.status(404).json({ error:'Experience entry not found.' });
    res.json({ message:'Experience updated.' });
  } catch (err) { console.error('updateExperience:',err.message); res.status(500).json({ error:'Server error.' }); }
};

// ── DELETE /api/candidates/me/experience/:id ───────────────────────────────────
const deleteExperience = async (req, res) => {
  try {
    const c = await pool.query('SELECT candidate_id FROM candidates WHERE user_id=$1',[req.user.id]);
    if (!c.rows[0]) return res.status(404).json({ error:'Profile not found.' });
    const r = await pool.query(
      'DELETE FROM candidate_experience WHERE experience_id=$1 AND candidate_id=$2 RETURNING experience_id',
      [req.params.id, c.rows[0].candidate_id]
    );
    if (!r.rows[0]) return res.status(404).json({ error:'Experience entry not found.' });
    await updateCompleteness(c.rows[0].candidate_id);
    res.json({ message:'Experience deleted.' });
  } catch (err) { res.status(500).json({ error:'Server error.' }); }
};

// ── DELETE /api/candidates/me/resume/:doc_id ─────────────────────────────────
const deleteResume = async (req, res) => {
  try {
    const c = await pool.query('SELECT candidate_id FROM candidates WHERE user_id=$1',[req.user.id]);
    if (!c.rows[0]) return res.status(404).json({ error:'Profile not found.' });
    const doc = await pool.query(
      'SELECT document_id FROM candidate_documents WHERE document_id=$1 AND candidate_id=$2',
      [req.params.doc_id, c.rows[0].candidate_id]
    );
    if (!doc.rows[0]) return res.status(404).json({ error:'Document not found.' });
    await pool.query('DELETE FROM parser_results WHERE document_id=$1',[req.params.doc_id]);
    await pool.query('DELETE FROM candidate_documents WHERE document_id=$1',[req.params.doc_id]);
    res.json({ message:'Resume deleted.' });
  } catch (err) { res.status(500).json({ error:'Server error.' }); }
};

// ── GET /api/candidates/search  (employer/recruiter search) ──────────────────
const searchCandidates = async (req, res) => {
  const {
    keyword, min_exp, max_exp, education_level,
    is_actively_looking, page = 1, limit = 20,
  } = req.query;

  try {
    const params  = [];
    const clauses = ["c.deleted_at IS NULL", "c.status = 'ACTIVE'"];

    if (is_actively_looking === 'true') clauses.push('c.is_actively_looking = TRUE');

    if (min_exp !== undefined && min_exp !== '') {
      params.push(parseFloat(min_exp));
      clauses.push(`c.total_experience_years >= $${params.length}`);
    }
    if (max_exp !== undefined && max_exp !== '') {
      params.push(parseFloat(max_exp));
      clauses.push(`c.total_experience_years <= $${params.length}`);
    }
    if (education_level) {
      params.push(education_level);
      clauses.push(`c.candidate_id IN (
        SELECT candidate_id FROM candidate_education WHERE education_level = $${params.length}
      )`);
    }
    if (keyword) {
      params.push(`%${keyword.trim()}%`);
      const i = params.length;
      clauses.push(`(u.name ILIKE $${i} OR c.headline ILIKE $${i} OR c.summary ILIKE $${i}
        OR c.candidate_id IN (
          SELECT cs.candidate_id FROM candidate_skills cs
          JOIN skills_master sm ON sm.skill_id = cs.skill_id
          WHERE sm.skill_name ILIKE $${i}
        ))`);
    }

    const whereClause = 'WHERE ' + clauses.join(' AND ');
    const pg          = parseInt(page);
    const lim         = Math.min(parseInt(limit), 50);
    const offset      = (pg - 1) * lim;

    // Count
    const countParams = [...params];
    const countResult = await pool.query(
      `SELECT COUNT(*) AS total
       FROM candidates c
       JOIN users u ON u.id = c.user_id
       ${whereClause}`,
      countParams
    );

    // Data — top 4 skills via subquery
    params.push(lim, offset);
    const result = await pool.query(
      `SELECT c.candidate_id, c.headline,
              c.total_experience_years, c.current_ctc_lpa, c.expected_ctc_lpa,
              c.notice_period_days, c.is_actively_looking, c.profile_completeness,
              c.last_active_at,
              ci.city_name AS current_city_name,
              co.country_name AS current_country_name,
              u.name, u.email,
              COALESCE((
                SELECT json_agg(skill_name ORDER BY is_primary DESC, skill_name)
                FROM (
                  SELECT sm.skill_name, cs.is_primary
                  FROM candidate_skills cs
                  JOIN skills_master sm ON sm.skill_id = cs.skill_id
                  WHERE cs.candidate_id = c.candidate_id
                  ORDER BY cs.is_primary DESC, sm.skill_name LIMIT 5
                ) top_skills
              ), '[]'::json) AS top_skills
       FROM candidates c
       JOIN users u ON u.id = c.user_id
       LEFT JOIN cities_master ci ON ci.city_id = c.current_city_id
       LEFT JOIN countries_master co ON co.iso2 = c.current_country_iso2
       ${whereClause}
       ORDER BY c.is_actively_looking DESC, c.last_active_at DESC NULLS LAST
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );

    res.json({
      candidates: result.rows,
      total: parseInt(countResult.rows[0].total),
      page: pg,
      limit: lim,
      pages: Math.ceil(parseInt(countResult.rows[0].total) / lim),
    });
  } catch (err) {
    console.error('searchCandidates error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── Helper: recompute profile completeness ────────────────────────────────────
async function updateCompleteness(candidate_id) {
  try {
    const [c, skills, edu, exp] = await Promise.all([
      pool.query('SELECT * FROM candidates WHERE candidate_id = $1', [candidate_id]),
      pool.query('SELECT COUNT(*) FROM candidate_skills WHERE candidate_id = $1', [candidate_id]),
      pool.query('SELECT COUNT(*) FROM candidate_education WHERE candidate_id = $1', [candidate_id]),
      pool.query('SELECT COUNT(*) FROM candidate_experience WHERE candidate_id = $1', [candidate_id]),
    ]);

    if (!c.rows[0]) return;
    const p = c.rows[0];
    let score = 0;
    if (p.first_name)             score += 10;
    if (p.headline)               score += 10;
    if (p.summary)                score += 10;
    if (p.mobile)                 score += 5;
    if (p.current_city_id)        score += 5;
    if (p.total_experience_years >= 0) score += 5;
    if (p.is_resume_parsed)       score += 15;
    if (parseInt(skills.rows[0].count) >= 3) score += 15;
    if (parseInt(edu.rows[0].count) >= 1)    score += 10;
    if (parseInt(exp.rows[0].count) >= 1)    score += 15;

    await pool.query(
      'UPDATE candidates SET profile_completeness = $1, updated_at = NOW() WHERE candidate_id = $2',
      [Math.min(score, 100), candidate_id]
    );
  } catch (e) {
    console.error('updateCompleteness error:', e.message);
  }
}

// ── POST /api/candidates/:id/invite  (employer invites candidate to apply) ─────
const inviteToApply = async (req, res) => {
  const { id: candidateId } = req.params;
  const { job_id } = req.body;
  const employer_id = req.user.employer_id;
  if (!job_id) return res.status(400).json({ error: 'job_id is required.' });

  try {
    // Validate candidate exists
    const candRes = await pool.query(
      `SELECT c.candidate_id, c.user_id, u.name AS candidate_name, u.email AS candidate_email
       FROM candidates c JOIN users u ON u.id = c.user_id
       WHERE c.candidate_id = $1 AND c.deleted_at IS NULL`,
      [candidateId]
    );
    if (!candRes.rows[0]) return res.status(404).json({ error: 'Candidate not found.' });
    const cand = candRes.rows[0];

    // Validate job is active and belongs to this employer
    const jobRes = await pool.query(
      `SELECT j.job_id, j.job_title, e.company_name
       FROM jobs j JOIN employers e ON e.employer_id = j.employer_id
       WHERE j.job_id = $1 AND j.employer_id = $2 AND j.status = 'ACTIVE'`,
      [job_id, employer_id]
    );
    if (!jobRes.rows[0]) return res.status(404).json({ error: 'Job not found or not active.' });
    const job = jobRes.rows[0];

    // Prevent duplicate invitation (same job, unread invitation already exists)
    const dupCheck = await pool.query(
      `SELECT notification_id FROM notifications
       WHERE recipient_id = $1 AND type = 'JOB_INVITATION'
         AND (meta->>'job_id')::int = $2 AND is_read = FALSE`,
      [cand.user_id, job_id]
    );
    if (dupCheck.rows[0]) return res.status(409).json({ error: 'An invitation for this job has already been sent.' });

    // Email + in-app → candidate (pref-gated on JOB_INVITE)
    const platformUrl = process.env.PLATFORM_URL || 'http://localhost:5000';
    setImmediate(() => sendNotification({
      recipient_id : cand.user_id,
      notif_type   : 'JOB_INVITE',
      title        : `Job Invitation: ${job.job_title}`,
      body         : `${job.company_name} has invited you to apply for "<strong>${job.job_title}</strong>". Check it out!`,
      meta         : { job_id: job.job_id, job_title: job.job_title, company_name: job.company_name },
      email_to     : cand.candidate_email,
      email_tpl    : templates.jobInvitation({
        candidateName : cand.candidate_name,
        jobTitle      : job.job_title,
        companyName   : job.company_name,
        jobLink       : `${platformUrl}/#jobs`,
      }),
    }));

    res.json({ message: `Invitation sent to ${cand.candidate_name} for "${job.job_title}".` });
  } catch (err) {
    console.error('inviteToApply error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/candidates/me/certifications ────────────────────────────────────
const listCertifications = async (req, res) => {
  try {
    const c = await pool.query(
      'SELECT candidate_id FROM candidates WHERE user_id = $1 AND deleted_at IS NULL',
      [req.user.id]
    );
    if (!c.rows.length) return res.status(404).json({ error: 'Candidate not found.' });

    const result = await pool.query(
      `SELECT cc.*, ctm.cert_type_name
       FROM candidate_certifications cc
       LEFT JOIN certification_types_master ctm ON ctm.cert_type_code = cc.cert_type_code
       WHERE cc.candidate_id = $1
       ORDER BY cc.issued_date DESC NULLS LAST, cc.created_at DESC`,
      [c.rows[0].candidate_id]
    );
    res.json({ certifications: result.rows });
  } catch (err) {
    console.error('listCertifications error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── POST /api/candidates/me/certifications ────────────────────────────────────
const addCertification = async (req, res) => {
  const {
    cert_name, cert_type_code, issuing_body,
    issued_date, expiry_date, credential_url, credential_id,
  } = req.body;

  if (!cert_name?.trim())
    return res.status(400).json({ error: 'cert_name is required.' });

  try {
    const c = await pool.query(
      'SELECT candidate_id FROM candidates WHERE user_id = $1 AND deleted_at IS NULL',
      [req.user.id]
    );
    if (!c.rows.length) return res.status(404).json({ error: 'Candidate not found.' });
    const cid = c.rows[0].candidate_id;

    const result = await pool.query(
      `INSERT INTO candidate_certifications
         (candidate_id, cert_name, cert_type_code, issuing_body,
          issued_date, expiry_date, credential_url, credential_id,
          created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW(),NOW())
       RETURNING *`,
      [
        cid,
        cert_name.trim(),
        cert_type_code || null,
        issuing_body?.trim()  || null,
        issued_date   || null,
        expiry_date   || null,
        credential_url?.trim() || null,
        credential_id?.trim()  || null,
      ]
    );
    res.status(201).json({ certification: result.rows[0] });
  } catch (err) {
    console.error('addCertification error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── PATCH /api/candidates/me/certifications/:cert_id ──────────────────────────
const updateCertification = async (req, res) => {
  const { cert_id } = req.params;
  const {
    cert_name, cert_type_code, issuing_body,
    issued_date, expiry_date, credential_url, credential_id,
  } = req.body;

  if (cert_name !== undefined && !cert_name?.trim())
    return res.status(400).json({ error: 'cert_name cannot be empty.' });

  try {
    const c = await pool.query(
      'SELECT candidate_id FROM candidates WHERE user_id = $1 AND deleted_at IS NULL',
      [req.user.id]
    );
    if (!c.rows.length) return res.status(404).json({ error: 'Candidate not found.' });

    const result = await pool.query(
      `UPDATE candidate_certifications SET
         cert_name      = COALESCE($1, cert_name),
         cert_type_code = COALESCE($2, cert_type_code),
         issuing_body   = COALESCE($3, issuing_body),
         issued_date    = $4,
         expiry_date    = $5,
         credential_url = COALESCE($6, credential_url),
         credential_id  = COALESCE($7, credential_id),
         updated_at     = NOW()
       WHERE certification_id = $8 AND candidate_id = $9
       RETURNING *`,
      [
        cert_name?.trim()      || null,
        cert_type_code         || null,
        issuing_body?.trim()   || null,
        issued_date            || null,
        expiry_date            || null,
        credential_url?.trim() || null,
        credential_id?.trim()  || null,
        cert_id,
        c.rows[0].candidate_id,
      ]
    );

    if (!result.rows.length)
      return res.status(404).json({ error: 'Certification not found or not yours.' });

    res.json({ certification: result.rows[0] });
  } catch (err) {
    console.error('updateCertification error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── DELETE /api/candidates/me/certifications/:cert_id ────────────────────────
const deleteCertification = async (req, res) => {
  const { cert_id } = req.params;
  try {
    const c = await pool.query(
      'SELECT candidate_id FROM candidates WHERE user_id = $1 AND deleted_at IS NULL',
      [req.user.id]
    );
    if (!c.rows.length) return res.status(404).json({ error: 'Candidate not found.' });

    const result = await pool.query(
      `DELETE FROM candidate_certifications
       WHERE certification_id = $1 AND candidate_id = $2
       RETURNING certification_id`,
      [cert_id, c.rows[0].candidate_id]
    );

    if (!result.rows.length)
      return res.status(404).json({ error: 'Certification not found or not yours.' });

    res.json({ message: 'Certification deleted.' });
  } catch (err) {
    console.error('deleteCertification error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/candidates/me/preferences ──────────────────────────────────────
const getPreferences = async (req, res) => {
  try {
    const c = await pool.query(
      'SELECT candidate_id FROM candidates WHERE user_id = $1 AND deleted_at IS NULL',
      [req.user.id]
    );
    if (!c.rows.length) return res.status(404).json({ error: 'Candidate not found.' });
    const cid = c.rows[0].candidate_id;

    // Auto-create if first time
    await pool.query(
      `INSERT INTO candidate_preferences (candidate_id) VALUES ($1)
       ON CONFLICT (candidate_id) DO NOTHING`,
      [cid]
    );

    const pref = await pool.query(
      `SELECT cp.*,
        (SELECT COALESCE(json_agg(json_build_object(
                  'city_id',      ci.city_id,
                  'city_name',    ci.city_name,
                  'country',      co.country_name)), '[]'::json)
         FROM cities_master ci
         JOIN countries_master co ON co.iso2 = ci.country_iso2
         WHERE ci.city_id = ANY(
           ARRAY(SELECT (v::text)::bigint FROM jsonb_array_elements(cp.preferred_locations) v)
         )) AS preferred_locations_detail,
        (SELECT COALESCE(json_agg(json_build_object(
                  'function_code', jf.function_code,
                  'function_name', jf.function_name)), '[]'::json)
         FROM job_functions_master jf
         WHERE jf.function_code = ANY(
           ARRAY(SELECT v::text FROM jsonb_array_elements_text(cp.preferred_functions))
         )) AS preferred_functions_detail,
        (SELECT COALESCE(json_agg(json_build_object(
                  'industry_code', im.industry_code,
                  'industry_name', im.industry_name)), '[]'::json)
         FROM industry_master im
         WHERE im.industry_code = ANY(
           ARRAY(SELECT v::text FROM jsonb_array_elements_text(cp.preferred_industries))
         )) AS preferred_industries_detail
       FROM candidate_preferences cp
       WHERE cp.candidate_id = $1`,
      [cid]
    );

    res.json(pref.rows[0] || {});
  } catch (err) {
    console.error('getPreferences error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── PUT /api/candidates/me/preferences ──────────────────────────────────────
const upsertPreferences = async (req, res) => {
  const {
    job_search_status,
    work_modes,
    employment_types,
    preferred_locations,
    preferred_functions,
    preferred_industries,
    min_salary_lpa,
    max_salary_lpa,
    notice_period_days,
    willing_to_relocate,
  } = req.body;

  // Basic validation
  const validStatuses = ['ACTIVELY_LOOKING', 'OPEN_TO_OPPORTUNITIES', 'NOT_LOOKING'];
  if (job_search_status && !validStatuses.includes(job_search_status))
    return res.status(400).json({ error: 'Invalid job_search_status.' });

  try {
    const c = await pool.query(
      'SELECT candidate_id FROM candidates WHERE user_id = $1 AND deleted_at IS NULL',
      [req.user.id]
    );
    if (!c.rows.length) return res.status(404).json({ error: 'Candidate not found.' });
    const cid = c.rows[0].candidate_id;

    await pool.query(
      `INSERT INTO candidate_preferences
         (candidate_id, job_search_status, work_modes, employment_types,
          preferred_locations, preferred_functions, preferred_industries,
          min_salary_lpa, max_salary_lpa, notice_period_days, willing_to_relocate,
          updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW())
       ON CONFLICT (candidate_id) DO UPDATE SET
         job_search_status    = COALESCE($2,  candidate_preferences.job_search_status),
         work_modes           = COALESCE($3,  candidate_preferences.work_modes),
         employment_types     = COALESCE($4,  candidate_preferences.employment_types),
         preferred_locations  = COALESCE($5,  candidate_preferences.preferred_locations),
         preferred_functions  = COALESCE($6,  candidate_preferences.preferred_functions),
         preferred_industries = COALESCE($7,  candidate_preferences.preferred_industries),
         min_salary_lpa       = $8,
         max_salary_lpa       = $9,
         notice_period_days   = $10,
         willing_to_relocate  = COALESCE($11, candidate_preferences.willing_to_relocate),
         updated_at           = NOW()`,
      [
        cid,
        job_search_status || null,
        work_modes           != null ? JSON.stringify(work_modes)           : null,
        employment_types     != null ? JSON.stringify(employment_types)     : null,
        preferred_locations  != null ? JSON.stringify(preferred_locations)  : null,
        preferred_functions  != null ? JSON.stringify(preferred_functions)  : null,
        preferred_industries != null ? JSON.stringify(preferred_industries) : null,
        min_salary_lpa  != null ? parseFloat(min_salary_lpa)   : null,
        max_salary_lpa  != null ? parseFloat(max_salary_lpa)   : null,
        notice_period_days != null ? parseInt(notice_period_days) : null,
        willing_to_relocate != null ? Boolean(willing_to_relocate) : null,
      ]
    );

    // Keep is_actively_looking on candidates in sync
    if (job_search_status) {
      await pool.query(
        `UPDATE candidates SET
           is_actively_looking = $1,
           updated_at = NOW()
         WHERE candidate_id = $2`,
        [job_search_status === 'ACTIVELY_LOOKING', cid]
      );
    }

    res.json({ message: 'Preferences saved successfully.' });
  } catch (err) {
    console.error('upsertPreferences error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── POST /api/candidates/me/linkedin-import ───────────────────────────────────
const linkedinImport = async (req, res) => {
  const { profile_url } = req.body;
  if (!profile_url) return res.status(400).json({ error: 'profile_url is required.' });

  try {
    const { scrapeLinkedInProfile } = require('../services/linkedinScraper');
    const data = await scrapeLinkedInProfile(profile_url);
    res.json({ profile: data });
  } catch (err) {
    console.error('linkedinImport error:', err.message);
    res.status(422).json({ error: err.message });
  }
};

module.exports = {
  getMyProfile, updateMyProfile,
  addSkill, removeSkill,
  addEducation, updateEducation, deleteEducation,
  addExperience, updateExperience, deleteExperience,
  uploadResume, getParseResult, deleteResume,
  searchCandidates, inviteToApply,
  listCertifications, addCertification, updateCertification, deleteCertification,
  getPreferences, upsertPreferences,
  linkedinImport,
};
