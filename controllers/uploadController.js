'use strict';
const pool = require('../config/db');
const XLSX = require('xlsx');
const fs   = require('fs');

// ── POST /api/upload/questions ──────────────────────────────────────────────
// Excel sheet name must be:  QuizData
//
// Required columns:
//   MainSubject | Chapter | QuizName | Difficulty | PassPercent | TimePerQuestion
//   Question    | OptionA | OptionB  | OptionC    | OptionD     | CorrectOption
//
// Optional columns (new — quiz-level, set once per unique QuizName):
//   AssessmentType   — LEARNING | SKILL_VALIDATION | SCREENING  (default: LEARNING)
//   Visibility       — PUBLIC | EMPLOYER_ONLY | JOB_SPECIFIC     (default: EMPLOYER_ONLY)
//   AccessTier       — FREE | BASIC | PREMIUM                    (default: FREE)
//   JobFunctionCode  — e.g. "1234" (ISCO/ISIC code, stored in quizzes.job_function_codes)
//
// Optional columns (question-level):
//   CaseTitle | CaseText        — case-study header (shared by consecutive questions)
//   Explanation                 — shown after answer reveal
//   SkillName                   — upserted into skills_master; linked to question
//   SkillCategory               — category for new skill (default: General)
//   QuestionDifficulty          — BEGINNER | INTERMEDIATE | ADVANCED | EXPERT
//   ScoreWeight                 — numeric weight (default 1.00)

exports.uploadExcel = async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded.' });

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
      'Question', 'OptionA', 'OptionB', 'OptionC', 'OptionD', 'CorrectOption',
    ];
    const excelColumns = Object.keys(data[0]);
    for (const col of requiredColumns) {
      if (!excelColumns.includes(col)) {
        fs.unlinkSync(filePath);
        return res.status(400).json({ error: `Missing required column: ${col}` });
      }
    }

    const validDifficulties       = ['EASY', 'MEDIUM', 'HARD', 'CASESTUDY'];
    const validCorrectOptions      = ['A', 'B', 'C', 'D'];
    const validAssessmentTypes     = ['LEARNING', 'SKILL_VALIDATION', 'SCREENING'];
    const validVisibilities        = ['PUBLIC', 'EMPLOYER_ONLY', 'JOB_SPECIFIC'];
    const validAccessTiers         = ['FREE', 'BASIC', 'PREMIUM'];
    const validQuestionDifficulties = ['BEGINNER', 'INTERMEDIATE', 'ADVANCED', 'EXPERT'];

    let inserted = 0;
    let skipped  = 0;
    const errors = [];

    // Track skill_tags accumulated per quiz_id so we can flush at end
    // { quiz_id → Set<skill_name> }
    const quizSkillTags = {};

    for (let i = 0; i < data.length; i++) {
      const row    = data[i];
      const rowNum = i + 2; // Excel row (header = row 1)

      const {
        MainSubject, Chapter, QuizName, Difficulty,
        PassPercent, TimePerQuestion,
        // Quiz-level optional
        AssessmentType, Visibility, AccessTier, JobFunctionCode,
        // Question-level optional
        CaseTitle, CaseText,
        Question, OptionA, OptionB, OptionC, OptionD,
        CorrectOption, Explanation,
        SkillName, SkillCategory, QuestionDifficulty, ScoreWeight,
      } = row;

      // ── Row-level validation ──────────────────────────────────────────────
      if (!MainSubject || !Chapter || !QuizName || !Question) {
        errors.push(`Row ${rowNum}: Missing required fields (MainSubject, Chapter, QuizName, Question).`);
        continue;
      }

      const diffUpper    = String(Difficulty || '').toUpperCase();
      const correctUpper = String(CorrectOption || '').toUpperCase().trim();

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

      // Normalise and validate optional enum columns
      const assessmentTypeNorm = AssessmentType
        ? String(AssessmentType).toUpperCase().trim()
        : 'LEARNING';
      if (!validAssessmentTypes.includes(assessmentTypeNorm)) {
        errors.push(`Row ${rowNum}: Invalid AssessmentType "${AssessmentType}". Use LEARNING/SKILL_VALIDATION/SCREENING.`);
        continue;
      }

      const visibilityNorm = Visibility
        ? String(Visibility).toUpperCase().trim()
        : 'EMPLOYER_ONLY';
      if (!validVisibilities.includes(visibilityNorm)) {
        errors.push(`Row ${rowNum}: Invalid Visibility "${Visibility}". Use PUBLIC/EMPLOYER_ONLY/JOB_SPECIFIC.`);
        continue;
      }

      const accessTierNorm = AccessTier
        ? String(AccessTier).toUpperCase().trim()
        : 'FREE';
      if (!validAccessTiers.includes(accessTierNorm)) {
        errors.push(`Row ${rowNum}: Invalid AccessTier "${AccessTier}". Use FREE/BASIC/PREMIUM.`);
        continue;
      }

      const qDiffNorm = QuestionDifficulty
        ? String(QuestionDifficulty).toUpperCase().trim()
        : null;
      if (qDiffNorm && !validQuestionDifficulties.includes(qDiffNorm)) {
        errors.push(`Row ${rowNum}: Invalid QuestionDifficulty "${QuestionDifficulty}". Use BEGINNER/INTERMEDIATE/ADVANCED/EXPERT.`);
        continue;
      }

      const scoreWeightNum = ScoreWeight && !isNaN(ScoreWeight)
        ? parseFloat(ScoreWeight)
        : 1.00;

      // ── Upsert main_subjects ──────────────────────────────────────────────
      let subjectRes = await pool.query(
        'SELECT id FROM main_subjects WHERE LOWER(name) = LOWER($1)', [MainSubject]
      );
      if (subjectRes.rows.length === 0) {
        subjectRes = await pool.query(
          'INSERT INTO main_subjects(name) VALUES($1) RETURNING id', [MainSubject]
        );
      }
      const subject_id = subjectRes.rows[0].id;

      // ── Upsert chapters ───────────────────────────────────────────────────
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

      // ── Upsert quizzes (with new columns) ────────────────────────────────
      let quizRes = await pool.query(
        'SELECT id FROM quizzes WHERE chapter_id = $1 AND LOWER(name) = LOWER($2)',
        [chapter_id, QuizName]
      );
      if (quizRes.rows.length === 0) {
        // Build job_function_codes array
        const jfCodes = JobFunctionCode
          ? JSON.stringify([String(JobFunctionCode).trim()])
          : '[]';

        quizRes = await pool.query(
          `INSERT INTO quizzes
             (chapter_id, name, difficulty_level, pass_percent, time_per_question,
              total_questions, assessment_type, visibility, access_tier, job_function_codes)
           VALUES ($1, $2, $3, $4, $5, 0, $6, $7, $8, $9)
           RETURNING id`,
          [
            chapter_id, QuizName, diffUpper,
            Number(PassPercent), Number(TimePerQuestion),
            assessmentTypeNorm, visibilityNorm, accessTierNorm, jfCodes,
          ]
        );
      } else {
        // If quiz already exists, update assessment_type/access_tier/visibility
        // only if they differ from default (avoid overwriting intentional changes).
        // We update if AssessmentType / AccessTier / Visibility were explicitly supplied.
        if (AssessmentType || Visibility || AccessTier) {
          await pool.query(
            `UPDATE quizzes
             SET assessment_type = $1,
                 visibility      = $2,
                 access_tier     = $3
             WHERE id = $4`,
            [assessmentTypeNorm, visibilityNorm, accessTierNorm, quizRes.rows[0].id]
          );
        }
      }
      const quiz_id = quizRes.rows[0].id;

      // Track quiz for skill_tags flush
      if (!quizSkillTags[quiz_id]) quizSkillTags[quiz_id] = new Set();

      // ── Duplicate question check ──────────────────────────────────────────
      const dupCheck = await pool.query(
        'SELECT id FROM questions WHERE quiz_id = $1 AND question_text = $2',
        [quiz_id, Question]
      );
      if (dupCheck.rows.length > 0) {
        skipped++;
        continue;
      }

      // ── Upsert skill into skills_master ────────────────────────────────────
      let skill_id = null;
      const skillNameNorm = SkillName ? String(SkillName).trim() : null;
      if (skillNameNorm) {
        const skillCatNorm = SkillCategory ? String(SkillCategory).trim() : 'General';
        let skillRes = await pool.query(
          'SELECT skill_id FROM skills_master WHERE LOWER(skill_name) = LOWER($1)',
          [skillNameNorm]
        );
        if (skillRes.rows.length === 0) {
          skillRes = await pool.query(
            `INSERT INTO skills_master (skill_name, skill_category)
             VALUES ($1, $2)
             ON CONFLICT (lower(skill_name)) DO UPDATE SET skill_category = EXCLUDED.skill_category
             RETURNING skill_id`,
            [skillNameNorm, skillCatNorm]
          );
        }
        skill_id = skillRes.rows[0].skill_id;
        quizSkillTags[quiz_id].add(skillNameNorm.toLowerCase());
      }

      // ── Handle Case Study (optional) ──────────────────────────────────────
      let case_study_id = null;
      if (CaseTitle || CaseText) {
        let caseRes = await pool.query(
          'SELECT id FROM case_studies WHERE quiz_id = $1 AND LOWER(case_title) = LOWER($2)',
          [quiz_id, String(CaseTitle || '')]
        );
        if (caseRes.rows.length === 0) {
          caseRes = await pool.query(
            'INSERT INTO case_studies(quiz_id, case_title, case_text) VALUES($1, $2, $3) RETURNING id',
            [quiz_id, CaseTitle || null, CaseText || null]
          );
        }
        case_study_id = caseRes.rows[0].id;
      }

      // ── Insert question (with new columns) ────────────────────────────────
      const questionRes = await pool.query(
        `INSERT INTO questions
           (quiz_id, question_text, explanation, case_study_id,
            skill_id, difficulty_level, score_weight, question_type)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'MCQ_SINGLE')
         RETURNING id`,
        [
          quiz_id, Question, Explanation || null, case_study_id,
          skill_id, qDiffNorm, scoreWeightNum,
        ]
      );
      const question_id = questionRes.rows[0].id;

      // ── Insert options ────────────────────────────────────────────────────
      const optionsList = [
        { text: OptionA, key: 'A' },
        { text: OptionB, key: 'B' },
        { text: OptionC, key: 'C' },
        { text: OptionD, key: 'D' },
      ];
      for (const opt of optionsList) {
        await pool.query(
          'INSERT INTO options(question_id, option_text, is_correct) VALUES($1, $2, $3)',
          [question_id, opt.text, opt.key === correctUpper]
        );
      }

      // ── Increment total_questions on quiz ─────────────────────────────────
      await pool.query(
        'UPDATE quizzes SET total_questions = total_questions + 1 WHERE id = $1',
        [quiz_id]
      );

      inserted++;
    }

    // ── Flush skill_tags JSONB onto each quiz ─────────────────────────────────
    for (const [quiz_id, skillSet] of Object.entries(quizSkillTags)) {
      if (skillSet.size === 0) continue;
      await pool.query(
        `UPDATE quizzes
         SET skill_tags = (
           SELECT jsonb_agg(DISTINCT elem)
           FROM (
             SELECT jsonb_array_elements_text(COALESCE(skill_tags, '[]'::jsonb)) AS elem
             UNION
             SELECT unnest($2::text[]) AS elem
           ) merged
         )
         WHERE id = $1`,
        [quiz_id, Array.from(skillSet)]
      );
    }

    fs.unlinkSync(filePath);

    res.json({
      message:           'Upload completed.',
      questionsInserted: inserted,
      duplicatesSkipped: skipped,
      rowErrors:         errors,
    });

  } catch (err) {
    console.error('Upload error:', err.message);
    res.status(500).json({ error: 'Upload failed. ' + err.message });
  }
};

// ── GET /api/upload/template ──────────────────────────────────────────────────
// Returns a sample Excel file with correct headers so admins can download and fill in.
exports.downloadTemplate = (req, res) => {
  const sampleRows = [
    {
      MainSubject: 'JavaScript',
      Chapter: 'Closures',
      QuizName: 'JS Closures Basics',
      Difficulty: 'MEDIUM',
      PassPercent: 60,
      TimePerQuestion: 30,
      AssessmentType: 'SKILL_VALIDATION',
      Visibility: 'PUBLIC',
      AccessTier: 'FREE',
      JobFunctionCode: '2512',
      Question: 'What is a closure in JavaScript?',
      OptionA: 'A function with no arguments',
      OptionB: 'A function that retains access to its outer scope',
      OptionC: 'A built-in array method',
      OptionD: 'A type of loop',
      CorrectOption: 'B',
      Explanation: 'A closure is a function that remembers the variables from its lexical scope even when executed outside that scope.',
      SkillName: 'JavaScript',
      SkillCategory: 'Programming Languages',
      QuestionDifficulty: 'INTERMEDIATE',
      ScoreWeight: 1,
      CaseTitle: '',
      CaseText: '',
    },
    {
      MainSubject: 'JavaScript',
      Chapter: 'Closures',
      QuizName: 'JS Closures Basics',
      Difficulty: 'MEDIUM',
      PassPercent: 60,
      TimePerQuestion: 30,
      AssessmentType: 'SKILL_VALIDATION',
      Visibility: 'PUBLIC',
      AccessTier: 'FREE',
      JobFunctionCode: '2512',
      Question: 'Which of the following correctly uses a closure?',
      OptionA: 'function outer() { var x = 10; return function() { return x; }; }',
      OptionB: 'var x = 10; function outer() { return x; }',
      OptionC: 'function outer(x) { x = 10; }',
      OptionD: 'var x = function() { return 10; };',
      CorrectOption: 'A',
      Explanation: 'The inner function returned by outer() forms a closure over variable x.',
      SkillName: 'JavaScript',
      SkillCategory: 'Programming Languages',
      QuestionDifficulty: 'ADVANCED',
      ScoreWeight: 1.5,
      CaseTitle: '',
      CaseText: '',
    },
    {
      MainSubject: 'Node.js',
      Chapter: 'Event Loop',
      QuizName: 'Node Event Loop Case Study',
      Difficulty: 'CASESTUDY',
      PassPercent: 70,
      TimePerQuestion: 60,
      AssessmentType: 'SCREENING',
      Visibility: 'EMPLOYER_ONLY',
      AccessTier: 'PREMIUM',
      JobFunctionCode: '2512',
      Question: 'In the scenario above, which callback executes first?',
      OptionA: 'setTimeout callback',
      OptionB: 'Promise.then callback',
      OptionC: 'setImmediate callback',
      OptionD: 'process.nextTick callback',
      CorrectOption: 'D',
      Explanation: 'process.nextTick callbacks run before I/O events and other microtasks in the Node.js event loop.',
      SkillName: 'Node.js',
      SkillCategory: 'Backend',
      QuestionDifficulty: 'EXPERT',
      ScoreWeight: 2,
      CaseTitle: 'Async Execution Order',
      CaseText: 'Consider the following Node.js code: setTimeout(() => console.log("A"), 0); Promise.resolve().then(() => console.log("B")); process.nextTick(() => console.log("C")); setImmediate(() => console.log("D"));',
    },
  ];

  const ws = XLSX.utils.json_to_sheet(sampleRows, {
    header: [
      'MainSubject', 'Chapter', 'QuizName', 'Difficulty', 'PassPercent', 'TimePerQuestion',
      'AssessmentType', 'Visibility', 'AccessTier', 'JobFunctionCode',
      'Question', 'OptionA', 'OptionB', 'OptionC', 'OptionD', 'CorrectOption',
      'Explanation', 'SkillName', 'SkillCategory', 'QuestionDifficulty', 'ScoreWeight',
      'CaseTitle', 'CaseText',
    ],
  });

  // Column widths for readability
  ws['!cols'] = [
    { wch: 16 }, { wch: 16 }, { wch: 24 }, { wch: 12 },
    { wch: 12 }, { wch: 16 }, { wch: 16 }, { wch: 16 },
    { wch: 12 }, { wch: 16 }, { wch: 50 },
    { wch: 30 }, { wch: 30 }, { wch: 30 }, { wch: 30 },
    { wch: 14 }, { wch: 50 }, { wch: 20 }, { wch: 20 },
    { wch: 20 }, { wch: 12 }, { wch: 24 }, { wch: 60 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'QuizData');

  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

  res.setHeader('Content-Disposition', 'attachment; filename="quiz-upload-template.xlsx"');
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
};
