const express = require('express');
const router  = express.Router();
const { createSubject, getSubjects } = require('../controllers/subjectController');
const { verifyToken, isAdmin } = require('../middleware/authMiddleware');

router.get('/',  verifyToken, getSubjects);            // all roles can list
router.post('/', verifyToken, isAdmin, createSubject); // admin only

module.exports = router;
