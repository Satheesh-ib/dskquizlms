-- Employment Types + Work Modes Master
INSERT INTO employment_types_master (emp_type_code, emp_type_name, category) VALUES
  ('FULL_TIME',   'Full-Time',   'EMPLOYMENT'),
  ('PART_TIME',   'Part-Time',   'EMPLOYMENT'),
  ('CONTRACT',    'Contract',    'EMPLOYMENT'),
  ('INTERNSHIP',  'Internship',  'EMPLOYMENT'),
  ('FREELANCE',   'Freelance',   'EMPLOYMENT'),
  ('TEMPORARY',   'Temporary',   'EMPLOYMENT'),
  ('ON_SITE',     'On-Site',     'WORK_MODE'),
  ('REMOTE',      'Remote',      'WORK_MODE'),
  ('HYBRID',      'Hybrid',      'WORK_MODE')
ON CONFLICT (emp_type_code) DO NOTHING;
