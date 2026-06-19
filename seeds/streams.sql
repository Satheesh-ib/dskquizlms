-- Streams / Fields of Study Master (24 records)
INSERT INTO streams_master (stream_code, stream_name, stream_category) VALUES
  -- School Streams (5)
  ('SCH_SCIENCE',    'Science (PCM / PCB)',              'SCHOOL'),
  ('SCH_COMMERCE',   'Commerce',                         'SCHOOL'),
  ('SCH_ARTS',       'Arts / Humanities',                'SCHOOL'),
  ('SCH_VOCATIONAL', 'Vocational',                       'SCHOOL'),
  ('SCH_GENERAL',    'General',                          'SCHOOL'),
  -- Higher Education Fields (19)
  ('ENG_TECH',       'Engineering & Technology',         'HIGHER_ED'),
  ('CS_IT',          'Computer Science & IT',            'HIGHER_ED'),
  ('MEDICINE',       'Medicine & Health Sciences',       'HIGHER_ED'),
  ('PHARMACY',       'Pharmacy & Life Sciences',         'HIGHER_ED'),
  ('MANAGEMENT',     'Management & Business',            'HIGHER_ED'),
  ('COMMERCE_ACCT',  'Commerce & Accounting',            'HIGHER_ED'),
  ('LAW',            'Law & Legal Studies',              'HIGHER_ED'),
  ('ARTS_HUMANITIES','Arts & Humanities',                'HIGHER_ED'),
  ('SOCIAL_SCIENCE', 'Social Sciences',                  'HIGHER_ED'),
  ('SCIENCE',        'Pure Sciences',                    'HIGHER_ED'),
  ('EDUCATION',      'Education & Teaching',             'HIGHER_ED'),
  ('ARCHITECTURE',   'Architecture & Design',            'HIGHER_ED'),
  ('AGRICULTURE',    'Agriculture & Allied',             'HIGHER_ED'),
  ('MEDIA_COMM',     'Media & Communications',           'HIGHER_ED'),
  ('FINE_ARTS',      'Fine Arts & Performing Arts',      'HIGHER_ED'),
  ('HOSPITALITY',    'Hospitality & Tourism',            'HIGHER_ED'),
  ('FASHION',        'Fashion & Textile',                'HIGHER_ED'),
  ('SPORTS',         'Sports & Physical Education',      'HIGHER_ED'),
  ('OTHER_FIELD',    'Other Field of Study',             'HIGHER_ED')
ON CONFLICT (stream_code) DO NOTHING;
