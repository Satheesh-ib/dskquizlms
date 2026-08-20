'use strict';
/**
 * Resume Parser Service
 * Extracts structured data from PDF / DOCX resume files.
 * Runs as a Bull queue worker (parserQueue.js) or synchronously as fallback.
 */
const fs      = require('fs');
const path    = require('path');
const pool    = require('../config/db');

// ── Text extraction ───────────────────────────────────────────────────────────
async function extractText(filePath, mimeType) {
  const ext = path.extname(filePath).toLowerCase();

  if (ext === '.pdf' || mimeType === 'application/pdf') {
    const pdfParse = require('pdf-parse');
    const buffer   = fs.readFileSync(filePath);
    const data     = await pdfParse(buffer);
    return data.text || '';
  }

  if (ext === '.docx' || mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    const mammoth = require('mammoth');
    const result  = await mammoth.extractRawText({ path: filePath });
    return result.value || '';
  }

  if (ext === '.doc') {
    // Basic fallback — doc parsing is limited without LibreOffice
    try {
      const mammoth = require('mammoth');
      const result  = await mammoth.extractRawText({ path: filePath });
      return result.value || '';
    } catch {
      return '';
    }
  }

  return '';
}

// ── NLP field extraction helpers ─────────────────────────────────────────────
function extractEmail(text) {
  const m = text.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/);
  return m ? m[0] : null;
}

function extractPhone(text) {
  const m = text.match(/(?:\+91[\-\s]?)?[6-9]\d{9}|(?:\+\d{1,3}[\-\s]?)?\(?\d{3}\)?[\-\s]?\d{3}[\-\s]?\d{4}/);
  return m ? m[0].replace(/\s+/g, '') : null;
}

function extractName(lines) {
  // Heuristic: first non-empty line that is short (< 50 chars) and looks like a name
  for (const line of lines.slice(0, 10)) {
    const trimmed = line.trim();
    if (trimmed.length > 2 && trimmed.length < 60
        && !trimmed.includes('@') && !trimmed.match(/^\d/)
        && !trimmed.toLowerCase().includes('resume') && !trimmed.toLowerCase().includes('cv')) {
      return trimmed;
    }
  }
  return null;
}

function extractLinkedIn(text) {
  const m = text.match(/linkedin\.com\/in\/([a-zA-Z0-9\-_%]+)/i);
  return m ? `https://linkedin.com/in/${m[1]}` : null;
}

function extractGitHub(text) {
  const m = text.match(/github\.com\/([a-zA-Z0-9\-_%]+)/i);
  return m ? `https://github.com/${m[1]}` : null;
}

function extractSkills(text, skillNames) {
  const found = [];
  const lowerText = text.toLowerCase();
  for (const skill of skillNames) {
    const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${escaped}\\b`, 'i').test(lowerText)) {
      found.push(skill);
    }
  }
  return found;
}

function extractTotalExperience(text) {
  // Look for patterns like "8 years", "5+ years experience"
  const m = text.match(/(\d+\.?\d*)\s*\+?\s*years?\s*(of\s*)?(experience|exp)/i);
  if (m) return parseFloat(m[1]);

  // Fallback: count year ranges like "2018 - 2023" and sum
  const yearRanges = [...text.matchAll(/(\d{4})\s*[-–—to]+\s*(\d{4}|present|current)/gi)];
  if (yearRanges.length > 0) {
    const currentYear = new Date().getFullYear();
    let total = 0;
    yearRanges.forEach(r => {
      const start = parseInt(r[1]);
      const end   = /present|current/i.test(r[2]) ? currentYear : parseInt(r[2]);
      if (start >= 1990 && end <= currentYear + 1 && end > start) {
        total += end - start;
      }
    });
    if (total > 0) return Math.min(total, 50);
  }
  return null;
}

function computeConfidence(fields) {
  const weights = { name: 10, email: 20, phone: 15, skills: 20, total_experience_years: 15, linkedin_url: 5, github_url: 5, education: 10 };
  let score = 0;
  if (fields.name)               score += weights.name;
  if (fields.email)              score += weights.email;
  if (fields.phone)              score += weights.phone;
  if (fields.skills?.length > 0) score += weights.skills;
  if (fields.total_experience_years != null) score += weights.total_experience_years;
  if (fields.linkedin_url)       score += weights.linkedin_url;
  if (fields.github_url)         score += weights.github_url;
  if (fields.education_hint)     score += weights.education;
  return Math.min(score, 100);
}

// ── Main parse function ───────────────────────────────────────────────────────
async function parseResume({ candidate_id, document_id, parse_id, file_url, mime_type }) {
  const startMs  = Date.now();
  const filePath = path.join(__dirname, '..', file_url.replace(/^\//, ''));

  // Mark as IN_PROGRESS
  await pool.query(`UPDATE parser_results SET status = 'IN_PROGRESS' WHERE parse_id = $1`, [parse_id]);

  try {
    if (!fs.existsSync(filePath)) throw new Error(`File not found: ${filePath}`);

    const rawText  = await extractText(filePath, mime_type);
    if (!rawText || rawText.trim().length < 50) throw new Error('Extracted text too short or empty.');

    const lines = rawText.split('\n').filter(l => l.trim());

    // Load skill names from DB for matching
    const skillsResult = await pool.query('SELECT skill_name FROM skills_master WHERE status = $1', ['active']);
    const skillNames   = skillsResult.rows.map(r => r.skill_name);

    const extractedSkills = extractSkills(rawText, skillNames);
    const totalExp        = extractTotalExperience(rawText);

    // Education hint
    const eduKeywords = ['bachelor','master','phd','b.tech','m.tech','mba','bsc','msc','b.e','m.e',
                         'graduate','postgraduate','diploma','degree'];
    const hasEducation = eduKeywords.some(k => rawText.toLowerCase().includes(k));

    const fields = {
      name:                  extractName(lines),
      email:                 extractEmail(rawText),
      phone:                 extractPhone(rawText),
      linkedin_url:          extractLinkedIn(rawText),
      github_url:            extractGitHub(rawText),
      skills:                extractedSkills,
      total_experience_years: totalExp,
      education_hint:        hasEducation,
      raw_text_preview:      rawText.substring(0, 500),
    };

    const confidence = computeConfidence(fields);
    const processingMs = Date.now() - startMs;

    // Save parse result — frontend polls for 'COMPLETED'
    await pool.query(
      `UPDATE parser_results SET
         status = 'COMPLETED', confidence_score = $1, raw_text_length = $2,
         fields_extracted = $3, processing_ms = $4
       WHERE parse_id = $5`,
      [confidence, rawText.length, JSON.stringify(fields), processingMs, parse_id]
    );

    // Auto-fill candidate profile with high-confidence fields
    await autoFillProfile(candidate_id, fields, confidence);

    console.log(`[Parser] parse_id=${parse_id} OK confidence=${confidence}% time=${processingMs}ms`);
    return { success: true, parse_id, confidence, fields };

  } catch (err) {
    const processingMs = Date.now() - startMs;
    await pool.query(
      `UPDATE parser_results SET status = 'FAILED', error_message = $1, processing_ms = $2
       WHERE parse_id = $3`,
      [err.message, processingMs, parse_id]
    );
    console.error(`[Parser] parse_id=${parse_id} FAILED:`, err.message);
    return { success: false, parse_id, error: err.message };
  }
}

// ── Auto-fill candidate profile from parse result ────────────────────────────
async function autoFillProfile(candidate_id, fields, confidence) {
  try {
    // Only auto-fill if confidence >= 40
    if (confidence < 40) return;

    const updates = [];
    const params  = [];

    if (fields.name && confidence >= 60) {
      const parts = fields.name.split(/\s+/);
      params.push(parts[0]);                         updates.push(`first_name = COALESCE(NULLIF(first_name,''), $${params.length})`);
      params.push(parts.slice(1).join(' ') || '');   updates.push(`last_name  = COALESCE(NULLIF(last_name,''),  $${params.length})`);
    }
    if (fields.phone) {
      params.push(fields.phone);  updates.push(`mobile = COALESCE(NULLIF(mobile,''), $${params.length})`);
    }
    if (fields.linkedin_url) {
      params.push(fields.linkedin_url); updates.push(`linkedin_url = COALESCE(NULLIF(linkedin_url,''), $${params.length})`);
    }
    if (fields.github_url) {
      params.push(fields.github_url); updates.push(`github_url = COALESCE(NULLIF(github_url,''), $${params.length})`);
    }
    if (fields.total_experience_years != null) {
      params.push(fields.total_experience_years);
      updates.push(`total_experience_years = COALESCE(total_experience_years, $${params.length})`);
    }

    if (updates.length > 0) {
      params.push(candidate_id);
      await pool.query(
        `UPDATE candidates SET ${updates.join(', ')}, is_resume_parsed = TRUE, updated_at = NOW()
         WHERE candidate_id = $${params.length}`,
        params
      );
    } else {
      await pool.query(
        'UPDATE candidates SET is_resume_parsed = TRUE, updated_at = NOW() WHERE candidate_id = $1',
        [candidate_id]
      );
    }

    // Auto-add matched skills
    if (fields.skills && fields.skills.length > 0) {
      const skillRows = await pool.query(
        `SELECT skill_id, skill_name FROM skills_master WHERE skill_name = ANY($1)`,
        [fields.skills]
      );
      for (const sk of skillRows.rows) {
        await pool.query(
          `INSERT INTO candidate_skills (candidate_id, skill_id) VALUES ($1, $2)
           ON CONFLICT (candidate_id, skill_id) DO NOTHING`,
          [candidate_id, sk.skill_id]
        );
      }
    }
  } catch (e) {
    console.error('[Parser] autoFillProfile error:', e.message);
  }
}

module.exports = { parseResume };
