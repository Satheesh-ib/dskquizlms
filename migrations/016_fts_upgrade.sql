-- ─────────────────────────────────────────────────────────────────────────────
-- Migration 016 — Full-text search upgrade
--
-- 1. Replace flat trigger with weighted tsvector:
--      A — job_title, skill names  (highest weight)
--      B — company_name, function_name, industry name
--      C — city_name, country_name
--      D — job_description  (broadest / lowest weight)
--
-- 2. Add cascade trigger on job_skills so adding / removing a skill
--    immediately refreshes the parent job's search_vector.
--
-- 3. Rebuild all existing search_vectors to pick up the new weights.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── Step 1: Drop old trigger + function ──────────────────────────────────────
DROP TRIGGER IF EXISTS trg_jobs_fts ON jobs;
DROP FUNCTION IF EXISTS jobs_search_vector_update() CASCADE;

-- ── Step 2: Improved trigger function ────────────────────────────────────────
CREATE OR REPLACE FUNCTION jobs_search_vector_update()
RETURNS trigger AS $$
DECLARE
  v_company  TEXT := '';
  v_city     TEXT := '';
  v_country  TEXT := '';
  v_function TEXT := '';
  v_industry TEXT := '';
  v_skills   TEXT := '';
BEGIN
  -- Resolve denormalized text from related tables (all are indexed PKs — fast)
  SELECT COALESCE(company_name, '')    INTO v_company  FROM employers           WHERE employer_id   = NEW.employer_id;
  SELECT COALESCE(city_name, '')       INTO v_city     FROM cities_master        WHERE city_id       = NEW.city_id;
  SELECT COALESCE(country_name, '')    INTO v_country  FROM countries_master     WHERE iso2          = NEW.country_iso2;
  SELECT COALESCE(function_name, '')   INTO v_function FROM job_functions_master  WHERE function_code = NEW.function_code;
  SELECT COALESCE(portal_display, '')  INTO v_industry FROM industry_master       WHERE industry_code = NEW.industry_code;

  -- Aggregate all skill names for this job
  SELECT COALESCE(string_agg(sm.skill_name, ' '), '')
    INTO v_skills
    FROM job_skills js
    JOIN skills_master sm ON sm.skill_id = js.skill_id
    WHERE js.job_id = NEW.job_id;

  NEW.search_vector :=
    -- A: title + skills — most important for ranking
    setweight(to_tsvector('english', COALESCE(NEW.job_title, '')), 'A') ||
    setweight(to_tsvector('english', COALESCE(v_skills, '')), 'A') ||
    -- B: company, function, industry
    setweight(to_tsvector('english',
      COALESCE(v_company, '') || ' ' ||
      COALESCE(v_function, '') || ' ' ||
      COALESCE(v_industry, '')), 'B') ||
    -- C: location
    setweight(to_tsvector('english',
      COALESCE(v_city, '') || ' ' ||
      COALESCE(v_country, '')), 'C') ||
    -- D: full description — broadest match, lowest rank
    setweight(to_tsvector('english', COALESCE(NEW.job_description, '')), 'D');

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Re-attach trigger
CREATE TRIGGER trg_jobs_fts
  BEFORE INSERT OR UPDATE ON jobs
  FOR EACH ROW EXECUTE FUNCTION jobs_search_vector_update();

-- ── Step 3: Cascade trigger on job_skills ────────────────────────────────────
-- When skills are inserted / updated / deleted, touch the parent jobs row so
-- the jobs trigger fires and rebuilds search_vector with the latest skills.
CREATE OR REPLACE FUNCTION job_skills_fts_sync()
RETURNS trigger AS $$
BEGIN
  -- A no-op UPDATE is enough to fire the BEFORE UPDATE trigger on jobs
  UPDATE jobs
     SET updated_at = updated_at
   WHERE job_id = COALESCE(NEW.job_id, OLD.job_id);
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_job_skills_fts ON job_skills;
CREATE TRIGGER trg_job_skills_fts
  AFTER INSERT OR UPDATE OR DELETE ON job_skills
  FOR EACH ROW EXECUTE FUNCTION job_skills_fts_sync();

-- ── Step 4: Rebuild all existing search_vectors ───────────────────────────────
-- Touch every non-deleted job row to fire the updated trigger.
UPDATE jobs SET updated_at = updated_at WHERE deleted_at IS NULL;
