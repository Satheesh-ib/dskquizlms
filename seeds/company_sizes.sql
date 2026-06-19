-- Company Sizes Master
INSERT INTO company_sizes_master (size_code, size_label, min_employees, max_employees, sort_order) VALUES
  ('SOLO',       'Solo / Freelancer',     1,     1,    1),
  ('MICRO',      'Micro (2–10)',           2,    10,    2),
  ('SMALL',      'Small (11–50)',         11,    50,    3),
  ('MEDIUM',     'Medium (51–200)',       51,   200,    4),
  ('LARGE',      'Large (201–500)',      201,   500,    5),
  ('ENTERPRISE', 'Enterprise (501–1000)',501,  1000,    6),
  ('CORP',       'Corporation (1001–5000)',1001,5000,   7),
  ('LARGE_CORP', 'Large Corp (5001–10000)',5001,10000,  8),
  ('MNC',        'MNC (10001–50000)',   10001, 50000,   9),
  ('GLOBAL',     'Global (50000+)',     50001, NULL,   10)
ON CONFLICT (size_code) DO NOTHING;
