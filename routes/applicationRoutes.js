'use strict';
const express = require('express');
const router  = express.Router();
const {
  applyToJob, getMyApplications, getApplicationDetail, getApplicationsByJob,
  getApplicationForEmployer, moveStage, starApplication, withdrawApplication, getStageHistory,
  getNotes, addNote, editNote, deleteNote, updateRecruiterNote,
} = require('../controllers/applicationController');
const { verifyToken, isCandidate, isRecruiter, requireRole } = require('../middleware/authMiddleware');

const noteRoles = requireRole(['EMPLOYER_ADMIN','RECRUITER','HIRING_MANAGER','INTERVIEWER','PLATFORM_ADMIN']);

// ── Candidate ─────────────────────────────────────────────────────────────────
router.post('/',                verifyToken, isCandidate,  applyToJob);
router.get('/my',               verifyToken, isCandidate,  getMyApplications);
router.get('/:id/detail',       verifyToken, isCandidate,  getApplicationDetail);
router.patch('/:id/withdraw',   verifyToken, isCandidate,  withdrawApplication);

// ── Employer / Recruiter ──────────────────────────────────────────────────────
router.get('/job/:job_id',      verifyToken, isRecruiter,  getApplicationsByJob);
router.get('/:id/history',      verifyToken, isRecruiter,  getStageHistory);
router.patch('/:id/stage',      verifyToken, requireRole(['EMPLOYER_ADMIN','RECRUITER','HIRING_MANAGER','PLATFORM_ADMIN']), moveStage);
router.patch('/:id/star',       verifyToken, isRecruiter,  starApplication);
router.patch('/:id/recruiter-note', verifyToken, noteRoles, updateRecruiterNote);

// ── Notes (must be before /:id to avoid param clash) ─────────────────────────
router.get('/:id/notes',              verifyToken, noteRoles, getNotes);
router.post('/:id/notes',             verifyToken, noteRoles, addNote);
router.patch('/:id/notes/:note_id',   verifyToken, noteRoles, editNote);
router.delete('/:id/notes/:note_id',  verifyToken, noteRoles, deleteNote);

// ── Must be last (catches /:id) ───────────────────────────────────────────────
router.get('/:id',              verifyToken, isRecruiter,  getApplicationForEmployer);

module.exports = router;
