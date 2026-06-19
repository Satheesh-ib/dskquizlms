'use strict';
const express = require('express');
const router  = express.Router();
const { createOffer, respondToOffer, getMyOffers, getEmployerOffers, generateOfferPdf } = require('../controllers/offerController');
const { verifyToken, isCandidate, isRecruiter, requireRole } = require('../middleware/authMiddleware');

router.post('/',              verifyToken, isRecruiter, createOffer);
router.get('/',               verifyToken, isRecruiter, getEmployerOffers);
router.get('/my',             verifyToken, isCandidate, getMyOffers);
router.patch('/:id/respond',  verifyToken, isCandidate, respondToOffer);

// ── PATCH /api/offers/:id — update letter template / signatory / notes ────────
router.patch('/:id', verifyToken, isRecruiter, async (req, res) => {
  const { id } = req.params;
  const {
    offer_letter_template, hr_signatory_name, hr_signatory_title,
    salary_breakdown, offer_notes,
  } = req.body;

  const valid = ['classic', 'modern', 'minimal'];
  const tpl   = valid.includes(offer_letter_template) ? offer_letter_template : undefined;

  try {
    const pool = require('../config/db');
    const result = await pool.query(
      `UPDATE offers
          SET offer_letter_template = COALESCE($1, offer_letter_template),
              hr_signatory_name     = COALESCE($2, hr_signatory_name),
              hr_signatory_title    = COALESCE($3, hr_signatory_title),
              salary_breakdown      = COALESCE($4::jsonb, salary_breakdown),
              offer_notes           = COALESCE($5, offer_notes),
              updated_at            = NOW()
        WHERE offer_id = $6
          AND job_id IN (SELECT job_id FROM jobs WHERE employer_id = $7)
        RETURNING offer_id`,
      [
        tpl || null,
        hr_signatory_name  || null,
        hr_signatory_title || null,
        salary_breakdown   ? JSON.stringify(salary_breakdown) : null,
        offer_notes        || null,
        id,
        req.user.employer_id,
      ]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Offer not found.' });
    res.json({ message: 'Offer updated.' });
  } catch (err) {
    console.error('patchOffer error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
});

// ── Offer letter PDF — employer, candidate, and platform admins can download ──
// ?template=classic|modern|minimal   (overrides the stored template)
router.get('/:id/pdf',
  verifyToken,
  requireRole(['EMPLOYER_ADMIN','RECRUITER','HIRING_MANAGER','CANDIDATE',
               'PLATFORM_ADMIN','FINANCE_ADMIN','VERIFICATION_OPS']),
  generateOfferPdf
);

module.exports = router;
