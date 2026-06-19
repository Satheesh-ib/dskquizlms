'use strict';
const express = require('express');
const router  = express.Router();
const {
  getSettings, updateSettings,
  getFeatureFlags, updateFeatureFlags,
  getPlans, updatePlan, getPlanLog,
} = require('../controllers/platformSettingsController');
const { verifyToken, requireRole } = require('../middleware/authMiddleware');

const adminOnly = requireRole(['PLATFORM_ADMIN']);

router.get( '/settings',                 verifyToken, adminOnly, getSettings);
router.put( '/settings',                 verifyToken, adminOnly, updateSettings);

router.get( '/feature-flags',            verifyToken, adminOnly, getFeatureFlags);
router.put( '/feature-flags',            verifyToken, adminOnly, updateFeatureFlags);

router.get( '/plans',                    verifyToken, adminOnly, getPlans);
router.patch('/plans/:plan_id',          verifyToken, adminOnly, updatePlan);
router.get( '/plans/:plan_id/log',       verifyToken, adminOnly, getPlanLog);

module.exports = router;
