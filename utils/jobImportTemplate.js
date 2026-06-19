'use strict';
/**
 * Generates the Bulk Job Import Excel template (.xlsx).
 *
 * Row 1 = human-readable column headers (use these in your file).
 * Rows 2-3 = sample data.
 * Sheet 2  = Reference / allowed values.
 *
 * Returns a Buffer.
 */

const XLSX = require('xlsx');

// ── Column definitions ────────────────────────────────────────────────────────
// label  → appears in the Excel header row (row 1)
// key    → internal field name used by the importer
const COLUMNS = [
  { label: 'Job Title *',            key: 'job_title',           width: 30 },
  { label: 'Job Description',        key: 'job_description',      width: 60 },
  { label: 'Employment Type',        key: 'employment_type',      width: 18 },
  { label: 'Work Mode',              key: 'work_mode',            width: 14 },
  { label: 'Country ISO2',           key: 'country_iso2',         width: 14 },
  { label: 'City Name',              key: 'city_name',            width: 20 },
  { label: 'Function',               key: 'function_name',        width: 24 },
  { label: 'Department',             key: 'dept_name',            width: 22 },
  { label: 'Industry',               key: 'industry_name',        width: 24 },
  { label: 'Min Exp (Years)',        key: 'min_exp_years',        width: 16 },
  { label: 'Max Exp (Years)',        key: 'max_exp_years',        width: 16 },
  { label: 'Min Salary (LPA)',       key: 'min_salary_lpa',       width: 16 },
  { label: 'Max Salary (LPA)',       key: 'max_salary_lpa',       width: 16 },
  { label: 'Currency',               key: 'salary_currency',      width: 12 },
  { label: 'No. of Openings',        key: 'openings',             width: 16 },
  { label: 'Deadline (YYYY-MM-DD)',  key: 'application_deadline', width: 20 },
  { label: 'Skills (comma-sep.)',    key: 'skills',               width: 40 },
  { label: 'Auto Publish (YES/NO)',  key: 'auto_publish',         width: 20 },
];

// ── Sample rows (parallel to COLUMNS order) ──────────────────────────────────
const SAMPLES = [
  [
    'Senior Backend Developer',
    'Design and build scalable Node.js APIs. Own CI/CD pipeline. Mentor junior engineers.',
    'FULL_TIME', 'HYBRID', 'IN', 'Bangalore',
    'Engineering', 'Technology', 'Information Technology',
    4, 8, 12, 20, 'INR', 2, '2025-08-31',
    'Node.js, PostgreSQL, Docker, REST API',
    'YES',
  ],
  [
    'Product Manager',
    'Define product roadmap, work with design and engineering to ship features.',
    'FULL_TIME', 'REMOTE', 'IN', 'Mumbai',
    'Product Management', 'Product', 'Information Technology',
    3, 7, 15, 25, 'INR', 1, '2025-09-15',
    'Agile, JIRA, Product Strategy, Stakeholder Management',
    'NO',
  ],
];

// ── Build and return the template buffer ──────────────────────────────────────
function buildJobImportTemplate() {
  const wb = XLSX.utils.book_new();

  /* ── Sheet 1: Jobs ─────────────────────────────────────────────────────── */
  // Build AOA: row 0 = labels, rows 1-2 = samples
  const headerRow = COLUMNS.map(c => c.label);
  const aoa       = [headerRow, ...SAMPLES];

  const ws = XLSX.utils.aoa_to_sheet(aoa);

  // Column widths
  ws['!cols'] = COLUMNS.map(c => ({ wch: c.width }));

  // Freeze header row
  ws['!freeze'] = { xSplit: 0, ySplit: 1, topLeftCell: 'A2', activePane: 'bottomLeft', state: 'frozen' };

  XLSX.utils.book_append_sheet(wb, ws, 'Jobs');

  /* ── Sheet 2: Reference ────────────────────────────────────────────────── */
  const refData = [
    ['Field',                  'Allowed Values / Notes'],
    ['Employment Type',        'FULL_TIME | PART_TIME | CONTRACT | INTERNSHIP | FREELANCE | TEMPORARY'],
    ['Work Mode',              'ON_SITE | REMOTE | HYBRID'],
    ['Country ISO2',           '2-letter ISO code, e.g. IN, US, GB, AE, SG'],
    ['City Name',              'Name as stored in the platform, e.g. Bangalore, Mumbai, Chennai'],
    ['Function',               'Must match a function in the platform master (e.g. Engineering, Sales, Finance)'],
    ['Department',             'Must match a department in the platform master (e.g. Technology, Marketing)'],
    ['Industry',               'Must match an industry in the platform master (e.g. Information Technology)'],
    ['Currency',               'INR (default) | USD | EUR | GBP | AED | SGD'],
    ['Auto Publish (YES/NO)',   'YES → publish immediately;  NO (or blank) → save as DRAFT'],
    ['Skills (comma-sep.)',     'Comma-separated exact skill names, e.g. Python, Django, AWS'],
    ['Deadline (YYYY-MM-DD)',   'ISO date format: YYYY-MM-DD  e.g. 2025-09-30'],
    ['', ''],
    ['NOTES', ''],
    ['',      'Rows with missing "Job Title *" will be skipped.'],
    ['',      'Unrecognised City / Function / Dept / Industry values are stored as NULL (job is still created).'],
    ['',      'Skills not found in the platform database are silently ignored.'],
    ['',      'Do NOT modify or delete the header row (row 1).'],
  ];

  const wsRef = XLSX.utils.aoa_to_sheet(refData);
  wsRef['!cols'] = [{ wch: 25 }, { wch: 85 }];
  XLSX.utils.book_append_sheet(wb, wsRef, 'Reference');

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

// Export key names for use by the importer's HEADER_MAP
const COLUMN_LABELS = Object.fromEntries(COLUMNS.map(c => [c.label.toLowerCase(), c.key]));

module.exports = { buildJobImportTemplate, COLUMNS, COLUMN_LABELS };
