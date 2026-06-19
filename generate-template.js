'use strict';
// Run with:  node generate-template.js
// Generates quiz-upload-template.xlsx in the current directory

const XLSX = require('xlsx');
const path = require('path');

const headers = [
  'MainSubject', 'Chapter', 'QuizName', 'Difficulty', 'PassPercent', 'TimePerQuestion',
  'AssessmentType', 'Visibility', 'AccessTier', 'JobFunctionCode',
  'Question', 'OptionA', 'OptionB', 'OptionC', 'OptionD', 'CorrectOption',
  'Explanation', 'SkillName', 'SkillCategory', 'QuestionDifficulty', 'ScoreWeight',
  'CaseTitle', 'CaseText',
];

const sampleRows = [
  {
    MainSubject:       'JavaScript',
    Chapter:           'Closures',
    QuizName:          'JS Closures Basics',
    Difficulty:        'MEDIUM',
    PassPercent:       60,
    TimePerQuestion:   30,
    AssessmentType:    'SKILL_VALIDATION',
    Visibility:        'PUBLIC',
    AccessTier:        'FREE',
    JobFunctionCode:   '2512',
    Question:          'What is a closure in JavaScript?',
    OptionA:           'A function with no arguments',
    OptionB:           'A function that retains access to its outer scope',
    OptionC:           'A built-in array method',
    OptionD:           'A type of loop',
    CorrectOption:     'B',
    Explanation:       'A closure is a function that remembers variables from its lexical scope even when executed outside that scope.',
    SkillName:         'JavaScript',
    SkillCategory:     'Programming Languages',
    QuestionDifficulty:'INTERMEDIATE',
    ScoreWeight:       1,
    CaseTitle:         '',
    CaseText:          '',
  },
  {
    MainSubject:       'JavaScript',
    Chapter:           'Closures',
    QuizName:          'JS Closures Basics',
    Difficulty:        'MEDIUM',
    PassPercent:       60,
    TimePerQuestion:   30,
    AssessmentType:    'SKILL_VALIDATION',
    Visibility:        'PUBLIC',
    AccessTier:        'FREE',
    JobFunctionCode:   '2512',
    Question:          'Which correctly uses a closure?',
    OptionA:           'function outer() { var x = 10; return function() { return x; }; }',
    OptionB:           'var x = 10; function outer() { return x; }',
    OptionC:           'function outer(x) { x = 10; }',
    OptionD:           'var x = function() { return 10; };',
    CorrectOption:     'A',
    Explanation:       'The inner function returned by outer() forms a closure over the variable x.',
    SkillName:         'JavaScript',
    SkillCategory:     'Programming Languages',
    QuestionDifficulty:'ADVANCED',
    ScoreWeight:       1.5,
    CaseTitle:         '',
    CaseText:          '',
  },
  {
    MainSubject:       'Node.js',
    Chapter:           'Event Loop',
    QuizName:          'Node Event Loop Case Study',
    Difficulty:        'CASESTUDY',
    PassPercent:       70,
    TimePerQuestion:   60,
    AssessmentType:    'SCREENING',
    Visibility:        'EMPLOYER_ONLY',
    AccessTier:        'PREMIUM',
    JobFunctionCode:   '2512',
    Question:          'In the scenario above, which callback executes first?',
    OptionA:           'setTimeout callback',
    OptionB:           'Promise.then callback',
    OptionC:           'setImmediate callback',
    OptionD:           'process.nextTick callback',
    CorrectOption:     'D',
    Explanation:       'process.nextTick callbacks run before I/O events and other microtasks in the Node.js event loop.',
    SkillName:         'Node.js',
    SkillCategory:     'Backend',
    QuestionDifficulty:'EXPERT',
    ScoreWeight:       2,
    CaseTitle:         'Async Execution Order',
    CaseText:          'Consider: setTimeout(()=>console.log("A"),0); Promise.resolve().then(()=>console.log("B")); process.nextTick(()=>console.log("C")); setImmediate(()=>console.log("D"));',
  },
  // ── Blank row 4: empty template row for user to fill ──────────────────────
  {
    MainSubject:       '',
    Chapter:           '',
    QuizName:          '',
    Difficulty:        'EASY',
    PassPercent:       60,
    TimePerQuestion:   30,
    AssessmentType:    'LEARNING',
    Visibility:        'EMPLOYER_ONLY',
    AccessTier:        'FREE',
    JobFunctionCode:   '',
    Question:          '',
    OptionA:           '',
    OptionB:           '',
    OptionC:           '',
    OptionD:           '',
    CorrectOption:     'A',
    Explanation:       '',
    SkillName:         '',
    SkillCategory:     '',
    QuestionDifficulty:'BEGINNER',
    ScoreWeight:       1,
    CaseTitle:         '',
    CaseText:          '',
  },
];

// ── Build workbook ────────────────────────────────────────────────────────────
const ws = XLSX.utils.json_to_sheet(sampleRows, { header: headers });

// Column widths
ws['!cols'] = [
  { wch: 18 }, // MainSubject
  { wch: 18 }, // Chapter
  { wch: 26 }, // QuizName
  { wch: 12 }, // Difficulty
  { wch: 13 }, // PassPercent
  { wch: 17 }, // TimePerQuestion
  { wch: 17 }, // AssessmentType
  { wch: 16 }, // Visibility
  { wch: 12 }, // AccessTier
  { wch: 16 }, // JobFunctionCode
  { wch: 55 }, // Question
  { wch: 32 }, // OptionA
  { wch: 32 }, // OptionB
  { wch: 32 }, // OptionC
  { wch: 32 }, // OptionD
  { wch: 14 }, // CorrectOption
  { wch: 55 }, // Explanation
  { wch: 20 }, // SkillName
  { wch: 22 }, // SkillCategory
  { wch: 20 }, // QuestionDifficulty
  { wch: 12 }, // ScoreWeight
  { wch: 26 }, // CaseTitle
  { wch: 65 }, // CaseText
];

// ── Instructions sheet ────────────────────────────────────────────────────────
const instructions = [
  { Column: 'MainSubject',        Required: 'YES', Notes: 'Subject grouping, e.g. JavaScript' },
  { Column: 'Chapter',            Required: 'YES', Notes: 'Chapter under the subject, e.g. Closures' },
  { Column: 'QuizName',           Required: 'YES', Notes: 'All rows with the same QuizName share one quiz' },
  { Column: 'Difficulty',         Required: 'YES', Notes: 'EASY | MEDIUM | HARD | CASESTUDY' },
  { Column: 'PassPercent',        Required: 'YES', Notes: 'Pass mark % e.g. 60' },
  { Column: 'TimePerQuestion',    Required: 'YES', Notes: 'Seconds per question e.g. 30' },
  { Column: 'AssessmentType',     Required: 'NO',  Notes: 'LEARNING (default) | SKILL_VALIDATION | SCREENING' },
  { Column: 'Visibility',         Required: 'NO',  Notes: 'EMPLOYER_ONLY (default) | PUBLIC | JOB_SPECIFIC' },
  { Column: 'AccessTier',         Required: 'NO',  Notes: 'FREE (default) | BASIC | PREMIUM' },
  { Column: 'JobFunctionCode',    Required: 'NO',  Notes: 'ISCO/ISIC job function code e.g. 2512' },
  { Column: 'Question',           Required: 'YES', Notes: 'Full question text' },
  { Column: 'OptionA',            Required: 'YES', Notes: 'Answer choice A' },
  { Column: 'OptionB',            Required: 'YES', Notes: 'Answer choice B' },
  { Column: 'OptionC',            Required: 'YES', Notes: 'Answer choice C' },
  { Column: 'OptionD',            Required: 'YES', Notes: 'Answer choice D' },
  { Column: 'CorrectOption',      Required: 'YES', Notes: 'A | B | C | D' },
  { Column: 'Explanation',        Required: 'NO',  Notes: 'Shown after answer reveal' },
  { Column: 'SkillName',          Required: 'NO',  Notes: 'Skill tagged to this question e.g. JavaScript. Auto-creates skill if new.' },
  { Column: 'SkillCategory',      Required: 'NO',  Notes: 'Category for the skill e.g. Programming Languages' },
  { Column: 'QuestionDifficulty', Required: 'NO',  Notes: 'BEGINNER | INTERMEDIATE | ADVANCED | EXPERT' },
  { Column: 'ScoreWeight',        Required: 'NO',  Notes: 'Point value of this question. Default = 1' },
  { Column: 'CaseTitle',          Required: 'NO',  Notes: 'Case study heading. All questions sharing the same CaseTitle are grouped.' },
  { Column: 'CaseText',           Required: 'NO',  Notes: 'Full case study passage shown above the question group.' },
];

const ws2 = XLSX.utils.json_to_sheet(instructions, {
  header: ['Column', 'Required', 'Notes'],
});
ws2['!cols'] = [{ wch: 22 }, { wch: 10 }, { wch: 75 }];

const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, ws,  'QuizData');      // ← MUST be named QuizData
XLSX.utils.book_append_sheet(wb, ws2, 'Instructions');

// ── Write file ────────────────────────────────────────────────────────────────
const outPath = path.join(__dirname, 'quiz-upload-template.xlsx');
XLSX.writeFile(wb, outPath);
console.log('');
console.log('✅  Template created:  ' + outPath);
console.log('');
console.log('Sheet 1 (QuizData)     — fill your questions here');
console.log('Sheet 2 (Instructions) — column reference guide');
console.log('');
console.log('Upload via: Admin Dashboard → Upload Questions');
