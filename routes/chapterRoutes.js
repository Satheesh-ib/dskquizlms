const express = require('express');
const router  = express.Router();
const { createChapter, getChapters } = require('../controllers/chapterController');
const { verifyToken, isAdmin } = require('../middleware/authMiddleware');

router.get('/',  verifyToken, getChapters);            // all roles can list
router.post('/', verifyToken, isAdmin, createChapter); // admin only

module.exports = router;
