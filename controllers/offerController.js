'use strict';
const pool = require('../config/db');
const { sendMail, templates }    = require('../config/email');
const { createNotification }     = require('../utils/notify');
const { sendNotification }       = require('../utils/notifPrefs');

// ── POST /api/offers ──────────────────────────────────────────────────────────
const createOffer = async (req, res) => {
  const {
    application_id, ctc_offered, joining_date, expiry_date,
    offer_letter_template = 'classic',
    hr_signatory_name, hr_signatory_title,
    salary_breakdown, offer_notes,
  } = req.body;
  if (!application_id || !expiry_date)
    return res.status(400).json({ error: 'application_id and expiry_date are required.' });

  try {
    const appRes = await pool.query(
      `SELECT a.*, j.job_title, j.employer_id, j.job_id,
              c.candidate_id, u.id AS candidate_user_id,
              u.name AS candidate_name, u.email AS candidate_email
       FROM applications a
       JOIN jobs j ON j.job_id = a.job_id
       JOIN candidates c ON c.candidate_id = a.candidate_id
       JOIN users u ON u.id = c.user_id
       WHERE a.application_id = $1`,
      [application_id]
    );
    if (!appRes.rows[0]) return res.status(404).json({ error: 'Application not found.' });

    const app = appRes.rows[0];
    if (req.user.role_extended !== 'PLATFORM_ADMIN' && app.employer_id !== req.user.employer_id)
      return res.status(403).json({ error: 'Access denied.' });

    const expiresAt = new Date(expiry_date);
    const offerLink = `${process.env.PLATFORM_URL}/offers/${application_id}`;

    const validTemplates = ['classic', 'modern', 'minimal'];
    const tpl = validTemplates.includes(offer_letter_template) ? offer_letter_template : 'classic';

    const result = await pool.query(
      `INSERT INTO offers
         (application_id, job_id, candidate_id, ctc_offered, joining_date, expiry_date,
          offer_letter_template, hr_signatory_name, hr_signatory_title,
          salary_breakdown, offer_notes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING offer_id`,
      [
        application_id, app.job_id, app.candidate_id, ctc_offered||null,
        joining_date||null, expiresAt, tpl,
        hr_signatory_name||null, hr_signatory_title||null,
        salary_breakdown ? JSON.stringify(salary_breakdown) : null,
        offer_notes||null, req.user.id,
      ]
    );

    // Email + in-app → candidate (pref-gated on OFFER_RECEIVED)
    const expiryFmt = new Date(expiry_date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    setImmediate(() => sendNotification({
      recipient_id : app.candidate_user_id,
      notif_type   : 'OFFER_RECEIVED',
      title        : `🎊 You have an offer — ${app.job_title}`,
      body         : `An offer has been extended for <strong>${app.job_title}</strong>. Please review and respond before ${expiryFmt}.`,
      meta         : { application_id, job_id: app.job_id, offer_id: result.rows[0].offer_id },
      email_to     : app.candidate_email,
      email_tpl    : templates.offerReceived({
        candidateName : app.candidate_name,
        jobTitle      : app.job_title,
        employerName  : req.user.employer_id ? '' : 'JobConnect',
        offerLink,
        expiresAt,
      }),
    }));

    res.status(201).json({ offer_id: result.rows[0].offer_id, offer_link: offerLink });
  } catch (err) {
    console.error('createOffer error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── PATCH /api/offers/:id/respond  (candidate accepts / declines) ─────────────
const respondToOffer = async (req, res) => {
  const { action, response_message } = req.body;   // action: ACCEPTED | DECLINED
  if (!['ACCEPTED','DECLINED'].includes(action))
    return res.status(400).json({ error: 'action must be ACCEPTED or DECLINED.' });

  try {
    const cRes = await pool.query('SELECT candidate_id FROM candidates WHERE user_id = $1', [req.user.id]);
    if (!cRes.rows[0]) return res.status(404).json({ error: 'Profile not found.' });

    const result = await pool.query(
      `UPDATE offers SET status = $1, candidate_response = $2, responded_at = NOW(), updated_at = NOW()
       WHERE offer_id = $3 AND candidate_id = $4 AND status = 'PENDING' AND expiry_date >= CURRENT_DATE
       RETURNING offer_id, application_id`,
      [action, response_message||null, req.params.id, cRes.rows[0].candidate_id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Offer not found, already responded, or expired.' });

    if (action === 'ACCEPTED') {
      await pool.query(
        'UPDATE applications SET status = \'HIRED\' WHERE application_id = $1',
        [result.rows[0].application_id]
      );
    }
    res.json({ message: `Offer ${action.toLowerCase()}.` });
  } catch (err) {
    console.error('respondToOffer error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/offers/my  (candidate — own offers) ──────────────────────────────
const getMyOffers = async (req, res) => {
  try {
    const cRes = await pool.query('SELECT candidate_id FROM candidates WHERE user_id = $1', [req.user.id]);
    if (!cRes.rows[0]) return res.json({ offers: [] });

    const result = await pool.query(
      `SELECT o.*, j.job_title, e.company_name, e.logo_url
       FROM offers o
       JOIN jobs j ON j.job_id = o.job_id
       JOIN employers e ON e.employer_id = j.employer_id
       WHERE o.candidate_id = $1 ORDER BY o.created_at DESC`,
      [cRes.rows[0].candidate_id]
    );
    res.json({ offers: result.rows });
  } catch (err) {
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/offers  (employer — all offers scoped to their jobs) ─────────────
const getEmployerOffers = async (req, res) => {
  try {
    const { status, job_id } = req.query;
    const where = ['j.employer_id = $1'];
    const params = [req.user.employer_id];
    let idx = 2;

    if (status) { where.push(`o.status = $${idx++}`);  params.push(status); }
    if (job_id) { where.push(`o.job_id = $${idx++}`);  params.push(job_id); }

    const result = await pool.query(
      `SELECT o.offer_id, o.application_id, o.status, o.ctc_offered, o.joining_date,
              o.expiry_date, o.candidate_response, o.responded_at, o.created_at,
              j.job_title, j.job_id,
              u.name AS candidate_name, u.email AS candidate_email
       FROM offers o
       JOIN jobs j       ON j.job_id       = o.job_id
       JOIN candidates c ON c.candidate_id = o.candidate_id
       JOIN users u      ON u.id           = c.user_id
       WHERE ${where.join(' AND ')}
       ORDER BY o.created_at DESC`,
      params
    );
    res.json({ offers: result.rows });
  } catch (err) {
    console.error('getEmployerOffers error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/offers/:id/pdf  ──────────────────────────────────────────────────
// Query params:
//   template  — classic | modern | minimal  (overrides stored template)
//   preview   — 1  (adds a light "DRAFT" overlay; not yet implemented as watermark,
//                    just returns same PDF — extend if needed)
const generateOfferPdf = async (req, res) => {
  const { id } = req.params;
  const templateOverride = req.query.template;
  const caller           = req.user;

  try {
    // ── 1. Fetch offer + all related data in one query ──────────────────────
    const offerRes = await pool.query(
      `SELECT
         o.offer_id, o.application_id, o.ctc_offered, o.joining_date,
         o.expiry_date, o.status, o.created_at,
         o.offer_letter_template, o.hr_signatory_name, o.hr_signatory_title,
         o.salary_breakdown, o.offer_notes,

         -- job
         j.job_title, j.employment_type, j.work_mode, j.employer_id,
         jfm.function_name, dm.dept_name,

         -- employer
         e.company_name, e.gstin, e.cin_number, e.website, e.logo_url,

         -- employer HQ address
         el.address_line1, el.address_line2, el.pincode,
         ci_emp.city_name    AS emp_city_name,
         sd.subdivision_name AS emp_state_name,
         co_emp.country_name AS emp_country_name,

         -- candidate
         c.first_name, c.last_name, c.mobile,
         u.email AS candidate_email,
         ci_cand.city_name    AS cand_city_name,
         co_cand.country_name AS cand_country_name

       FROM offers o
       JOIN jobs j                ON j.job_id        = o.job_id
       JOIN employers e           ON e.employer_id   = j.employer_id
       LEFT JOIN employer_locations el
              ON el.employer_id = e.employer_id AND el.is_headquarters = TRUE
       LEFT JOIN cities_master ci_emp   ON ci_emp.city_id = el.city_id
       LEFT JOIN countries_master co_emp ON co_emp.iso2   = el.country_iso2
       LEFT JOIN subdivisions_master sd  ON sd.subdivision_id = el.subdivision_id
       JOIN candidates c          ON c.candidate_id  = o.candidate_id
       JOIN users u               ON u.id            = c.user_id
       LEFT JOIN cities_master ci_cand   ON ci_cand.city_id = c.current_city_id
       LEFT JOIN countries_master co_cand ON co_cand.iso2   = c.current_country_iso2
       LEFT JOIN job_functions_master jfm ON jfm.function_code = j.function_code
       LEFT JOIN departments_master dm    ON dm.dept_code      = j.dept_code
       WHERE o.offer_id = $1`,
      [id]
    );

    if (!offerRes.rows[0])
      return res.status(404).json({ error: 'Offer not found.' });

    const row = offerRes.rows[0];

    // ── 2. Access control ───────────────────────────────────────────────────
    const adminRoles = ['PLATFORM_ADMIN', 'FINANCE_ADMIN', 'VERIFICATION_OPS'];
    const isAdmin    = adminRoles.includes(caller.role_extended);
    const isOwnerEmp = caller.employer_id && caller.employer_id === row.employer_id;
    const isCand     = caller.role_extended === 'CANDIDATE';

    if (!isAdmin && !isOwnerEmp && !isCand)
      return res.status(403).json({ error: 'Access denied.' });

    // ── 3. Build data shape expected by the PDF generator ───────────────────
    const validTpls = ['classic', 'modern', 'minimal'];
    const template  = validTpls.includes(templateOverride) ? templateOverride
                    : (validTpls.includes(row.offer_letter_template) ? row.offer_letter_template : 'classic');

    const data = {
      offer: {
        offer_id              : row.offer_id,
        ctc_offered           : row.ctc_offered,
        joining_date          : row.joining_date,
        expiry_date           : row.expiry_date,
        status                : row.status,
        created_at            : row.created_at,
        hr_signatory_name     : row.hr_signatory_name,
        hr_signatory_title    : row.hr_signatory_title,
        salary_breakdown      : row.salary_breakdown,
        offer_notes           : row.offer_notes,
      },
      job: {
        job_title       : row.job_title,
        employment_type : row.employment_type,
        work_mode       : row.work_mode,
        dept_name       : row.dept_name,
        function_name   : row.function_name,
      },
      employer: {
        company_name : row.company_name,
        gstin        : row.gstin,
        cin_number   : row.cin_number,
        website      : row.website,
        logo_url     : row.logo_url,
      },
      employer_addr: {
        address_line1 : row.address_line1 || '',
        address_line2 : row.address_line2 || '',
        city_name     : row.emp_city_name  || '',
        state_name    : row.emp_state_name || '',
        country_name  : row.emp_country_name || '',
        pincode       : row.pincode        || '',
      },
      candidate: {
        first_name   : row.first_name,
        last_name    : row.last_name,
        mobile       : row.mobile,
        email        : row.candidate_email,
        city_name    : row.cand_city_name    || '',
        country_name : row.cand_country_name || '',
      },
    };

    // ── 4. Generate PDF ──────────────────────────────────────────────────────
    const { buildOfferLetterPdf } = require('../utils/offerLetterPdf');
    const pdfBuffer = await buildOfferLetterPdf(data, template);

    const filename = `OfferLetter-${row.company_name.replace(/\s+/g, '_')}-${row.job_title.replace(/\s+/g, '_')}.pdf`;
    res.setHeader('Content-Type',        'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length',      pdfBuffer.length);
    res.end(pdfBuffer);

  } catch (err) {
    console.error('generateOfferPdf error:', err.message);
    res.status(500).json({ error: 'Could not generate offer letter PDF.' });
  }
};

module.exports = { createOffer, respondToOffer, getMyOffers, getEmployerOffers, generateOfferPdf };
