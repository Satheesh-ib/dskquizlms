const express = require('express');
const router  = express.Router();
const { backupExcel, backupSQL } = require('../controllers/backupController');
const { verifyToken, isAdmin }   = require('../middleware/authMiddleware');

router.use(verifyToken, isAdmin); // all backup routes: admin only

router.get('/excel', backupExcel);
router.get('/sql',   backupSQL);

module.exports = router;
