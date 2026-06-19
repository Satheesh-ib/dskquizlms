'use strict';
const pool = require('../config/db');

// ── GET /api/employers/me/analytics ──────────────────────────────────────────
const getEmployerAnalytics = async (req, res) => {
  const employer_id = req.user.employer_id;
  if (!employer_id) return res.status(403).json({ error: 'Employer account required.' });

  const days = Math.min(Math.max(parseInt(req.query.days) || 30, 7), 365);

  try {
    const [overviewRes, stageRes, jobPerfRes, trendRes, offerRes, avgHireRes, sourceRes] =
      await Promise.all([

        // ── 1. Overview KPIs ────────────────────────────────────────────────
        pool.query(`
          SELECT
            COUNT(DISTINCT j.job_id) FILTER (WHERE j.status = 'ACTIVE')             AS active_jobs,
            COUNT(DISTINCT j.job_id)                                                 AS total_jobs,
            COALESCE(SUM(j.view_count), 0)                                           AS total_views,
            COALESCE(SUM(j.application_count), 0)                                    AS total_applications,
            COUNT(a.application_id) FILTER (WHERE a.applied_at >= date_trunc('month', NOW()))   AS apps_this_month,
            COUNT(a.application_id) FILTER (WHERE a.applied_at >= NOW() - INTERVAL '7 days')    AS apps_this_week,
            COUNT(a.application_id) FILTER (WHERE a.applied_at::date = CURRENT_DATE)            AS apps_today,
            COUNT(a.application_id) FILTER (WHERE a.status = 'HIRED')               AS total_hired,
            COUNT(a.application_id) FILTER (WHERE a.status = 'HIRED'
              AND a.applied_at >= date_trunc('month', NOW()))                        AS hired_this_month,
            COUNT(a.application_id) FILTER (WHERE a.status = 'WITHDRAWN')           AS total_withdrawn,
            COUNT(a.application_id) FILTER (WHERE a.status = 'REJECTED')            AS total_rejected
          FROM jobs j
          LEFT JOIN applications a ON a.job_id = j.job_id AND a.deleted_at IS NULL
          WHERE j.employer_id = $1 AND j.deleted_at IS NULL`,
          [employer_id]),

        // ── 2. Hiring pipeline (stage distribution) ─────────────────────────
        pool.query(`
          SELECT ws.stage_name, ws.stage_type, ws.sort_order,
                 COUNT(a.application_id)::INT AS count
          FROM workflow_stages ws
          JOIN workflow_templates wt ON wt.workflow_template_id = ws.workflow_template_id
          LEFT JOIN applications a
            ON  a.current_stage_id = ws.stage_id
            AND a.deleted_at IS NULL
            AND a.status = 'ACTIVE'
          LEFT JOIN jobs j ON j.job_id = a.job_id AND j.employer_id = $1
          WHERE wt.is_default = TRUE AND ws.is_terminal = FALSE
          GROUP BY ws.stage_id, ws.stage_name, ws.stage_type, ws.sort_order
          ORDER BY ws.sort_order`,
          [employer_id]),

        // ── 3. Job-level performance (top 20 most recent) ───────────────────
        pool.query(`
          SELECT
            j.job_id, j.job_title, j.status,
            j.view_count, j.application_count, j.openings,
            j.published_at,
            COUNT(a.application_id) FILTER (WHERE a.status = 'HIRED')   AS hired_count,
            COUNT(a.application_id) FILTER (WHERE a.status = 'ACTIVE')  AS active_apps,
            ROUND(
              CASE WHEN j.view_count > 0
                THEN COUNT(a.application_id)::NUMERIC / j.view_count * 100
                ELSE 0 END, 1)                                           AS apply_rate,
            EXTRACT(DAY FROM NOW() - j.published_at)::INT               AS days_active
          FROM jobs j
          LEFT JOIN applications a ON a.job_id = j.job_id AND a.deleted_at IS NULL
          WHERE j.employer_id = $1 AND j.deleted_at IS NULL
          GROUP BY j.job_id, j.job_title, j.status,
                   j.view_count, j.application_count, j.openings, j.published_at
          ORDER BY j.published_at DESC NULLS LAST
          LIMIT 20`,
          [employer_id]),

        // ── 4. Application trend (last N days, one row per day) ─────────────
        pool.query(`
          SELECT gs::DATE AS day, COALESCE(sub.cnt, 0)::INT AS count
          FROM generate_series(
            CURRENT_DATE - ($2 * INTERVAL '1 day'),
            CURRENT_DATE,
            '1 day'::INTERVAL
          ) gs
          LEFT JOIN (
            SELECT a.applied_at::DATE AS d, COUNT(*)::INT AS cnt
            FROM applications a
            JOIN jobs j ON j.job_id = a.job_id AND j.employer_id = $1
            WHERE a.deleted_at IS NULL
              AND a.applied_at >= CURRENT_DATE - ($2 * INTERVAL '1 day')
            GROUP BY a.applied_at::DATE
          ) sub ON sub.d = gs::DATE
          ORDER BY gs::DATE`,
          [employer_id, days]),

        // ── 5. Offer funnel ─────────────────────────────────────────────────
        pool.query(`
          SELECT
            COUNT(*)::INT                                       AS total,
            COUNT(*) FILTER (WHERE o.status = 'ACCEPTED')::INT AS accepted,
            COUNT(*) FILTER (WHERE o.status = 'DECLINED')::INT AS declined,
            COUNT(*) FILTER (WHERE o.status = 'PENDING')::INT  AS pending,
            COUNT(*) FILTER (WHERE o.status = 'REVOKED')::INT  AS revoked
          FROM offers o
          JOIN jobs j ON j.job_id = o.job_id AND j.employer_id = $1`,
          [employer_id]),

        // ── 6. Average days to hire ─────────────────────────────────────────
        pool.query(`
          SELECT ROUND(AVG(
            EXTRACT(DAY FROM COALESCE(a.last_stage_moved_at, NOW()) - a.applied_at)
          ))::INT AS avg_days
          FROM applications a
          JOIN jobs j ON j.job_id = a.job_id AND j.employer_id = $1
          WHERE a.status = 'HIRED'`,
          [employer_id]),

        // ── 7. Source breakdown ─────────────────────────────────────────────
        pool.query(`
          SELECT COALESCE(a.source_code, 'DIRECT') AS source,
                 COUNT(a.application_id)::INT       AS count
          FROM applications a
          JOIN jobs j ON j.job_id = a.job_id AND j.employer_id = $1
          WHERE a.deleted_at IS NULL
          GROUP BY COALESCE(a.source_code, 'DIRECT')
          ORDER BY count DESC
          LIMIT 6`,
          [employer_id]),
      ]);

    const ov   = overviewRes.rows[0] || {};
    const ofrs = offerRes.rows[0]    || {};
    const totalViews = parseInt(ov.total_views)        || 0;
    const totalApps  = parseInt(ov.total_applications) || 0;
    const ofTotal    = parseInt(ofrs.total)            || 0;
    const ofAccepted = parseInt(ofrs.accepted)         || 0;

    res.json({
      days,
      overview: {
        active_jobs:        parseInt(ov.active_jobs)       || 0,
        total_jobs:         parseInt(ov.total_jobs)        || 0,
        total_views:        totalViews,
        total_applications: totalApps,
        apps_this_month:    parseInt(ov.apps_this_month)   || 0,
        apps_this_week:     parseInt(ov.apps_this_week)    || 0,
        apps_today:         parseInt(ov.apps_today)        || 0,
        total_hired:        parseInt(ov.total_hired)       || 0,
        hired_this_month:   parseInt(ov.hired_this_month)  || 0,
        total_withdrawn:    parseInt(ov.total_withdrawn)   || 0,
        total_rejected:     parseInt(ov.total_rejected)    || 0,
        view_to_apply_rate: totalViews > 0
          ? Math.round(totalApps / totalViews * 1000) / 10  // 1 decimal
          : 0,
        avg_days_to_hire:   avgHireRes.rows[0]?.avg_days ?? null,
        offers_total:    ofTotal,
        offers_accepted: ofAccepted,
        offers_declined: parseInt(ofrs.declined) || 0,
        offers_pending:  parseInt(ofrs.pending)  || 0,
        offer_accept_rate: ofTotal > 0
          ? Math.round(ofAccepted / ofTotal * 100)
          : null,
      },
      stage_distribution: stageRes.rows,
      job_performance:    jobPerfRes.rows,
      application_trend:  trendRes.rows,
      source_breakdown:   sourceRes.rows,
    });
  } catch (err) {
    console.error('getEmployerAnalytics error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

module.exports = { getEmployerAnalytics };
