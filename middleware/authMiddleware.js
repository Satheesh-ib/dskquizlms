'use strict';
const jwt = require('jsonwebtoken');

// ── All valid extended roles ──────────────────────────────────────────────────
const ROLES = {
  SUPER_ADMIN:      'SUPER_ADMIN',      // highest tier — full access to everything
  PLATFORM_ADMIN:   'PLATFORM_ADMIN',   // admin — all portals except SQL backup
  VERIFICATION_OPS: 'VERIFICATION_OPS',
  FINANCE_ADMIN:    'FINANCE_ADMIN',
  SUPPORT_USER:     'SUPPORT_USER',
  EMPLOYER_ADMIN:   'EMPLOYER_ADMIN',
  RECRUITER:        'RECRUITER',
  HIRING_MANAGER:   'HIRING_MANAGER',
  INTERVIEWER:      'INTERVIEWER',
  CANDIDATE:        'CANDIDATE',
};

const SUPER_ADMIN_ROLE = ROLES.SUPER_ADMIN;
const ADMIN_ROLES    = [ROLES.SUPER_ADMIN, ROLES.PLATFORM_ADMIN, ROLES.VERIFICATION_OPS, ROLES.FINANCE_ADMIN, ROLES.SUPPORT_USER];
const EMPLOYER_ROLES = [ROLES.EMPLOYER_ADMIN, ROLES.RECRUITER, ROLES.HIRING_MANAGER, ROLES.INTERVIEWER];
const RECRUITER_ROLES= [ROLES.EMPLOYER_ADMIN, ROLES.RECRUITER];

// ── Verify JWT token ─────────────────────────────────────────────────────────
const verifyToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  if (!authHeader) return res.status(401).json({ error: 'Access denied. No token provided.' });

  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : authHeader;
  if (!token)  return res.status(401).json({ error: 'Access denied. Token missing.' });

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = decoded; // { id, email, role, role_extended, employer_id }
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Token expired. Please login again.' });
    }
    return res.status(403).json({ error: 'Invalid token.' });
  }
};

// ── SUPER_ADMIN short-circuit — passes every guard unconditionally ────────────
const isSuperAdmin = (r) => r === SUPER_ADMIN_ROLE;

// ── Role factory — preferred method for all new routes ───────────────────────
// SUPER_ADMIN always passes regardless of the role list.
const requireRole = (roles = []) => (req, res, next) => {
  const userRole = req.user?.role_extended || req.user?.role;
  if (userRole === SUPER_ADMIN_ROLE) return next();
  if (!userRole || !roles.includes(userRole)) {
    return res.status(403).json({
      error: `Access denied. Required role(s): ${roles.join(', ')}.`
    });
  }
  next();
};

// ── Legacy guards (backward-compat with existing quiz-lms routes) ────────────
const isAdmin = (req, res, next) => {
  const r = req.user?.role_extended;
  if (r && ADMIN_ROLES.includes(r)) return next();
  if (req.user?.role === 'ADMIN') return next();
  return res.status(403).json({ error: 'Access denied. Admin role required.' });
};

// SQL backup — SUPER_ADMIN only
const isSuperAdminGuard = (req, res, next) => {
  const r = req.user?.role_extended;
  if (isSuperAdmin(r)) return next();
  return res.status(403).json({ error: 'Access denied. Super Admin role required.' });
};

const isCandidate = (req, res, next) => {
  const r = req.user?.role_extended;
  if (isSuperAdmin(r)) return next();
  if (r === ROLES.CANDIDATE) return next();
  if (req.user?.role === 'USER') return next();
  return res.status(403).json({ error: 'Access denied. Candidate role required.' });
};
const isStudent = isCandidate;

// ── New role guards ──────────────────────────────────────────────────────────
const isEmployer = (req, res, next) => {
  const r = req.user?.role_extended;
  if (isSuperAdmin(r)) return next();
  if (r && EMPLOYER_ROLES.includes(r)) return next();
  return res.status(403).json({ error: 'Access denied. Employer role required.' });
};

const isRecruiter = (req, res, next) => {
  const r = req.user?.role_extended;
  if (isSuperAdmin(r)) return next();
  if (r && RECRUITER_ROLES.includes(r)) return next();
  if (r && ADMIN_ROLES.includes(r))     return next();
  return res.status(403).json({ error: 'Access denied. Recruiter or Employer Admin role required.' });
};

const isPlatformAdmin    = requireRole([ROLES.SUPER_ADMIN, ROLES.PLATFORM_ADMIN]);
const isVerificationOps  = requireRole([ROLES.SUPER_ADMIN, ROLES.PLATFORM_ADMIN, ROLES.VERIFICATION_OPS]);
const isFinanceAdmin     = requireRole([ROLES.SUPER_ADMIN, ROLES.PLATFORM_ADMIN, ROLES.FINANCE_ADMIN]);

// ── Employer scope guard ─────────────────────────────────────────────────────
const requireEmployerScope = (req, res, next) => {
  const r = req.user?.role_extended;
  if (isSuperAdmin(r) || r === ROLES.PLATFORM_ADMIN) return next();
  if (!EMPLOYER_ROLES.includes(r)) {
    return res.status(403).json({ error: 'Access denied.' });
  }
  const requestedEmployerId = parseInt(req.params.employer_id || req.body.employer_id);
  if (requestedEmployerId && req.user.employer_id !== requestedEmployerId) {
    return res.status(403).json({ error: 'Access denied to this employer account.' });
  }
  next();
};

module.exports = {
  ROLES,
  SUPER_ADMIN_ROLE,
  ADMIN_ROLES,
  verifyToken,
  requireRole,
  isAdmin,
  isSuperAdminGuard,
  isCandidate,
  isStudent,
  isEmployer,
  isRecruiter,
  isPlatformAdmin,
  isVerificationOps,
  isFinanceAdmin,
  requireEmployerScope,
};
