-- Certification Types Master (from source files: 15 types)
INSERT INTO certification_types_master (cert_type_code, cert_type_name) VALUES
  ('ACADEMIC_CERT',       'Academic Certificate'),
  ('PROFESSIONAL_CERT',   'Professional Certification'),
  ('LICENSE',             'License / Regulatory Approval'),
  ('SKILL_CERT',          'Skill Certification'),
  ('TECH_CERT',           'Technology Certification'),
  ('LANGUAGE_CERT',       'Language Proficiency Certificate'),
  ('SAFETY_CERT',         'Safety / Compliance Certificate'),
  ('PROJECT_MGMT_CERT',   'Project Management Certification'),
  ('FINANCE_CERT',        'Finance / Accounting Certification'),
  ('MEDICAL_CERT',        'Medical / Health Certification'),
  ('TRADE_CERT',          'Trade / Vocational Certificate'),
  ('HR_CERT',             'Human Resources Certification'),
  ('LEGAL_CERT',          'Legal Certification'),
  ('DIGITAL_MARKETING',   'Digital Marketing Certification'),
  ('OTHER_CERT',          'Other Certification')
ON CONFLICT (cert_type_code) DO NOTHING;
