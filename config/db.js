const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({
  host:     process.env.DB_HOST,
  port:     process.env.DB_PORT,
  user:     process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  max:      20,                // max connections in pool (was default 10)
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

// Surface pool-level errors so they don't go silently missing
pool.on('error', (err) => {
  console.error('[DB] Unexpected pool client error:', err.message);
});

// Health-check helper used by admin analytics endpoint
pool.healthCheck = async () => {
  const client = await pool.connect();
  try {
    await client.query('SELECT 1');
    return true;
  } finally {
    client.release();
  }
};

module.exports = pool;