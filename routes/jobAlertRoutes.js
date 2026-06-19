'use strict';
const express = require('express');
const router  = express.Router();
const {
  listAlerts, createAlert, updateAlert, deleteAlert,
  toggleAlert, previewAlert, getAlertMatches,
} = require('../controllers/jobAlertController');
const { verifyToken, isCandidate } = require('../middleware/authMiddleware');

// All routes require candidate login
router.use(verifyToken, isCandidate);

router.get( '/',                        listAlerts);
router.post('/',                        createAlert);
router.post('/preview',                 previewAlert);          // before /:id
router.get( '/:alert_id/matches',      getAlertMatches);
router.patch('/:alert_id',             updateAlert);
router.patch('/:alert_id/toggle',      toggleAlert);
router.delete('/:alert_id',            deleteAlert);

module.exports = router;
