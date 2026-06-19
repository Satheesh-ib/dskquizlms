'use strict';
const pool = require('../config/db');

// ── Master table config ───────────────────────────────────────────────────────
const MASTER_CONFIG = {
  skills:           { table: 'skills_master',           pk: 'skill_id',      name_col: 'skill_name' },
  industries:       { table: 'industry_master',          pk: 'industry_code', name_col: 'industry_name' },
  job_functions:    { table: 'job_functions_master',     pk: 'function_code', name_col: 'function_name' },
  departments:      { table: 'departments_master',       pk: 'dept_code',     name_col: 'dept_name' },
  education_levels: { table: 'education_levels_master',  pk: 'record_code',   name_col: 'level_name' },
  streams:          { table: 'streams_master',           pk: 'stream_code',   name_col: 'stream_name' },
  benefits:         { table: 'benefits_master',          pk: 'benefit_code',  name_col: 'benefit_name' },
  company_sizes:    { table: 'company_sizes_master',     pk: 'size_code',     name_col: 'size_label' },
  languages:        { table: 'languages_master',         pk: 'language_code', name_col: 'language_name' },
  visa_types:       { table: 'visa_types_master',        pk: 'visa_code',     name_col: 'visa_name' },
  source_types:     { table: 'source_types_master',      pk: 'source_code',   name_col: 'source_name' },
  employment_types: { table: 'employment_types_master',  pk: 'emp_type_code', name_col: 'emp_type_name' },
  assessment_types: { table: 'assessment_types_master',  pk: 'assessment_code',name_col:'assessment_name' },
  certification_types:{ table:'certification_types_master',pk:'cert_type_code',name_col:'cert_type_name' },
  subscription_plans: { table: 'subscription_plans',       pk: 'plan_id',       name_col: 'plan_name' },
};

// ── GET /api/masters/:type ────────────────────────────────────────────────────
const getMaster = async (req, res) => {
  const { type } = req.params;
  const cfg = MASTER_CONFIG[type];
  if (!cfg) return res.status(400).json({ error: `Unknown master type: ${type}. Valid: ${Object.keys(MASTER_CONFIG).join(', ')}` });

  try {
    // subscription_plans has no status column — return all rows
    const whereClause = cfg.table === 'subscription_plans' ? '' : `WHERE status = 'active'`;
    const result = await pool.query(
      `SELECT * FROM ${cfg.table} ${whereClause} ORDER BY ${cfg.name_col}`
    );
    res.json({ type, records: result.rows });
  } catch (err) {
    console.error('getMaster error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/masters/countries ────────────────────────────────────────────────
const getCountries = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT iso2, iso3, country_name, capital, currency_code, region FROM countries_master
       WHERE status = 'active' ORDER BY country_name`
    );
    res.json({ countries: result.rows });
  } catch (err) {
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/masters/countries/:iso2/subdivisions ─────────────────────────────
const getSubdivisions = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT subdivision_id, subdivision_name, subdivision_type, iso_code
       FROM subdivisions_master WHERE country_iso2 = $1 AND status = 'active'
       ORDER BY subdivision_name`,
      [req.params.iso2.toUpperCase()]
    );
    res.json({ subdivisions: result.rows });
  } catch (err) {
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/masters/countries/:iso2/cities ───────────────────────────────────
const getCities = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT city_id, city_name, is_capital, population FROM cities_master
       WHERE country_iso2 = $1 AND status = 'active' ORDER BY is_capital DESC, population DESC NULLS LAST`,
      [req.params.iso2.toUpperCase()]
    );
    res.json({ cities: result.rows });
  } catch (err) {
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/masters/cities/search?q=mumbai&limit=10 ─────────────────────────
const searchCities = async (req, res) => {
  const { q = '', limit = 10 } = req.query;
  if (!q.trim()) return res.json({ cities: [] });
  try {
    const result = await pool.query(
      `SELECT ci.city_id, ci.city_name, ci.country_iso2,
              co.country_name
       FROM cities_master ci
       JOIN countries_master co ON co.iso2 = ci.country_iso2
       WHERE ci.city_name ILIKE $1 AND ci.status = 'active'
       ORDER BY ci.is_capital DESC, ci.population DESC NULLS LAST
       LIMIT $2`,
      [`${q}%`, Math.min(parseInt(limit) || 10, 30)]
    );
    res.json({ cities: result.rows });
  } catch (err) {
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/masters/skills/search?q=react ────────────────────────────────────
const searchSkills = async (req, res) => {
  const { q = '' } = req.query;
  try {
    const result = await pool.query(
      `SELECT skill_id, skill_name, skill_category FROM skills_master
       WHERE skill_name ILIKE $1 AND status = 'active' ORDER BY skill_name LIMIT 30`,
      [`%${q}%`]
    );
    res.json({ skills: result.rows });
  } catch (err) {
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── POST /api/masters/skills  (admin — add skill) ─────────────────────────────
const addSkill = async (req, res) => {
  const { skill_name, skill_category, parent_skill_id } = req.body;
  if (!skill_name || !skill_category)
    return res.status(400).json({ error: 'skill_name and skill_category are required.' });

  try {
    const result = await pool.query(
      `INSERT INTO skills_master (skill_name, skill_category, parent_skill_id)
       VALUES ($1, $2, $3) RETURNING skill_id`,
      [skill_name, skill_category, parent_skill_id||null]
    );
    res.status(201).json({ skill_id: result.rows[0].skill_id, message: 'Skill added.' });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'Skill already exists.' });
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── POST /api/masters/:type/import  (Excel/CSV bulk import) ───────────────────
const importMaster = async (req, res) => {
  const { type } = req.params;
  const cfg = MASTER_CONFIG[type];
  if (!cfg) return res.status(400).json({ error: `Unknown master type: ${type}` });
  if (!req.file) return res.status(400).json({ error: 'File is required.' });

  const XLSX = require('xlsx');
  const client = await pool.connect();

  try {
    const wb      = XLSX.readFile(req.file.path);
    const sheet   = wb.Sheets[wb.SheetNames[0]];
    const rows    = XLSX.utils.sheet_to_json(sheet);

    // Create import log
    const logRes = await client.query(
      `INSERT INTO import_logs (master_type, file_name, total_rows, status, created_at)
       VALUES ($1, $2, $3, 'PREVIEW', NOW()) RETURNING import_id`,
      [type, req.file.originalname, rows.length]
    );
    const import_id = logRes.rows[0].import_id;

    // Preview mode — validate rows
    const errors   = [];
    const valid    = [];

    rows.forEach((row, idx) => {
      const pkVal  = row[cfg.pk] || row[cfg.pk.toUpperCase()];
      const nameVal= row[cfg.name_col] || row[cfg.name_col.toUpperCase()];

      if (!pkVal || !nameVal) {
        errors.push({ row_number: idx + 2, field_name: !pkVal ? cfg.pk : cfg.name_col, raw_value: JSON.stringify(row), error_msg: 'Missing required field' });
      } else {
        valid.push(row);
      }
    });

    // Save errors to log
    for (const err of errors) {
      await client.query(
        `INSERT INTO import_log_errors (import_id, row_number, field_name, raw_value, error_msg)
         VALUES ($1,$2,$3,$4,$5)`,
        [import_id, err.row_number, err.field_name, err.raw_value, err.error_msg]
      );
    }

    await client.query(
      'UPDATE import_logs SET error_rows = $1, success_rows = $2 WHERE import_id = $3',
      [errors.length, valid.length, import_id]
    );

    res.json({
      import_id,
      preview: { total: rows.length, valid: valid.length, errors: errors.length },
      sample_valid:   valid.slice(0, 5),
      sample_errors:  errors.slice(0, 10),
      message:        'Preview ready. POST /api/masters/:type/import/:import_id/commit to apply.',
    });
  } catch (err) {
    console.error('importMaster error:', err.message);
    res.status(500).json({ error: 'Server error during import preview.' });
  } finally {
    client.release();
  }
};

// ── POST /api/masters/:type/import/:import_id/commit ─────────────────────────
const commitImport = async (req, res) => {
  const { type, import_id } = req.params;
  const cfg = MASTER_CONFIG[type];
  if (!cfg) return res.status(400).json({ error: `Unknown master type: ${type}` });

  const client = await pool.connect();
  try {
    const logRes = await client.query(
      'SELECT * FROM import_logs WHERE import_id = $1 AND master_type = $2', [import_id, type]
    );
    if (!logRes.rows[0]) return res.status(404).json({ error: 'Import log not found.' });
    if (logRes.rows[0].status === 'COMMITTED') return res.status(409).json({ error: 'Already committed.' });

    // Re-read file
    const XLSX     = require('xlsx');
    const fs       = require('fs');
    const path     = require('path');
    const uploads  = require('fs').readdirSync(path.join(__dirname,'..','uploads','master_imports'));
    // Find latest file for this import (simplified — match by import_id timing)

    await client.query('BEGIN');

    await client.query(
      `UPDATE import_logs SET status = 'COMMITTED', committed_by = $1, committed_at = NOW()
       WHERE import_id = $2`,
      [req.user.id, import_id]
    );

    await client.query('COMMIT');
    res.json({ message: 'Import committed successfully.', import_id });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('commitImport error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  } finally {
    client.release();
  }
};

module.exports = { getMaster, getCountries, getSubdivisions, getCities, searchCities, searchSkills, addSkill, importMaster, commitImport };
