'use strict';
const express = require('express');
const router  = express.Router();
const { createJob, updateJob, publishJob, closeJob, getJob, searchJobs, getSuggestions,
        getMyJobs, saveJob, unsaveJob, getSavedJobs,
        downloadImportTemplate, bulkImportJobs } = require('../controllers/jobController');
const { listMappings, createMapping, updateMapping, deleteMapping } = require('../controllers/jobQuizController');
const { verifyToken, isRecruiter, isCandidate, requireRole } = require('../middleware/authMiddleware');
const { masterImportUpload, handleMulterError }               = require('../middleware/uploadMiddleware');

// ── Candidate saved jobs  (MUST be before /:job_id) ──────────────────────────
router.get(   '/saved',          verifyToken, isCandidate, getSavedJobs);
router.post(  '/:job_id/save',   verifyToken, isCandidate, saveJob);
router.delete('/:job_id/save',   verifyToken, isCandidate, unsaveJob);

// Public search + autocomplete (static routes MUST be before /:job_id)
router.get('/suggestions', getSuggestions);
router.get('/',            searchJobs);
router.get('/my',          verifyToken, isRecruiter, getMyJobs);

// ── Bulk Job Import (MUST be before /:job_id) ────────────────────────────────
router.get( '/import/template', verifyToken, isRecruiter, downloadImportTemplate);
router.post('/import',          verifyToken, isRecruiter,
  masterImportUpload.single('file'), handleMulterError, bulkImportJobs);

router.get('/:job_id',     getJob);

// Employer / recruiter
router.post('/',                    verifyToken, isRecruiter, createJob);
router.patch('/:job_id',            verifyToken, isRecruiter, updateJob);
router.patch('/:job_id/publish',    verifyToken, isRecruiter, publishJob);
router.patch('/:job_id/close',      verifyToken, isRecruiter, closeJob);

// ── Quiz mappings for job ─────────────────────────────────────────────────────
const quizMappingRoles = requireRole(['EMPLOYER_ADMIN','RECRUITER','HIRING_MANAGER','PLATFORM_ADMIN','ADMIN']);
router.get( '/:job_id/quiz-mappings',              verifyToken, quizMappingRoles, listMappings);
router.post('/:job_id/quiz-mappings',              verifyToken, quizMappingRoles, createMapping);
router.patch('/:job_id/quiz-mappings/:mapping_id', verifyToken, quizMappingRoles, updateMapping);
router.delete('/:job_id/quiz-mappings/:mapping_id',verifyToken, quizMappingRoles, deleteMapping);

module.exports = router;
