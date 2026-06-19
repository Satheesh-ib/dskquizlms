'use strict';
/**
 * Platform Config — runtime settings reader
 * ──────────────────────────────────────────────────────────────────────────────
 * Reads from `platform_settings` and `feature_flags` tables.
 * Falls back to process.env when a key is not yet in the DB.
 * Short TTL cache (60 s) prevents a DB hit on every request.
 *
 * Usage:
 *   const cfg = require('./platformConfig');
 *   const days = await cfg.getInt('offer_expiry_days', 7);
 *   const on   = await cfg.isEnabled('oauth_google', true);
 */

const pool = require('../config/db');

// ── In-memory cache ───────────────────────────────────────────────────────────
let _settingsCache  = null;   // { key: value_string }
let _flagsCache     = null;   // { key: boolean }
let _settingsCachedAt = 0;
let _flagsCachedAt    = 0;
const TTL_MS = 60_000;        // 60 seconds

async function _loadSettings() {
  if (_settingsCache && Date.now() - _settingsCachedAt < TTL_MS) return _settingsCache;
  try {
    const res = await pool.query('SELECT key, value FROM platform_settings');
    _settingsCache   = Object.fromEntries(res.rows.map(r => [r.key, r.value]));
    _settingsCachedAt = Date.now();
  } catch (_) {
    _settingsCache = _settingsCache || {};  // keep stale cache on DB error
  }
  return _settingsCache;
}

async function _loadFlags() {
  if (_flagsCache && Date.now() - _flagsCachedAt < TTL_MS) return _flagsCache;
  try {
    const res = await pool.query('SELECT flag_key, is_enabled FROM feature_flags');
    _flagsCache   = Object.fromEntries(res.rows.map(r => [r.flag_key, r.is_enabled]));
    _flagsCachedAt = Date.now();
  } catch (_) {
    _flagsCache = _flagsCache || {};
  }
  return _flagsCache;
}

// ── Public API ────────────────────────────────────────────────────────────────

/** Get a raw string setting (falls back to envFallback, then defaultValue). */
async function get(key, defaultValue = null) {
  const settings = await _loadSettings();
  if (key in settings) return settings[key];
  // Env fallback mapping
  const envMap = {
    job_expiry_days:        process.env.DEFAULT_JOB_EXPIRY_DAYS,
    offer_expiry_days:      process.env.DEFAULT_OFFER_EXPIRY_DAYS,
    quiz_deadline_hours:    process.env.DEFAULT_QUIZ_DEADLINE_HOURS,
    free_plan_job_limit:    process.env.FREE_PLAN_JOB_LIMIT,
    free_plan_seat_limit:   process.env.FREE_PLAN_SEAT_LIMIT,
    free_plan_search_limit: process.env.FREE_PLAN_SEARCH_LIMIT,
    max_resume_size_mb:     process.env.MAX_RESUME_SIZE_MB,
    max_logo_size_mb:       process.env.MAX_LOGO_SIZE_MB,
    max_doc_size_mb:        process.env.MAX_DOC_SIZE_MB,
    support_email:          process.env.ADMIN_EMAIL,
    platform_name:          process.env.PLATFORM_NAME,
  };
  return envMap[key] ?? defaultValue;
}

/** Get an integer setting. */
async function getInt(key, defaultValue = 0) {
  const v = await get(key, String(defaultValue));
  return parseInt(v) || defaultValue;
}

/** Get a decimal setting. */
async function getFloat(key, defaultValue = 0) {
  const v = await get(key, String(defaultValue));
  return parseFloat(v) || defaultValue;
}

/** Check a feature flag (returns boolean; defaults to envDefault if not in DB). */
async function isEnabled(flagKey, envDefault = true) {
  const flags = await _loadFlags();
  if (flagKey in flags) return Boolean(flags[flagKey]);
  return envDefault;
}

/** Invalidate both caches (called after admin saves settings). */
function invalidateCache() {
  _settingsCache  = null;
  _flagsCache     = null;
  _settingsCachedAt = 0;
  _flagsCachedAt    = 0;
}

module.exports = { get, getInt, getFloat, isEnabled, invalidateCache };
