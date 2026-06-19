-- Rejection Reasons Master
INSERT INTO rejection_reasons_master (reason_code, reason_text, is_visible_to_candidate) VALUES
  ('NOT_QUALIFIED',        'Does not meet minimum qualification requirements', TRUE),
  ('INSUFFICIENT_EXP',     'Insufficient years of experience',                 TRUE),
  ('SKILL_MISMATCH',       'Skills do not match job requirements',             TRUE),
  ('SALARY_MISMATCH',      'Salary expectations not aligned',                  TRUE),
  ('LOCATION_MISMATCH',    'Location / relocation not feasible',               TRUE),
  ('POSITION_FILLED',      'Position has been filled',                         TRUE),
  ('POSITION_CLOSED',      'Position has been closed / put on hold',           TRUE),
  ('FAILED_ASSESSMENT',    'Did not meet assessment / quiz threshold',         FALSE),
  ('INTERVIEW_PERFORMANCE','Did not perform well in interview',               FALSE),
  ('CULTURAL_FIT',         'Not a culture fit',                               FALSE),
  ('BACKGROUND_CHECK',     'Background / reference check concerns',           FALSE),
  ('WITHDREW',             'Candidate withdrew their application',             TRUE),
  ('NO_RESPONSE',          'No response from candidate',                      FALSE),
  ('DUPLICATE',            'Duplicate application',                           FALSE),
  ('OVER_QUALIFIED',       'Candidate is over-qualified for this role',       TRUE),
  ('OTHER',                'Other reason',                                    FALSE)
ON CONFLICT (reason_code) DO NOTHING;
