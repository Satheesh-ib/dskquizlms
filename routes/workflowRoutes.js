'use strict';
const express = require('express');
const router  = express.Router();
const {
  getWorkflows, getWorkflow,
  createWorkflow, updateWorkflow, deleteWorkflow,
  addStage, updateStage, deleteStage, reorderStages,
} = require('../controllers/workflowController');
const { verifyToken, isRecruiter, requireRole } = require('../middleware/authMiddleware');

const adminRoles = requireRole(['EMPLOYER_ADMIN', 'PLATFORM_ADMIN']);

// ── Templates ─────────────────────────────────────────────────────────────────
router.get('/',    verifyToken, isRecruiter, getWorkflows);
router.post('/',   verifyToken, adminRoles,  createWorkflow);
router.get('/:id', verifyToken, isRecruiter, getWorkflow);
router.patch('/:id', verifyToken, adminRoles, updateWorkflow);
router.delete('/:id', verifyToken, adminRoles, deleteWorkflow);

// ── Stages — reorder must be before /:stage_id to avoid param clash ───────────
router.put('/:id/stages/reorder',         verifyToken, adminRoles, reorderStages);
router.post('/:id/stages',                verifyToken, adminRoles, addStage);
router.patch('/:id/stages/:stage_id',     verifyToken, adminRoles, updateStage);
router.delete('/:id/stages/:stage_id',    verifyToken, adminRoles, deleteStage);

module.exports = router;
