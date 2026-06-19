-- Assessment Types Master (24 codes from source files)
INSERT INTO assessment_types_master (assessment_code, assessment_name, category) VALUES
  -- Screening
  ('RESUME_SCREEN',       'Resume Screening',              'SCREENING'),
  ('PHONE_SCREEN',        'Phone Screening',               'SCREENING'),
  ('VIDEO_SCREEN',        'Video Screening',               'SCREENING'),
  ('KNOCKOUT_QA',         'Knockout Q&A',                  'SCREENING'),
  -- Assessment
  ('APTITUDE_TEST',       'Aptitude Test',                 'ASSESSMENT'),
  ('TECHNICAL_TEST',      'Technical Assessment',          'ASSESSMENT'),
  ('CODING_TEST',         'Coding / Programming Test',     'ASSESSMENT'),
  ('CASE_STUDY',          'Case Study',                    'ASSESSMENT'),
  ('WRITTEN_TEST',        'Written Test',                  'ASSESSMENT'),
  ('PSYCHOMETRIC',        'Psychometric / Personality',    'ASSESSMENT'),
  ('LANGUAGE_TEST',       'Language Proficiency Test',     'ASSESSMENT'),
  ('SKILL_SIMULATION',    'Skills Simulation',             'ASSESSMENT'),
  -- Interview
  ('HR_INTERVIEW',        'HR Interview',                  'INTERVIEW'),
  ('TECHNICAL_INTERVIEW', 'Technical Interview',           'INTERVIEW'),
  ('PANEL_INTERVIEW',     'Panel Interview',               'INTERVIEW'),
  ('MANAGERIAL_INTERVIEW','Managerial Interview',          'INTERVIEW'),
  ('CULTURE_FIT',         'Culture Fit Interview',         'INTERVIEW'),
  ('FINAL_INTERVIEW',     'Final Interview',               'INTERVIEW'),
  ('PRESENTATION',        'Presentation / Demo',           'INTERVIEW'),
  -- Verification
  ('BACKGROUND_CHECK',    'Background Verification',       'VERIFICATION'),
  ('REFERENCE_CHECK',     'Reference Check',               'VERIFICATION'),
  ('EDUCATION_VERIFY',    'Education Verification',        'VERIFICATION'),
  ('EMPLOYMENT_VERIFY',   'Employment Verification',       'VERIFICATION'),
  ('MEDICAL_CHECK',       'Medical / Health Check',        'VERIFICATION')
ON CONFLICT (assessment_code) DO NOTHING;
