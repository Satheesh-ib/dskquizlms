'use strict';
const express = require('express');
const router  = express.Router();
const {
  getMaster, getCountries, getSubdivisions, getCities, searchCities,
  searchSkills, addSkill, importMaster, commitImport,
} = require('../controllers/masterController');
const { verifyToken, isPlatformAdmin } = require('../middleware/authMiddleware');
const { masterImportUpload, handleMulterError } = require('../middleware/uploadMiddleware');

// Public read-only endpoints (dropdowns)
router.get('/countries',                       getCountries);
router.get('/countries/:iso2/subdivisions',    getSubdivisions);
router.get('/countries/:iso2/cities',          getCities);
router.get('/cities/search',                   searchCities);   // global city search
router.get('/skills/search',                   searchSkills);
router.get('/:type',                           getMaster);

// Admin only
router.post('/skills',                                     verifyToken, isPlatformAdmin, addSkill);
router.post('/:type/import',
  verifyToken, isPlatformAdmin,
  masterImportUpload.single('file'), handleMulterError,
  importMaster
);
router.post('/:type/import/:import_id/commit', verifyToken, isPlatformAdmin, commitImport);

module.exports = router;
