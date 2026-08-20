'use strict';
const pool = require('../config/db');

// ── POST /api/jobs ────────────────────────────────────────────────────────────
const createJob = async (req, res) => {
  const {
    job_title, job_description, function_code, dept_code, industry_code,
    employment_type, work_mode, city_id, country_iso2,
    min_exp_years, max_exp_years, min_salary_lpa, max_salary_lpa,
    salary_currency, is_salary_disclosed, min_education, openings,
    application_deadline, is_featured, is_urgent,
    workflow_template_id, skills, benefits, screening_questions,
  } = req.body;

  if (!job_title) return res.status(400).json({ error: 'job_title is required.' });

  const employer_id = req.user.employer_id;
  if (!employer_id) return res.status(400).json({ error: 'Employer account required.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Check plan job limit
    const limitRes = await client.query(
      `SELECT sp.job_limit, es.jobs_used FROM employer_subscriptions es
       JOIN subscription_plans sp ON sp.plan_id = es.plan_id
       WHERE es.employer_id = $1 AND es.status = 'ACTIVE' LIMIT 1`,
      [employer_id]
    );
    if (limitRes.rows.length > 0) {
      const { job_limit, jobs_used } = limitRes.rows[0];
      if (parseInt(jobs_used) >= parseInt(job_limit))
        return res.status(402).json({ error: 'Job posting limit reached. Please upgrade your plan.' });
    }

    // Generate slug
    const slug = `${job_title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${employer_id}-${Date.now()}`;

    const result = await client.query(
      `INSERT INTO jobs (
         employer_id, posted_by, job_title, job_slug, job_description,
         function_code, dept_code, industry_code, employment_type, work_mode,
         city_id, country_iso2, min_exp_years, max_exp_years,
         min_salary_lpa, max_salary_lpa, salary_currency, is_salary_disclosed,
         min_education, openings, application_deadline, is_featured, is_urgent,
         workflow_template_id, status, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,'DRAFT',NOW(),NOW())
       RETURNING job_id`,
      [employer_id, req.user.id, job_title, slug, job_description,
       function_code||null, dept_code||null, industry_code||null, employment_type||null, work_mode||null,
       city_id||null, country_iso2||null, min_exp_years||0, max_exp_years||null,
       min_salary_lpa||null, max_salary_lpa||null, salary_currency||'INR', is_salary_disclosed!==false,
       min_education||null, openings||1, application_deadline||null,
       is_featured||false, is_urgent||false, workflow_template_id||null]
    );
    const job_id = result.rows[0].job_id;

    // Insert skills
    if (Array.isArray(skills) && skills.length > 0) {
      for (const s of skills) {
        await client.query(
          `INSERT INTO job_skills (job_id, skill_id, is_mandatory) VALUES ($1,$2,$3)
           ON CONFLICT (job_id, skill_id) DO NOTHING`,
          [job_id, s.skill_id, s.is_mandatory !== false]
        );
      }
    }

    // Insert benefits
    if (Array.isArray(benefits) && benefits.length > 0) {
      for (const b of benefits) {
        await client.query(
          `INSERT INTO job_benefits (job_id, benefit_code) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
          [job_id, b]
        );
      }
    }

    // Insert screening questions
    if (Array.isArray(screening_questions) && screening_questions.length > 0) {
      for (let i = 0; i < screening_questions.length; i++) {
        const q = screening_questions[i];
        await client.query(
          `INSERT INTO job_screening_questions (job_id, question_text, question_type, options, is_knockout, knockout_answer, is_required, sort_order)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [job_id, q.question_text, q.question_type||'YES_NO', JSON.stringify(q.options||[]),
           q.is_knockout||false, q.knockout_answer||null, q.is_required!==false, i]
        );
      }
    }

    await client.query('COMMIT');
    res.status(201).json({ message: 'Job created as DRAFT.', job_id, slug });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('createJob error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  } finally {
    client.release();
  }
};

// ── PATCH /api/jobs/:job_id  (update) ────────────────────────────────────────
const updateJob = async (req, res) => {
  const { job_id } = req.params;
  const employer_id = req.user.employer_id;

  try {
    // Scope check
    const existing = await pool.query(
      `SELECT job_id, status FROM jobs WHERE job_id = $1 AND employer_id = $2 AND deleted_at IS NULL`,
      [job_id, employer_id]
    );
    if (existing.rows.length === 0)
      return res.status(404).json({ error: 'Job not found or access denied.' });

    const fields = [
      'job_title','job_description','function_code','dept_code','industry_code',
      'employment_type','work_mode','city_id','country_iso2',
      'min_exp_years','max_exp_years','min_salary_lpa','max_salary_lpa',
      'is_salary_disclosed','min_education','openings','application_deadline',
      'is_featured','is_urgent',
    ];

    const setClauses = [];
    const params     = [];

    fields.forEach(f => {
      if (req.body[f] !== undefined) {
        params.push(req.body[f]);
        setClauses.push(`${f} = $${params.length}`);
      }
    });

    if (setClauses.length === 0) return res.status(400).json({ error: 'No fields to update.' });

    params.push(job_id);
    await pool.query(
      `UPDATE jobs SET ${setClauses.join(', ')}, updated_at = NOW() WHERE job_id = $${params.length}`,
      params
    );

    res.json({ message: 'Job updated.' });
  } catch (err) {
    console.error('updateJob error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── PATCH /api/jobs/:job_id/publish ──────────────────────────────────────────
const publishJob = async (req, res) => {
  const { job_id }  = req.params;
  const employer_id = req.user.employer_id;
  const role        = req.user.role_extended;

  try {
    const jobRes = await pool.query(
      `SELECT job_id, status, employer_id FROM jobs WHERE job_id = $1 AND deleted_at IS NULL`,
      [job_id]
    );
    if (jobRes.rows.length === 0) return res.status(404).json({ error: 'Job not found.' });

    const job = jobRes.rows[0];
    if (role !== 'PLATFORM_ADMIN' && role !== 'SUPER_ADMIN' && job.employer_id !== employer_id)
      return res.status(403).json({ error: 'Access denied.' });

    const expiry = new Date();
    expiry.setDate(expiry.getDate() + parseInt(process.env.DEFAULT_JOB_EXPIRY_DAYS || '30'));

    await pool.query(
      `UPDATE jobs SET status = 'ACTIVE', published_at = NOW(), expiry_date = $1, updated_at = NOW()
       WHERE job_id = $2`,
      [expiry, job_id]
    );

    // Increment jobs_used on subscription
    await pool.query(
      `UPDATE employer_subscriptions SET jobs_used = jobs_used + 1
       WHERE employer_id = $1 AND status = 'ACTIVE'`,
      [job.employer_id]
    );

    res.json({ message: 'Job published.', expiry_date: expiry });
  } catch (err) {
    console.error('publishJob error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── PATCH /api/jobs/:job_id/close ─────────────────────────────────────────────
const closeJob = async (req, res) => {
  const { job_id }  = req.params;
  const employer_id = req.user.employer_id;

  try {
    const result = await pool.query(
      `UPDATE jobs SET status = 'CLOSED', closed_at = NOW(), updated_at = NOW()
       WHERE job_id = $1 AND (employer_id = $2 OR $3 = 'PLATFORM_ADMIN')
       AND deleted_at IS NULL RETURNING job_id`,
      [job_id, employer_id, req.user.role_extended]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Job not found or access denied.' });
    res.json({ message: 'Job closed.' });
  } catch (err) {
    console.error('closeJob error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/jobs/:job_id ─────────────────────────────────────────────────────
const getJob = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT j.*,
              e.company_name, e.logo_url, e.company_size_code,
              ci.city_name, co.country_name,
              im.portal_display AS industry_name,
              jfm.function_name,
              (SELECT json_agg(json_build_object('skill_id', js.skill_id,'skill_name',sm.skill_name,'is_mandatory',js.is_mandatory))
               FROM job_skills js JOIN skills_master sm ON sm.skill_id = js.skill_id WHERE js.job_id = j.job_id) AS skills,
              (SELECT json_agg(json_build_object('benefit_code', jb.benefit_code,'benefit_name',bm.benefit_name))
               FROM job_benefits jb JOIN benefits_master bm ON bm.benefit_code = jb.benefit_code WHERE jb.job_id = j.job_id) AS benefits
       FROM jobs j
       JOIN employers e ON e.employer_id = j.employer_id
       LEFT JOIN cities_master ci    ON ci.city_id = j.city_id
       LEFT JOIN countries_master co ON co.iso2 = j.country_iso2
       LEFT JOIN industry_master im  ON im.industry_code = j.industry_code
       LEFT JOIN job_functions_master jfm ON jfm.function_code = j.function_code
       WHERE j.job_id = $1 AND j.deleted_at IS NULL`,
      [req.params.job_id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Job not found.' });

    // Increment view count (async, don't await)
    pool.query('UPDATE jobs SET view_count = view_count + 1 WHERE job_id = $1', [req.params.job_id]);

    // Screening questions (for employer view)
    const role = req.user?.role_extended;
    let screening_questions = [];
    if (role && ['EMPLOYER_ADMIN','RECRUITER','HIRING_MANAGER','PLATFORM_ADMIN'].includes(role)) {
      const sqRes = await pool.query(
        'SELECT * FROM job_screening_questions WHERE job_id = $1 ORDER BY sort_order',
        [req.params.job_id]
      );
      screening_questions = sqRes.rows;
    }

    res.json({ job: result.rows[0], screening_questions });
  } catch (err) {
    console.error('getJob error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/jobs  (search — public) ─────────────────────────────────────────
const searchJobs = async (req, res) => {
  const {
    keyword, city_id, country_iso2, function_code, employment_type,
    work_mode, min_exp, max_exp, industry_code, employer_id,
    salary_min, salary_max,
    sort  = 'relevance',
    page  = 1,
    limit = 20,
  } = req.query;

  const lim = Math.min(parseInt(limit) || 20, 50);
  const pg  = Math.max(parseInt(page)  || 1,  1);
  const off = (pg - 1) * lim;

  try {
    const params  = [];
    const clauses = [
      `j.status IN ('ACTIVE','PUBLISHED')`,
      `j.deleted_at IS NULL`,
      `(j.expiry_date IS NULL OR j.expiry_date >= CURRENT_DATE)`,
    ];

    // ── keyword — uses websearch_to_tsquery (supports phrases, OR, -, +) ──────
    let kwParam = null;
    const kw = (keyword || '').trim();
    if (kw) {
      params.push(kw);
      kwParam = params.length;
      // Full-text search OR fallback ILIKE on title/company so partial names always match
      params.push(`%${kw}%`);
      const likeParam = params.length;
      clauses.push(
        `(j.search_vector @@ websearch_to_tsquery('english', $${kwParam})
          OR j.job_title ILIKE $${likeParam}
          OR EXISTS (SELECT 1 FROM employers _e WHERE _e.employer_id = j.employer_id AND _e.company_name ILIKE $${likeParam}))`
      );
    }

    if (city_id)         { params.push(city_id);         clauses.push(`j.city_id = $${params.length}`); }
    if (country_iso2)    { params.push(country_iso2);    clauses.push(`j.country_iso2 = $${params.length}`); }
    if (function_code)   { params.push(function_code);   clauses.push(`j.function_code = $${params.length}`); }
    if (employment_type) { params.push(employment_type); clauses.push(`j.employment_type = $${params.length}`); }
    if (work_mode)       { params.push(work_mode);       clauses.push(`j.work_mode = $${params.length}`); }
    if (industry_code)   { params.push(industry_code);   clauses.push(`j.industry_code = $${params.length}`); }
    if (employer_id)     { params.push(employer_id);     clauses.push(`j.employer_id = $${params.length}`); }
    if (min_exp !== undefined && min_exp !== '') { params.push(parseFloat(min_exp)); clauses.push(`j.min_exp_years >= $${params.length}`); }
    if (max_exp !== undefined && max_exp !== '') { params.push(parseFloat(max_exp)); clauses.push(`j.max_exp_years <= $${params.length}`); }
    if (salary_min)      { params.push(parseFloat(salary_min)); clauses.push(`j.min_salary_lpa >= $${params.length}`); }
    if (salary_max)      { params.push(parseFloat(salary_max)); clauses.push(`j.max_salary_lpa <= $${params.length}`); }

    const whereSQL = clauses.join(' AND ');

    // ── total count (same WHERE, no LIMIT) ───────────────────────────────────
    const countRes = await pool.query(
      `SELECT COUNT(*) FROM jobs j WHERE ${whereSQL}`,
      [...params]
    );
    const total = parseInt(countRes.rows[0].count);

    // ── ORDER BY ─────────────────────────────────────────────────────────────
    let orderBy;
    if (kwParam && sort !== 'recent' && sort !== 'salary') {
      // Weighted rank: title/skill hits outrank description hits
      orderBy = `ts_rank_cd(j.search_vector, websearch_to_tsquery('english', $${kwParam})) DESC, j.is_featured DESC`;
    } else if (sort === 'salary') {
      orderBy = `j.min_salary_lpa DESC NULLS LAST, j.is_featured DESC`;
    } else {
      orderBy = `j.is_featured DESC, j.published_at DESC`;
    }

    // ── ts_headline snippet — only when keyword is present ───────────────────
    const snippetSQL = kwParam
      ? `, ts_headline('english', COALESCE(j.job_description, ''),
           websearch_to_tsquery('english', $${kwParam}),
           'MaxFragments=1, MaxWords=20, MinWords=6, StartSel=<mark>, StopSel=</mark>'
         ) AS snippet`
      : `, NULL::TEXT AS snippet`;

    params.push(lim, off);

    const result = await pool.query(
      `SELECT
         j.job_id, j.job_title, j.job_slug,
         j.work_mode, j.employment_type, j.is_featured, j.is_urgent,
         j.salary_currency, j.min_salary_lpa, j.max_salary_lpa, j.is_salary_disclosed,
         j.min_exp_years, j.max_exp_years,
         j.openings, j.application_count, j.published_at, j.expiry_date,
         e.company_name, e.logo_url,
         ci.city_name, co.country_name,
         jfm.function_name,
         (SELECT json_agg(sm.skill_name ORDER BY js.is_mandatory DESC)
          FROM job_skills js
          JOIN skills_master sm ON sm.skill_id = js.skill_id
          WHERE js.job_id = j.job_id
          LIMIT 5
         ) AS skills
         ${snippetSQL}
       FROM jobs j
       JOIN employers e             ON e.employer_id   = j.employer_id
       LEFT JOIN cities_master ci   ON ci.city_id      = j.city_id
       LEFT JOIN countries_master co ON co.iso2        = j.country_iso2
       LEFT JOIN job_functions_master jfm ON jfm.function_code = j.function_code
       WHERE ${whereSQL}
       ORDER BY ${orderBy}
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );

    res.json({
      jobs  : result.rows,
      total,
      page  : pg,
      limit : lim,
      pages : Math.ceil(total / lim),
    });
  } catch (err) {
    console.error('searchJobs error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/jobs/suggestions  (autocomplete typeahead) ──────────────────────
const getSuggestions = async (req, res) => {
  const { q = '', limit = 8 } = req.query;
  const kw = q.trim();
  if (kw.length < 2) return res.json({ suggestions: [] });

  const lim = Math.min(parseInt(limit) || 8, 20);

  try {
    const [titles, companies, skills] = await Promise.all([
      // Job titles containing the query (partial match)
      pool.query(
        `SELECT DISTINCT j.job_title AS value, 'title' AS type
         FROM jobs j
         WHERE j.status IN ('ACTIVE','PUBLISHED')
           AND j.deleted_at IS NULL
           AND j.job_title ILIKE $1
         ORDER BY j.job_title
         LIMIT $2`,
        [`%${kw}%`, Math.ceil(lim * 0.5)]
      ),
      // Company names containing the query (partial match)
      pool.query(
        `SELECT DISTINCT e.company_name AS value, 'company' AS type
         FROM employers e
         JOIN jobs j ON j.employer_id = e.employer_id
         WHERE j.status IN ('ACTIVE','PUBLISHED')
           AND j.deleted_at IS NULL
           AND e.company_name ILIKE $1
         ORDER BY e.company_name
         LIMIT $2`,
        [`%${kw}%`, Math.ceil(lim * 0.35)]
      ),
      // Skill names containing the query
      pool.query(
        `SELECT DISTINCT sm.skill_name AS value, 'skill' AS type
         FROM skills_master sm
         JOIN job_skills js ON js.skill_id = sm.skill_id
         JOIN jobs j ON j.job_id = js.job_id
         WHERE j.status IN ('ACTIVE','PUBLISHED')
           AND j.deleted_at IS NULL
           AND sm.skill_name ILIKE $1
           AND sm.status = 'active'
         ORDER BY sm.skill_name
         LIMIT $2`,
        [`%${kw}%`, Math.ceil(lim * 0.3)]
      ),
    ]);

    // Merge, deduplicate, cap
    const seen = new Set();
    const suggestions = [...titles.rows, ...companies.rows, ...skills.rows]
      .filter(r => { const k = r.type + r.value; if (seen.has(k)) return false; seen.add(k); return true; })
      .slice(0, lim);

    res.json({ suggestions });
  } catch (err) {
    console.error('getSuggestions error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/jobs/my  (employer's own jobs) ───────────────────────────────────
const getMyJobs = async (req, res) => {
  const employer_id = req.user.employer_id;
  const { status, page = 1, limit = 20 } = req.query;
  const offset = (parseInt(page) - 1) * parseInt(limit);

  try {
    const params  = [employer_id, parseInt(limit), offset];
    let   where   = 'WHERE j.employer_id = $1 AND j.deleted_at IS NULL';
    if (status) { params.unshift(status); where += ` AND j.status = $1`; params[1] = employer_id; }

    const result = await pool.query(
      `SELECT j.job_id, j.job_title, j.status, j.work_mode, j.employment_type,
              j.openings, j.application_count, j.view_count,
              j.published_at, j.expiry_date, j.created_at,
              ci.city_name, jfm.function_name
       FROM jobs j
       LEFT JOIN cities_master ci ON ci.city_id = j.city_id
       LEFT JOIN job_functions_master jfm ON jfm.function_code = j.function_code
       WHERE j.employer_id = $1 AND j.deleted_at IS NULL
       ORDER BY j.created_at DESC
       LIMIT $2 OFFSET $3`,
      [employer_id, parseInt(limit), offset]
    );
    res.json({ jobs: result.rows, page: parseInt(page), limit: parseInt(limit) });
  } catch (err) {
    console.error('getMyJobs error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── POST /api/jobs/:job_id/save ───────────────────────────────────────────────
const saveJob = async (req, res) => {
  const { job_id } = req.params;
  try {
    const candRes = await pool.query(
      'SELECT candidate_id FROM candidates WHERE user_id = $1', [req.user.id]
    );
    if (!candRes.rows.length) return res.status(404).json({ error: 'Candidate profile not found.' });
    const candidate_id = candRes.rows[0].candidate_id;

    // Verify job exists
    const jobChk = await pool.query('SELECT job_id FROM jobs WHERE job_id = $1 AND deleted_at IS NULL', [job_id]);
    if (!jobChk.rows.length) return res.status(404).json({ error: 'Job not found.' });

    await pool.query(
      `INSERT INTO candidate_saved_jobs (candidate_id, job_id)
       VALUES ($1, $2)
       ON CONFLICT (candidate_id, job_id) DO NOTHING`,
      [candidate_id, job_id]
    );
    res.json({ saved: true, job_id: parseInt(job_id) });
  } catch (err) {
    console.error('saveJob error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── DELETE /api/jobs/:job_id/save ─────────────────────────────────────────────
const unsaveJob = async (req, res) => {
  const { job_id } = req.params;
  try {
    const candRes = await pool.query(
      'SELECT candidate_id FROM candidates WHERE user_id = $1', [req.user.id]
    );
    if (!candRes.rows.length) return res.status(404).json({ error: 'Candidate profile not found.' });
    const candidate_id = candRes.rows[0].candidate_id;

    await pool.query(
      'DELETE FROM candidate_saved_jobs WHERE candidate_id = $1 AND job_id = $2',
      [candidate_id, job_id]
    );
    res.json({ saved: false, job_id: parseInt(job_id) });
  } catch (err) {
    console.error('unsaveJob error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/jobs/saved ───────────────────────────────────────────────────────
const getSavedJobs = async (req, res) => {
  const { page = 1, limit = 40 } = req.query;
  const offset = (parseInt(page) - 1) * parseInt(limit);
  try {
    const candRes = await pool.query(
      'SELECT candidate_id FROM candidates WHERE user_id = $1', [req.user.id]
    );
    if (!candRes.rows.length) return res.json({ jobs: [], total: 0 });
    const candidate_id = candRes.rows[0].candidate_id;

    const [result, countRes] = await Promise.all([
      pool.query(
        `SELECT j.job_id, j.job_title, j.work_mode, j.employment_type,
                j.is_featured, j.is_urgent, j.status,
                j.min_exp_years, j.max_exp_years,
                j.min_salary_lpa, j.max_salary_lpa, j.is_salary_disclosed,
                j.openings, j.application_count, j.published_at, j.expiry_date,
                e.company_name, e.logo_url,
                ci.city_name, co.country_name,
                jfm.function_name,
                csj.saved_at,
                EXISTS (
                  SELECT 1 FROM applications a
                  WHERE a.job_id = j.job_id AND a.candidate_id = $1 AND a.deleted_at IS NULL
                ) AS already_applied
         FROM candidate_saved_jobs csj
         JOIN jobs j    ON j.job_id = csj.job_id
         JOIN employers e ON e.employer_id = j.employer_id
         LEFT JOIN cities_master ci    ON ci.city_id = j.city_id
         LEFT JOIN countries_master co ON co.iso2    = j.country_iso2
         LEFT JOIN job_functions_master jfm ON jfm.function_code = j.function_code
         WHERE csj.candidate_id = $1 AND j.deleted_at IS NULL
         ORDER BY csj.saved_at DESC
         LIMIT $2 OFFSET $3`,
        [candidate_id, parseInt(limit), offset]
      ),
      pool.query(
        'SELECT COUNT(*) FROM candidate_saved_jobs WHERE candidate_id = $1',
        [candidate_id]
      ),
    ]);

    res.json({
      jobs:  result.rows,
      total: parseInt(countRes.rows[0].count),
      page:  parseInt(page),
      limit: parseInt(limit),
    });
  } catch (err) {
    console.error('getSavedJobs error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/jobs/import/template  ───────────────────────────────────────────
const downloadImportTemplate = (req, res) => {
  try {
    const { buildJobImportTemplate } = require('../utils/jobImportTemplate');
    const buf = buildJobImportTemplate();
    res.setHeader('Content-Type',        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="JobImport_Template.xlsx"');
    res.setHeader('Content-Length',      buf.length);
    res.end(buf);
  } catch (err) {
    console.error('downloadImportTemplate error:', err.message);
    res.status(500).json({ error: 'Could not generate template.' });
  }
};

// ── POST /api/jobs/bulk-import  ───────────────────────────────────────────────
const bulkImportJobs = async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded.' });

  const employer_id = req.user.employer_id;
  if (!employer_id) return res.status(400).json({ error: 'Employer account required.' });

  const XLSX = require('xlsx');
  const fs   = require('fs');

  let rows;
  try {
    const wb    = XLSX.readFile(req.file.path);
    const sheet = wb.Sheets[wb.SheetNames[0]];
    rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
  } catch (e) {
    return res.status(400).json({ error: 'Could not parse file. Ensure it is a valid XLSX or CSV.' });
  } finally {
    // Clean up temp file
    fs.unlink(req.file.path, () => {});
  }

  if (!rows.length) return res.status(400).json({ error: 'File is empty.' });

  // ── Normalise header keys (allow template labels OR raw key names) ──────────
  // Load canonical label→key map from template definition
  const { COLUMN_LABELS } = require('../utils/jobImportTemplate');
  // Merge with raw key fallbacks (users who type key names directly)
  const HEADER_MAP = {
    ...COLUMN_LABELS,
    // raw key aliases
    'job_title':            'job_title',
    'job_description':      'job_description',
    'employment_type':      'employment_type',
    'work_mode':            'work_mode',
    'country_iso2':         'country_iso2',
    'city_name':            'city_name',
    'function_name':        'function_name',
    'dept_name':            'dept_name',
    'industry_name':        'industry_name',
    'min_exp_years':        'min_exp_years',
    'max_exp_years':        'max_exp_years',
    'min_salary_lpa':       'min_salary_lpa',
    'max_salary_lpa':       'max_salary_lpa',
    'salary_currency':      'salary_currency',
    'openings':             'openings',
    'application_deadline': 'application_deadline',
    'skills':               'skills',
    'auto_publish':         'auto_publish',
  };

  function normaliseRow(raw) {
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
      const mapped = HEADER_MAP[k.trim().toLowerCase()];
      if (mapped) out[mapped] = String(v).trim();
    }
    return out;
  }

  // ── Load lookup tables once ────────────────────────────────────────────────
  const [citiesRes, functionsRes, deptsRes, industriesRes] = await Promise.all([
    pool.query(`SELECT city_id, LOWER(city_name) AS city_key, country_iso2 FROM cities_master LIMIT 50000`),
    pool.query(`SELECT function_code, LOWER(function_name) AS fn_key FROM job_functions_master WHERE status='active'`),
    pool.query(`SELECT dept_code, LOWER(dept_name) AS dn_key FROM departments_master WHERE status='active'`),
    pool.query(`SELECT industry_code, LOWER(industry_name) AS in_key FROM industries_master WHERE status='active'`),
  ]);

  const cityMap     = {};
  citiesRes.rows.forEach(r => { cityMap[`${r.city_key}|${(r.country_iso2||'').toLowerCase()}`] = r.city_id; });
  const functionMap = Object.fromEntries(functionsRes.rows.map(r => [r.fn_key, r.function_code]));
  const deptMap     = Object.fromEntries(deptsRes.rows.map(r => [r.dn_key, r.dept_code]));
  const industryMap = Object.fromEntries(industriesRes.rows.map(r => [r.in_key, r.industry_code]));

  // Valid enum sets
  const VALID_EMP_TYPE  = new Set(['FULL_TIME','PART_TIME','CONTRACT','INTERNSHIP','FREELANCE','TEMPORARY']);
  const VALID_WORK_MODE = new Set(['ON_SITE','REMOTE','HYBRID']);
  const VALID_CURRENCY  = new Set(['INR','USD','EUR','GBP','AED','SGD','CAD','AUD']);

  // ── Process rows ────────────────────────────────────────────────────────────
  const results   = [];
  let   created   = 0;
  let   published = 0;
  let   skipped   = 0;

  for (let i = 0; i < rows.length; i++) {
    const rowNum = i + 2;  // 1-indexed + header
    const raw    = normaliseRow(rows[i]);
    const errors = [];

    // Required
    const job_title = (raw.job_title || '').trim();
    if (!job_title) { skipped++; results.push({ row: rowNum, status: 'SKIPPED', reason: 'Missing Job Title' }); continue; }

    // Lookup city
    const cityKey = `${(raw.city_name||'').toLowerCase()}|${(raw.country_iso2||'').toLowerCase()}`;
    const city_id = cityMap[cityKey] || null;
    if (raw.city_name && !city_id) errors.push(`city "${raw.city_name}" not found — stored as NULL`);

    // Lookup function / dept / industry
    const function_code  = functionMap[(raw.function_name||'').toLowerCase()] || null;
    const dept_code      = deptMap[(raw.dept_name||'').toLowerCase()] || null;
    const industry_code  = industryMap[(raw.industry_name||'').toLowerCase()] || null;

    // Normalise enums
    const emp_type  = raw.employment_type ? raw.employment_type.toUpperCase() : null;
    const work_mode = raw.work_mode ? raw.work_mode.toUpperCase().replace(/[- ]/g, '_') : null;
    const currency  = raw.salary_currency ? raw.salary_currency.toUpperCase() : 'INR';

    if (emp_type  && !VALID_EMP_TYPE.has(emp_type))   errors.push(`Unknown employment_type "${emp_type}" — stored as NULL`);
    if (work_mode && !VALID_WORK_MODE.has(work_mode)) errors.push(`Unknown work_mode "${work_mode}" — stored as NULL`);
    if (currency  && !VALID_CURRENCY.has(currency))   errors.push(`Unknown currency "${currency}" — defaulting to INR`);

    const autoPublish = (raw.auto_publish || '').toUpperCase() === 'YES';

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // Check plan limit
      const limitRes = await client.query(
        `SELECT sp.job_limit, es.jobs_used FROM employer_subscriptions es
         JOIN subscription_plans sp ON sp.plan_id = es.plan_id
         WHERE es.employer_id = $1 AND es.status = 'ACTIVE' LIMIT 1`,
        [employer_id]
      );
      if (limitRes.rows.length > 0) {
        const { job_limit, jobs_used } = limitRes.rows[0];
        if (parseInt(jobs_used) >= parseInt(job_limit)) {
          await client.query('ROLLBACK');
          client.release();
          // Stop processing further rows
          results.push({ row: rowNum, status: 'SKIPPED', reason: 'Job posting limit reached. Upgrade your plan.' });
          skipped++;
          break;
        }
      }

      const slug = `${job_title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${employer_id}-${Date.now()}-${i}`;

      const insertRes = await client.query(
        `INSERT INTO jobs (
           employer_id, posted_by, job_title, job_slug, job_description,
           function_code, dept_code, industry_code, employment_type, work_mode,
           city_id, country_iso2, min_exp_years, max_exp_years,
           min_salary_lpa, max_salary_lpa, salary_currency,
           openings, application_deadline,
           status, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,NOW(),NOW())
         RETURNING job_id`,
        [
          employer_id, req.user.id, job_title, slug,
          raw.job_description || null,
          function_code, dept_code,
          industry_code,
          (emp_type  && VALID_EMP_TYPE.has(emp_type))  ? emp_type  : null,
          (work_mode && VALID_WORK_MODE.has(work_mode)) ? work_mode : null,
          city_id,
          (raw.country_iso2 || null),
          parseFloat(raw.min_exp_years) || 0,
          parseFloat(raw.max_exp_years) || null,
          parseFloat(raw.min_salary_lpa) || null,
          parseFloat(raw.max_salary_lpa) || null,
          VALID_CURRENCY.has(currency) ? currency : 'INR',
          parseInt(raw.openings) || 1,
          raw.application_deadline || null,
          autoPublish ? 'ACTIVE' : 'DRAFT',
        ]
      );
      const job_id = insertRes.rows[0].job_id;

      // Insert skills
      if (raw.skills) {
        const skillNames = raw.skills.split(',').map(s => s.trim()).filter(Boolean);
        if (skillNames.length > 0) {
          const skillRes = await client.query(
            `SELECT skill_id, skill_name FROM skills_master
             WHERE LOWER(skill_name) = ANY($1::text[])`,
            [skillNames.map(s => s.toLowerCase())]
          );
          for (const sk of skillRes.rows) {
            await client.query(
              `INSERT INTO job_skills (job_id, skill_id, is_mandatory)
               VALUES ($1,$2,true) ON CONFLICT (job_id, skill_id) DO NOTHING`,
              [job_id, sk.skill_id]
            );
          }
        }
      }

      // If auto_publish: set published_at
      if (autoPublish) {
        await client.query(`UPDATE jobs SET published_at = NOW() WHERE job_id = $1`, [job_id]);
        published++;
      }

      // Increment jobs_used counter
      await client.query(
        `UPDATE employer_subscriptions SET jobs_used = jobs_used + 1
         WHERE employer_id = $1 AND status = 'ACTIVE'`,
        [employer_id]
      );

      await client.query('COMMIT');
      created++;
      results.push({
        row:    rowNum,
        status: autoPublish ? 'PUBLISHED' : 'DRAFT',
        job_id,
        job_title,
        warnings: errors.length ? errors : undefined,
      });
    } catch (err) {
      await client.query('ROLLBACK');
      skipped++;
      results.push({ row: rowNum, status: 'ERROR', job_title, reason: err.message });
    } finally {
      client.release();
    }
  }

  res.json({
    summary: {
      total:     rows.length,
      created,
      published,
      skipped,
    },
    results,
  });
};

module.exports = { createJob, updateJob, publishJob, closeJob, getJob, searchJobs, getSuggestions,
                   getMyJobs, saveJob, unsaveJob, getSavedJobs,
                   downloadImportTemplate, bulkImportJobs };
