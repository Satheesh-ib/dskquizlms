'use strict';
const express = require('express');
const router  = express.Router();
const { getMySubscription, getInvoices, changePlan, adminChangePlan } = require('../controllers/subscriptionController');
const { verifyToken, requireRole, isCandidate } = require('../middleware/authMiddleware');
const pool = require('../config/db');

// ── Employer — own subscription ───────────────────────────────────────────────
router.get('/my',           verifyToken, requireRole(['EMPLOYER_ADMIN','RECRUITER','HIRING_MANAGER']), getMySubscription);
router.get('/invoices',     verifyToken, requireRole(['EMPLOYER_ADMIN']), getInvoices);
router.post('/change-plan', verifyToken, requireRole(['EMPLOYER_ADMIN']), changePlan);

// ── GET /api/subscriptions/invoices/:invoice_id/pdf ───────────────────────────
// Streams the invoice as a downloadable PDF.  Accessible by the owning employer
// (any role) so recruiters can also download invoices from the portal.
router.get('/invoices/:invoice_id/pdf',
  verifyToken,
  requireRole(['EMPLOYER_ADMIN', 'RECRUITER', 'HIRING_MANAGER', 'PLATFORM_ADMIN', 'FINANCE_ADMIN']),
  async (req, res) => {
    const { invoice_id } = req.params;
    const caller = req.user;

    try {
      // ── Fetch full invoice with subscription + employer details ─────────────
      const invRes = await pool.query(
        `SELECT
           ei.invoice_id, ei.invoice_number, ei.amount, ei.tax_amount, ei.total_amount,
           ei.status, ei.due_date, ei.paid_at, ei.payment_ref, ei.created_at,
           es.billing_cycle,
           es.start_date  AS subscription_start_date,
           es.end_date    AS subscription_end_date,
           sp.plan_name,
           e.employer_id, e.company_name, e.gstin, e.website,
           ci.city_name, co.country_name
         FROM employer_invoices ei
         LEFT JOIN employer_subscriptions es ON es.subscription_id = ei.subscription_id
         LEFT JOIN subscription_plans sp     ON sp.plan_id         = es.plan_id
         JOIN employers e                    ON e.employer_id       = ei.employer_id
         LEFT JOIN cities_master ci          ON ci.city_id          = e.headquarters_city
         LEFT JOIN countries_master co       ON co.iso2             = e.country_iso2
         WHERE ei.invoice_id = $1`,
        [invoice_id]
      );

      if (!invRes.rows[0])
        return res.status(404).json({ error: 'Invoice not found.' });

      const inv = invRes.rows[0];

      // ── Access guard: non-admin users can only download their own invoices ──
      const adminRoles = ['PLATFORM_ADMIN', 'FINANCE_ADMIN'];
      if (!adminRoles.includes(caller.role_extended) && caller.employer_id !== inv.employer_id)
        return res.status(403).json({ error: 'Access denied.' });

      // ── Generate PDF ────────────────────────────────────────────────────────
      const { buildInvoicePdf } = require('../utils/invoicePdf');
      const pdfBuffer = await buildInvoicePdf(inv);

      const filename = `Invoice-${inv.invoice_number}.pdf`;
      res.setHeader('Content-Type',        'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Content-Length',      pdfBuffer.length);
      res.end(pdfBuffer);

    } catch (err) {
      console.error('invoice PDF error:', err.message);
      res.status(500).json({ error: 'Could not generate PDF.' });
    }
  }
);

// Platform admin — manage any employer's plan
router.post('/admin/change-plan', verifyToken, requireRole(['PLATFORM_ADMIN','FINANCE_ADMIN']), adminChangePlan);

// ── Candidate subscription ─────────────────────────────────────────────────────
// GET /api/subscriptions/candidate-plans  — public plan listing
router.get('/candidate-plans', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT plan_code, plan_name, quiz_limit, price_inr, features
       FROM candidate_plans WHERE is_active = TRUE
       ORDER BY price_inr ASC`
    );
    res.json({ plans: result.rows });
  } catch (err) {
    console.error('candidate-plans error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
});

// POST /api/subscriptions/candidate/upgrade  — candidate changes their own plan
router.post('/candidate/upgrade', verifyToken, isCandidate, async (req, res) => {
  const { plan_code } = req.body;
  if (!plan_code) return res.status(400).json({ error: 'plan_code is required.' });
  const validPlans = ['FREE', 'BASIC', 'PREMIUM'];
  if (!validPlans.includes(plan_code)) return res.status(400).json({ error: 'Invalid plan_code.' });

  try {
    const candRes = await pool.query(
      'SELECT candidate_id FROM candidates WHERE user_id = $1', [req.user.id]
    );
    if (!candRes.rows.length) return res.status(404).json({ error: 'Candidate profile not found.' });
    const candidateId = candRes.rows[0].candidate_id;

    // Upsert subscription — reset usage on upgrade, preserve on downgrade
    const result = await pool.query(
      `INSERT INTO candidate_subscriptions
         (candidate_id, plan_code, quiz_attempts_used, period_start, period_end, status)
       VALUES ($1, $2, 0,
         date_trunc('month', NOW()),
         date_trunc('month', NOW()) + INTERVAL '1 month',
         'ACTIVE')
       ON CONFLICT (candidate_id) DO UPDATE
         SET plan_code          = EXCLUDED.plan_code,
             quiz_attempts_used = 0,
             period_start       = date_trunc('month', NOW()),
             period_end         = date_trunc('month', NOW()) + INTERVAL '1 month',
             updated_at         = NOW()
       RETURNING plan_code, quiz_attempts_used, period_start, period_end, status,
         (SELECT quiz_limit FROM candidate_plans WHERE plan_code = EXCLUDED.plan_code) AS quiz_limit`,
      [candidateId, plan_code]
    );

    const sub = result.rows[0];
    const remaining = sub.quiz_limit === -1 ? null : Math.max(0, sub.quiz_limit - sub.quiz_attempts_used);
    res.json({
      success: true,
      message: `Plan changed to ${plan_code} successfully.`,
      subscription: { ...sub, quizzes_remaining: remaining, is_unlimited: sub.quiz_limit === -1 },
    });
  } catch (err) {
    console.error('candidate upgrade error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
});

// GET /api/subscriptions/admin/candidates  — list all candidate subscriptions (admin)
router.get('/admin/candidates', verifyToken,
  requireRole(['PLATFORM_ADMIN', 'FINANCE_ADMIN', 'SUPPORT_USER', 'ADMIN']),
  async (req, res) => {
    try {
      const { search = '', plan = '', page = 1, limit = 50 } = req.query;
      const offset = (parseInt(page) - 1) * parseInt(limit);

      const result = await pool.query(
        `SELECT c.candidate_id, u.full_name, u.email,
                cs.plan_code, cp.plan_name, cs.quiz_attempts_used,
                cp.quiz_limit, cs.period_start, cs.period_end, cs.status,
                cs.updated_at,
                CASE WHEN cp.quiz_limit = -1 THEN NULL
                     ELSE GREATEST(0, cp.quiz_limit - cs.quiz_attempts_used) END AS quizzes_remaining
         FROM candidates c
         JOIN users u ON u.id = c.user_id
         LEFT JOIN candidate_subscriptions cs ON cs.candidate_id = c.candidate_id
         LEFT JOIN candidate_plans cp ON cp.plan_code = cs.plan_code
         WHERE ($1 = '' OR u.full_name ILIKE '%' || $1 || '%' OR u.email ILIKE '%' || $1 || '%')
           AND ($2 = '' OR cs.plan_code = $2)
         ORDER BY cs.updated_at DESC NULLS LAST, u.full_name
         LIMIT $3 OFFSET $4`,
        [search, plan, parseInt(limit), offset]
      );

      res.json({ candidates: result.rows, page: parseInt(page), limit: parseInt(limit) });
    } catch (err) {
      console.error('admin candidates subscription list error:', err.message);
      res.status(500).json({ error: 'Server error.' });
    }
  }
);

// POST /api/subscriptions/admin/candidate/:candidate_id/change-plan  — admin changes any candidate's plan
router.post('/admin/candidate/:candidate_id/change-plan', verifyToken,
  requireRole(['PLATFORM_ADMIN', 'FINANCE_ADMIN', 'ADMIN']),
  async (req, res) => {
    const { candidate_id } = req.params;
    const { plan_code, reset_usage = true } = req.body;
    if (!plan_code) return res.status(400).json({ error: 'plan_code is required.' });
    const validPlans = ['FREE', 'BASIC', 'PREMIUM'];
    if (!validPlans.includes(plan_code)) return res.status(400).json({ error: 'Invalid plan_code.' });

    try {
      // Verify candidate exists
      const chk = await pool.query('SELECT candidate_id FROM candidates WHERE candidate_id = $1', [candidate_id]);
      if (!chk.rows.length) return res.status(404).json({ error: 'Candidate not found.' });

      const result = await pool.query(
        `INSERT INTO candidate_subscriptions
           (candidate_id, plan_code, quiz_attempts_used, period_start, period_end, status)
         VALUES ($1, $2, 0,
           date_trunc('month', NOW()),
           date_trunc('month', NOW()) + INTERVAL '1 month',
           'ACTIVE')
         ON CONFLICT (candidate_id) DO UPDATE
           SET plan_code          = EXCLUDED.plan_code,
               quiz_attempts_used = CASE WHEN $3 THEN 0
                                         ELSE candidate_subscriptions.quiz_attempts_used END,
               period_start       = date_trunc('month', NOW()),
               period_end         = date_trunc('month', NOW()) + INTERVAL '1 month',
               updated_at         = NOW()
         RETURNING *`,
        [candidate_id, plan_code, reset_usage]
      );

      res.json({ success: true, subscription: result.rows[0],
                 message: `Plan changed to ${plan_code} for candidate #${candidate_id}.` });
    } catch (err) {
      console.error('admin change-plan error:', err.message);
      res.status(500).json({ error: 'Server error.' });
    }
  }
);

// GET /api/subscriptions/candidate/me  — current candidate subscription status
router.get('/candidate/me', verifyToken, isCandidate, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT cs.id, cs.plan_code, cs.quiz_attempts_used, cs.period_start, cs.period_end,
              cs.status, cs.auto_renew,
              cp.plan_name, cp.quiz_limit, cp.price_inr, cp.features
       FROM candidates c
       JOIN candidate_subscriptions cs ON cs.candidate_id = c.candidate_id
       JOIN candidate_plans cp         ON cp.plan_code    = cs.plan_code
       WHERE c.user_id = $1 AND cs.status = 'ACTIVE'`,
      [req.user.id]
    );

    if (result.rows.length === 0) {
      return res.json({
        subscription: null,
        plan_code: 'FREE',
        message: 'No active subscription found. You are on the free tier.',
      });
    }

    const sub = result.rows[0];
    const remaining = sub.quiz_limit === -1 ? null : Math.max(0, sub.quiz_limit - sub.quiz_attempts_used);

    res.json({
      subscription: {
        ...sub,
        quizzes_remaining: remaining,
        is_unlimited: sub.quiz_limit === -1,
      },
    });
  } catch (err) {
    console.error('candidate subscription me error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
});

module.exports = router;
