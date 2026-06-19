'use strict';
const express = require('express');
const router  = express.Router();
const { scheduleInterview, getInterviewsByApplication, submitFeedback, updateInterview, getEmployerInterviews, getInterviewByToken } = require('../controllers/interviewController');
const { verifyToken, isRecruiter } = require('../middleware/authMiddleware');

router.post('/',                              verifyToken, isRecruiter, scheduleInterview);
router.get('/',                               verifyToken, isRecruiter, getEmployerInterviews);   // employer view
router.get('/application/:app_id',            verifyToken, isRecruiter, getInterviewsByApplication);
router.patch('/:id',                          verifyToken, isRecruiter, updateInterview);
router.get('/feedback/:token',                getInterviewByToken);   // public — load context
router.post('/feedback/:token',               submitFeedback);        // public — submit feedback

module.exports = router;
