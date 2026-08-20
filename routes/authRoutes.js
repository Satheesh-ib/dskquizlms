'use strict';
const express  = require('express');
const router   = express.Router();
const passport = require('../config/passport');
const {
  register, registerCandidate, registerEmployer,
  adminCreateUser, adminCreateEmployer,
  login, getMe, getAllUsers,
  changePassword, deleteUser,
  verifyEmail, resendVerification,
  forgotPassword, resetPassword, forgotUsername, verifyResetToken,
} = require('../controllers/authController');
const { verifyToken, isAdmin } = require('../middleware/authMiddleware');

// ── Public ────────────────────────────────────────────────────────────────────
router.post('/register',             register);
router.post('/register-candidate',   registerCandidate);
router.post('/register-employer',    registerEmployer);
router.post('/login',                login);
router.get( '/verify-email/:token',  verifyEmail);
router.post('/resend-verification',  resendVerification);

// Password reset & account recovery (no auth required)
router.post('/forgot-password',              forgotPassword);
router.post('/reset-password',               resetPassword);
router.post('/forgot-username',              forgotUsername);
router.get( '/verify-reset-token/:token',    verifyResetToken);

// ── Authenticated ─────────────────────────────────────────────────────────────
router.get('/me',                    verifyToken, getMe);
router.post('/change-password',      verifyToken, changePassword);

// ── Admin only ────────────────────────────────────────────────────────────────
router.post('/admin-create',                verifyToken, isAdmin, adminCreateUser);
router.post('/admin-create-employer',       verifyToken, isAdmin, adminCreateEmployer);
router.get('/users',                        verifyToken, isAdmin, getAllUsers);
router.delete('/users/:id',                 verifyToken, isAdmin, deleteUser);

// ── OAuth callback helper ─────────────────────────────────────────────────────
// Builds the redirect URL for the oauth-callback page, encoding errors safely.
function oauthRedirect(res, token, portal, err) {
  const base    = '/oauth-callback.html';
  const portalQ = encodeURIComponent(portal || 'candidate');
  if (err || !token) {
    const msg = encodeURIComponent((err && err.message) || 'OAuth login failed.');
    return res.redirect(`${base}?error=${msg}&portal=${portalQ}`);
  }
  return res.redirect(`${base}?token=${encodeURIComponent(token)}&portal=${portalQ}`);
}

// ── Google OAuth ──────────────────────────────────────────────────────────────
// Step 1: redirect → Google
router.get('/google',
  (req, res, next) => {
    const portal = req.query.portal || 'candidate';
    // Encode portal in OAuth state param so it survives the round-trip
    passport.authenticate('google', {
      scope : ['profile', 'email'],
      state : portal,
      prompt: 'select_account',      // always show account chooser
    })(req, res, next);
  }
);

// Step 2: Google redirects back here
router.get('/google/callback',
  (req, res, next) => {
    passport.authenticate('google', { session: false, failWithError: true },
      (err, result) => {
        const portal = req.query.state || 'candidate';
        if (err || !result) return oauthRedirect(res, null, portal, err);
        oauthRedirect(res, result.token, portal);
      }
    )(req, res, next);
  }
);

// ── LinkedIn OAuth ────────────────────────────────────────────────────────────
// Step 1: redirect → LinkedIn
router.get('/linkedin',
  (req, res, next) => {
    const portal = req.query.portal || 'candidate';
    passport.authenticate('linkedin', {
      scope: ['openid', 'profile', 'email'],
      state: portal,
    })(req, res, next);
  }
);

// Step 2: LinkedIn redirects back here
router.get('/linkedin/callback',
  (req, res, next) => {
    passport.authenticate('linkedin', { session: false, failWithError: true },
      (err, result) => {
        const portal = req.query.state || 'candidate';
        if (err || !result) return oauthRedirect(res, null, portal, err);
        oauthRedirect(res, result.token, portal);
      }
    )(req, res, next);
  }
);

module.exports = router;
