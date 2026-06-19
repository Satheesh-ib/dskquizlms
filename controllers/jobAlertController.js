'use strict';
const pool = require('../config/db');

// ── Helper: build SQL WHERE clauses from alert criteria ───────────────────────
function buildAlertClauses(alert) {
  const params  = [];
  const clauses = [
    `j.status = 'ACTIVE'`,
    `j.deleted_at IS NULL`,
    `(j.expiry_date IS NULL OR j.expiry_date >= CURRENT_DATE)`,
  ];

  if (alert.keywords) {
    params.push(alert.keywords);
    clauses.push(`j.search_vector @@ plainto_tsquery('english', $${params.length})`);
  }

  const locationIds = Array.isArray(alert.location_ids)
    ? alert.location_ids
    : JSON.parse(alert.location_ids || '[]');
  if (locationIds.length > 0) {
    params.push(locationIds);
    clauses.push(`j.city_id = ANY($${params.length}::bigint[])`);
  }

  const functionCodes = Array.isArray(alert.function_codes)
    ? alert.function_codes
    : JSON.parse(alert.function_codes || '[]');
  if (functionCodes.length > 0) {
    params.push(functionCodes);
    clauses.push(`j.function_code = ANY($${params.length}::text[])`);
  }

  const industryCodes = Array.isArray(alert.industry_codes)
    ? alert.industry_codes
    : JSON.parse(alert.industry_codes || '[]');
  if (industryCodes.length > 0) {
    params.push(industryCodes);
    clauses.push(`j.industry_code = ANY($${params.length}::text[])`);
  }

  const employmentTypes = Array.isArray(alert.employment_types)
    ? alert.employment_types
    : JSON.parse(alert.employment_types || '[]');
  if (employmentTypes.length > 0) {
    params.push(employmentTypes);
    clauses.push(`j.employment_type = ANY($${params.length}::text[])`);
  }

  const workModes = Array.isArray(alert.work_modes)
    ? alert.work_modes
    : JSON.parse(alert.work_modes || '[]');
  if (workModes.length > 0) {
    params.push(workModes);
    clauses.push(`j.work_mode = ANY($${params.length}::text[])`);
  }

  if (alert.min_salary_lpa) {
    params.push(parseFloat(alert.min_salary_lpa));
    clauses.push(`(j.min_salary_lpa IS NULL OR j.min_salary_lpa >= $${params.length})`);
  }

  return { clauses, params };
}

// Helper: resolve candidate_id from user_id
async function resolveCandidateId(userId) {
  const r = await pool.query('SELECT candidate_id FROM candidates WHERE user_id = $1', [userId]);
  return r.rows[0]?.candidate_id ?? null;
}

// ── GET /api/job-alerts ───────────────────────────────────────────────────────
const listAlerts = async (req, res) => {
  try {
    const candidateId = await resolveCandidateId(req.user.id);
    if (!candidateId) return res.json({ alerts: [] });

    const result = await pool.query(
      `SELECT * FROM candidate_job_alerts
       WHERE candidate_id = $1
       ORDER BY created_at DESC`,
      [candidateId]
    );

    // Annotate each alert with current matching job count
    const alerts = await Promise.all(result.rows.map(async alert => {
      try {
        const { clauses, params } = buildAlertClauses(alert);
        const countRes = await pool.query(
          `SELECT COUNT(*) FROM jobs j WHERE ${clauses.join(' AND ')}`,
          params
        );
        return { ...alert, matching_count: parseInt(countRes.rows[0].count) };
      } catch {
        return { ...alert, matching_count: 0 };
      }
    }));

    res.json({ alerts });
  } catch (err) {
    console.error('listAlerts error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── POST /api/job-alerts ──────────────────────────────────────────────────────
const createAlert = async (req, res) => {
  const {
    alert_name, keywords, location_ids, function_codes,
    industry_codes, employment_types, work_modes, min_salary_lpa, frequency,
  } = req.body;

  try {
    const candidateId = await resolveCandidateId(req.user.id);
    if (!candidateId) return res.status(404).json({ error: 'Candidate profile not found.' });

    // Cap at 10 alerts per candidate
    const countRes = await pool.query(
      'SELECT COUNT(*) FROM candidate_job_alerts WHERE candidate_id = $1', [candidateId]
    );
    if (parseInt(countRes.rows[0].count) >= 10)
      return res.status(400).json({ error: 'Maximum of 10 job alerts allowed. Please delete an existing one.' });

    const result = await pool.query(
      `INSERT INTO candidate_job_alerts
         (candidate_id, alert_name, keywords, location_ids, function_codes,
          industry_codes, employment_types, work_modes, min_salary_lpa, frequency)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       RETURNING *`,
      [
        candidateId,
        alert_name  || 'My Job Alert',
        keywords    || null,
        JSON.stringify(location_ids    || []),
        JSON.stringify(function_codes  || []),
        JSON.stringify(industry_codes  || []),
        JSON.stringify(employment_types || []),
        JSON.stringify(work_modes      || []),
        min_salary_lpa || null,
        frequency   || 'DAILY',
      ]
    );
    res.status(201).json({ alert: result.rows[0], message: 'Job alert created.' });
  } catch (err) {
    console.error('createAlert error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── PATCH /api/job-alerts/:alert_id ──────────────────────────────────────────
const updateAlert = async (req, res) => {
  const { alert_id } = req.params;
  const {
    alert_name, keywords, location_ids, function_codes,
    industry_codes, employment_types, work_modes, min_salary_lpa, frequency,
  } = req.body;

  try {
    const candidateId = await resolveCandidateId(req.user.id);
    if (!candidateId) return res.status(404).json({ error: 'Candidate profile not found.' });

    const result = await pool.query(
      `UPDATE candidate_job_alerts
       SET alert_name       = COALESCE($1, alert_name),
           keywords         = $2,
           location_ids     = $3,
           function_codes   = $4,
           industry_codes   = $5,
           employment_types = $6,
           work_modes       = $7,
           min_salary_lpa   = $8,
           frequency        = COALESCE($9, frequency)
       WHERE alert_id = $10 AND candidate_id = $11
       RETURNING *`,
      [
        alert_name  || null,
        keywords    || null,
        JSON.stringify(location_ids    || []),
        JSON.stringify(function_codes  || []),
        JSON.stringify(industry_codes  || []),
        JSON.stringify(employment_types || []),
        JSON.stringify(work_modes      || []),
        min_salary_lpa || null,
        frequency   || null,
        alert_id,
        candidateId,
      ]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Alert not found.' });
    res.json({ alert: result.rows[0], message: 'Alert updated.' });
  } catch (err) {
    console.error('updateAlert error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── PATCH /api/job-alerts/:alert_id/toggle ───────────────────────────────────
const toggleAlert = async (req, res) => {
  const { alert_id } = req.params;
  try {
    const candidateId = await resolveCandidateId(req.user.id);
    if (!candidateId) return res.status(404).json({ error: 'Candidate profile not found.' });

    const result = await pool.query(
      `UPDATE candidate_job_alerts
       SET is_active = NOT is_active
       WHERE alert_id = $1 AND candidate_id = $2
       RETURNING alert_id, is_active`,
      [alert_id, candidateId]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Alert not found.' });
    res.json(result.rows[0]);
  } catch (err) {
    console.error('toggleAlert error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── DELETE /api/job-alerts/:alert_id ─────────────────────────────────────────
const deleteAlert = async (req, res) => {
  const { alert_id } = req.params;
  try {
    const candidateId = await resolveCandidateId(req.user.id);
    if (!candidateId) return res.status(404).json({ error: 'Candidate profile not found.' });

    const result = await pool.query(
      'DELETE FROM candidate_job_alerts WHERE alert_id = $1 AND candidate_id = $2 RETURNING alert_id',
      [alert_id, candidateId]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Alert not found.' });
    res.json({ message: 'Alert deleted.' });
  } catch (err) {
    console.error('deleteAlert error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── POST /api/job-alerts/preview ─────────────────────────────────────────────
// Preview matching jobs for given criteria (before/after saving)
const previewAlert = async (req, res) => {
  try {
    const { clauses, params } = buildAlertClauses(req.body);
    params.push(15);

    const result = await pool.query(
      `SELECT j.job_id, j.job_title, j.work_mode, j.employment_type,
              j.min_salary_lpa, j.max_salary_lpa, j.is_salary_disclosed,
              j.min_exp_years, j.published_at, j.openings,
              e.company_name, ci.city_name, co.country_name
       FROM jobs j
       JOIN employers e ON e.employer_id = j.employer_id
       LEFT JOIN cities_master ci ON ci.city_id = j.city_id
       LEFT JOIN countries_master co ON co.iso2 = j.country_iso2
       WHERE ${clauses.join(' AND ')}
       ORDER BY j.is_featured DESC, j.published_at DESC
       LIMIT $${params.length}`,
      params
    );
    res.json({ jobs: result.rows, total: result.rows.length });
  } catch (err) {
    console.error('previewAlert error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/job-alerts/:alert_id/matches ────────────────────────────────────
// Returns current matching live jobs for a saved alert
const getAlertMatches = async (req, res) => {
  const { alert_id } = req.params;
  try {
    const candidateId = await resolveCandidateId(req.user.id);
    if (!candidateId) return res.status(404).json({ error: 'Candidate profile not found.' });

    const alertRes = await pool.query(
      'SELECT * FROM candidate_job_alerts WHERE alert_id = $1 AND candidate_id = $2',
      [alert_id, candidateId]
    );
    if (!alertRes.rows.length) return res.status(404).json({ error: 'Alert not found.' });
    const alert = alertRes.rows[0];

    const { clauses, params } = buildAlertClauses(alert);
    const cidIdx = params.length + 1;
    params.push(candidateId, 30);

    const result = await pool.query(
      `SELECT j.job_id, j.job_title, j.work_mode, j.employment_type,
              j.min_salary_lpa, j.max_salary_lpa, j.is_salary_disclosed,
              j.min_exp_years, j.published_at, j.expiry_date, j.openings,
              e.company_name, ci.city_name, co.country_name,
              EXISTS (
                SELECT 1 FROM candidate_saved_jobs csj
                WHERE csj.job_id = j.job_id AND csj.candidate_id = $${cidIdx}
              ) AS is_saved,
              EXISTS (
                SELECT 1 FROM applications a
                WHERE a.job_id = j.job_id AND a.candidate_id = $${cidIdx}
                AND a.deleted_at IS NULL
              ) AS already_applied
       FROM jobs j
       JOIN employers e ON e.employer_id = j.employer_id
       LEFT JOIN cities_master ci ON ci.city_id = j.city_id
       LEFT JOIN countries_master co ON co.iso2 = j.country_iso2
       WHERE ${clauses.join(' AND ')}
       ORDER BY j.is_featured DESC, j.published_at DESC
       LIMIT $${params.length}`,
      params
    );

    // Stamp last_sent_at so we know when the candidate last checked
    await pool.query(
      'UPDATE candidate_job_alerts SET last_sent_at = NOW() WHERE alert_id = $1',
      [alert_id]
    );

    res.json({
      jobs:       result.rows,
      total:      result.rows.length,
      alert_name: alert.alert_name,
    });
  } catch (err) {
    console.error('getAlertMatches error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

module.exports = {
  listAlerts, createAlert, updateAlert, deleteAlert,
  toggleAlert, previewAlert, getAlertMatches,
};
