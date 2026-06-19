'use strict';
const express = require('express');
const router  = express.Router();
const { getNotifications, markAllRead, markOneRead, deleteNotification, clearReadNotifications } = require('../controllers/notificationController');
const { verifyToken } = require('../middleware/authMiddleware');

router.use(verifyToken);
router.get('/',                   getNotifications);
router.patch('/read-all',         markAllRead);
router.delete('/clear-read',      clearReadNotifications);   // bulk clear read
router.patch('/:id/read',         markOneRead);
router.delete('/:id',             deleteNotification);

module.exports = router;
