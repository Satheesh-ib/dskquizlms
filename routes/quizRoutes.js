const express = require('express');
const router  = express.Router();
const {
  getAllQuizzes,
  getQuizzesForUser,
  updateQuiz,
  deleteQuiz,
  clearQuizQuestions
} = require('../controllers/quizController');
const { verifyToken, isAdmin } = require('../middleware/authMiddleware');

router.get('/',                    verifyToken, isAdmin, getAllQuizzes);
router.get('/my',                  verifyToken, getQuizzesForUser);
router.patch('/:id',               verifyToken, isAdmin, updateQuiz);
router.delete('/:id',              verifyToken, isAdmin, deleteQuiz);
router.delete('/:id/questions',    verifyToken, isAdmin, clearQuizQuestions);

module.exports = router;
