'use strict';
require('dotenv').config();
const express        = require('express');
const cors           = require('cors');
const path           = require('path');
const morgan         = require('morgan');
const rateLimit      = require('express-rate-limit');
const logger         = require('./utils/logger');

// ── Validate required env vars on startup ──────────────────────────────────
const REQUIRED_ENV = ['JWT_SECRET', 'DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD'];
const missing = REQUIRED_ENV.filter(key => !process.env[key]);
if (missing.length > 0) {
  logger.error('Missing required environment variables: ' + missing.join(', '));
  process.exit(1);
}

const app      = express();
const passport = require('./config/passport');   // loads OAuth strategies

// ── Morgan HTTP request logger ─────────────────────────────────────────────
app.use(morgan('combined', {
  stream: { write: (message) => logger.http(message.trim()) },
  skip: (req) => req.url === '/api/health',
}));

// ── CORS ───────────────────────────────────────────────────────────────────
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));
app.options('*', cors());

// ── Rate limiter — auth endpoints only ────────────────────────────────────
const authLimiter = rateLimit({
  windowMs : 15 * 60 * 1000,   // 15 minutes
  max      : 30,                // 30 requests per window per IP
  standardHeaders: true,
  legacyHeaders  : false,
  message: { error: 'Too many requests from this IP, please try again after 15 minutes.' },
});

// ── Serve static files ─────────────────────────────────────────────────────
app.use(express.static(path.join(__dirname, 'public')));
// Serve uploaded files (logos, employer docs, etc.) — resumes excluded for privacy
app.use('/uploads/logos',        express.static(path.join(__dirname, 'uploads', 'logos')));
app.use('/uploads/employer_docs', express.static(path.join(__dirname, 'uploads', 'employer_docs')));

// ── Passport (no session — JWT only) ──────────────────────────────────────
app.use(passport.initialize());

// ── Body parser — skip multipart so Multer can handle it ──────────────────
app.use((req, res, next) => {
  const ct = req.headers['content-type'] || '';
  if (ct.includes('multipart/form-data')) return next();
  express.json({ limit: '2mb' })(req, res, next);
});

// ── Health check (before auth) ─────────────────────────────────────────────
app.get('/api/health', async (req, res) => {
  try {
    const db = require('./config/db');
    await db.healthCheck();

    // Queue health — non-fatal; report status without throwing
    let queueStatus = 'unavailable';
    try {
      const { emailQueue } = require('./queues');
      const counts = await emailQueue.getJobCounts();
      queueStatus = { waiting: counts.waiting, active: counts.active, failed: counts.failed };
    } catch (_) { /* Redis may be down; that's OK */ }

    res.json({
      status   : 'OK',
      service  : 'Job Portal Platform',
      timestamp: new Date().toISOString(),
      queues   : queueStatus,
    });
  } catch (err) {
    logger.error('Health check failed: ' + err.message);
    res.status(503).json({ status: 'DEGRADED', error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
//  QUIZ-LMS (original routes — preserved as-is)
// ══════════════════════════════════════════════════════════════════════════════
app.use('/api/auth',     authLimiter, require('./routes/authRoutes'));
app.use('/api/subjects', require('./routes/subjectRoutes'));
app.use('/api/chapters', require('./routes/chapterRoutes'));
app.use('/api/quizzes',  require('./routes/quizRoutes'));
app.use('/api/upload',   require('./routes/uploadRoutes'));
app.use('/api/attempt',  require('./routes/attemptRoutes'));
app.use('/api/access',   require('./routes/accessRoutes'));
app.use('/api/backup',   require('./routes/backupRoutes'));

// ══════════════════════════════════════════════════════════════════════════════
//  JOB PORTAL (new routes)
// ══════════════════════════════════════════════════════════════════════════════
app.use('/api/candidates',    require('./routes/candidateRoutes'));
app.use('/api/employers',     require('./routes/employerRoutes'));
app.use('/api/jobs',          require('./routes/jobRoutes'));
app.use('/api/applications',  require('./routes/applicationRoutes'));
app.use('/api/interviews',    require('./routes/interviewRoutes'));
app.use('/api/offers',        require('./routes/offerRoutes'));
app.use('/api/notifications/preferences', require('./routes/notifPrefRoutes'));
app.use('/api/notifications',             require('./routes/notificationRoutes'));
app.use('/api/masters',       require('./routes/masterRoutes'));
app.use('/api/analytics',     require('./routes/analyticsRoutes'));
app.use('/api/subscriptions', require('./routes/subscriptionRoutes'));
app.use('/api/messages',     require('./routes/messageRoutes'));
app.use('/api/assessments',            require('./routes/assessmentRoutes'));
app.use('/api/assessment-analytics',   require('./routes/assessmentAnalyticsRoutes'));
app.use('/api/job-alerts',   require('./routes/jobAlertRoutes'));
app.use('/api/workflows',    require('./routes/workflowRoutes'));
app.use('/api/admin',        require('./routes/platformSettingsRoutes'));

// ══════════════════════════════════════════════════════════════════════════════
//  FRONTEND ROUTES
// ══════════════════════════════════════════════════════════════════════════════
app.get('/',                          (req, res) => res.sendFile(path.join(__dirname, 'public', 'landing.html')));
app.get('/candidate',                 (req, res) => res.sendFile(path.join(__dirname, 'public', 'knowledge-portal-v2.html')));
app.get('/student',                   (req, res) => res.sendFile(path.join(__dirname, 'public', 'knowledge-portal-v2.html')));
app.get('/admin',                     (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin-dashboard-v4.html')));
app.get('/employer',                  (req, res) => res.sendFile(path.join(__dirname, 'public', 'employer-portal.html')));
app.get('/jobs',                      (req, res) => res.sendFile(path.join(__dirname, 'public', 'knowledge-portal-v2.html')));
app.get('/interview/feedback/:token', (req, res) => res.sendFile(path.join(__dirname, 'public', 'interview-feedback.html')));
app.get('/forgot-password',           (req, res) => res.sendFile(path.join(__dirname, 'public', 'forgot-password.html')));
app.get('/forgot-password.html',      (req, res) => res.sendFile(path.join(__dirname, 'public', 'forgot-password.html')));

// ── 404 handler ───────────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ error: `Route not found: ${req.method} ${req.originalUrl}` });
});

// ── Global error handler ──────────────────────────────────────────────────
app.use((err, req, res, next) => {   // eslint-disable-line no-unused-vars
  logger.error(`Unhandled error on ${req.method} ${req.originalUrl}: ${err.stack || err.message}`);
  res.status(err.status || 500).json({ error: err.message || 'Internal server error.' });
});

// ── Start ─────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 5000;
app.listen(PORT, '0.0.0.0', () => {
  logger.info(`Job Portal Platform v2.0 started on port ${PORT}`);

  // ── Background job queues & scheduler ─────────────────────────────────
  // Non-fatal: queue failure (e.g. Redis unavailable) logs a warning and
  // the app continues with direct-insert / direct-send fallbacks in place.
  try {
    require('./queues').initQueues();
  } catch (err) {
    logger.warn('[Queues] Could not initialise queues — running in fallback mode: ' + err.message);
  }

  console.log('');
  console.log('╔══════════════════════════════════════════════════════╗');
  console.log('║         JOB PORTAL PLATFORM  v2.0  ✅ ONLINE         ║');
  console.log('╠══════════════════════════════════════════════════════╣');
  console.log(`║  Candidate Portal  →  http://localhost:${PORT}/         ║`);
  console.log(`║  Employer Portal   →  http://localhost:${PORT}/employer  ║`);
  console.log(`║  Admin Panel       →  http://localhost:${PORT}/admin     ║`);
  console.log(`║  Health Check      →  http://localhost:${PORT}/api/health ║`);
  console.log('╚══════════════════════════════════════════════════════╝');
  console.log('');
});
