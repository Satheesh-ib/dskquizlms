const pool = require('../config/db');
const XLSX = require('xlsx');
const { execSync } = require('child_process');
const path = require('path');
const fs   = require('fs');

// ── GET /api/backup/excel  (admin: download all questions as Excel) ──────────
exports.backupExcel = async (req, res) => {
  try {
    // Fetch all questions with full context
    const result = await pool.query(`
      SELECT
        s.name       AS "MainSubject",
        c.name       AS "Chapter",
        q.name       AS "QuizName",
        q.difficulty_level AS "Difficulty",
        q.pass_percent     AS "PassPercent",
        q.time_per_question AS "TimePerQuestion",
        cs.case_title AS "CaseTitle",
        cs.case_text  AS "CaseText",
        qs.question_text AS "Question",
        MAX(CASE WHEN o.option_text IS NOT NULL AND o.id = (
              SELECT MIN(o2.id) FROM options o2 WHERE o2.question_id = qs.id
            ) THEN o.option_text END) AS "OptionA",
        MAX(CASE WHEN o.id = (
              SELECT o2.id FROM options o2 WHERE o2.question_id = qs.id ORDER BY o2.id LIMIT 1 OFFSET 1
            ) THEN o.option_text END) AS "OptionB",
        MAX(CASE WHEN o.id = (
              SELECT o2.id FROM options o2 WHERE o2.question_id = qs.id ORDER BY o2.id LIMIT 1 OFFSET 2
            ) THEN o.option_text END) AS "OptionC",
        MAX(CASE WHEN o.id = (
              SELECT o2.id FROM options o2 WHERE o2.question_id = qs.id ORDER BY o2.id LIMIT 1 OFFSET 3
            ) THEN o.option_text END) AS "OptionD",
        MAX(CASE WHEN o.is_correct = true THEN
          CASE o.id
            WHEN (SELECT o2.id FROM options o2 WHERE o2.question_id = qs.id ORDER BY o2.id LIMIT 1 OFFSET 0) THEN 'A'
            WHEN (SELECT o2.id FROM options o2 WHERE o2.question_id = qs.id ORDER BY o2.id LIMIT 1 OFFSET 1) THEN 'B'
            WHEN (SELECT o2.id FROM options o2 WHERE o2.question_id = qs.id ORDER BY o2.id LIMIT 1 OFFSET 2) THEN 'C'
            WHEN (SELECT o2.id FROM options o2 WHERE o2.question_id = qs.id ORDER BY o2.id LIMIT 1 OFFSET 3) THEN 'D'
          END
        END) AS "CorrectOption",
        qs.explanation AS "Explanation"
      FROM questions qs
      JOIN quizzes       q  ON q.id  = qs.quiz_id
      JOIN chapters      c  ON c.id  = q.chapter_id
      JOIN main_subjects s  ON s.id  = c.main_subject_id
      LEFT JOIN case_studies cs ON cs.id = qs.case_study_id
      LEFT JOIN options      o  ON o.question_id = qs.id
      GROUP BY s.name, c.name, q.name, q.difficulty_level, q.pass_percent,
               q.time_per_question, cs.case_title, cs.case_text,
               qs.id, qs.question_text, qs.explanation
      ORDER BY s.name, c.name, q.name, qs.id
    `);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'No questions found to backup.' });
    }

    // Build Excel workbook
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(result.rows);
    XLSX.utils.book_append_sheet(wb, ws, 'QuizData');

    const tmpPath = path.join(__dirname, '../uploads', `backup_${Date.now()}.xlsx`);
    XLSX.writeFile(wb, tmpPath);

    const filename = `QuizLMS_Backup_${new Date().toISOString().slice(0,10)}.xlsx`;
    res.download(tmpPath, filename, (err) => {
      // Clean up temp file after download
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      if (err) console.error('Download error:', err.message);
    });

  } catch (err) {
    console.error('Excel backup error:', err.message);
    res.status(500).json({ error: 'Excel backup failed. ' + err.message });
  }
};

// ── GET /api/backup/sql  (admin: download pg_dump SQL file) ────────────────
exports.backupSQL = async (req, res) => {
  try {
    const {
      DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME
    } = process.env;

    const tmpPath = path.join(__dirname, '../uploads', `backup_${Date.now()}.sql`);
    const filename = `QuizLMS_DB_Backup_${new Date().toISOString().slice(0,10)}.sql`;

    // Set PGPASSWORD env var so pg_dump doesn't prompt
    const env = { ...process.env, PGPASSWORD: DB_PASSWORD };

    const cmd = `pg_dump -h ${DB_HOST} -p ${DB_PORT} -U ${DB_USER} -d ${DB_NAME} --no-password -F p -f "${tmpPath}"`;

    try {
      execSync(cmd, { env });
    } catch (dumpErr) {
      // pg_dump not in PATH — try common Windows locations
      const pgPaths = [
        'C:\\Program Files\\PostgreSQL\\18\\bin\\pg_dump.exe',
        'C:\\Program Files\\PostgreSQL\\17\\bin\\pg_dump.exe',
        'C:\\Program Files\\PostgreSQL\\16\\bin\\pg_dump.exe',
        'C:\\Program Files\\PostgreSQL\\15\\bin\\pg_dump.exe',
      ];

      let dumped = false;
      for (const pgPath of pgPaths) {
        if (fs.existsSync(pgPath)) {
          const cmd2 = `"${pgPath}" -h ${DB_HOST} -p ${DB_PORT} -U ${DB_USER} -d ${DB_NAME} --no-password -F p -f "${tmpPath}"`;
          execSync(cmd2, { env });
          dumped = true;
          break;
        }
      }

      if (!dumped) {
        return res.status(500).json({
          error: 'pg_dump not found. Make sure PostgreSQL bin folder is in your system PATH. Typical path: C:\\Program Files\\PostgreSQL\\18\\bin'
        });
      }
    }

    res.download(tmpPath, filename, (err) => {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      if (err) console.error('SQL download error:', err.message);
    });

  } catch (err) {
    console.error('SQL backup error:', err.message);
    res.status(500).json({ error: 'SQL backup failed. ' + err.message });
  }
};
