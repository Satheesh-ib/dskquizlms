'use strict';
const express = require('express');
const router  = express.Router();
const {
  getPlatformStats, getSubscriptionOverview, getRecentActivity,
  exportPlatform, exportSubscriptions, exportEmployers,
  exportJobs, exportApplications, exportCandidates,
} = require('../controllers/analyticsController');
const { verifyToken, isPlatformAdmin, isFinanceAdmin, isVerificationOps } = require('../middleware/authMiddleware');

// ── JSON data endpoints ───────────────────────────────────────────────────────
router.get('/platform',       verifyToken, isVerificationOps, getPlatformStats);
router.get('/subscriptions',  verifyToken, isFinanceAdmin,    getSubscriptionOverview);
router.get('/activity',       verifyToken, isVerificationOps, getRecentActivity);

// ── CSV export endpoints ──────────────────────────────────────────────────────
// NOTE: export routes must come BEFORE any wildcard / parameterised routes
router.get('/export/platform',      verifyToken, isVerificationOps, exportPlatform);
router.get('/export/subscriptions', verifyToken, isFinanceAdmin,    exportSubscriptions);
router.get('/export/employers',     verifyToken, isVerificationOps, exportEmployers);
router.get('/export/jobs',          verifyToken, isVerificationOps, exportJobs);
router.get('/export/applications',  verifyToken, isVerificationOps, exportApplications);
router.get('/export/candidates',    verifyToken, isVerificationOps, exportCandidates);

module.exports = router;
