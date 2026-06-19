'use strict';
const pool = require('../config/db');
const { sendMail, templates } = require('../config/email');

// ── Helpers ──────────────────────────────────────────────────────────────────
function genInvoiceNumber(employerId) {
  const now  = new Date();
  const ym   = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
  const rand = String(Math.floor(1000 + Math.random() * 9000));
  return `INV-${ym}-${employerId}-${rand}`;
}

// ── GET /api/subscriptions/my ─────────────────────────────────────────────────
const getMySubscription = async (req, res) => {
  const employer_id = req.user.employer_id;
  if (!employer_id) return res.status(404).json({ error: 'No employer account linked.' });

  try {
    // Active subscription + plan details
    const subRes = await pool.query(
      `SELECT es.subscription_id, es.plan_id, es.start_date, es.end_date,
              es.billing_cycle, es.amount_paid, es.jobs_used, es.searches_used,
              es.credits_used, es.status, es.created_at,
              sp.plan_code, sp.plan_name, sp.price_monthly, sp.price_annual,
              sp.job_limit, sp.seat_limit, sp.search_limit, sp.contact_credits,
              sp.featured_jobs, sp.resume_access, sp.analytics_access
       FROM employer_subscriptions es
       JOIN subscription_plans sp ON sp.plan_id = es.plan_id
       WHERE es.employer_id = $1 AND es.status = 'ACTIVE'
       ORDER BY es.created_at DESC LIMIT 1`,
      [employer_id]
    );

    // All available plans
    const plansRes = await pool.query(
      `SELECT plan_id, plan_code, plan_name, price_monthly, price_annual,
              job_limit, seat_limit, search_limit, contact_credits,
              featured_jobs, resume_access, analytics_access
       FROM subscription_plans WHERE is_active = TRUE ORDER BY price_monthly ASC`
    );

    // Recent invoices
    const invRes = await pool.query(
      `SELECT i.invoice_id, i.invoice_number, i.amount, i.tax_amount, i.total_amount,
              i.status, i.due_date, i.paid_at, i.payment_ref, i.created_at,
              sp.plan_name
       FROM employer_invoices i
       LEFT JOIN employer_subscriptions es ON es.subscription_id = i.subscription_id
       LEFT JOIN subscription_plans sp ON sp.plan_id = es.plan_id
       WHERE i.employer_id = $1
       ORDER BY i.created_at DESC LIMIT 12`,
      [employer_id]
    );

    res.json({
      subscription: subRes.rows[0] || null,
      plans:        plansRes.rows,
      invoices:     invRes.rows,
    });
  } catch (err) {
    console.error('getMySubscription error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/subscriptions/invoices ──────────────────────────────────────────
const getInvoices = async (req, res) => {
  const employer_id = req.user.employer_id;
  if (!employer_id) return res.status(404).json({ error: 'No employer account linked.' });

  const { page = 1, limit = 20 } = req.query;
  const offset = (parseInt(page) - 1) * parseInt(limit);

  try {
    const result = await pool.query(
      `SELECT i.invoice_id, i.invoice_number, i.amount, i.tax_amount, i.total_amount,
              i.status, i.due_date, i.paid_at, i.payment_ref, i.created_at,
              sp.plan_name, sp.plan_code
       FROM employer_invoices i
       LEFT JOIN employer_subscriptions es ON es.subscription_id = i.subscription_id
       LEFT JOIN subscription_plans sp ON sp.plan_id = es.plan_id
       WHERE i.employer_id = $1
       ORDER BY i.created_at DESC
       LIMIT $2 OFFSET $3`,
      [employer_id, parseInt(limit), offset]
    );

    const countRes = await pool.query(
      'SELECT COUNT(*) FROM employer_invoices WHERE employer_id = $1', [employer_id]
    );

    res.json({
      invoices:   result.rows,
      pagination: { page: parseInt(page), limit: parseInt(limit), total: parseInt(countRes.rows[0].count) },
    });
  } catch (err) {
    console.error('getInvoices error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── POST /api/subscriptions/change-plan ──────────────────────────────────────
const changePlan = async (req, res) => {
  const employer_id = req.user.employer_id;
  if (!employer_id) return res.status(403).json({ error: 'Employer account required.' });

  const { plan_id, billing_cycle = 'MONTHLY' } = req.body;
  if (!plan_id) return res.status(400).json({ error: 'plan_id is required.' });
  if (!['MONTHLY', 'ANNUAL'].includes(billing_cycle))
    return res.status(400).json({ error: 'billing_cycle must be MONTHLY or ANNUAL.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Validate target plan exists and is active
    const planRes = await client.query(
      'SELECT * FROM subscription_plans WHERE plan_id = $1 AND is_active = TRUE',
      [plan_id]
    );
    if (planRes.rows.length === 0)
      return res.status(404).json({ error: 'Plan not found or not available.' });
    const newPlan = planRes.rows[0];

    // Fetch current active subscription
    const curRes = await client.query(
      `SELECT es.subscription_id, es.plan_id, sp.plan_code
       FROM employer_subscriptions es
       JOIN subscription_plans sp ON sp.plan_id = es.plan_id
       WHERE es.employer_id = $1 AND es.status = 'ACTIVE'
       ORDER BY es.created_at DESC LIMIT 1`,
      [employer_id]
    );
    const current = curRes.rows[0] || null;

    if (current && parseInt(current.plan_id) === parseInt(plan_id))
      return res.status(409).json({ error: 'You are already on this plan.' });

    // Determine direction: upgrade or downgrade
    const direction = current ? (newPlan.price_monthly > 0 ? 'upgrade' : 'downgrade') : 'activate';

    // Cancel current active subscription
    if (current) {
      await client.query(
        `UPDATE employer_subscriptions
         SET status = 'CANCELLED', end_date = CURRENT_DATE, updated_at = NOW()
         WHERE subscription_id = $1`,
        [current.subscription_id]
      );
    }

    // Calculate new end date
    const endDateExpr = billing_cycle === 'ANNUAL'
      ? "CURRENT_DATE + INTERVAL '1 year'"
      : "CURRENT_DATE + INTERVAL '30 days'";

    // Price to charge
    const amount = billing_cycle === 'ANNUAL'
      ? parseFloat(newPlan.price_annual || 0)
      : parseFloat(newPlan.price_monthly || 0);

    // Create new subscription (resets all usage counters)
    const newSubRes = await client.query(
      `INSERT INTO employer_subscriptions
         (employer_id, plan_id, start_date, end_date, billing_cycle,
          amount_paid, jobs_used, searches_used, credits_used, status, created_at, updated_at)
       VALUES ($1, $2, CURRENT_DATE, ${endDateExpr}, $3, $4, 0, 0, 0, 'ACTIVE', NOW(), NOW())
       RETURNING subscription_id, start_date, end_date`,
      [employer_id, plan_id, billing_cycle, amount]
    );
    const newSub = newSubRes.rows[0];

    // Update employer's plan reference
    await client.query(
      'UPDATE employers SET subscription_plan_id = $1, updated_at = NOW() WHERE employer_id = $2',
      [plan_id, employer_id]
    );

    // Generate invoice
    const invoiceNumber = genInvoiceNumber(employer_id);
    const tax  = parseFloat((amount * 0.18).toFixed(2));   // 18% GST
    const total = parseFloat((amount + tax).toFixed(2));
    const dueDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

    const invoiceRes = await client.query(
      `INSERT INTO employer_invoices
         (employer_id, subscription_id, invoice_number, amount, tax_amount, total_amount,
          status, due_date, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'PENDING', $7, NOW())
       RETURNING invoice_id, invoice_number, amount, tax_amount, total_amount, status, due_date`,
      [employer_id, newSub.subscription_id, invoiceNumber, amount, tax, total, dueDate]
    );
    const invoice = invoiceRes.rows[0];

    // In-app notification
    const adminRes = await client.query(
      `SELECT u.id AS user_id, u.name, u.email
       FROM users u WHERE u.employer_id = $1 AND u.role_extended = 'EMPLOYER_ADMIN' LIMIT 1`,
      [employer_id]
    );
    const adminUser = adminRes.rows[0];

    if (adminUser) {
      await client.query(
        `INSERT INTO notifications (recipient_id, type, title, body, meta, channel, created_at)
         VALUES ($1, 'SUBSCRIPTION_CHANGE', $2, $3, $4, 'IN_APP', NOW())`,
        [
          adminUser.user_id,
          `Plan changed to ${newPlan.plan_name}`,
          `Your subscription has been updated to the ${newPlan.plan_name} plan (${billing_cycle}). Invoice ${invoiceNumber} has been generated.`,
          JSON.stringify({ employer_id, plan_id, plan_name: newPlan.plan_name, invoice_number: invoiceNumber, billing_cycle }),
        ]
      );

      // Email notification (non-blocking, outside transaction)
      setImmediate(() => {
        sendMail({
          to:      adminUser.email,
          subject: `Subscription updated — ${newPlan.plan_name} plan activated`,
          html: `
            <div style="font-family:sans-serif;max-width:520px;margin:0 auto">
              <h2 style="color:#1F3864">Subscription Updated</h2>
              <p>Hi <strong>${adminUser.name}</strong>,</p>
              <p>Your subscription has been changed to the <strong>${newPlan.plan_name}</strong> plan.</p>
              <table style="width:100%;border-collapse:collapse;margin:16px 0">
                <tr><td style="padding:6px 0;color:#666">Plan</td><td style="font-weight:700">${newPlan.plan_name}</td></tr>
                <tr><td style="padding:6px 0;color:#666">Billing cycle</td><td>${billing_cycle}</td></tr>
                <tr><td style="padding:6px 0;color:#666">Valid until</td><td>${new Date(newSub.end_date).toLocaleDateString()}</td></tr>
                <tr><td style="padding:6px 0;color:#666">Invoice</td><td>${invoiceNumber}</td></tr>
                <tr><td style="padding:6px 0;color:#666">Amount due</td><td>₹${total.toLocaleString('en-IN')}</td></tr>
                <tr><td style="padding:6px 0;color:#666">Due by</td><td>${dueDate.toLocaleDateString()}</td></tr>
              </table>
              <p style="color:#888;font-size:12px">Log in to your employer portal to view your invoice and manage your subscription.</p>
            </div>`,
          text: `Hi ${adminUser.name},\n\nYour plan has been changed to ${newPlan.plan_name} (${billing_cycle}).\nInvoice: ${invoiceNumber}\nAmount: ₹${total}\nDue: ${dueDate.toLocaleDateString()}\n\nLog in to your employer portal to view details.`,
        });
      });
    }

    await client.query('COMMIT');

    res.status(200).json({
      message:      `Plan changed to ${newPlan.plan_name} successfully.`,
      subscription: { ...newSub, plan_name: newPlan.plan_name, plan_code: newPlan.plan_code, billing_cycle },
      invoice,
      direction,
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('changePlan error:', err.message);
    res.status(500).json({ error: 'Server error during plan change.' });
  } finally {
    client.release();
  }
};

// ── POST /api/subscriptions/admin/change-plan  (PLATFORM_ADMIN / FINANCE_ADMIN) ─
const adminChangePlan = async (req, res) => {
  const { employer_id, plan_id, billing_cycle = 'MONTHLY', amount_override, mark_paid = false, notes } = req.body;

  if (!employer_id || !plan_id)
    return res.status(400).json({ error: 'employer_id and plan_id are required.' });
  if (!['MONTHLY', 'ANNUAL'].includes(billing_cycle))
    return res.status(400).json({ error: 'billing_cycle must be MONTHLY or ANNUAL.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Validate employer
    const empRes = await client.query(
      'SELECT employer_id, company_name FROM employers WHERE employer_id = $1 AND deleted_at IS NULL',
      [employer_id]
    );
    if (empRes.rows.length === 0)
      return res.status(404).json({ error: 'Employer not found.' });
    const employer = empRes.rows[0];

    // Validate plan
    const planRes = await client.query(
      'SELECT * FROM subscription_plans WHERE plan_id = $1 AND is_active = TRUE', [plan_id]
    );
    if (planRes.rows.length === 0)
      return res.status(404).json({ error: 'Plan not found or not available.' });
    const newPlan = planRes.rows[0];

    // Cancel existing active subscription
    await client.query(
      `UPDATE employer_subscriptions
       SET status = 'CANCELLED', end_date = CURRENT_DATE, updated_at = NOW()
       WHERE employer_id = $1 AND status = 'ACTIVE'`,
      [employer_id]
    );

    // Determine amount
    const baseAmount = amount_override != null
      ? parseFloat(amount_override)
      : billing_cycle === 'ANNUAL'
        ? parseFloat(newPlan.price_annual || 0)
        : parseFloat(newPlan.price_monthly || 0);

    const endDateExpr = billing_cycle === 'ANNUAL'
      ? "CURRENT_DATE + INTERVAL '1 year'"
      : "CURRENT_DATE + INTERVAL '30 days'";

    // Create new subscription
    const newSubRes = await client.query(
      `INSERT INTO employer_subscriptions
         (employer_id, plan_id, start_date, end_date, billing_cycle,
          amount_paid, jobs_used, searches_used, credits_used, status, created_at, updated_at)
       VALUES ($1, $2, CURRENT_DATE, ${endDateExpr}, $3, $4, 0, 0, 0, 'ACTIVE', NOW(), NOW())
       RETURNING subscription_id, start_date, end_date`,
      [employer_id, plan_id, billing_cycle, baseAmount]
    );
    const newSub = newSubRes.rows[0];

    // Update employer plan reference
    await client.query(
      'UPDATE employers SET subscription_plan_id = $1, updated_at = NOW() WHERE employer_id = $2',
      [plan_id, employer_id]
    );

    // Invoice
    const invoiceNumber = genInvoiceNumber(employer_id);
    const tax   = parseFloat((baseAmount * 0.18).toFixed(2));
    const total = parseFloat((baseAmount + tax).toFixed(2));
    const dueDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const invoiceStatus = mark_paid ? 'PAID' : 'PENDING';
    const paidAt = mark_paid ? 'NOW()' : 'NULL';

    const invoiceRes = await client.query(
      `INSERT INTO employer_invoices
         (employer_id, subscription_id, invoice_number, amount, tax_amount, total_amount,
          status, due_date, paid_at, payment_ref, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, ${mark_paid ? 'NOW()' : 'NULL'}, $9, NOW())
       RETURNING invoice_id, invoice_number, amount, total_amount, status`,
      [employer_id, newSub.subscription_id, invoiceNumber, baseAmount, tax, total,
       invoiceStatus, dueDate, notes || null]
    );

    // Notify employer admin
    const adminRes = await client.query(
      `SELECT u.id AS user_id, u.name FROM users u
       WHERE u.employer_id = $1 AND u.role_extended = 'EMPLOYER_ADMIN' LIMIT 1`,
      [employer_id]
    );
    if (adminRes.rows[0]) {
      await client.query(
        `INSERT INTO notifications (recipient_id, type, title, body, meta, channel, created_at)
         VALUES ($1, 'SUBSCRIPTION_CHANGE', $2, $3, $4, 'IN_APP', NOW())`,
        [
          adminRes.rows[0].user_id,
          `Plan updated to ${newPlan.plan_name} by Admin`,
          `Your subscription has been updated to ${newPlan.plan_name} (${billing_cycle}) by the platform team.${notes ? ' Note: ' + notes : ''}`,
          JSON.stringify({ employer_id, plan_id, plan_name: newPlan.plan_name, billing_cycle, updated_by: req.user.id }),
        ]
      );
    }

    await client.query('COMMIT');

    res.status(200).json({
      message:      `Plan assigned: ${newPlan.plan_name} for ${employer.company_name}.`,
      subscription: { ...newSub, plan_name: newPlan.plan_name, plan_code: newPlan.plan_code, billing_cycle },
      invoice:      invoiceRes.rows[0],
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('adminChangePlan error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  } finally {
    client.release();
  }
};

module.exports = { getMySubscription, getInvoices, changePlan, adminChangePlan };
