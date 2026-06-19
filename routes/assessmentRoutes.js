'use strict';
const express = require('express');
const router  = express.Router();
const { getApplicationAssessments } = require('../controllers/assessmentController');
const { verifyToken, requireRole } = require('../middleware/authMiddleware');

// Employer roles + admins can view assessments on an application
router.get(
  '/application/:application_id',
  verifyToken,
  requireRole(['EMPLOYER_ADMIN','RECRUITER','HIRING_MANAGER','INTERVIEWER','PLATFORM_ADMIN','ADMIN']),
  getApplicationAssessments
);

module.exports = router;
