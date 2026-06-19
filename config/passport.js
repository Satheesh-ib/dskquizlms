'use strict';
/**
 * config/passport.js
 * Configures Google and LinkedIn OAuth 2.0 strategies.
 *
 * Both strategies share the same find-or-create logic:
 *   1. Match by email (existing account → just link OAuth and return JWT)
 *   2. No match → create new user + candidate profile (email already verified)
 *
 * No session is used — after the callback we issue a short-lived JWT and
 * redirect to /oauth-callback.html which passes it to the SPA via postMessage.
 */

const passport       = require('passport');
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const LinkedInStrategy = require('passport-linkedin-oauth2').Strategy;
const pool           = require('./db');
const jwt            = require('jsonwebtoken');
const crypto         = require('crypto');

// ── JWT helper (same payload shape as authController) ────────────────────────
function signToken(user) {
  return jwt.sign(
    {
      id           : user.id,
      email        : user.email,
      role         : user.role,
      role_extended: user.role_extended || 'CANDIDATE',
      employer_id  : user.employer_id   || null,
    },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '8h' }
  );
}

// ── Shared find-or-create ─────────────────────────────────────────────────────
async function findOrCreate(provider, profile, done) {
  // Normalise email — both providers expose it differently
  const email =
    (profile.emails && profile.emails[0] && profile.emails[0].value) ||
    profile._json?.email ||
    null;

  if (!email) {
    return done(new Error(`${provider} did not return an email address. Make sure the email scope is granted.`));
  }

  const avatarUrl =
    (profile.photos && profile.photos[0] && profile.photos[0].value) ||
    profile._json?.picture ||
    null;

  const displayName = profile.displayName || profile._json?.name || email.split('@')[0];

  const client = await pool.connect();
  try {
    // 1. Look up by email (handles existing password-based accounts too)
    const existing = await client.query(
      `SELECT id, name, email, role, role_extended, employer_id,
              oauth_provider, avatar_url
       FROM users WHERE LOWER(email) = LOWER($1) AND deleted_at IS NULL`,
      [email]
    );

    if (existing.rows.length > 0) {
      const u = existing.rows[0];
      // Update OAuth link + avatar if not already set (or if it's a new provider)
      await client.query(
        `UPDATE users
            SET oauth_provider = COALESCE(oauth_provider, $1),
                oauth_id       = COALESCE(oauth_id,       $2),
                avatar_url     = COALESCE(avatar_url,     $3),
                email_verified = TRUE,
                updated_at     = NOW()
          WHERE id = $4`,
        [provider, profile.id, avatarUrl, u.id]
      );
      const token = signToken(u);
      return done(null, { user: u, token });
    }

    // 2. New user — create account + candidate profile in a transaction
    await client.query('BEGIN');

    const newUser = await client.query(
      `INSERT INTO users
         (username, name, email, password, role, role_extended,
          oauth_provider, oauth_id, avatar_url,
          email_verified, created_at, updated_at)
       VALUES ($1,$2,$3,NULL,'USER','CANDIDATE',$4,$5,$6,TRUE,NOW(),NOW())
       RETURNING id, name, email, role, role_extended, employer_id`,
      [email, displayName, email, provider, profile.id, avatarUrl]
    );
    const u = newUser.rows[0];

    // Create stub candidate profile
    const nameParts = displayName.split(' ');
    const firstName = nameParts[0];
    const lastName  = nameParts.slice(1).join(' ') || '';

    await client.query(
      `INSERT INTO candidates (user_id, first_name, last_name, created_at)
       VALUES ($1,$2,$3,NOW())
       ON CONFLICT (user_id) DO NOTHING`,
      [u.id, firstName, lastName]
    );

    // Chapter access (quiz-lms legacy)
    await client.query(
      `INSERT INTO user_chapter_access (user_id, chapter_id) VALUES ($1,1)
       ON CONFLICT (user_id, chapter_id) DO NOTHING`,
      [u.id]
    );

    await client.query('COMMIT');

    const token = signToken(u);
    return done(null, { user: u, token });

  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return done(err);
  } finally {
    client.release();
  }
}

// ── Google Strategy ───────────────────────────────────────────────────────────
if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
  passport.use(new GoogleStrategy(
    {
      clientID    : process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      callbackURL : `${process.env.PLATFORM_URL || 'http://localhost:5000'}/api/auth/google/callback`,
      scope       : ['profile', 'email'],
    },
    async (accessToken, refreshToken, profile, done) => {
      try {
        await findOrCreate('google', profile, done);
      } catch (e) {
        done(e);
      }
    }
  ));
} else {
  console.warn('[Passport] Google OAuth disabled — set GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET in .env');
}

// ── LinkedIn Strategy ─────────────────────────────────────────────────────────
if (process.env.LINKEDIN_CLIENT_ID && process.env.LINKEDIN_CLIENT_SECRET) {
  passport.use(new LinkedInStrategy(
    {
      clientID    : process.env.LINKEDIN_CLIENT_ID,
      clientSecret: process.env.LINKEDIN_CLIENT_SECRET,
      callbackURL : `${process.env.PLATFORM_URL || 'http://localhost:5000'}/api/auth/linkedin/callback`,
      scope       : ['openid', 'profile', 'email'],
    },
    async (accessToken, refreshToken, profile, done) => {
      try {
        await findOrCreate('linkedin', profile, done);
      } catch (e) {
        done(e);
      }
    }
  ));
} else {
  console.warn('[Passport] LinkedIn OAuth disabled — set LINKEDIN_CLIENT_ID + LINKEDIN_CLIENT_SECRET in .env');
}

// Passport does not use sessions — serialize/deserialize are no-ops
passport.serializeUser((user, done)   => done(null, user));
passport.deserializeUser((user, done) => done(null, user));

module.exports = passport;
