-- Migration 005: All master / reference data tables
-- These are lookup tables seeded from the source files.
-- All use VARCHAR codes as primary keys for human-readable FKs.

-- ── Geography ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS countries_master (
  iso2          CHAR(2)      PRIMARY KEY,
  iso3          CHAR(3)      NOT NULL UNIQUE,
  country_name  VARCHAR(120) NOT NULL,
  capital       VARCHAR(100),
  currency_code CHAR(3),
  currency_name VARCHAR(80),
  region        VARCHAR(80),
  sub_region    VARCHAR(80),
  status        VARCHAR(20)  DEFAULT 'active'
);

CREATE TABLE IF NOT EXISTS subdivisions_master (
  subdivision_id   BIGSERIAL    PRIMARY KEY,
  country_iso2     CHAR(2)      NOT NULL REFERENCES countries_master(iso2),
  subdivision_name VARCHAR(150) NOT NULL,
  subdivision_type VARCHAR(80),
  iso_code         VARCHAR(10),
  status           VARCHAR(20)  DEFAULT 'active'
);
CREATE INDEX IF NOT EXISTS idx_sub_country ON subdivisions_master(country_iso2);

CREATE TABLE IF NOT EXISTS cities_master (
  city_id          BIGSERIAL    PRIMARY KEY,
  city_name        VARCHAR(150) NOT NULL,
  country_iso2     CHAR(2)      NOT NULL REFERENCES countries_master(iso2),
  subdivision_id   BIGINT       REFERENCES subdivisions_master(subdivision_id),
  is_capital       BOOLEAN      DEFAULT FALSE,
  population       BIGINT,
  status           VARCHAR(20)  DEFAULT 'active'
);
CREATE INDEX IF NOT EXISTS idx_cities_country ON cities_master(country_iso2);

-- ── Industry (ISIC Rev. 5) ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS industry_master (
  industry_code   VARCHAR(10)  PRIMARY KEY,   -- ISIC division code e.g. "62"
  industry_name   VARCHAR(200) NOT NULL,
  section_code    CHAR(1),                     -- ISIC section e.g. "J"
  section_name    VARCHAR(150),
  portal_display  VARCHAR(200),
  status          VARCHAR(20)  DEFAULT 'active'
);

-- ── Education ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS education_levels_master (
  record_code     VARCHAR(20)  PRIMARY KEY,
  level_name      VARCHAR(150) NOT NULL,
  isced_level     VARCHAR(10),
  is_selectable   BOOLEAN      DEFAULT TRUE,
  sort_order      INT          DEFAULT 0,
  status          VARCHAR(20)  DEFAULT 'active'
);

CREATE TABLE IF NOT EXISTS streams_master (
  stream_code     VARCHAR(20)  PRIMARY KEY,
  stream_name     VARCHAR(150) NOT NULL,
  stream_category VARCHAR(80),  -- SCHOOL | HIGHER_ED
  status          VARCHAR(20)  DEFAULT 'active'
);

-- ── Employment ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS employment_types_master (
  emp_type_code   VARCHAR(30)  PRIMARY KEY,
  emp_type_name   VARCHAR(100) NOT NULL,
  category        VARCHAR(30)  DEFAULT 'EMPLOYMENT',  -- EMPLOYMENT | WORK_MODE
  status          VARCHAR(20)  DEFAULT 'active'
);

CREATE TABLE IF NOT EXISTS job_functions_master (
  function_code   VARCHAR(30)  PRIMARY KEY,
  function_name   VARCHAR(150) NOT NULL,
  function_group  VARCHAR(100),
  status          VARCHAR(20)  DEFAULT 'active'
);

CREATE TABLE IF NOT EXISTS departments_master (
  dept_code       VARCHAR(30)  PRIMARY KEY,
  dept_name       VARCHAR(150) NOT NULL,
  status          VARCHAR(20)  DEFAULT 'active'
);

CREATE TABLE IF NOT EXISTS company_sizes_master (
  size_code       VARCHAR(20)  PRIMARY KEY,
  size_label      VARCHAR(80)  NOT NULL,
  min_employees   INT,
  max_employees   INT,
  sort_order      INT          DEFAULT 0,
  status          VARCHAR(20)  DEFAULT 'active'
);

-- ── Qualifications & Certifications ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS certification_types_master (
  cert_type_code  VARCHAR(30)  PRIMARY KEY,
  cert_type_name  VARCHAR(150) NOT NULL,
  status          VARCHAR(20)  DEFAULT 'active'
);

-- ── Benefits ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS benefits_master (
  benefit_code    VARCHAR(30)  PRIMARY KEY,
  benefit_name    VARCHAR(150) NOT NULL,
  benefit_category VARCHAR(80),
  status          VARCHAR(20)  DEFAULT 'active'
);

-- ── Source Types ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS source_types_master (
  source_code     VARCHAR(30)  PRIMARY KEY,
  source_name     VARCHAR(150) NOT NULL,
  source_category VARCHAR(80),  -- CANDIDATE | EMPLOYER
  status          VARCHAR(20)  DEFAULT 'active'
);

-- ── Assessment Types ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS assessment_types_master (
  assessment_code VARCHAR(30)  PRIMARY KEY,
  assessment_name VARCHAR(150) NOT NULL,
  category        VARCHAR(80),  -- SCREENING | ASSESSMENT | INTERVIEW | VERIFICATION
  status          VARCHAR(20)  DEFAULT 'active'
);

-- ── Visa / Work Auth ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS visa_types_master (
  visa_code            VARCHAR(30)  PRIMARY KEY,
  visa_name            VARCHAR(150) NOT NULL,
  work_authorized_flag BOOLEAN      DEFAULT TRUE,
  sponsorship_required BOOLEAN      DEFAULT FALSE,
  status               VARCHAR(20)  DEFAULT 'active'
);

-- ── Languages ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS languages_master (
  language_code   VARCHAR(10)  PRIMARY KEY,   -- ISO 639-1
  language_name   VARCHAR(100) NOT NULL,
  native_name     VARCHAR(100),
  is_indian_official BOOLEAN   DEFAULT FALSE,
  status          VARCHAR(20)  DEFAULT 'active'
);

-- ── Rejection Reasons ────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS rejection_reasons_master (
  reason_id    BIGSERIAL    PRIMARY KEY,
  reason_code  VARCHAR(30)  NOT NULL UNIQUE,
  reason_text  VARCHAR(200) NOT NULL,
  is_visible_to_candidate BOOLEAN DEFAULT FALSE,
  status       VARCHAR(20)  DEFAULT 'active'
);
