-- Benefits Master (31 benefits from source files)
INSERT INTO benefits_master (benefit_code, benefit_name, benefit_category) VALUES
  -- Compensation
  ('PERFORMANCE_BONUS',    'Performance Bonus',           'Compensation'),
  ('ESOP',                 'Employee Stock Options (ESOP)','Compensation'),
  ('PROFIT_SHARING',       'Profit Sharing',               'Compensation'),
  ('JOINING_BONUS',        'Joining Bonus',                'Compensation'),
  -- Health
  ('HEALTH_INSURANCE',     'Health Insurance',             'Health'),
  ('DENTAL_INSURANCE',     'Dental Insurance',             'Health'),
  ('VISION_INSURANCE',     'Vision Insurance',             'Health'),
  ('MENTAL_HEALTH',        'Mental Health Support',        'Health'),
  ('GYM_WELLNESS',         'Gym / Wellness Allowance',     'Health'),
  -- Flexibility
  ('FLEXIBLE_HOURS',       'Flexible Working Hours',       'Flexibility'),
  ('REMOTE_WORK',          'Remote Work Option',           'Flexibility'),
  ('WORK_FROM_HOME',       'Work From Home',               'Flexibility'),
  ('COMPRESSED_WEEK',      'Compressed Work Week',         'Flexibility'),
  -- Leave
  ('PAID_LEAVE',           'Paid Annual Leave',            'Leave'),
  ('SICK_LEAVE',           'Paid Sick Leave',              'Leave'),
  ('MATERNITY_LEAVE',      'Maternity Leave',              'Leave'),
  ('PATERNITY_LEAVE',      'Paternity Leave',              'Leave'),
  ('SABBATICAL',           'Sabbatical Leave',             'Leave'),
  -- Insurance
  ('LIFE_INSURANCE',       'Life Insurance',               'Insurance'),
  ('ACCIDENT_INSURANCE',   'Accident Insurance',           'Insurance'),
  ('TRAVEL_INSURANCE',     'Travel Insurance',             'Insurance'),
  -- Retirement
  ('PF_EPF',               'Provident Fund (PF/EPF)',      'Retirement'),
  ('GRATUITY',             'Gratuity',                     'Retirement'),
  ('NPS',                  'National Pension Scheme (NPS)', 'Retirement'),
  -- Learning
  ('LEARNING_BUDGET',      'Learning & Development Budget', 'Learning'),
  ('CONFERENCE_BUDGET',    'Conference / Training Budget',  'Learning'),
  ('CERTIFICATION_SUPPORT','Certification Reimbursement',   'Learning'),
  -- Culture
  ('TEAM_OUTINGS',         'Team Outings / Events',        'Culture'),
  ('FREE_MEALS',           'Free Meals / Snacks',          'Culture'),
  ('COMPANY_GADGETS',      'Company Laptop / Phone',       'Culture'),
  ('RELOCATION_SUPPORT',   'Relocation Assistance',        'Culture')
ON CONFLICT (benefit_code) DO NOTHING;
