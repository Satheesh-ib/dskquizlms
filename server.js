require('dotenv').config();
const express = require('express');
const cors    = require('cors');
const path    = require('path');

// ── Validate required env vars on startup ──────────────────────────────────
const REQUIRED_ENV = ['JWT_SECRET', 'DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD'];
const missing = REQUIRED_ENV.filter(key => !process.env[key]);
if (missing.length > 0) {
  console.error('❌  Missing required environment variables:', missing.join(', '));
  process.exit(1);
}

const app = express();

// ── CORS — allow all origins (needed for local network access) ──────────────
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));
app.options('*', cors()); // handle preflight requests

// ── Serve HTML files statically from /public folder ────────────────────────
// Put your knowledge-portal-v2.html and admin-dashboard-v4.html in a /public folder
app.use(express.static(path.join(__dirname, 'public')));

// ── Only parse JSON for non-multipart requests ──────────────────────────────
app.use((req, res, next) => {
  const contentType = req.headers['content-type'] || '';
  if (contentType.includes('multipart/form-data')) return next();
  express.json()(req, res, next);
});

// ── Routes ──────────────────────────────────────────────────────────────────
app.use('/api/auth',     require('./routes/authRoutes'));
app.use('/api/subjects', require('./routes/subjectRoutes'));
app.use('/api/chapters', require('./routes/chapterRoutes'));
app.use('/api/quizzes',  require('./routes/quizRoutes'));
app.use('/api/upload',   require('./routes/uploadRoutes'));
app.use('/api/attempt',  require('./routes/attemptRoutes'));
app.use('/api/access',   require('./routes/accessRoutes'));
app.use('/api/backup',   require('./routes/backupRoutes'));

// ── Friendly root routes ───────────────────────────────────────────────────
app.get('/',       (req, res) => res.sendFile(path.join(__dirname, 'public', 'knowledge-portal-v2.html')));
app.get('/admin',  (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin-dashboard-v4.html')));
app.get('/student',(req, res) => res.sendFile(path.join(__dirname, 'public', 'knowledge-portal-v2.html')));

// ── Health check ─────────────────────────────────────────────────────────
app.get('/api/health', (req, res) => {
  res.json({ status: 'OK', timestamp: new Date().toISOString() });
});

// ── 404 handler ──────────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ error: `Route not found: ${req.method} ${req.originalUrl}` });
});

// ── Global error handler ─────────────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error.' });
});

// ── Start ────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 5000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`✅  Quiz LMS running → http://localhost:${PORT}`);
  console.log(`   Student Portal → http://localhost:${PORT}/`);
  console.log(`   Admin Panel   → http://localhost:${PORT}/admin`);
});
