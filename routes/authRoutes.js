const express = require('express');
const router  = express.Router();
const { register, adminCreateUser, login, getMe, getAllUsers } = require('../controllers/authController');
const { verifyToken, isAdmin } = require('../middleware/authMiddleware');

router.post('/register',      register);           // PUBLIC — self-signup, always USER role
router.post('/admin-create',  verifyToken, isAdmin, adminCreateUser); // ADMIN only — can set any role
router.post('/login',         login);
router.get('/me',             verifyToken, getMe);
router.get('/users',          verifyToken, isAdmin, getAllUsers);

module.exports = router;
