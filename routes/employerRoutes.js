'use strict';
const express = require('express');
const router  = express.Router();
const {
  getMyEmployer, updateMyEmployer, uploadLogo,
  uploadVerificationDoc, inviteTeamMember, removeTeamMember,
  listEmployers, verifyEmployer,
} = require('../controllers/employerController');
const { getEmployerAnalytics } = require('../controllers/employerAnalyticsController');
const { verifyToken, isRecruiter, requireRole, isVerificationOps } = require('../middleware/authMiddleware');
const { logoUpload, employerDocUpload, handleMulterError } = require('../middleware/uploadMiddleware');

// ── Own employer ──────────────────────────────────────────────────────────────
router.get('/me',             verifyToken, isRecruiter, getMyEmployer);
router.get('/me/analytics',   verifyToken, isRecruiter, getEmployerAnalytics);
router.put('/me',             verifyToken, requireRole(['EMPLOYER_ADMIN']), updateMyEmployer);

router.post('/me/logo',
  verifyToken, requireRole(['EMPLOYER_ADMIN']),
  logoUpload.single('logo'), handleMulterError,
  uploadLogo
);

router.post('/me/docs',
  verifyToken, requireRole(['EMPLOYER_ADMIN']),
  employerDocUpload.single('document'), handleMulterError,
  uploadVerificationDoc
);

router.post('/me/team',       verifyToken, requireRole(['EMPLOYER_ADMIN']), inviteTeamMember);
router.delete('/me/team/:user_id', verifyToken, requireRole(['EMPLOYER_ADMIN']), removeTeamMember);

// ── Platform Admin ────────────────────────────────────────────────────────────
router.get('/',               verifyToken, isVerificationOps, listEmployers);
router.patch('/:employer_id/verify', verifyToken, isVerificationOps, verifyEmployer);

module.exports = router;
