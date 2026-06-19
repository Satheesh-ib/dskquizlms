-- Source Types Master (15 codes from source files)
INSERT INTO source_types_master (source_code, source_name, source_category) VALUES
  ('DIRECT_APPLY',      'Direct Application',         'CANDIDATE'),
  ('JOB_PORTAL',        'Job Portal',                 'CANDIDATE'),
  ('REFERRAL',          'Employee Referral',           'CANDIDATE'),
  ('LINKEDIN',          'LinkedIn',                   'CANDIDATE'),
  ('NAUKRI',            'Naukri.com',                 'CANDIDATE'),
  ('INDEED',            'Indeed',                     'CANDIDATE'),
  ('CAMPUS',            'Campus Recruitment',          'CANDIDATE'),
  ('HEADHUNT',          'Headhunting / Outreach',     'CANDIDATE'),
  ('WALK_IN',           'Walk-In',                    'CANDIDATE'),
  ('AGENCY',            'Recruitment Agency',          'CANDIDATE'),
  ('SOCIAL_MEDIA',      'Social Media',               'CANDIDATE'),
  ('GOOGLE_SEARCH',     'Google / Organic Search',    'EMPLOYER'),
  ('WORD_OF_MOUTH',     'Word of Mouth',              'EMPLOYER'),
  ('SALES_OUTREACH',    'Sales Outreach',             'EMPLOYER'),
  ('EVENT_CONFERENCE',  'Event / Conference',         'EMPLOYER')
ON CONFLICT (source_code) DO NOTHING;
