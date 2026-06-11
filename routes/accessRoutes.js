const express = require('express');
const router  = express.Router();
const { grantAccess, revokeAccess, getUserAccess, getAllAccess } = require('../controllers/accessController');
const { verifyToken, isAdmin } = require('../middleware/authMiddleware');

router.use(verifyToken, isAdmin); // all access routes: admin only

router.post('/grant',           grantAccess);
router.delete('/revoke',        revokeAccess);
router.get('/user/:user_id',    getUserAccess);
router.get('/all',              getAllAccess);

module.exports = router;
