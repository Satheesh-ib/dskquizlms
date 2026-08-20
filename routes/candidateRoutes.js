'use strict';
const express = require('express');
const router  = express.Router();
const {
  getMyProfile, updateMyProfile,
  addSkill, removeSkill,
  addEducation, updateEducation, deleteEducation,
  addExperience, updateExperience, deleteExperience,
  uploadResume, getParseResult, deleteResume,
  searchCandidates, inviteToApply,
  listCertifications, addCertification, updateCertification, deleteCertification,
  getPreferences, upsertPreferences,
  linkedinImport,
} = require('../controllers/candidateController');
const { verifyToken, isCandidate, isRecruiter, requireRole } = require('../middleware/authMiddleware');
const { resumeUpload, handleMulterError } = require('../middleware/uploadMiddleware');

// ── Candidate — own profile ───────────────────────────────────────────────────
router.get('/me',                       verifyToken, isCandidate, getMyProfile);
router.put('/me',                       verifyToken, isCandidate, updateMyProfile);
router.post('/me/skills',               verifyToken, isCandidate, addSkill);
router.delete('/me/skills/:skill_id',   verifyToken, isCandidate, removeSkill);
router.post('/me/education',                   verifyToken, isCandidate, addEducation);
router.patch('/me/education/:id',             verifyToken, isCandidate, updateEducation);
router.delete('/me/education/:id',            verifyToken, isCandidate, deleteEducation);
router.post('/me/experience',                 verifyToken, isCandidate, addExperience);
router.patch('/me/experience/:id',            verifyToken, isCandidate, updateExperience);
router.delete('/me/experience/:id',           verifyToken, isCandidate, deleteExperience);

// Certifications
router.get('/me/certifications',                       verifyToken, isCandidate, listCertifications);
router.post('/me/certifications',                      verifyToken, isCandidate, addCertification);
router.patch('/me/certifications/:cert_id',            verifyToken, isCandidate, updateCertification);
router.delete('/me/certifications/:cert_id',           verifyToken, isCandidate, deleteCertification);

// Preferences
router.get('/me/preferences',   verifyToken, isCandidate, getPreferences);
router.put('/me/preferences',   verifyToken, isCandidate, upsertPreferences);

// Resume upload + parser
router.post('/me/resume',
  verifyToken, isCandidate,
  resumeUpload.single('resume'),
  handleMulterError,
  uploadResume
);
router.get('/me/parse-result/:parse_id',      verifyToken, isCandidate, getParseResult);
router.delete('/me/resume/:doc_id',           verifyToken, isCandidate, deleteResume);
router.post('/me/linkedin-import',            verifyToken, isCandidate, linkedinImport);

// ── Employer / Recruiter — candidate search & invite ─────────────────────────
router.get('/search',
  verifyToken,
  requireRole(['EMPLOYER_ADMIN','RECRUITER','HIRING_MANAGER','PLATFORM_ADMIN']),
  searchCandidates
);

router.post('/:id/invite',
  verifyToken,
  requireRole(['EMPLOYER_ADMIN','RECRUITER','HIRING_MANAGER']),
  inviteToApply
);

module.exports = router;
