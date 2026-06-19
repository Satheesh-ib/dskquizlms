'use strict';
/**
 * Seed Runner
 * Usage:  node seeds/run_seeds.js
 *
 * Seeds all master data tables in correct dependency order.
 * All inserts use ON CONFLICT DO NOTHING — safe to re-run.
 */

const fs   = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { Pool } = require('pg');
const pool = new Pool({
  host:     process.env.DB_HOST     || 'localhost',
  port:     parseInt(process.env.DB_PORT || '5432'),
  user:     process.env.DB_USER     || 'postgres',
  password: process.env.DB_PASSWORD || 'ca217412',
  database: process.env.DB_NAME     || 'quizzapp',
});

const seedFiles = [
  'employment_types.sql',
  'job_functions.sql',
  'departments.sql',
  'company_sizes.sql',
  'certification_types.sql',
  'benefits.sql',
  'source_types.sql',
  'assessment_types.sql',
  'visa_types.sql',
  'languages.sql',
  'education_levels.sql',
  'streams.sql',
  'skills_seed.sql',
  'rejection_reasons.sql',
  'industries.sql',
];

async function run() {
  const client = await pool.connect();
  try {
    for (const file of seedFiles) {
      const filePath = path.join(__dirname, file);
      if (!fs.existsSync(filePath)) { console.warn(`  ⚠ Skipping ${file} (not found)`); continue; }
      const sql = fs.readFileSync(filePath, 'utf8');
      console.log(`▶ Seeding ${file} ...`);
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('COMMIT');
        console.log(`  ✓ ${file} — OK`);
      } catch (err) {
        await client.query('ROLLBACK');
        console.error(`  ✗ ${file} — FAILED: ${err.message}`);
      }
    }
    console.log('\n✅ All seeds complete.\n');
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch(err => { console.error('Seed runner failed:', err.message); process.exit(1); });
