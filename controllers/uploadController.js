const pool = require('../config/db');
const XLSX = require('xlsx');
const fs   = require('fs');

// ── POST /api/upload/questions ──────────────────────────────────────────────
// Excel sheet name must be:  QuizData
// Required columns:
//   MainSubject | Chapter | QuizName | Difficulty | PassPercent | TimePerQuestion
//   Question | OptionA | OptionB | OptionC | OptionD | CorrectOption
// Optional columns:
//   CaseTitle | CaseText | Explanation

exports.uploadExcel = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded.' });
    }

    const filePath = req.file.path;
    const workbook = XLSX.readFile(filePath);
    const sheet    = workbook.Sheets['QuizData'];

    if (!sheet) {
      fs.unlinkSync(filePath);
      return res.status(400).json({ error: "Sheet name must be 'QuizData'." });
    }

    const data = XLSX.utils.sheet_to_json(sheet);

    if (data.length === 0) {
      fs.unlinkSync(filePath);
      return res.status(400).json({ error: 'Excel sheet is empty.' });
    }

    // ── Column validation ─────────────────────────────────────────────────
    const requiredColumns = [
      'MainSubject', 'Chapter', 'QuizName', 'Difficulty',
      'PassPercent', 'TimePerQuestion',
      'Question', 'OptionA', 'OptionB', 'OptionC', 'OptionD', 'CorrectOption'
    ];
    const excelColumns = Object.keys(data[0]);
    for (const col of requiredColumns) {
      if (!excelColumns.includes(col)) {
        fs.unlinkSync(filePath);
        return res.status(400).json({ error: `Missing column: ${col}` });
      }
    }

    const validDifficulties   = ['EASY', 'MEDIUM', 'HARD', 'CASESTUDY'];
    const validCorrectOptions = ['A', 'B', 'C', 'D'];

    let inserted = 0;
    let skipped  = 0;
    const errors = [];

    for (let i = 0; i < data.length; i++) {
      const row    = data[i];
      const rowNum = i + 2;

      const {
        MainSubject, Chapter, QuizName, Difficulty,
        PassPercent, TimePerQuestion,
        CaseTitle, CaseText,
        Question, OptionA, OptionB, OptionC, OptionD,
        CorrectOption, Explanation
      } = row;

      // ── Row-level validation ──────────────────────────────────────────
      if (!MainSubject || !Chapter || !QuizName || !Question) {
        errors.push(`Row ${rowNum}: Missing required fields.`);
        continue;
      }

      const diffUpper    = String(Difficulty).toUpperCase();
      const correctUpper = String(CorrectOption).toUpperCase().trim();

      if (!validDifficulties.includes(diffUpper)) {
        errors.push(`Row ${rowNum}: Invalid Difficulty "${Difficulty}". Use EASY/MEDIUM/HARD/CASESTUDY.`);
        continue;
      }

      if (!validCorrectOptions.includes(correctUpper)) {
        errors.push(`Row ${rowNum}: CorrectOption must be A/B/C/D, got "${CorrectOption}".`);
        continue;
      }

      if (isNaN(PassPercent) || isNaN(TimePerQuestion)) {
        errors.push(`Row ${rowNum}: PassPercent and TimePerQuestion must be numbers.`);
        continue;
      }

      // ── Upsert main_subjects ──────────────────────────────────────────
      let subjectRes = await pool.query(
        'SELECT id FROM main_subjects WHERE LOWER(name) = LOWER($1)', [MainSubject]
      );
      if (subjectRes.rows.length === 0) {
        subjectRes = await pool.query(
          'INSERT INTO main_subjects(name) VALUES($1) RETURNING id', [MainSubject]
        );
      }
      const subject_id = subjectRes.rows[0].id;

      // ── Upsert chapters ───────────────────────────────────────────────
      let chapterRes = await pool.query(
        'SELECT id FROM chapters WHERE main_subject_id = $1 AND LOWER(name) = LOWER($2)',
        [subject_id, Chapter]
      );
      if (chapterRes.rows.length === 0) {
        chapterRes = await pool.query(
          'INSERT INTO chapters(main_subject_id, name) VALUES($1, $2) RETURNING id',
          [subject_id, Chapter]
        );
      }
      const chapter_id = chapterRes.rows[0].id;

      // ── Upsert quizzes ────────────────────────────────────────────────
      let quizRes = await pool.query(
        'SELECT id FROM quizzes WHERE chapter_id = $1 AND LOWER(name) = LOWER($2)',
        [chapter_id, QuizName]
      );
      if (quizRes.rows.length === 0) {
        quizRes = await pool.query(
          `INSERT INTO quizzes(chapter_id, name, difficulty_level, pass_percent, time_per_question, total_questions)
           VALUES($1, $2, $3, $4, $5, 0) RETURNING id`,
          [chapter_id, QuizName, diffUpper, Number(PassPercent), Number(TimePerQuestion)]
        );
      }
      const quiz_id = quizRes.rows[0].id;

      // ── Duplicate question check ──────────────────────────────────────
      const dupCheck = await pool.query(
        'SELECT id FROM questions WHERE quiz_id = $1 AND question_text = $2',
        [quiz_id, Question]
      );
      if (dupCheck.rows.length > 0) {
        skipped++;
        continue;
      }

      // ── Handle Case Study (optional) ──────────────────────────────────
      // If CaseTitle or CaseText provided, insert into case_studies first
      let case_study_id = null;
      if (CaseTitle || CaseText) {
        // Check if this case study already exists for this quiz
        let caseRes = await pool.query(
          'SELECT id FROM case_studies WHERE quiz_id = $1 AND LOWER(case_title) = LOWER($2)',
          [quiz_id, CaseTitle || '']
        );
        if (caseRes.rows.length === 0) {
          caseRes = await pool.query(
            'INSERT INTO case_studies(quiz_id, case_title, case_text) VALUES($1, $2, $3) RETURNING id',
            [quiz_id, CaseTitle || null, CaseText || null]
          );
        }
        case_study_id = caseRes.rows[0].id;
      }

      // ── Insert question ───────────────────────────────────────────────
      const questionRes = await pool.query(
        `INSERT INTO questions(quiz_id, question_text, explanation, case_study_id)
         VALUES($1, $2, $3, $4) RETURNING id`,
        [quiz_id, Question, Explanation || null, case_study_id]
      );
      const question_id = questionRes.rows[0].id;

      // ── Insert options ────────────────────────────────────────────────
      const options = [
        { text: OptionA, key: 'A' },
        { text: OptionB, key: 'B' },
        { text: OptionC, key: 'C' },
        { text: OptionD, key: 'D' }
      ];
      for (const opt of options) {
        await pool.query(
          'INSERT INTO options(question_id, option_text, is_correct) VALUES($1, $2, $3)',
          [question_id, opt.text, opt.key === correctUpper]
        );
      }

      // ── Increment total_questions on quiz ─────────────────────────────
      await pool.query(
        'UPDATE quizzes SET total_questions = total_questions + 1 WHERE id = $1',
        [quiz_id]
      );

      inserted++;
    }

    fs.unlinkSync(filePath);

    res.json({
      message: 'Upload completed.',
      questionsInserted: inserted,
      duplicatesSkipped: skipped,
      rowErrors: errors
    });

  } catch (err) {
    console.error('Upload error:', err.message);
    res.status(500).json({ error: 'Upload failed. ' + err.message });
  }
};
