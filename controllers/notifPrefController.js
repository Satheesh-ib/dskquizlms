'use strict';
const pool = require('../config/db');
const { NOTIF_CATALOG, getPrefsMap, savePrefs } = require('../utils/notifPrefs');

// ── GET /api/notifications/preferences ───────────────────────────────────────
// Returns the full catalog with per-type current settings for the caller.
const getPreferences = async (req, res) => {
  try {
    const prefMap = await getPrefsMap(req.user.id);

    // Determine which catalog entries apply to this user's audience
    const role = req.user.role_extended || '';
    const isEmployer = ['EMPLOYER_ADMIN','RECRUITER','HIRING_MANAGER'].includes(role);
    const isCandidate = role === 'CANDIDATE';
    const isAdmin     = ['PLATFORM_ADMIN','FINANCE_ADMIN','VERIFICATION_OPS'].includes(role);

    const catalog = NOTIF_CATALOG.filter(c =>
      isAdmin ? true :
      isEmployer ? (c.audience === 'EMPLOYER' || c.audience === 'BOTH') :
      isCandidate ? (c.audience === 'CANDIDATE' || c.audience === 'BOTH') :
      true
    );

    const preferences = catalog.map(c => ({
      notif_type    : c.type,
      label         : c.label,
      description   : c.desc,
      email_enabled : prefMap[c.type]?.email ?? true,
      inapp_enabled : prefMap[c.type]?.inapp ?? true,
    }));

    res.json({ preferences });
  } catch (err) {
    console.error('getPreferences error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── PUT /api/notifications/preferences ───────────────────────────────────────
// Body: { preferences: [{ notif_type, email_enabled, inapp_enabled }, …] }
const updatePreferences = async (req, res) => {
  const { preferences } = req.body;
  if (!Array.isArray(preferences) || preferences.length === 0)
    return res.status(400).json({ error: 'preferences array is required.' });

  // Validate types against catalog
  const validTypes = new Set(NOTIF_CATALOG.map(c => c.type));
  const invalid = preferences.filter(p => !validTypes.has(p.notif_type));
  if (invalid.length)
    return res.status(400).json({ error: `Unknown notif_type: ${invalid.map(p => p.notif_type).join(', ')}` });

  try {
    await savePrefs(req.user.id, preferences);
    res.json({ message: 'Preferences saved.' });
  } catch (err) {
    console.error('updatePreferences error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/notifications/preferences/catalog ───────────────────────────────
// Returns the full catalog (for admin inspection / frontend bootstrap)
const getCatalog = async (req, res) => {
  res.json({ catalog: NOTIF_CATALOG });
};

module.exports = { getPreferences, updatePreferences, getCatalog };
