const express = require('express');
const router  = express.Router();
const multer  = require('multer');
const path    = require('path');
const { uploadExcel, downloadTemplate } = require('../controllers/uploadController');
const { verifyToken, isAdmin } = require('../middleware/authMiddleware');

// Store uploaded files in /uploads folder with original extension
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, 'uploads/'),
  filename:    (req, file, cb) => {
    const unique = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, 'quiz-upload-' + unique + path.extname(file.originalname));
  }
});

const upload = multer({
  storage,
  fileFilter: (req, file, cb) => {
    const allowed = ['.xlsx', '.xls'];
    if (allowed.includes(path.extname(file.originalname).toLowerCase())) {
      cb(null, true);
    } else {
      cb(new Error('Only .xlsx and .xls files are allowed.'));
    }
  }
});

router.post('/questions',    verifyToken, isAdmin, upload.single('file'), uploadExcel);
router.get('/template',      verifyToken, isAdmin, downloadTemplate);

module.exports = router;
