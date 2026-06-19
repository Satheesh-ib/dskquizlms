'use strict';
const express = require('express');
const router  = express.Router();
const {
  getPlatformOverview,
  getCommonFailures,
  getQuizDrilldown,
  getEmployerAssessmentStats,
  getJobAssessmentDetail,
} = require('../controllers/assessmentAnalyticsController');
const { verifyToken, requireRole } = require('../middleware/authMiddleware');

const adminOnly    = requireRole(['PLATFORM_ADMIN', 'FINANCE_ADMIN', 'VERIFICATION_OPS']);
const employerOnly = requireRole(['EMPLOYER_ADMIN', 'RECRUITER', 'HIRING_MANAGER']);
const adminOrEmp   = requireRole([
  'PLATFORM_ADMIN', 'FINANCE_ADMIN', 'VERIFICATION_OPS',
  'EMPLOYER_ADMIN', 'RECRUITER', 'HIRING_MANAGER',
]);

// ── Platform-wide (admin only) ─────────────────────────────────────────────
router.get('/platform',  verifyToken, adminOnly, getPlatformOverview);
router.get('/failures',  verifyToken, adminOnly, getCommonFailures);

// ── Quiz drill-down (admin or employer who owns the quiz) ──────────────────
router.get('/quiz/:quiz_id', verifyToken, adminOrEmp, getQuizDrilldown);

// ── Employer-scoped routes ─────────────────────────────────────────────────
// NOTE: /employer/job/:job_id MUST come before /employer to avoid routing conflict
router.get('/employer/job/:job_id', verifyToken, adminOrEmp,   getJobAssessmentDetail);
router.get('/employer',             verifyToken, employerOnly,  getEmployerAssessmentStats);

module.exports = router;
