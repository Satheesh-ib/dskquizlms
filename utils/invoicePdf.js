'use strict';
/**
 * invoicePdf.js
 * Generates a professional A4 Tax Invoice PDF for employer subscriptions.
 *
 * Usage:
 *   const { buildInvoicePdf } = require('./invoicePdf');
 *   const buffer = await buildInvoicePdf(invoiceData);
 *
 * invoiceData shape (all strings unless noted):
 *   invoice_number, status, created_at (Date|str), due_date (Date|str), paid_at (Date|str|null),
 *   amount (number), tax_amount (number), total_amount (number), payment_ref (str|null),
 *   plan_name, billing_cycle,
 *   company_name, gstin (str|null), website (str|null), city_name (str|null), country_name (str|null),
 *   logo_url — NOT used here (binary fetch is complex); we print initials instead
 */

const PDFDocument = require('pdfkit');

// ── Colour palette ────────────────────────────────────────────────────────────
const C = {
  brand   : '#1F3864',   // deep navy  — header bar, accents
  accent  : '#2563EB',   // blue       — invoice label, links
  green   : '#16A34A',   // PAID badge
  yellow  : '#D97706',   // PENDING badge
  red     : '#DC2626',   // OVERDUE badge
  gray    : '#64748B',   // secondary text
  light   : '#F1F5F9',   // table alt row, box background
  border  : '#CBD5E1',   // lines, table borders
  black   : '#0F172A',   // primary text
  white   : '#FFFFFF',
};

const PAGE_W  = 595.28;   // A4 width  in pt
const PAGE_H  = 841.89;   // A4 height in pt
const MARGIN  = 50;
const COL_W   = PAGE_W - MARGIN * 2;

// ── Helpers ───────────────────────────────────────────────────────────────────
function fmtDate(val) {
  if (!val) return '—';
  const d = new Date(val);
  if (isNaN(d)) return String(val);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function fmtINR(num) {
  const n = parseFloat(num) || 0;
  return '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function statusColor(status) {
  switch ((status || '').toUpperCase()) {
    case 'PAID'      : return C.green;
    case 'PENDING'   : return C.yellow;
    case 'OVERDUE'   : return C.red;
    case 'CANCELLED' : return C.gray;
    default          : return C.gray;
  }
}

// ── Main builder ──────────────────────────────────────────────────────────────
/**
 * Returns a Promise<Buffer> containing the PDF bytes.
 */
function buildInvoicePdf(inv) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size    : 'A4',
        margins : { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN },
        info    : {
          Title   : `Invoice ${inv.invoice_number}`,
          Author  : 'JobPortal Platform',
          Subject : 'Tax Invoice',
        },
        compress: true,
      });

      const chunks = [];
      doc.on('data',  c => chunks.push(c));
      doc.on('end',   () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      _drawPage(doc, inv);

      doc.end();
    } catch (e) {
      reject(e);
    }
  });
}

// ── Page drawing ──────────────────────────────────────────────────────────────
function _drawPage(doc, inv) {
  let y = MARGIN;

  // ── Header bar ──────────────────────────────────────────────────────────────
  doc.rect(0, 0, PAGE_W, 80).fill(C.brand);

  // Platform name (left)
  doc.font('Helvetica-Bold').fontSize(22).fillColor(C.white)
     .text('JobPortal', MARGIN, 22, { continued: true })
     .font('Helvetica').fillColor('#93C5FD').text(' Platform');

  // "TAX INVOICE" label (right)
  doc.font('Helvetica-Bold').fontSize(11).fillColor(C.white)
     .text('TAX INVOICE', PAGE_W - MARGIN - 90, 26, { width: 90, align: 'right' });

  doc.font('Helvetica').fontSize(9).fillColor('#93C5FD')
     .text('Original for Recipient', PAGE_W - MARGIN - 90, 40, { width: 90, align: 'right' });

  y = 100;

  // ── Invoice meta + Bill To ──────────────────────────────────────────────────
  // Left column: Bill To
  const leftX  = MARGIN;
  const rightX = PAGE_W / 2 + 10;

  doc.font('Helvetica-Bold').fontSize(9).fillColor(C.gray)
     .text('BILL TO', leftX, y);
  y += 14;

  doc.font('Helvetica-Bold').fontSize(13).fillColor(C.black)
     .text(inv.company_name || 'Company', leftX, y, { width: PAGE_W / 2 - 20 });
  y += 16;

  if (inv.gstin) {
    doc.font('Helvetica').fontSize(9).fillColor(C.gray)
       .text(`GSTIN: ${inv.gstin}`, leftX, y);
    y += 13;
  }
  if (inv.city_name || inv.country_name) {
    doc.font('Helvetica').fontSize(9).fillColor(C.gray)
       .text([inv.city_name, inv.country_name].filter(Boolean).join(', '), leftX, y);
    y += 13;
  }
  if (inv.website) {
    doc.font('Helvetica').fontSize(9).fillColor(C.accent)
       .text(inv.website, leftX, y);
    y += 13;
  }

  // Right column: Invoice details box
  const boxY = 100;
  const boxH = 90;
  doc.roundedRect(rightX, boxY, COL_W / 2, boxH, 6)
     .lineWidth(0.8).strokeColor(C.border).stroke();

  const metaRows = [
    ['Invoice Number', inv.invoice_number || '—'],
    ['Invoice Date',   fmtDate(inv.created_at)],
    ['Due Date',       fmtDate(inv.due_date)],
    ['Status',         (inv.status || '').toUpperCase()],
  ];
  if (inv.paid_at) metaRows.push(['Paid On', fmtDate(inv.paid_at)]);
  if (inv.payment_ref) metaRows.push(['Payment Ref', inv.payment_ref]);

  let my = boxY + 10;
  metaRows.forEach(([label, val]) => {
    doc.font('Helvetica').fontSize(8.5).fillColor(C.gray)
       .text(label + ':', rightX + 10, my, { width: 80 });

    const color = label === 'Status' ? statusColor(val) : C.black;
    const bold  = label === 'Invoice Number' || label === 'Status';
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica')
       .fontSize(8.5).fillColor(color)
       .text(val, rightX + 100, my, { width: COL_W / 2 - 115 });
    my += 14;
  });

  y = Math.max(y, boxY + boxH) + 24;

  // ── Divider ─────────────────────────────────────────────────────────────────
  doc.moveTo(MARGIN, y).lineTo(PAGE_W - MARGIN, y)
     .lineWidth(0.5).strokeColor(C.border).stroke();
  y += 16;

  // ── Items table header ───────────────────────────────────────────────────────
  const COL = {
    desc : { x: MARGIN,       w: 270 },
    qty  : { x: MARGIN + 278, w:  50 },
    rate : { x: MARGIN + 336, w:  90 },
    amt  : { x: MARGIN + 434, w:  COL_W - 434 },
  };

  // Header row background
  doc.rect(MARGIN, y, COL_W, 22).fill(C.brand);

  const th = y + 7;
  [['Description', COL.desc], ['Qty', COL.qty], ['Unit Price', COL.rate], ['Amount', COL.amt]]
    .forEach(([label, col]) => {
      doc.font('Helvetica-Bold').fontSize(9).fillColor(C.white)
         .text(label, col.x + 4, th, { width: col.w - 8, align: col === COL.desc ? 'left' : 'right' });
    });
  y += 22;

  // ── Data rows ────────────────────────────────────────────────────────────────
  const rows = _buildLineItems(inv);
  rows.forEach((row, idx) => {
    const rowH = 24;
    if (idx % 2 === 1) doc.rect(MARGIN, y, COL_W, rowH).fill(C.light);

    const ty = y + 8;
    doc.font('Helvetica').fontSize(9).fillColor(C.black)
       .text(row.desc, COL.desc.x + 4, ty, { width: COL.desc.w - 8 });
    doc.font('Helvetica').fontSize(9).fillColor(C.black)
       .text(String(row.qty), COL.qty.x + 4, ty, { width: COL.qty.w - 8, align: 'right' });
    doc.font('Helvetica').fontSize(9).fillColor(C.black)
       .text(fmtINR(row.rate), COL.rate.x + 4, ty, { width: COL.rate.w - 8, align: 'right' });
    doc.font('Helvetica').fontSize(9).fillColor(C.black)
       .text(fmtINR(row.amount), COL.amt.x + 4, ty, { width: COL.amt.w - 8, align: 'right' });
    y += rowH;
  });

  // Bottom border of table
  doc.moveTo(MARGIN, y).lineTo(PAGE_W - MARGIN, y)
     .lineWidth(0.5).strokeColor(C.border).stroke();
  y += 16;

  // ── Totals block ─────────────────────────────────────────────────────────────
  const totalsX = PAGE_W - MARGIN - 200;
  const totals = [
    ['Subtotal',       fmtINR(inv.amount)],
    ['GST @ 18%',      fmtINR(inv.tax_amount)],
  ];

  totals.forEach(([label, val]) => {
    doc.font('Helvetica').fontSize(10).fillColor(C.gray)
       .text(label, totalsX, y, { width: 110, align: 'left' });
    doc.font('Helvetica').fontSize(10).fillColor(C.black)
       .text(val, totalsX + 110, y, { width: 90, align: 'right' });
    y += 18;
  });

  // Divider above total
  doc.moveTo(totalsX, y).lineTo(PAGE_W - MARGIN, y)
     .lineWidth(1).strokeColor(C.border).stroke();
  y += 8;

  // Grand total
  doc.roundedRect(totalsX - 8, y - 4, 208, 28, 4).fill(C.brand);
  doc.font('Helvetica-Bold').fontSize(12).fillColor(C.white)
     .text('Total Due', totalsX, y + 4, { width: 110, align: 'left' });
  doc.font('Helvetica-Bold').fontSize(12).fillColor(C.white)
     .text(fmtINR(inv.total_amount), totalsX + 110, y + 4, { width: 90, align: 'right' });
  y += 36;

  // Amount in words
  const words = _amountInWords(parseFloat(inv.total_amount) || 0);
  doc.font('Helvetica-Oblique').fontSize(8.5).fillColor(C.gray)
     .text(`Amount in words: ${words}`, MARGIN, y, { width: COL_W });
  y += 20;

  // ── Payment info (if paid) ───────────────────────────────────────────────────
  if ((inv.status || '').toUpperCase() === 'PAID') {
    doc.rect(MARGIN, y, COL_W, 28).fill('#DCFCE7').roundedRect(MARGIN, y, COL_W, 28, 4).fill('#DCFCE7');
    doc.font('Helvetica-Bold').fontSize(10).fillColor(C.green)
       .text('✓  Payment Received', MARGIN + 12, y + 9, { continued: !!inv.payment_ref });
    if (inv.payment_ref) {
      doc.font('Helvetica').fontSize(9).fillColor(C.gray)
         .text(`   Ref: ${inv.payment_ref}`, { continued: false });
    }
    y += 38;
  }

  // ── Notes / Terms ────────────────────────────────────────────────────────────
  y += 10;
  doc.font('Helvetica-Bold').fontSize(9).fillColor(C.gray).text('NOTES & TERMS', MARGIN, y);
  y += 13;

  const notes = [
    '1. This is a computer-generated invoice and does not require a physical signature.',
    '2. Payment is due within 7 days of invoice date. Late payments may result in service suspension.',
    '3. All amounts are in Indian Rupees (INR). GST @ 18% has been included.',
    '4. For billing queries, contact billing@jobportal.com or raise a support ticket.',
  ];
  notes.forEach(note => {
    doc.font('Helvetica').fontSize(8).fillColor(C.gray).text(note, MARGIN, y, { width: COL_W });
    y += 12;
  });

  // ── Footer ───────────────────────────────────────────────────────────────────
  const footerY = PAGE_H - 45;
  doc.rect(0, footerY, PAGE_W, 45).fill(C.light);
  doc.moveTo(0, footerY).lineTo(PAGE_W, footerY).lineWidth(1).strokeColor(C.border).stroke();

  doc.font('Helvetica-Bold').fontSize(9).fillColor(C.brand)
     .text('JobPortal Platform', MARGIN, footerY + 10);
  doc.font('Helvetica').fontSize(8).fillColor(C.gray)
     .text('Thank you for your business!', MARGIN, footerY + 22);

  doc.font('Helvetica').fontSize(8).fillColor(C.gray)
     .text(`Generated: ${new Date().toLocaleString('en-IN')}`, PAGE_W - MARGIN - 150, footerY + 10, { width: 150, align: 'right' });
  doc.font('Helvetica').fontSize(8).fillColor(C.gray)
     .text('www.jobportal.com  ·  billing@jobportal.com', PAGE_W - MARGIN - 200, footerY + 22, { width: 200, align: 'right' });
}

// ── Line items builder ────────────────────────────────────────────────────────
function _buildLineItems(inv) {
  const cycle   = (inv.billing_cycle || 'MONTHLY').replace(/_/g, ' ');
  const planLbl = inv.plan_name ? `${inv.plan_name} Plan` : 'Subscription Plan';
  const desc    = `${planLbl} — ${cycle} subscription\n` +
                  `Period: ${fmtDate(inv.subscription_start_date)} to ${fmtDate(inv.subscription_end_date)}`;
  return [{
    desc,
    qty    : 1,
    rate   : parseFloat(inv.amount)       || 0,
    amount : parseFloat(inv.amount)       || 0,
  }];
}

// ── Rupee amount → words ──────────────────────────────────────────────────────
function _amountInWords(num) {
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
                 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
                 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  function spell(n) {
    if (n === 0) return '';
    if (n < 20)  return ones[n] + ' ';
    if (n < 100) return tens[Math.floor(n / 10)] + (n % 10 ? '-' + ones[n % 10] : '') + ' ';
    if (n < 1000)return ones[Math.floor(n / 100)] + ' Hundred ' + spell(n % 100);
    if (n < 100000) return spell(Math.floor(n / 1000)) + 'Thousand ' + spell(n % 1000);
    if (n < 10000000) return spell(Math.floor(n / 100000)) + 'Lakh ' + spell(n % 100000);
    return spell(Math.floor(n / 10000000)) + 'Crore ' + spell(n % 10000000);
  }

  const intPart  = Math.floor(num);
  const fracPart = Math.round((num - intPart) * 100);
  let   result   = (spell(intPart) || 'Zero ').trim() + ' Rupees';
  if (fracPart > 0) result += ' and ' + spell(fracPart).trim() + ' Paise';
  result += ' Only';
  return result;
}

module.exports = { buildInvoicePdf };
