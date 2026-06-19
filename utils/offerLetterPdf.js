'use strict';
/**
 * offerLetterPdf.js
 * Generates a professional Offer Letter PDF in three visual templates.
 *
 * Usage:
 *   const { buildOfferLetterPdf } = require('./offerLetterPdf');
 *   const buffer = await buildOfferLetterPdf(data, template);   // template: 'classic'|'modern'|'minimal'
 *
 * Expected data shape:
 *   offer          — offer_id, ctc_offered, joining_date, expiry_date, status,
 *                    hr_signatory_name, hr_signatory_title, salary_breakdown (obj|null),
 *                    offer_notes, created_at
 *   job            — job_title, employment_type, work_mode, dept_name, function_name
 *   employer       — company_name, gstin, cin_number, website, logo_path (local path|null)
 *   employer_addr  — address_line1, address_line2, city_name, state_name, country_name, pincode
 *   candidate      — first_name, last_name, email, mobile, city_name, country_name
 */

const PDFDocument = require('pdfkit');
const fs          = require('fs');
const path        = require('path');

// ── Constants ─────────────────────────────────────────────────────────────────
const A4W  = 595.28;
const A4H  = 841.89;
const ML   = 55;          // left margin
const MR   = 55;          // right margin
const CW   = A4W - ML - MR;  // content width

// ── Colour palettes per template ─────────────────────────────────────────────
const PALETTES = {
  classic: {
    primary   : '#1F3864',
    accent    : '#C5A028',   // gold accent
    text      : '#111827',
    muted     : '#4B5563',
    light     : '#F3F4F6',
    border    : '#D1D5DB',
    white     : '#FFFFFF',
    tableHead : '#1F3864',
    tableAlt  : '#EFF6FF',
  },
  modern: {
    primary   : '#0F172A',
    accent    : '#2563EB',
    text      : '#111827',
    muted     : '#64748B',
    light     : '#F8FAFC',
    border    : '#E2E8F0',
    white     : '#FFFFFF',
    tableHead : '#2563EB',
    tableAlt  : '#EFF6FF',
  },
  minimal: {
    primary   : '#111827',
    accent    : '#059669',   // emerald
    text      : '#111827',
    muted     : '#6B7280',
    light     : '#F9FAFB',
    border    : '#E5E7EB',
    white     : '#FFFFFF',
    tableHead : '#111827',
    tableAlt  : '#F0FDF4',
  },
};

// ── Helpers ───────────────────────────────────────────────────────────────────
function fmtDate(val) {
  if (!val) return '—';
  try {
    return new Date(val).toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric' });
  } catch { return String(val); }
}

function fmtCTC(val, breakdown) {
  if (!val) return '—';
  const n = parseFloat(val);
  const lpa = (n / 100000).toFixed(2);
  return `₹${Number(n).toLocaleString('en-IN')} per annum (${lpa} LPA)`;
}

function initials(name) {
  return (name || '').split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() || '').join('');
}

function wrap(doc, text, x, y, w, lineH) {
  doc.text(text, x, y, { width: w, lineGap: lineH || 2 });
  return doc.y;
}

// ── Logo loader ───────────────────────────────────────────────────────────────
// Returns local disk path if resolvable, else null (caller draws initials instead)
function resolveLogoPath(logoUrl) {
  if (!logoUrl) return null;
  // Local upload: /uploads/logos/xyz.png  →  <cwd>/uploads/logos/xyz.png
  if (logoUrl.startsWith('/uploads/')) {
    const p = path.join(process.cwd(), logoUrl);
    return fs.existsSync(p) ? p : null;
  }
  return null;
}

// ── Master builder ────────────────────────────────────────────────────────────
function buildOfferLetterPdf(data, template = 'classic') {
  return new Promise((resolve, reject) => {
    try {
      const P   = PALETTES[template] || PALETTES.classic;
      const doc = new PDFDocument({
        size   : 'A4',
        margins: { top: 0, bottom: 0, left: 0, right: 0 },   // we manage margins manually
        info   : {
          Title  : `Offer Letter — ${data.job.job_title}`,
          Author : data.employer.company_name,
          Subject: 'Letter of Offer',
        },
        compress: true,
      });

      const chunks = [];
      doc.on('data',  c => chunks.push(c));
      doc.on('end',   () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      if (template === 'modern')   _drawModern(doc, data, P);
      else if (template === 'minimal') _drawMinimal(doc, data, P);
      else                         _drawClassic(doc, data, P);

      doc.end();
    } catch (e) { reject(e); }
  });
}

// ══════════════════════════════════════════════════════════════════════════════
//  TEMPLATE 1 — CLASSIC
//  Navy header band · gold accents · formal two-column meta block · footer line
// ══════════════════════════════════════════════════════════════════════════════
function _drawClassic(doc, data, P) {
  const { offer, job, employer, employer_addr, candidate } = data;
  let y = 0;

  // ── Header band ─────────────────────────────────────────────────────────────
  doc.rect(0, 0, A4W, 90).fill(P.primary);

  // Logo / initials (left)
  const logoPath = resolveLogoPath(employer.logo_url);
  if (logoPath) {
    try {
      doc.image(logoPath, ML, 18, { width: 52, height: 52, fit: [52, 52] });
    } catch { _drawInitialsBox(doc, employer.company_name, ML, 18, P.accent, P.white); }
  } else {
    _drawInitialsBox(doc, employer.company_name, ML, 18, P.accent, P.white);
  }

  // Company name + tagline (middle of header)
  doc.font('Helvetica-Bold').fontSize(18).fillColor(P.white)
     .text(employer.company_name, ML + 66, 26, { width: CW - 66, lineBreak: false });
  doc.font('Helvetica').fontSize(9).fillColor('#93C5FD')
     .text(employer.website || '', ML + 66, 48, { width: CW - 66, lineBreak: false });

  // "LETTER OF OFFER" label (right)
  doc.font('Helvetica-Bold').fontSize(10).fillColor(P.accent)
     .text('LETTER OF OFFER', A4W - MR - 110, 30, { width: 110, align: 'right' });

  y = 110;

  // ── Address strip (two columns) ──────────────────────────────────────────────
  const halfW = CW / 2 - 10;

  // Left: employer address
  doc.font('Helvetica-Bold').fontSize(8.5).fillColor(P.muted)
     .text('FROM', ML, y);
  y += 13;
  const empAddr = [
    employer.company_name,
    employer_addr.address_line1,
    employer_addr.address_line2,
    [employer_addr.city_name, employer_addr.state_name].filter(Boolean).join(', '),
    [employer_addr.country_name, employer_addr.pincode].filter(Boolean).join(' — '),
    employer.gstin ? `GSTIN: ${employer.gstin}` : null,
  ].filter(Boolean);
  doc.font('Helvetica').fontSize(9).fillColor(P.text);
  empAddr.forEach(line => { doc.text(line, ML, y, { width: halfW }); y += 12; });

  // Right: candidate address
  const rightX = ML + CW / 2 + 10;
  let ry = 110 + 13;
  doc.font('Helvetica-Bold').fontSize(8.5).fillColor(P.muted)
     .text('TO', rightX, 110);
  const candAddr = [
    `${candidate.first_name} ${candidate.last_name}`,
    candidate.mobile || null,
    candidate.email,
    [candidate.city_name, candidate.country_name].filter(Boolean).join(', '),
  ].filter(Boolean);
  doc.font('Helvetica').fontSize(9).fillColor(P.text);
  candAddr.forEach(line => { doc.text(line, rightX, ry, { width: halfW }); ry += 12; });

  y = Math.max(y, ry) + 10;

  // Ref + Date row
  doc.moveTo(ML, y).lineTo(A4W - MR, y).lineWidth(1).strokeColor(P.accent).stroke();
  y += 8;
  const refNo = `REF/OL/${offer.offer_id}/${new Date().getFullYear()}`;
  doc.font('Helvetica').fontSize(9).fillColor(P.muted)
     .text(`Ref: ${refNo}`, ML, y)
     .text(`Date: ${fmtDate(offer.created_at)}`, ML, y, { width: CW, align: 'right' });
  y += 22;

  // ── Subject ──────────────────────────────────────────────────────────────────
  doc.font('Helvetica-Bold').fontSize(12).fillColor(P.primary)
     .text(`Subject: Offer of Employment — ${job.job_title}`, ML, y, { width: CW });
  y += 22;

  // ── Salutation + body ─────────────────────────────────────────────────────────
  doc.font('Helvetica').fontSize(10).fillColor(P.text)
     .text(`Dear ${candidate.first_name},`, ML, y);
  y += 16;

  const body1 = `We are pleased to extend this offer of employment to you for the position of ${job.job_title} at ${employer.company_name}. After reviewing your qualifications and experience, we are confident that you will be a valuable addition to our team.`;
  doc.text(body1, ML, y, { width: CW, align: 'justify', lineGap: 2 });
  y = doc.y + 12;

  const body2 = `This offer is subject to satisfactory completion of background verification and any other pre-employment checks as required by ${employer.company_name}. Please review the terms set out below carefully.`;
  doc.text(body2, ML, y, { width: CW, align: 'justify', lineGap: 2 });
  y = doc.y + 16;

  // ── Key terms table ──────────────────────────────────────────────────────────
  y = _drawTermsTable(doc, offer, job, employer_addr, P, y);
  y += 10;

  // ── Salary breakdown (if provided) ───────────────────────────────────────────
  if (offer.salary_breakdown && typeof offer.salary_breakdown === 'object') {
    y = _drawSalaryBreakdown(doc, offer.salary_breakdown, offer.ctc_offered, P, y);
    y += 10;
  }

  // ── Custom notes ─────────────────────────────────────────────────────────────
  if (offer.offer_notes) {
    doc.font('Helvetica').fontSize(10).fillColor(P.text)
       .text(offer.offer_notes, ML, y, { width: CW, align: 'justify', lineGap: 2 });
    y = doc.y + 14;
  }

  // ── Acceptance ───────────────────────────────────────────────────────────────
  const acceptance = `Please confirm your acceptance of this offer by signing and returning a copy of this letter no later than ${fmtDate(offer.expiry_date)}. Failure to respond by this date may result in the offer being withdrawn.`;
  doc.font('Helvetica').fontSize(10).fillColor(P.text)
     .text(acceptance, ML, y, { width: CW, align: 'justify', lineGap: 2 });
  y = doc.y + 20;

  // ── Signature block ──────────────────────────────────────────────────────────
  y = _drawSignatureBlock(doc, offer, employer, P, y);

  // ── Acceptance acknowledgement ───────────────────────────────────────────────
  _drawAcceptanceBlock(doc, candidate, P, y + 20);

  // ── Footer ───────────────────────────────────────────────────────────────────
  _drawFooter(doc, employer, P, 'classic');
}

// ══════════════════════════════════════════════════════════════════════════════
//  TEMPLATE 2 — MODERN
//  Full-width blue header · two-column letterhead · color-coded table header
// ══════════════════════════════════════════════════════════════════════════════
function _drawModern(doc, data, P) {
  const { offer, job, employer, employer_addr, candidate } = data;

  // ── Full-width header ────────────────────────────────────────────────────────
  doc.rect(0, 0, A4W, 110).fill(P.primary);

  // Accent bar (bottom of header)
  doc.rect(0, 100, A4W, 10).fill(P.accent);

  // Logo / initials
  const logoPath = resolveLogoPath(employer.logo_url);
  if (logoPath) {
    try { doc.image(logoPath, ML, 20, { width: 56, height: 56, fit: [56, 56] }); }
    catch { _drawInitialsBox(doc, employer.company_name, ML, 20, P.accent, P.white); }
  } else {
    _drawInitialsBox(doc, employer.company_name, ML, 20, P.accent, P.white);
  }

  doc.font('Helvetica-Bold').fontSize(20).fillColor(P.white)
     .text(employer.company_name, ML + 72, 24, { width: CW - 72 - 100 });
  if (employer.website) {
    doc.font('Helvetica').fontSize(9).fillColor('#93C5FD')
       .text(employer.website, ML + 72, 50);
  }

  // "OFFER LETTER" badge (right)
  doc.roundedRect(A4W - MR - 110, 22, 110, 32, 6).fill(P.accent);
  doc.font('Helvetica-Bold').fontSize(11).fillColor(P.white)
     .text('OFFER LETTER', A4W - MR - 110, 32, { width: 110, align: 'center' });

  let y = 128;

  // ── Meta grid (candidate | date | ref) ───────────────────────────────────────
  const thirds = CW / 3;
  const metaItems = [
    { label: 'Candidate',  value: `${candidate.first_name} ${candidate.last_name}` },
    { label: 'Date',       value: fmtDate(offer.created_at) },
    { label: 'Offer Ref',  value: `OL-${offer.offer_id}-${new Date().getFullYear()}` },
  ];
  metaItems.forEach((m, i) => {
    const mx = ML + i * thirds;
    doc.rect(mx, y, thirds - 4, 36).fill(P.light);
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor(P.accent)
       .text(m.label.toUpperCase(), mx + 8, y + 6, { width: thirds - 16 });
    doc.font('Helvetica').fontSize(9).fillColor(P.text)
       .text(m.value, mx + 8, y + 17, { width: thirds - 16 });
  });
  y += 48;

  // ── Subject ──────────────────────────────────────────────────────────────────
  doc.rect(ML, y, 4, 22).fill(P.accent);
  doc.font('Helvetica-Bold').fontSize(13).fillColor(P.primary)
     .text(`Offer of Employment — ${job.job_title}`, ML + 12, y + 4, { width: CW - 12 });
  y += 32;

  // Salutation
  doc.font('Helvetica').fontSize(10.5).fillColor(P.text)
     .text(`Dear ${candidate.first_name},`, ML, y);
  y += 16;

  const body1 = `We are delighted to offer you the position of ${job.job_title} with ${employer.company_name}. Following a thorough evaluation process, we believe you have the skills and experience to make a meaningful contribution to our organisation.`;
  doc.text(body1, ML, y, { width: CW, align: 'justify', lineGap: 2 });
  y = doc.y + 14;

  // Terms of employment heading
  doc.font('Helvetica-Bold').fontSize(11).fillColor(P.accent)
     .text('Terms of Employment', ML, y);
  doc.moveTo(ML, doc.y + 2).lineTo(A4W - MR, doc.y + 2)
     .lineWidth(0.5).strokeColor(P.border).stroke();
  y = doc.y + 10;

  y = _drawTermsTable(doc, offer, job, employer_addr, P, y);
  y += 10;

  if (offer.salary_breakdown && typeof offer.salary_breakdown === 'object') {
    doc.font('Helvetica-Bold').fontSize(11).fillColor(P.accent).text('Compensation Breakdown', ML, y);
    doc.moveTo(ML, doc.y + 2).lineTo(A4W - MR, doc.y + 2)
       .lineWidth(0.5).strokeColor(P.border).stroke();
    y = doc.y + 10;
    y = _drawSalaryBreakdown(doc, offer.salary_breakdown, offer.ctc_offered, P, y);
    y += 10;
  }

  if (offer.offer_notes) {
    doc.font('Helvetica-Bold').fontSize(11).fillColor(P.accent).text('Additional Terms', ML, y);
    doc.moveTo(ML, doc.y + 2).lineTo(A4W - MR, doc.y + 2)
       .lineWidth(0.5).strokeColor(P.border).stroke();
    y = doc.y + 10;
    doc.font('Helvetica').fontSize(10).fillColor(P.text)
       .text(offer.offer_notes, ML, y, { width: CW, lineGap: 2 });
    y = doc.y + 14;
  }

  const acceptance = `Kindly confirm your acceptance of this offer by ${fmtDate(offer.expiry_date)}. We look forward to welcoming you to the team.`;
  doc.font('Helvetica').fontSize(10).fillColor(P.text)
     .text(acceptance, ML, y, { width: CW, align: 'justify' });
  y = doc.y + 20;

  y = _drawSignatureBlock(doc, offer, employer, P, y);
  _drawAcceptanceBlock(doc, candidate, P, y + 20);
  _drawFooter(doc, employer, P, 'modern');
}

// ══════════════════════════════════════════════════════════════════════════════
//  TEMPLATE 3 — MINIMAL
//  Clean white · emerald accents · generous whitespace · simple line dividers
// ══════════════════════════════════════════════════════════════════════════════
function _drawMinimal(doc, data, P) {
  const { offer, job, employer, employer_addr, candidate } = data;
  let y = ML;

  // ── Minimal letterhead ───────────────────────────────────────────────────────
  // Top accent line
  doc.rect(0, 0, A4W, 5).fill(P.accent);

  // Logo / initials (small, left)
  const logoPath = resolveLogoPath(employer.logo_url);
  if (logoPath) {
    try { doc.image(logoPath, ML, y + 14, { width: 40, height: 40, fit: [40, 40] }); }
    catch { _drawInitialsBox(doc, employer.company_name, ML, y + 14, P.accent, P.white, 40); }
  } else {
    _drawInitialsBox(doc, employer.company_name, ML, y + 14, P.accent, P.white, 40);
  }

  doc.font('Helvetica-Bold').fontSize(14).fillColor(P.primary)
     .text(employer.company_name, ML + 52, y + 18, { width: CW - 52 - 100 });
  if (employer.website) {
    doc.font('Helvetica').fontSize(8).fillColor(P.muted)
       .text(employer.website, ML + 52, y + 35);
  }

  // Right: compact address
  const addrLines = [
    employer_addr.address_line1,
    [employer_addr.city_name, employer_addr.pincode].filter(Boolean).join(' '),
    employer_addr.country_name,
  ].filter(Boolean);
  doc.font('Helvetica').fontSize(8).fillColor(P.muted);
  let ay = y + 16;
  addrLines.forEach(l => { doc.text(l, A4W - MR - 130, ay, { width: 130, align: 'right' }); ay += 11; });

  y += 70;
  doc.moveTo(ML, y).lineTo(A4W - MR, y).lineWidth(1).strokeColor(P.accent).stroke();
  y += 16;

  // Date + ref
  doc.font('Helvetica').fontSize(9).fillColor(P.muted)
     .text(fmtDate(offer.created_at), ML, y)
     .text(`Ref: OL-${offer.offer_id}/${new Date().getFullYear()}`, ML, y, { width: CW, align: 'right' });
  y += 22;

  // Candidate
  doc.font('Helvetica-Bold').fontSize(10).fillColor(P.text)
     .text(`${candidate.first_name} ${candidate.last_name}`, ML, y);
  y += 13;
  doc.font('Helvetica').fontSize(9).fillColor(P.muted)
     .text([candidate.email, candidate.mobile].filter(Boolean).join('  ·  '), ML, y);
  y += 22;

  // Subject
  doc.font('Helvetica-Bold').fontSize(13).fillColor(P.primary)
     .text(`Letter of Offer — ${job.job_title}`, ML, y, { width: CW });
  y = doc.y + 16;

  // Body
  doc.font('Helvetica').fontSize(10).fillColor(P.text)
     .text(`Dear ${candidate.first_name},`, ML, y);
  y += 14;

  const body = `We are pleased to offer you the role of ${job.job_title} at ${employer.company_name}. Please find the key terms of your employment outlined below.`;
  doc.text(body, ML, y, { width: CW, lineGap: 2 });
  y = doc.y + 18;

  y = _drawTermsTable(doc, offer, job, employer_addr, P, y);
  y += 10;

  if (offer.salary_breakdown && typeof offer.salary_breakdown === 'object') {
    y = _drawSalaryBreakdown(doc, offer.salary_breakdown, offer.ctc_offered, P, y);
    y += 10;
  }

  if (offer.offer_notes) {
    doc.font('Helvetica').fontSize(10).fillColor(P.text)
       .text(offer.offer_notes, ML, y, { width: CW, lineGap: 2 });
    y = doc.y + 14;
  }

  doc.font('Helvetica').fontSize(10).fillColor(P.text)
     .text(`This offer is valid until ${fmtDate(offer.expiry_date)}. Please sign and return a copy to accept.`, ML, y, { width: CW });
  y = doc.y + 22;

  y = _drawSignatureBlock(doc, offer, employer, P, y);
  _drawAcceptanceBlock(doc, candidate, P, y + 20);
  _drawFooter(doc, employer, P, 'minimal');
}

// ══════════════════════════════════════════════════════════════════════════════
//  SHARED DRAWING HELPERS
// ══════════════════════════════════════════════════════════════════════════════

/** Coloured initials square (fallback when logo unavailable) */
function _drawInitialsBox(doc, name, x, y, bgColor, textColor, size = 52) {
  doc.roundedRect(x, y, size, size, 6).fill(bgColor);
  doc.font('Helvetica-Bold')
     .fontSize(size * 0.38)
     .fillColor(textColor)
     .text(initials(name), x, y + size * 0.26, { width: size, align: 'center' });
}

/** Key Employment Terms table */
function _drawTermsTable(doc, offer, job, employer_addr, P, startY) {
  const rows = [
    ['Position',          job.job_title || '—'],
    ['Department',        job.dept_name || job.function_name || '—'],
    ['Employment Type',   (job.employment_type || '').replace(/_/g, ' ') || '—'],
    ['Work Mode',         (job.work_mode || '').replace(/_/g, ' ') || '—'],
    ['Work Location',     employer_addr.city_name || employer_addr.country_name || '—'],
    ['Date of Joining',   fmtDate(offer.joining_date)],
    ['Annual CTC',        offer.ctc_offered ? fmtCTC(offer.ctc_offered) : '—'],
    ['Offer Validity',    fmtDate(offer.expiry_date)],
  ].filter(([, v]) => v !== '—');   // skip empty rows

  const colLabelW = 160;
  const colValW   = CW - colLabelW;
  const rowH      = 22;

  // Table header
  doc.rect(ML, startY, CW, 26).fill(P.tableHead);
  doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#FFFFFF')
     .text('KEY EMPLOYMENT TERMS', ML + 10, startY + 8, { width: CW - 20 });
  let y = startY + 26;

  rows.forEach(([label, value], i) => {
    const rowBg = i % 2 === 0 ? P.white : P.tableAlt;
    doc.rect(ML, y, CW, rowH).fill(rowBg);

    // Subtle left border on label column
    doc.rect(ML, y, colLabelW, rowH).fill(i % 2 === 0 ? P.light : P.tableAlt);

    doc.font('Helvetica-Bold').fontSize(9).fillColor(P.muted)
       .text(label, ML + 8, y + 7, { width: colLabelW - 16 });
    doc.font('Helvetica').fontSize(9).fillColor(P.text)
       .text(value, ML + colLabelW + 8, y + 7, { width: colValW - 16 });
    y += rowH;
  });

  // Bottom border
  doc.moveTo(ML, y).lineTo(A4W - MR, y).lineWidth(0.5).strokeColor(P.border).stroke();
  return y + 4;
}

/** Salary breakdown table */
function _drawSalaryBreakdown(doc, breakdown, totalCTC, P, startY) {
  const LABELS = {
    basic      : 'Basic Salary',
    hra        : 'House Rent Allowance (HRA)',
    transport  : 'Transport Allowance',
    medical    : 'Medical Allowance',
    special    : 'Special Allowance',
    pf         : 'Provident Fund (Employer)',
    gratuity   : 'Gratuity',
    bonus      : 'Performance Bonus',
    lta        : 'Leave Travel Allowance (LTA)',
    other      : 'Other Allowances',
  };

  const items = Object.entries(breakdown)
    .filter(([, v]) => parseFloat(v) > 0)
    .map(([k, v]) => [LABELS[k] || k, parseFloat(v)]);

  if (!items.length) return startY;

  const colW    = CW / 2;
  const rowH    = 20;

  doc.rect(ML, startY, CW, 24).fill(P.tableHead);
  doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#FFFFFF')
     .text('COMPENSATION BREAKDOWN (ANNUAL)', ML + 10, startY + 7);
  let y = startY + 24;

  items.forEach(([label, amt], i) => {
    const bg = i % 2 === 0 ? P.white : P.tableAlt;
    doc.rect(ML, y, CW, rowH).fill(bg);
    doc.font('Helvetica').fontSize(9).fillColor(P.muted)
       .text(label, ML + 8, y + 6, { width: colW - 16 });
    doc.font('Helvetica').fontSize(9).fillColor(P.text)
       .text(`₹${amt.toLocaleString('en-IN')}`, ML + colW, y + 6, { width: colW - 8, align: 'right' });
    y += rowH;
  });

  // Total row
  doc.rect(ML, y, CW, 24).fill(P.tableHead);
  doc.font('Helvetica-Bold').fontSize(10).fillColor('#FFFFFF')
     .text('Total CTC', ML + 8, y + 7);
  doc.font('Helvetica-Bold').fontSize(10).fillColor('#FFFFFF')
     .text(totalCTC ? `₹${Number(totalCTC).toLocaleString('en-IN')}` : '—',
           ML + colW, y + 7, { width: colW - 8, align: 'right' });
  y += 24;

  doc.moveTo(ML, y).lineTo(A4W - MR, y).lineWidth(0.5).strokeColor(P.border).stroke();
  return y + 4;
}

/** Signature block (company HR) + acknowledgement line */
function _drawSignatureBlock(doc, offer, employer, P, startY) {
  let y = startY;
  doc.font('Helvetica').fontSize(10).fillColor(P.text)
     .text('Yours sincerely,', ML, y);
  y += 14;

  doc.font('Helvetica-Bold').fontSize(10).fillColor(P.primary)
     .text(offer.hr_signatory_name || 'Authorised Signatory', ML, y);
  y += 14;
  doc.font('Helvetica').fontSize(9).fillColor(P.muted)
     .text(offer.hr_signatory_title || 'Human Resources', ML, y);
  y += 12;
  doc.font('Helvetica').fontSize(9).fillColor(P.muted)
     .text(employer.company_name, ML, y);
  y += 20;

  // Signature placeholder line
  doc.moveTo(ML, y).lineTo(ML + 160, y).lineWidth(0.8).strokeColor(P.border).stroke();
  y += 6;
  doc.font('Helvetica').fontSize(8).fillColor(P.muted)
     .text('Signature & Seal', ML, y);
  return y + 18;
}

/** Candidate acceptance block at the bottom */
function _drawAcceptanceBlock(doc, candidate, P, startY) {
  let y = startY;
  // Light box
  doc.rect(ML, y, CW, 80).lineWidth(0.8).strokeColor(P.border).stroke();
  y += 10;
  doc.font('Helvetica-Bold').fontSize(9.5).fillColor(P.primary)
     .text('CANDIDATE ACCEPTANCE', ML + 10, y);
  y += 14;
  doc.font('Helvetica').fontSize(9).fillColor(P.muted)
     .text('I, the undersigned, hereby accept the offer of employment on the terms and conditions stated above.', ML + 10, y, { width: CW - 20 });
  y += 22;

  const cols = [
    { label: 'Signature', x: ML + 10, w: 120 },
    { label: 'Date',      x: ML + CW / 2 - 50, w: 100 },
  ];
  cols.forEach(col => {
    doc.moveTo(col.x, y).lineTo(col.x + col.w, y).lineWidth(0.8).strokeColor(P.border).stroke();
    doc.font('Helvetica').fontSize(8).fillColor(P.muted)
       .text(col.label, col.x, y + 4);
  });
}

/** Slim footer */
function _drawFooter(doc, employer, P, template) {
  const footerY = A4H - 36;
  doc.rect(0, footerY, A4W, 36)
     .fill(template === 'minimal' ? P.light : P.primary);

  const fg = template === 'minimal' ? P.muted : '#93C5FD';
  doc.font('Helvetica').fontSize(7.5).fillColor(fg)
     .text(
       `${employer.company_name}  ·  ${employer.website || ''}  ·  Confidential — for addressee only`,
       ML, footerY + 13, { width: CW, align: 'center' }
     );
}

module.exports = { buildOfferLetterPdf };
