const express = require('express');
const router  = express.Router();
const { startQuiz, submitQuiz, getHistory, getAllAttempts } = require('../controllers/attemptController');
const { verifyToken, isAdmin } = require('../middleware/authMiddleware');

router.use(verifyToken); // all attempt routes require login

router.post('/start',     startQuiz);
router.post('/submit',    submitQuiz);
router.get('/history',    getHistory);
router.get('/admin/all',  isAdmin, getAllAttempts);

module.exports = router;
