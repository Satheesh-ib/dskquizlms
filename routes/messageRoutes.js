'use strict';
const express = require('express');
const router  = express.Router();
const { getThread, sendMessage, markRead, getUnreadCounts } = require('../controllers/messageController');
const { verifyToken, requireRole } = require('../middleware/authMiddleware');

// Both sides can send/read messages
const bothSides = requireRole([
  'CANDIDATE',
  'EMPLOYER_ADMIN','RECRUITER','HIRING_MANAGER','INTERVIEWER','PLATFORM_ADMIN',
]);

// ── Must be before /:application_id to avoid param clash ─────────────────────
router.get('/unread-counts', verifyToken, bothSides, getUnreadCounts);

// ── Thread routes ─────────────────────────────────────────────────────────────
router.get( '/:application_id',       verifyToken, bothSides, getThread);
router.post('/:application_id',       verifyToken, bothSides, sendMessage);
router.patch('/:application_id/read', verifyToken, bothSides, markRead);

module.exports = router;
