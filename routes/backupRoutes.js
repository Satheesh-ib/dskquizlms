const express = require('express');
const router  = express.Router();
const { backupExcel, backupSQL }            = require('../controllers/backupController');
const { verifyToken, isAdmin, isSuperAdminGuard } = require('../middleware/authMiddleware');

router.use(verifyToken, isAdmin);

router.get('/excel', backupExcel);
router.get('/sql',   isSuperAdminGuard, backupSQL); // SQL backup: Super Admin only

module.exports = router;
