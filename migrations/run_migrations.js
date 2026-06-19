'use strict';
/**
 * Migration Runner
 * Usage:  node migrations/run_migrations.js
 *
 * Auto-discovers all NNN_*.sql files in this directory and runs them in
 * ascending numeric order.  Safe to re-run — every migration uses
 * IF NOT EXISTS / ON CONFLICT DO NOTHING / ADD COLUMN IF NOT EXISTS.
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

// ── Auto-discover migration files (sorted by leading number) ─────────────────
const migrationDir = __dirname;
const migrationFiles = fs
  .readdirSync(migrationDir)
  .filter(f => /^\d+.*\.sql$/.test(f))
  .sort((a, b) => {
    const numA = parseInt(a.match(/^(\d+)/)[1], 10);
    const numB = parseInt(b.match(/^(\d+)/)[1], 10);
    return numA - numB;
  });

async function run() {
  const client = await pool.connect();
  let passed = 0, failed = 0, skipped = 0;

  try {
    console.log(`\n🗄  Running ${migrationFiles.length} migration(s)...\n`);

    for (const file of migrationFiles) {
      const filePath = path.join(migrationDir, file);
      const sql      = fs.readFileSync(filePath, 'utf8').trim();
      if (!sql) { console.log(`  ⊘ ${file} — empty, skipped`); skipped++; continue; }

      console.log(`▶ ${file}`);
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('COMMIT');
        console.log(`  ✓ OK\n`);
        passed++;
      } catch (err) {
        await client.query('ROLLBACK');
        console.error(`  ✗ FAILED: ${err.message}\n`);
        failed++;
        // Continue to next migration — don't abort the whole run
      }
    }

    console.log('─'.repeat(54));
    console.log(`✅  Done — ${passed} passed, ${failed} failed, ${skipped} skipped`);
    console.log('─'.repeat(54) + '\n');
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch(err => {
  console.error('Migration runner error:', err.message);
  process.exit(1);
});
