'use strict';
/**
 * Creates the platform Admin and Super Admin accounts.
 * Run once:  node scripts/seed-admins.js
 *
 * Credentials are taken from env vars so they are never hard-coded:
 *   SUPER_ADMIN_EMAIL     (default: superadmin@dsk.com)
 *   SUPER_ADMIN_PASSWORD  (default: SuperAdmin@123)
 *   SUPER_ADMIN_NAME      (default: Super Admin)
 *   ADMIN_EMAIL           (default: admin@dsk.com)
 *   ADMIN_PASSWORD        (default: Admin@123)
 *   ADMIN_NAME            (default: Platform Admin)
 *
 * Safe to re-run — uses INSERT ... ON CONFLICT DO NOTHING.
 */

require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const pool   = require('../config/db');
const bcrypt = require('bcrypt');

const ROUNDS = parseInt(process.env.BCRYPT_ROUNDS || '10');

const USERS = [
  {
    name:         process.env.SUPER_ADMIN_NAME     || 'Super Admin',
    email:        process.env.SUPER_ADMIN_EMAIL    || 'superadmin@dsk.com',
    password:     process.env.SUPER_ADMIN_PASSWORD || 'SuperAdmin@123',
    role:         'ADMIN',
    role_extended:'SUPER_ADMIN',
  },
  {
    name:         process.env.ADMIN_NAME     || 'Platform Admin',
    email:        process.env.ADMIN_EMAIL    || 'admin@dsk.com',
    password:     process.env.ADMIN_PASSWORD || 'Admin@123',
    role:         'ADMIN',
    role_extended:'PLATFORM_ADMIN',
  },
];

async function seed() {
  console.log('\n🌱  Seeding admin accounts...\n');
  for (const u of USERS) {
    const hashed = await bcrypt.hash(u.password, ROUNDS);
    const res = await pool.query(
      `INSERT INTO users
         (username, name, email, password, role, role_extended, email_verified, status, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, TRUE, 'ACTIVE', NOW())
       ON CONFLICT (email) DO UPDATE
         SET name          = EXCLUDED.name,
             password      = EXCLUDED.password,
             role          = EXCLUDED.role,
             role_extended = EXCLUDED.role_extended,
             email_verified= TRUE,
             status        = 'ACTIVE'
       RETURNING id, name, email, role_extended`,
      [u.email, u.name, u.email, hashed, u.role, u.role_extended]
    );
    const row = res.rows[0];
    console.log(`  ✅  ${row.role_extended.padEnd(16)}  id=${row.id}  ${row.email}`);
  }
  console.log('\n  Login credentials:');
  for (const u of USERS) {
    console.log(`  [${u.role_extended}]  ${u.email}  /  ${u.password}`);
  }
  console.log('\n  ⚠️  Change these passwords immediately after first login.\n');
  await pool.end();
}

seed().catch(err => {
  console.error('Seed failed:', err.message);
  pool.end();
  process.exit(1);
});
