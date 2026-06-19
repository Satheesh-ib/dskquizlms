'use strict';
const express = require('express');
const router  = express.Router();
const { getPreferences, updatePreferences, getCatalog } = require('../controllers/notifPrefController');
const { verifyToken } = require('../middleware/authMiddleware');

router.get('/',         verifyToken, getPreferences);
router.put('/',         verifyToken, updatePreferences);
router.get('/catalog',  verifyToken, getCatalog);

module.exports = router;
