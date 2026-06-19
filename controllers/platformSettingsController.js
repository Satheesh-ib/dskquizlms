'use strict';
const pool   = require('../config/db');
const cfg    = require('../utils/platformConfig');

// ══ PLATFORM SETTINGS ════════════════════════════════════════════════════════

// GET /api/admin/settings
const getSettings = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT key, value, value_type, label, description, category,
              updated_at, u.name AS updated_by_name
       FROM platform_settings ps
       LEFT JOIN users u ON u.id = ps.updated_by
       ORDER BY category, key`
    );
    res.json({ settings: result.rows });
  } catch (err) {
    console.error('getSettings error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// PUT /api/admin/settings
// Body: { settings: [{ key, value }, …] }
const updateSettings = async (req, res) => {
  const { settings } = req.body;
  if (!Array.isArray(settings) || !settings.length)
    return res.status(400).json({ error: 'settings array is required.' });

  try {
    // Validate keys exist in the table
    const keyRes = await pool.query('SELECT key, value_type FROM platform_settings');
    const validKeys = Object.fromEntries(keyRes.rows.map(r => [r.key, r.value_type]));

    const invalid = settings.filter(s => !validKeys[s.key]);
    if (invalid.length)
      return res.status(400).json({ error: `Unknown key(s): ${invalid.map(s => s.key).join(', ')}` });

    // Type-validate and upsert each setting
    for (const s of settings) {
      const vType = validKeys[s.key];
      let val = String(s.value).trim();

      if (vType === 'integer' && isNaN(parseInt(val)))
        return res.status(400).json({ error: `"${s.key}" must be an integer.` });
      if (vType === 'decimal' && isNaN(parseFloat(val)))
        return res.status(400).json({ error: `"${s.key}" must be a number.` });
      if (vType === 'boolean' && !['true','false','1','0'].includes(val.toLowerCase()))
        return res.status(400).json({ error: `"${s.key}" must be true or false.` });

      await pool.query(
        `UPDATE platform_settings
         SET value = $1, updated_at = NOW(), updated_by = $2
         WHERE key = $3`,
        [val, req.user.id, s.key]
      );
    }

    cfg.invalidateCache();
    res.json({ message: `${settings.length} setting(s) saved.` });
  } catch (err) {
    console.error('updateSettings error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ══ FEATURE FLAGS ═════════════════════════════════════════════════════════════

// GET /api/admin/feature-flags
const getFeatureFlags = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT flag_key, is_enabled, label, description, category,
              updated_at, u.name AS updated_by_name
       FROM feature_flags ff
       LEFT JOIN users u ON u.id = ff.updated_by
       ORDER BY category, flag_key`
    );
    res.json({ flags: result.rows });
  } catch (err) {
    console.error('getFeatureFlags error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// PUT /api/admin/feature-flags
// Body: { flags: [{ flag_key, is_enabled }, …] }
const updateFeatureFlags = async (req, res) => {
  const { flags } = req.body;
  if (!Array.isArray(flags) || !flags.length)
    return res.status(400).json({ error: 'flags array is required.' });

  try {
    const keyRes = await pool.query('SELECT flag_key FROM feature_flags');
    const validKeys = new Set(keyRes.rows.map(r => r.flag_key));

    const invalid = flags.filter(f => !validKeys.has(f.flag_key));
    if (invalid.length)
      return res.status(400).json({ error: `Unknown flag(s): ${invalid.map(f => f.flag_key).join(', ')}` });

    for (const f of flags) {
      await pool.query(
        `UPDATE feature_flags
         SET is_enabled = $1, updated_at = NOW(), updated_by = $2
         WHERE flag_key = $3`,
        [Boolean(f.is_enabled), req.user.id, f.flag_key]
      );
    }

    cfg.invalidateCache();
    res.json({ message: `${flags.length} flag(s) updated.` });
  } catch (err) {
    console.error('updateFeatureFlags error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ══ SUBSCRIPTION PLANS ════════════════════════════════════════════════════════

// GET /api/admin/plans
const getPlans = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT plan_id, plan_code, plan_name, price_monthly, price_annual,
              job_limit, seat_limit, search_limit, contact_credits,
              featured_jobs, resume_access, analytics_access, is_active
       FROM subscription_plans
       ORDER BY price_monthly`
    );
    res.json({ plans: result.rows });
  } catch (err) {
    console.error('getPlans error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// PATCH /api/admin/plans/:plan_id
// Body: any subset of plan fields
const updatePlan = async (req, res) => {
  const { plan_id } = req.params;
  const {
    plan_name, price_monthly, price_annual,
    job_limit, seat_limit, search_limit,
    contact_credits, featured_jobs,
    resume_access, analytics_access, is_active,
  } = req.body;

  try {
    // Fetch existing plan for audit diff
    const existing = await pool.query('SELECT * FROM subscription_plans WHERE plan_id = $1', [plan_id]);
    if (!existing.rows[0]) return res.status(404).json({ error: 'Plan not found.' });
    const old = existing.rows[0];

    const setClauses = [];
    const params     = [];
    const trackable  = { plan_name, price_monthly, price_annual, job_limit, seat_limit,
                         search_limit, contact_credits, featured_jobs,
                         resume_access, analytics_access, is_active };

    // Log only changed fields
    const auditRows = [];
    for (const [field, newVal] of Object.entries(trackable)) {
      if (newVal === undefined) continue;
      params.push(newVal);
      setClauses.push(`${field} = $${params.length}`);
      if (String(old[field]) !== String(newVal)) {
        auditRows.push({ field, oldVal: String(old[field]), newVal: String(newVal) });
      }
    }
    if (!setClauses.length) return res.status(400).json({ error: 'No fields to update.' });

    params.push(plan_id);
    await pool.query(
      `UPDATE subscription_plans SET ${setClauses.join(', ')} WHERE plan_id = $${params.length}`,
      params
    );

    // Write audit log
    for (const { field, oldVal, newVal } of auditRows) {
      await pool.query(
        `INSERT INTO plan_change_log (plan_id, changed_by, field_name, old_value, new_value)
         VALUES ($1, $2, $3, $4, $5)`,
        [plan_id, req.user.id, field, oldVal, newVal]
      );
    }

    cfg.invalidateCache();
    res.json({ message: 'Plan updated.', changed_fields: auditRows.length });
  } catch (err) {
    console.error('updatePlan error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// GET /api/admin/plans/:plan_id/log
const getPlanLog = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT pcl.*, u.name AS changed_by_name
       FROM plan_change_log pcl
       LEFT JOIN users u ON u.id = pcl.changed_by
       WHERE pcl.plan_id = $1
       ORDER BY pcl.changed_at DESC
       LIMIT 50`,
      [req.params.plan_id]
    );
    res.json({ log: result.rows });
  } catch (err) {
    console.error('getPlanLog error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

module.exports = {
  getSettings, updateSettings,
  getFeatureFlags, updateFeatureFlags,
  getPlans, updatePlan, getPlanLog,
};
