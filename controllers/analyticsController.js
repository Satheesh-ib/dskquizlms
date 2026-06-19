'use strict';
const pool = require('../config/db');

// ── GET /api/analytics/platform  (PLATFORM_ADMIN / VERIFICATION_OPS) ─────────
const getPlatformStats = async (req, res) => {
  try {
    const [empR, candR, jobR, appR, offerR, recentR] = await Promise.all([
      pool.query(`
        SELECT
          COUNT(*)                                                          AS total,
          COUNT(*) FILTER (WHERE verification_status = 'VERIFIED')         AS verified,
          COUNT(*) FILTER (WHERE verification_status = 'PENDING')          AS pending,
          COUNT(*) FILTER (WHERE verification_status = 'UNDER_REVIEW')     AS under_review,
          COUNT(*) FILTER (WHERE verification_status = 'REJECTED')         AS rejected,
          COUNT(*) FILTER (WHERE deleted_at IS NULL AND status = 'ACTIVE') AS active
        FROM employers`),
      pool.query(`
        SELECT
          COUNT(*) FILTER (WHERE deleted_at IS NULL) AS total,
          COUNT(*) FILTER (WHERE deleted_at IS NULL AND is_actively_looking = TRUE) AS actively_looking
        FROM candidates`),
      pool.query(`
        SELECT
          COUNT(*)                                                 AS total,
          COUNT(*) FILTER (WHERE status = 'ACTIVE')               AS active,
          COUNT(*) FILTER (WHERE status = 'DRAFT')                AS draft,
          COUNT(*) FILTER (WHERE status IN ('CLOSED','EXPIRED'))  AS closed,
          SUM(COALESCE(application_count, 0))                     AS total_applications_cached
        FROM jobs`),
      pool.query(`
        SELECT
          COUNT(*)                                              AS total,
          COUNT(*) FILTER (WHERE status = 'ACTIVE')            AS active,
          COUNT(*) FILTER (WHERE status = 'HIRED')             AS hired,
          COUNT(*) FILTER (WHERE status = 'REJECTED')          AS rejected,
          COUNT(*) FILTER (WHERE status = 'WITHDRAWN')         AS withdrawn,
          COUNT(*) FILTER (WHERE applied_at >= NOW() - INTERVAL '30 days') AS last_30_days
        FROM applications`),
      pool.query(`
        SELECT
          COUNT(*)                                              AS total,
          COUNT(*) FILTER (WHERE status = 'ACCEPTED')          AS accepted,
          COUNT(*) FILTER (WHERE status = 'DECLINED')          AS declined,
          COUNT(*) FILTER (WHERE status = 'PENDING')           AS pending
        FROM offers`),
      pool.query(`
        SELECT
          j.job_title, e.company_name,
          COUNT(a.application_id) AS app_count
        FROM jobs j
        JOIN employers e ON e.employer_id = j.employer_id
        LEFT JOIN applications a ON a.job_id = j.job_id
        WHERE j.status = 'ACTIVE'
        GROUP BY j.job_id, j.job_title, e.company_name
        ORDER BY app_count DESC
        LIMIT 8`),
    ]);

    res.json({
      employers:    empR.rows[0],
      candidates:   candR.rows[0],
      jobs:         jobR.rows[0],
      applications: appR.rows[0],
      offers:       offerR.rows[0],
      top_jobs:     recentR.rows,
    });
  } catch (err) {
    console.error('getPlatformStats error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/analytics/subscriptions  (FINANCE_ADMIN / PLATFORM_ADMIN) ───────
const getSubscriptionOverview = async (req, res) => {
  try {
    // Check if employer_subscriptions table exists
    const tableCheck = await pool.query(`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_name = 'employer_subscriptions'
      ) AS exists`);

    let subscriptions = [];
    if (tableCheck.rows[0].exists) {
      const r = await pool.query(`
        SELECT e.employer_id, e.company_name, e.verification_status,
               e.subscription_plan_id, e.created_at,
               es.plan_id, es.status AS sub_status, es.start_date,
               es.end_date AS plan_expires,
               es.jobs_used, es.credits_used,
               sp.plan_code, sp.plan_name, sp.job_limit, sp.seat_limit, sp.contact_credits,
               u.email AS admin_email
        FROM employers e
        LEFT JOIN employer_subscriptions es
              ON es.employer_id = e.employer_id AND es.status = 'ACTIVE'
        LEFT JOIN subscription_plans sp ON sp.plan_id = COALESCE(es.plan_id, e.subscription_plan_id)
        LEFT JOIN users u ON u.employer_id = e.employer_id AND u.role_extended = 'EMPLOYER_ADMIN'
        WHERE e.deleted_at IS NULL
        ORDER BY e.created_at DESC
        LIMIT 200`);
      subscriptions = r.rows;
    } else {
      const r = await pool.query(`
        SELECT e.employer_id, e.company_name, e.verification_status,
               e.subscription_plan_id, e.created_at,
               sp.plan_code, sp.plan_name, sp.job_limit, sp.seat_limit, sp.contact_credits,
               u.email AS admin_email
        FROM employers e
        LEFT JOIN subscription_plans sp ON sp.plan_id = e.subscription_plan_id
        LEFT JOIN users u ON u.employer_id = e.employer_id AND u.role_extended = 'EMPLOYER_ADMIN'
        WHERE e.deleted_at IS NULL
        ORDER BY e.created_at DESC
        LIMIT 200`);
      subscriptions = r.rows;
    }

    res.json({ subscriptions });
  } catch (err) {
    console.error('getSubscriptionOverview error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/analytics/activity  (recent platform activity) ──────────────────
const getRecentActivity = async (req, res) => {
  try {
    const r = await pool.query(`
      (SELECT 'application' AS type, a.applied_at AS ts,
              u.name AS actor, j.job_title AS context, e.company_name AS sub
       FROM applications a
       JOIN candidates c ON c.candidate_id = a.candidate_id
       JOIN users u ON u.id = c.user_id
       JOIN jobs j ON j.job_id = a.job_id
       JOIN employers e ON e.employer_id = j.employer_id
       ORDER BY a.applied_at DESC LIMIT 5)
      UNION ALL
      (SELECT 'employer_reg' AS type, e.created_at AS ts,
              u.name AS actor, e.company_name AS context, e.verification_status AS sub
       FROM employers e
       JOIN users u ON u.employer_id = e.employer_id AND u.role_extended = 'EMPLOYER_ADMIN'
       ORDER BY e.created_at DESC LIMIT 5)
      UNION ALL
      (SELECT 'offer' AS type, o.created_at AS ts,
              u.name AS actor, j.job_title AS context, o.status AS sub
       FROM offers o
       JOIN jobs j ON j.job_id = o.job_id
       JOIN candidates c ON c.candidate_id = o.candidate_id
       JOIN users u ON u.id = c.user_id
       ORDER BY o.created_at DESC LIMIT 5)
      ORDER BY ts DESC
      LIMIT 15`);
    res.json({ activity: r.rows });
  } catch (err) {
    console.error('getRecentActivity error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ════════════════════════════════════════════════════════════════════════════
//  CSV EXPORT HELPERS
// ════════════════════════════════════════════════════════════════════════════

/**
 * Build a proper RFC-4180 CSV string.
 * cols: array of { header: string, key: string } or plain strings (header = key)
 * rows: array of objects
 */
function toCSV(cols, rows) {
  const headers = cols.map(c => typeof c === 'string' ? c : c.header);
  const keys    = cols.map(c => typeof c === 'string' ? c : c.key);

  const esc = v => {
    if (v == null) return '';
    const s = String(v).trim();
    // Quote if contains comma, double-quote, newline or CR
    return (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r'))
      ? '"' + s.replace(/"/g, '""') + '"'
      : s;
  };

  return [
    headers.map(esc).join(','),
    ...rows.map(r => keys.map(k => esc(r[k])).join(',')),
  ].join('\r\n');
}

/** Send CSV response with UTF-8 BOM (Excel-friendly) */
function sendCSV(res, filename, csv) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send('\uFEFF' + csv);   // BOM makes Excel open without encoding issues
}

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

// ── GET /api/analytics/export/platform ───────────────────────────────────────
const exportPlatform = async (req, res) => {
  try {
    const [empR, candR, jobR, appR, offerR, topR] = await Promise.all([
      pool.query(`
        SELECT COUNT(*)                                            AS total,
               COUNT(*) FILTER (WHERE verification_status='VERIFIED')   AS verified,
               COUNT(*) FILTER (WHERE verification_status='PENDING')    AS pending,
               COUNT(*) FILTER (WHERE verification_status='UNDER_REVIEW') AS under_review,
               COUNT(*) FILTER (WHERE verification_status='REJECTED')   AS rejected
        FROM employers WHERE deleted_at IS NULL`),
      pool.query(`
        SELECT COUNT(*) AS total,
               COUNT(*) FILTER (WHERE status='ACTIVE') AS active
        FROM candidates WHERE deleted_at IS NULL`),
      pool.query(`
        SELECT COUNT(*) AS total,
               COUNT(*) FILTER (WHERE status='ACTIVE') AS active,
               COUNT(*) FILTER (WHERE status='DRAFT')  AS draft,
               COUNT(*) FILTER (WHERE status='CLOSED') AS closed
        FROM jobs WHERE deleted_at IS NULL`),
      pool.query(`
        SELECT COUNT(*) AS total,
               COUNT(*) FILTER (WHERE status='ACTIVE')    AS active,
               COUNT(*) FILTER (WHERE status='HIRED')     AS hired,
               COUNT(*) FILTER (WHERE status='REJECTED')  AS rejected,
               COUNT(*) FILTER (WHERE status='WITHDRAWN') AS withdrawn,
               COUNT(*) FILTER (WHERE applied_at >= NOW() - INTERVAL '30 days') AS last_30_days
        FROM applications`),
      pool.query(`
        SELECT COUNT(*) AS total,
               COUNT(*) FILTER (WHERE status='ACCEPTED') AS accepted,
               COUNT(*) FILTER (WHERE status='DECLINED') AS declined,
               COUNT(*) FILTER (WHERE status='PENDING')  AS pending
        FROM offers`),
      pool.query(`
        SELECT j.job_title, e.company_name, COUNT(a.application_id) AS app_count
        FROM jobs j
        JOIN employers e ON e.employer_id = j.employer_id
        LEFT JOIN applications a ON a.job_id = j.job_id
        WHERE j.status = 'ACTIVE'
        GROUP BY j.job_id, j.job_title, e.company_name
        ORDER BY app_count DESC LIMIT 20`),
    ]);

    // Build a two-section CSV: summary stats + top jobs
    const summaryRows = [
      { metric: 'Total Employers',        value: empR.rows[0].total },
      { metric: 'Verified Employers',     value: empR.rows[0].verified },
      { metric: 'Pending Employers',      value: empR.rows[0].pending },
      { metric: 'Under Review Employers', value: empR.rows[0].under_review },
      { metric: 'Rejected Employers',     value: empR.rows[0].rejected },
      { metric: 'Total Candidates',       value: candR.rows[0].total },
      { metric: 'Active Candidates',      value: candR.rows[0].active },
      { metric: 'Total Jobs',             value: jobR.rows[0].total },
      { metric: 'Active Jobs',            value: jobR.rows[0].active },
      { metric: 'Draft Jobs',             value: jobR.rows[0].draft },
      { metric: 'Closed Jobs',            value: jobR.rows[0].closed },
      { metric: 'Total Applications',     value: appR.rows[0].total },
      { metric: 'Active Applications',    value: appR.rows[0].active },
      { metric: 'Hired',                  value: appR.rows[0].hired },
      { metric: 'Rejected Applications',  value: appR.rows[0].rejected },
      { metric: 'Withdrawn Applications', value: appR.rows[0].withdrawn },
      { metric: 'Applications Last 30d',  value: appR.rows[0].last_30_days },
      { metric: 'Total Offers',           value: offerR.rows[0].total },
      { metric: 'Accepted Offers',        value: offerR.rows[0].accepted },
      { metric: 'Declined Offers',        value: offerR.rows[0].declined },
      { metric: 'Pending Offers',         value: offerR.rows[0].pending },
    ];

    const summaryCsv = toCSV(['metric', 'value'], summaryRows);
    const topCols    = [
      { header: 'Job Title',    key: 'job_title' },
      { header: 'Company',      key: 'company_name' },
      { header: 'Applications', key: 'app_count' },
    ];
    const topCsv = toCSV(topCols, topR.rows);

    const csv = `Platform Summary — Exported ${todayStr()}\r\n` +
                summaryCsv +
                '\r\n\r\nTop Active Jobs by Applications\r\n' +
                topCsv;

    sendCSV(res, `platform-stats-${todayStr()}.csv`, csv);
  } catch (err) {
    console.error('exportPlatform error:', err.message);
    res.status(500).json({ error: 'Export failed.' });
  }
};

// ── GET /api/analytics/export/subscriptions ───────────────────────────────────
const exportSubscriptions = async (req, res) => {
  try {
    const r = await pool.query(`
      SELECT e.employer_id, e.company_name, e.verification_status,
             e.website, e.contact_email, e.created_at AS registered_at,
             e.verified_at, e.rejection_reason,
             es.status AS sub_status, es.billing_cycle,
             es.start_date AS sub_start, es.end_date AS sub_expires,
             es.jobs_used, es.searches_used, es.credits_used,
             sp.plan_code, sp.plan_name,
             sp.job_limit, sp.seat_limit, sp.search_limit, sp.contact_credits,
             u.name AS admin_name, u.email AS admin_email
      FROM employers e
      LEFT JOIN employer_subscriptions es
            ON es.employer_id = e.employer_id AND es.status = 'ACTIVE'
      LEFT JOIN subscription_plans sp
            ON sp.plan_id = COALESCE(es.plan_id, e.subscription_plan_id)
      LEFT JOIN users u
            ON u.employer_id = e.employer_id AND u.role_extended = 'EMPLOYER_ADMIN'
      WHERE e.deleted_at IS NULL
      ORDER BY e.created_at DESC`);

    const cols = [
      { header: 'Employer ID',       key: 'employer_id' },
      { header: 'Company',           key: 'company_name' },
      { header: 'Verification',      key: 'verification_status' },
      { header: 'Website',           key: 'website' },
      { header: 'Contact Email',     key: 'contact_email' },
      { header: 'Admin Name',        key: 'admin_name' },
      { header: 'Admin Email',       key: 'admin_email' },
      { header: 'Plan Code',         key: 'plan_code' },
      { header: 'Plan Name',         key: 'plan_name' },
      { header: 'Billing Cycle',     key: 'billing_cycle' },
      { header: 'Sub Status',        key: 'sub_status' },
      { header: 'Sub Start',         key: 'sub_start' },
      { header: 'Sub Expires',       key: 'sub_expires' },
      { header: 'Job Limit',         key: 'job_limit' },
      { header: 'Jobs Used',         key: 'jobs_used' },
      { header: 'Seat Limit',        key: 'seat_limit' },
      { header: 'Search Limit',      key: 'search_limit' },
      { header: 'Searches Used',     key: 'searches_used' },
      { header: 'Contact Credits',   key: 'contact_credits' },
      { header: 'Credits Used',      key: 'credits_used' },
      { header: 'Registered At',     key: 'registered_at' },
      { header: 'Verified At',       key: 'verified_at' },
      { header: 'Rejection Reason',  key: 'rejection_reason' },
    ];

    sendCSV(res, `subscriptions-${todayStr()}.csv`, toCSV(cols, r.rows));
  } catch (err) {
    console.error('exportSubscriptions error:', err.message);
    res.status(500).json({ error: 'Export failed.' });
  }
};

// ── GET /api/analytics/export/employers ───────────────────────────────────────
const exportEmployers = async (req, res) => {
  const { verification_status } = req.query;
  try {
    const params = [];
    let where = 'WHERE e.deleted_at IS NULL';
    if (verification_status) {
      params.push(verification_status);
      where += ` AND e.verification_status = $${params.length}`;
    }

    const r = await pool.query(`
      SELECT e.employer_id, e.company_name, e.industry_code, e.company_size_code,
             e.verification_status, e.website, e.contact_email, e.contact_phone,
             e.contact_person, e.cin_number, e.gstin,
             e.created_at, e.verified_at, e.rejection_reason,
             sp.plan_name, sp.plan_code,
             u.name AS admin_name, u.email AS admin_email,
             (SELECT COUNT(*) FROM jobs j WHERE j.employer_id = e.employer_id AND j.status = 'ACTIVE') AS active_jobs,
             (SELECT COUNT(*) FROM jobs j WHERE j.employer_id = e.employer_id) AS total_jobs
      FROM employers e
      LEFT JOIN employer_subscriptions es
            ON es.employer_id = e.employer_id AND es.status = 'ACTIVE'
      LEFT JOIN subscription_plans sp
            ON sp.plan_id = COALESCE(es.plan_id, e.subscription_plan_id)
      LEFT JOIN users u
            ON u.employer_id = e.employer_id AND u.role_extended = 'EMPLOYER_ADMIN'
      ${where}
      ORDER BY e.created_at DESC`, params);

    const cols = [
      { header: 'Employer ID',      key: 'employer_id' },
      { header: 'Company',          key: 'company_name' },
      { header: 'Industry',         key: 'industry_code' },
      { header: 'Size',             key: 'company_size_code' },
      { header: 'Verification',     key: 'verification_status' },
      { header: 'Website',          key: 'website' },
      { header: 'Contact Email',    key: 'contact_email' },
      { header: 'Contact Phone',    key: 'contact_phone' },
      { header: 'Contact Person',   key: 'contact_person' },
      { header: 'CIN',              key: 'cin_number' },
      { header: 'GSTIN',            key: 'gstin' },
      { header: 'Admin Name',       key: 'admin_name' },
      { header: 'Admin Email',      key: 'admin_email' },
      { header: 'Plan',             key: 'plan_name' },
      { header: 'Active Jobs',      key: 'active_jobs' },
      { header: 'Total Jobs',       key: 'total_jobs' },
      { header: 'Registered At',    key: 'created_at' },
      { header: 'Verified At',      key: 'verified_at' },
      { header: 'Rejection Reason', key: 'rejection_reason' },
    ];

    const suffix = verification_status ? `-${verification_status.toLowerCase()}` : '';
    sendCSV(res, `employers${suffix}-${todayStr()}.csv`, toCSV(cols, r.rows));
  } catch (err) {
    console.error('exportEmployers error:', err.message);
    res.status(500).json({ error: 'Export failed.' });
  }
};

// ── GET /api/analytics/export/jobs ────────────────────────────────────────────
const exportJobs = async (req, res) => {
  const { status } = req.query;
  try {
    const params = [];
    let where = 'WHERE j.deleted_at IS NULL';
    if (status) {
      params.push(status);
      where += ` AND j.status = $${params.length}`;
    }

    const r = await pool.query(`
      SELECT j.job_id, j.job_title, j.status, j.employment_type, j.work_mode,
             j.min_exp_years, j.max_exp_years,
             j.min_salary_lpa, j.max_salary_lpa, j.salary_currency,
             j.application_deadline, j.published_at, j.created_at,
             e.company_name, e.verification_status AS employer_status,
             ci.city_name AS city,
             (SELECT COUNT(*) FROM applications a WHERE a.job_id = j.job_id) AS applications,
             (SELECT COUNT(*) FROM applications a WHERE a.job_id = j.job_id AND a.status = 'HIRED') AS hires
      FROM jobs j
      JOIN employers e ON e.employer_id = j.employer_id
      LEFT JOIN cities_master ci ON ci.city_id = j.city_id
      ${where}
      ORDER BY j.created_at DESC`, params);

    const cols = [
      { header: 'Job ID',           key: 'job_id' },
      { header: 'Title',            key: 'job_title' },
      { header: 'Company',          key: 'company_name' },
      { header: 'Status',           key: 'status' },
      { header: 'Employment Type',  key: 'employment_type' },
      { header: 'Work Mode',        key: 'work_mode' },
      { header: 'City',             key: 'city' },
      { header: 'Exp Min (yrs)',    key: 'min_exp_years' },
      { header: 'Exp Max (yrs)',    key: 'max_exp_years' },
      { header: 'Salary Min (LPA)', key: 'min_salary_lpa' },
      { header: 'Salary Max (LPA)', key: 'max_salary_lpa' },
      { header: 'Currency',         key: 'salary_currency' },
      { header: 'Applications',     key: 'applications' },
      { header: 'Hires',            key: 'hires' },
      { header: 'Deadline',         key: 'application_deadline' },
      { header: 'Published At',     key: 'published_at' },
      { header: 'Created At',       key: 'created_at' },
    ];

    const suffix = status ? `-${status.toLowerCase()}` : '';
    sendCSV(res, `jobs${suffix}-${todayStr()}.csv`, toCSV(cols, r.rows));
  } catch (err) {
    console.error('exportJobs error:', err.message);
    res.status(500).json({ error: 'Export failed.' });
  }
};

// ── GET /api/analytics/export/applications ────────────────────────────────────
const exportApplications = async (req, res) => {
  const { status, employer_id } = req.query;
  try {
    const params = [];
    const conds  = [];
    if (status) {
      params.push(status);
      conds.push(`a.status = $${params.length}`);
    }
    if (employer_id) {
      params.push(employer_id);
      conds.push(`j.employer_id = $${params.length}`);
    }
    const where = conds.length ? 'WHERE ' + conds.join(' AND ') : '';

    const r = await pool.query(`
      SELECT a.application_id, a.status, a.applied_at, a.last_stage_moved_at,
             c.first_name || ' ' || c.last_name AS candidate_name,
             u.email AS candidate_email, u.phone AS candidate_phone,
             j.job_title, j.employment_type,
             e.company_name,
             ws.stage_name AS current_stage
      FROM applications a
      JOIN candidates c   ON c.candidate_id = a.candidate_id
      JOIN users u        ON u.id = c.user_id
      JOIN jobs j         ON j.job_id = a.job_id
      JOIN employers e    ON e.employer_id = j.employer_id
      LEFT JOIN workflow_stages ws ON ws.stage_id = a.current_stage_id
      ${where}
      ORDER BY a.applied_at DESC
      LIMIT 5000`, params);

    const cols = [
      { header: 'Application ID',   key: 'application_id' },
      { header: 'Candidate Name',   key: 'candidate_name' },
      { header: 'Candidate Email',  key: 'candidate_email' },
      { header: 'Candidate Phone',  key: 'candidate_phone' },
      { header: 'Job Title',        key: 'job_title' },
      { header: 'Employment Type',  key: 'employment_type' },
      { header: 'Company',          key: 'company_name' },
      { header: 'Status',           key: 'status' },
      { header: 'Current Stage',    key: 'current_stage' },
      { header: 'Applied At',       key: 'applied_at' },
      { header: 'Last Stage Move',   key: 'last_stage_moved_at' },
    ];

    sendCSV(res, `applications-${todayStr()}.csv`, toCSV(cols, r.rows));
  } catch (err) {
    console.error('exportApplications error:', err.message);
    res.status(500).json({ error: 'Export failed.' });
  }
};

// ── GET /api/analytics/export/candidates ─────────────────────────────────────
const exportCandidates = async (req, res) => {
  try {
    const r = await pool.query(`
      SELECT c.candidate_id, c.first_name, c.last_name,
             u.email, u.phone,
             c.headline, c.total_experience_years, c.notice_period_days,
             c.is_actively_looking, c.linkedin_url,
             ci.city_name AS current_city,
             co.country_name,
             c.created_at AS profile_created,
             u.created_at AS user_registered,
             u.last_login_at,
             (SELECT COUNT(*) FROM applications a WHERE a.candidate_id = c.candidate_id) AS total_applications,
             (SELECT COUNT(*) FROM applications a WHERE a.candidate_id = c.candidate_id AND a.status = 'HIRED') AS hires
      FROM candidates c
      JOIN users u ON u.id = c.user_id
      LEFT JOIN cities_master ci    ON ci.city_id   = c.current_city_id
      LEFT JOIN countries_master co ON co.iso2      = c.current_country_iso2
      WHERE c.deleted_at IS NULL AND u.deleted_at IS NULL
      ORDER BY u.created_at DESC
      LIMIT 5000`);

    const cols = [
      { header: 'Candidate ID',      key: 'candidate_id' },
      { header: 'First Name',        key: 'first_name' },
      { header: 'Last Name',         key: 'last_name' },
      { header: 'Email',             key: 'email' },
      { header: 'Phone',             key: 'phone' },
      { header: 'Headline',          key: 'headline' },
      { header: 'City',              key: 'current_city' },
      { header: 'Country',           key: 'country_name' },
      { header: 'Experience (yrs)',  key: 'total_experience_years' },
      { header: 'Notice Period (d)', key: 'notice_period_days' },
      { header: 'Actively Looking',  key: 'is_actively_looking' },
      { header: 'LinkedIn',          key: 'linkedin_url' },
      { header: 'Applications',      key: 'total_applications' },
      { header: 'Hires',             key: 'hires' },
      { header: 'Registered At',     key: 'user_registered' },
      { header: 'Last Login',        key: 'last_login_at' },
    ];

    sendCSV(res, `candidates-${todayStr()}.csv`, toCSV(cols, r.rows));
  } catch (err) {
    console.error('exportCandidates error:', err.message);
    res.status(500).json({ error: 'Export failed.' });
  }
};

module.exports = {
  getPlatformStats, getSubscriptionOverview, getRecentActivity,
  exportPlatform, exportSubscriptions, exportEmployers,
  exportJobs, exportApplications, exportCandidates,
};
