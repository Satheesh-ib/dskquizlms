const express = require('express');
const router  = express.Router();
const {
  getAllQuizzes,
  getQuizzesForUser,
  getSkillAssessments,
  getMySkillScores,
  updateQuiz,
  deleteQuiz,
  clearQuizQuestions
} = require('../controllers/quizController');
const { verifyToken, isAdmin } = require('../middleware/authMiddleware');

// Specific routes before parameterised routes
router.get('/assessments',         verifyToken, getSkillAssessments);   // CANDIDATE skill discovery
router.get('/my-skill-scores',     verifyToken, getMySkillScores);       // CANDIDATE skill profile
router.get('/',                    verifyToken, isAdmin, getAllQuizzes);
router.get('/my',                  verifyToken, getQuizzesForUser);
router.patch('/:id',               verifyToken, isAdmin, updateQuiz);
router.delete('/:id',              verifyToken, isAdmin, deleteQuiz);
router.delete('/:id/questions',    verifyToken, isAdmin, clearQuizQuestions);

module.exports = router;
