'use strict';
const multer = require('multer');
const path   = require('path');
const fs     = require('fs');

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

// ── Resume storage ────────────────────────────────────────────────────────────
const resumeStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.join(__dirname, '..', 'uploads', 'resumes');
    ensureDir(dir);
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const ext  = path.extname(file.originalname).toLowerCase();
    const name = `resume_${req.user.id}_${Date.now()}${ext}`;
    cb(null, name);
  },
});

const resumeFilter = (req, file, cb) => {
  const allowed = ['.pdf', '.doc', '.docx'];
  const ext = path.extname(file.originalname).toLowerCase();
  if (allowed.includes(ext)) cb(null, true);
  else cb(new Error('Only PDF, DOC, and DOCX files are allowed for resumes.'));
};

const MAX_RESUME_MB = parseInt(process.env.MAX_RESUME_SIZE_MB || '5');

const resumeUpload = multer({
  storage:  resumeStorage,
  fileFilter: resumeFilter,
  limits:   { fileSize: MAX_RESUME_MB * 1024 * 1024 },
});

// ── Employer doc storage ──────────────────────────────────────────────────────
const employerDocStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.join(__dirname, '..', 'uploads', 'employer_docs');
    ensureDir(dir);
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const ext  = path.extname(file.originalname).toLowerCase();
    const name = `doc_${req.user.employer_id || req.user.id}_${Date.now()}${ext}`;
    cb(null, name);
  },
});

const MAX_DOC_MB = parseInt(process.env.MAX_DOC_SIZE_MB || '10');
const employerDocUpload = multer({
  storage:  employerDocStorage,
  limits:   { fileSize: MAX_DOC_MB * 1024 * 1024 },
});

// ── Logo storage ──────────────────────────────────────────────────────────────
const logoStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.join(__dirname, '..', 'uploads', 'logos');
    ensureDir(dir);
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const ext  = path.extname(file.originalname).toLowerCase();
    const name = `logo_${req.user.employer_id || req.user.id}_${Date.now()}${ext}`;
    cb(null, name);
  },
});

const logoFilter = (req, file, cb) => {
  const allowed = ['.jpg', '.jpeg', '.png', '.webp', '.svg'];
  const ext = path.extname(file.originalname).toLowerCase();
  if (allowed.includes(ext)) cb(null, true);
  else cb(new Error('Only JPG, PNG, WEBP and SVG files are allowed for logos.'));
};

const MAX_LOGO_MB = parseInt(process.env.MAX_LOGO_SIZE_MB || '2');
const logoUpload = multer({
  storage:  logoStorage,
  fileFilter: logoFilter,
  limits:   { fileSize: MAX_LOGO_MB * 1024 * 1024 },
});

// ── Master import storage ─────────────────────────────────────────────────────
const masterImportStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.join(__dirname, '..', 'uploads', 'master_imports');
    ensureDir(dir);
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const ext  = path.extname(file.originalname).toLowerCase();
    cb(null, `master_${Date.now()}${ext}`);
  },
});

const masterFilter = (req, file, cb) => {
  const allowed = ['.xlsx', '.xls', '.csv'];
  const ext = path.extname(file.originalname).toLowerCase();
  if (allowed.includes(ext)) cb(null, true);
  else cb(new Error('Only Excel and CSV files are allowed for master imports.'));
};

const masterImportUpload = multer({
  storage:  masterImportStorage,
  fileFilter: masterFilter,
  limits:   { fileSize: 20 * 1024 * 1024 },
});

// ── Multer error handler middleware ───────────────────────────────────────────
const handleMulterError = (err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'File too large. Check the size limit for this upload type.' });
    }
    return res.status(400).json({ error: `Upload error: ${err.message}` });
  }
  if (err) return res.status(400).json({ error: err.message });
  next();
};

module.exports = { resumeUpload, employerDocUpload, logoUpload, masterImportUpload, handleMulterError };
