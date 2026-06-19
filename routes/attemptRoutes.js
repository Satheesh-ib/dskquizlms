'use strict';
const express = require('express');
const router  = express.Router();
const {
  startQuiz, submitQuiz, getHistory, getAllAttempts,
  getAttemptResult, assignQuiz, extendAttempt,
} = require('../controllers/attemptController');
const { verifyToken, isAdmin, isRecruiter } = require('../middleware/authMiddleware');

router.use(verifyToken); // all attempt routes require login

// Quiz taking
router.post('/start',              startQuiz);
router.post('/submit',             submitQuiz);
router.get('/history',             getHistory);

// Result — candidate sees own; recruiter/admin sees any
router.get('/:id/result',          getAttemptResult);

// Admin / Recruiter
router.get('/admin/all',           isAdmin, getAllAttempts);
router.post('/assign',             isRecruiter, assignQuiz);
router.patch('/:id/extend',        isRecruiter, extendAttempt);

module.exports = router;
