'use strict';
const pool = require('../config/db');

// ── GET /api/workflows ────────────────────────────────────────────────────────
// Returns employer's own templates + the platform default(s)
const getWorkflows = async (req, res) => {
  const employer_id = req.user.employer_id;
  try {
    const result = await pool.query(
      `SELECT wt.*,
              COUNT(DISTINCT ws.stage_id)::INT  AS stage_count,
              COUNT(DISTINCT j.job_id)::INT      AS job_count
       FROM workflow_templates wt
       LEFT JOIN workflow_stages ws ON ws.workflow_template_id = wt.workflow_template_id
       LEFT JOIN jobs j             ON j.workflow_template_id  = wt.workflow_template_id
                                    AND j.deleted_at IS NULL
       WHERE wt.employer_id = $1 OR wt.is_default = TRUE
       GROUP BY wt.workflow_template_id
       ORDER BY wt.is_default DESC, wt.created_at ASC`,
      [employer_id]
    );
    res.json({ workflows: result.rows });
  } catch (err) {
    console.error('getWorkflows error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── GET /api/workflows/:id ────────────────────────────────────────────────────
const getWorkflow = async (req, res) => {
  const { id } = req.params;
  const employer_id = req.user.employer_id;
  try {
    const wt = await pool.query(
      `SELECT * FROM workflow_templates
       WHERE workflow_template_id = $1
         AND (employer_id = $2 OR is_default = TRUE)`,
      [id, employer_id]
    );
    if (!wt.rows[0]) return res.status(404).json({ error: 'Workflow not found.' });

    const stages = await pool.query(
      `SELECT * FROM workflow_stages
       WHERE workflow_template_id = $1
       ORDER BY sort_order`,
      [id]
    );
    res.json({ workflow: wt.rows[0], stages: stages.rows });
  } catch (err) {
    console.error('getWorkflow error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── POST /api/workflows ───────────────────────────────────────────────────────
// Creates a new template; optionally clones stages from clone_from_id (or default)
const createWorkflow = async (req, res) => {
  const { template_name, description, clone_from_id } = req.body;
  if (!template_name?.trim())
    return res.status(400).json({ error: 'template_name is required.' });

  const employer_id = req.user.employer_id;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const wtRes = await client.query(
      `INSERT INTO workflow_templates
         (employer_id, template_name, description, created_by, created_at, updated_at)
       VALUES ($1,$2,$3,$4,NOW(),NOW()) RETURNING *`,
      [employer_id, template_name.trim(), description?.trim() || null, req.user.id]
    );
    const newId = wtRes.rows[0].workflow_template_id;

    // Determine the source template to clone stages from
    let sourceId = clone_from_id || null;
    if (!sourceId) {
      const defRes = await client.query(
        'SELECT workflow_template_id FROM workflow_templates WHERE is_default = TRUE LIMIT 1'
      );
      sourceId = defRes.rows[0]?.workflow_template_id || null;
    }

    if (sourceId) {
      await client.query(
        `INSERT INTO workflow_stages
           (workflow_template_id, stage_name, stage_type, sort_order,
            sla_hours, is_terminal, color, description, updated_at)
         SELECT $1, stage_name, stage_type, sort_order,
                sla_hours, is_terminal, color, description, NOW()
         FROM workflow_stages
         WHERE workflow_template_id = $2
         ORDER BY sort_order`,
        [newId, sourceId]
      );
    }

    await client.query('COMMIT');

    const stages = await pool.query(
      'SELECT * FROM workflow_stages WHERE workflow_template_id = $1 ORDER BY sort_order',
      [newId]
    );
    res.status(201).json({ workflow: wtRes.rows[0], stages: stages.rows });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('createWorkflow error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  } finally {
    client.release();
  }
};

// ── PATCH /api/workflows/:id ──────────────────────────────────────────────────
const updateWorkflow = async (req, res) => {
  const { id } = req.params;
  const { template_name, description } = req.body;
  const employer_id = req.user.employer_id;
  try {
    const result = await pool.query(
      `UPDATE workflow_templates
          SET template_name = COALESCE($1, template_name),
              description   = COALESCE($2, description),
              updated_at    = NOW()
        WHERE workflow_template_id = $3
          AND employer_id = $4          -- can't rename platform defaults
        RETURNING *`,
      [template_name?.trim() || null, description?.trim() ?? null, id, employer_id]
    );
    if (!result.rows[0])
      return res.status(404).json({ error: 'Workflow not found or access denied.' });
    res.json({ workflow: result.rows[0] });
  } catch (err) {
    console.error('updateWorkflow error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── DELETE /api/workflows/:id ─────────────────────────────────────────────────
const deleteWorkflow = async (req, res) => {
  const { id } = req.params;
  const employer_id = req.user.employer_id;
  try {
    const wt = await pool.query(
      'SELECT * FROM workflow_templates WHERE workflow_template_id = $1', [id]
    );
    if (!wt.rows[0]) return res.status(404).json({ error: 'Workflow not found.' });
    if (wt.rows[0].is_default)
      return res.status(403).json({ error: 'Cannot delete the platform default workflow.' });
    if (wt.rows[0].employer_id !== employer_id)
      return res.status(403).json({ error: 'Access denied.' });

    // Guard: jobs still attached
    const jobChk = await pool.query(
      `SELECT COUNT(*)::INT AS cnt FROM jobs
       WHERE workflow_template_id = $1 AND deleted_at IS NULL`,
      [id]
    );
    if (jobChk.rows[0].cnt > 0)
      return res.status(409).json({
        error: `Cannot delete — ${jobChk.rows[0].cnt} job(s) use this workflow. Re-assign them first.`,
      });

    await pool.query('DELETE FROM workflow_templates WHERE workflow_template_id = $1', [id]);
    res.json({ message: 'Workflow deleted.' });
  } catch (err) {
    console.error('deleteWorkflow error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── POST /api/workflows/:id/stages ────────────────────────────────────────────
const addStage = async (req, res) => {
  const { id } = req.params;
  const {
    stage_name, stage_type = 'CUSTOM',
    sla_hours = 72, color = '#6366f1',
    description, is_terminal = false,
  } = req.body;

  if (!stage_name?.trim())
    return res.status(400).json({ error: 'stage_name is required.' });

  const employer_id = req.user.employer_id;
  try {
    const wt = await pool.query(
      'SELECT * FROM workflow_templates WHERE workflow_template_id = $1', [id]
    );
    if (!wt.rows[0]) return res.status(404).json({ error: 'Workflow not found.' });
    if (!wt.rows[0].is_default && wt.rows[0].employer_id !== employer_id)
      return res.status(403).json({ error: 'Access denied.' });

    // Place at end (max sort_order + 10)
    const maxRes = await pool.query(
      `SELECT COALESCE(MAX(sort_order), 0) AS m
       FROM workflow_stages WHERE workflow_template_id = $1`, [id]
    );
    const sort_order = parseInt(maxRes.rows[0].m) + 10;

    const result = await pool.query(
      `INSERT INTO workflow_stages
         (workflow_template_id, stage_name, stage_type, sort_order,
          sla_hours, is_terminal, color, description, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW()) RETURNING *`,
      [id, stage_name.trim(), stage_type, sort_order,
       parseInt(sla_hours), is_terminal, color, description?.trim() || null]
    );
    res.status(201).json({ stage: result.rows[0] });
  } catch (err) {
    console.error('addStage error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── PATCH /api/workflows/:id/stages/:stage_id ────────────────────────────────
const updateStage = async (req, res) => {
  const { id, stage_id } = req.params;
  const { stage_name, stage_type, sla_hours, color, description, is_terminal } = req.body;
  const employer_id = req.user.employer_id;
  try {
    const wt = await pool.query(
      'SELECT * FROM workflow_templates WHERE workflow_template_id = $1', [id]
    );
    if (!wt.rows[0]) return res.status(404).json({ error: 'Workflow not found.' });
    if (!wt.rows[0].is_default && wt.rows[0].employer_id !== employer_id)
      return res.status(403).json({ error: 'Access denied.' });

    const result = await pool.query(
      `UPDATE workflow_stages
          SET stage_name  = COALESCE($1, stage_name),
              stage_type  = COALESCE($2, stage_type),
              sla_hours   = COALESCE($3, sla_hours),
              color       = COALESCE($4, color),
              description = COALESCE($5, description),
              is_terminal = COALESCE($6, is_terminal),
              updated_at  = NOW()
        WHERE stage_id = $7 AND workflow_template_id = $8
        RETURNING *`,
      [
        stage_name?.trim()  || null,
        stage_type          || null,
        sla_hours !== undefined ? parseInt(sla_hours) : null,
        color               || null,
        description !== undefined ? (description?.trim() || null) : null,
        is_terminal !== undefined ? is_terminal : null,
        stage_id, id,
      ]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Stage not found.' });
    res.json({ stage: result.rows[0] });
  } catch (err) {
    console.error('updateStage error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── DELETE /api/workflows/:id/stages/:stage_id ───────────────────────────────
const deleteStage = async (req, res) => {
  const { id, stage_id } = req.params;
  const employer_id = req.user.employer_id;
  try {
    const wt = await pool.query(
      'SELECT * FROM workflow_templates WHERE workflow_template_id = $1', [id]
    );
    if (!wt.rows[0]) return res.status(404).json({ error: 'Workflow not found.' });
    if (!wt.rows[0].is_default && wt.rows[0].employer_id !== employer_id)
      return res.status(403).json({ error: 'Access denied.' });

    // Guard: applications currently in this stage
    const appChk = await pool.query(
      `SELECT COUNT(*)::INT AS cnt FROM applications WHERE current_stage_id = $1`, [stage_id]
    );
    if (appChk.rows[0].cnt > 0)
      return res.status(409).json({
        error: `Cannot delete — ${appChk.rows[0].cnt} application(s) are in this stage.`,
      });

    const result = await pool.query(
      `DELETE FROM workflow_stages
       WHERE stage_id = $1 AND workflow_template_id = $2
       RETURNING stage_id`,
      [stage_id, id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Stage not found.' });
    res.json({ message: 'Stage deleted.' });
  } catch (err) {
    console.error('deleteStage error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
};

// ── PUT /api/workflows/:id/stages/reorder ─────────────────────────────────────
// Body: { order: [{ stage_id, sort_order }, …] }
const reorderStages = async (req, res) => {
  const { id } = req.params;
  const { order } = req.body;
  if (!Array.isArray(order) || !order.length)
    return res.status(400).json({ error: 'order[] array is required.' });

  const employer_id = req.user.employer_id;
  const client = await pool.connect();
  try {
    const wt = await client.query(
      'SELECT * FROM workflow_templates WHERE workflow_template_id = $1', [id]
    );
    if (!wt.rows[0]) return res.status(404).json({ error: 'Workflow not found.' });
    if (!wt.rows[0].is_default && wt.rows[0].employer_id !== employer_id)
      return res.status(403).json({ error: 'Access denied.' });

    await client.query('BEGIN');
    for (const { stage_id, sort_order } of order) {
      await client.query(
        `UPDATE workflow_stages
            SET sort_order = $1, updated_at = NOW()
          WHERE stage_id = $2 AND workflow_template_id = $3`,
        [sort_order, stage_id, id]
      );
    }
    await client.query('COMMIT');

    const stages = await client.query(
      'SELECT * FROM workflow_stages WHERE workflow_template_id = $1 ORDER BY sort_order',
      [id]
    );
    res.json({ stages: stages.rows });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('reorderStages error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  } finally {
    client.release();
  }
};

module.exports = {
  getWorkflows, getWorkflow,
  createWorkflow, updateWorkflow, deleteWorkflow,
  addStage, updateStage, deleteStage, reorderStages,
};
