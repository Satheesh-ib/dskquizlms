'use strict';
/**
 * LinkedIn Profile Scraper
 *
 * Strategy:
 *   1. Fast path  — axios + cheerio (works for non-bot-blocked IPs)
 *   2. Browser path — puppeteer-core with system Chrome (bypasses LinkedIn's
 *      HTTP 999 bot-block because it drives a real browser)
 */

const axios   = require('axios');
const cheerio = require('cheerio');
const fs      = require('fs');

// ── Find system Chrome / Edge ─────────────────────────────────────────────────
const CHROME_PATHS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  (process.env.LOCALAPPDATA || '') + '\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  (process.env.LOCALAPPDATA || '') + '\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium-browser',
  '/usr/bin/chromium',
];

function findChrome() {
  for (const p of CHROME_PATHS) {
    try { if (fs.existsSync(p)) return p; } catch { /* skip */ }
  }
  return null;
}

// ── Browser headers (fast-path) ───────────────────────────────────────────────
const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Accept':          'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  'Cache-Control':   'no-cache',
};

// ── Text helpers ──────────────────────────────────────────────────────────────
const clean = s => (s || '').replace(/\s+/g, ' ').trim();

// ── Parse helpers (shared between both paths) ─────────────────────────────────
function extractJsonLd($) {
  let result = null;
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const data = JSON.parse($(el).html() || '{}');
      if (data['@type'] === 'Person') { result = data; return false; }
      if (Array.isArray(data['@graph'])) {
        const p = data['@graph'].find(n => n['@type'] === 'Person');
        if (p) { result = p; return false; }
      }
    } catch { /* skip */ }
  });
  return result;
}

function buildResult(html, profileUrl) {
  const $       = cheerio.load(html);
  const ld      = extractJsonLd($);
  const ogTitle = clean($('meta[property="og:title"]').attr('content') || '');
  const ogDesc  = clean($('meta[property="og:description"]').attr('content') || '');

  // Name
  let name = clean(ld?.name || $('h1').first().text());
  if (!name && ogTitle) name = ogTitle.split(/\s*[-|]\s*/)[0]?.trim() || '';

  // Headline
  let headline = clean(
    $('[class*="headline"]').first().text() ||
    ld?.jobTitle ||
    (ogTitle.includes(' - ') ? ogTitle.split(' - ')[1] : '')
  );

  // Location
  const location = clean(
    $('[class*="location"]').first().text() ||
    ld?.address?.addressLocality || ''
  );

  // About
  const about = clean(
    $('[class*="summary"] p, [class*="about"] p, [data-section="summary"] p').first().text() ||
    ld?.description || ogDesc
  );

  // Experience list
  const experience = [];
  $('section').each((_, sec) => {
    const heading = $(sec).find('h2,h3').first().text().toLowerCase();
    if (!heading.includes('experience') && !($(sec).attr('id') || '').toLowerCase().includes('experience')) return;
    $(sec).find('li').each((_, li) => {
      const spans = $(li).find('span[aria-hidden="true"]').map((__, s) => clean($(s).text())).get().filter(Boolean);
      if (spans.length >= 2) experience.push({ title: spans[0], company: spans[1], duration: spans[2] || null });
    });
  });

  // Education list
  const education = [];
  $('section').each((_, sec) => {
    const heading = $(sec).find('h2,h3').first().text().toLowerCase();
    if (!heading.includes('education') && !($(sec).attr('id') || '').toLowerCase().includes('education')) return;
    $(sec).find('li').each((_, li) => {
      const spans = $(li).find('span[aria-hidden="true"]').map((__, s) => clean($(s).text())).get().filter(Boolean);
      if (spans.length >= 1) education.push({ institution: spans[0], degree: spans[1] || null });
    });
  });

  // Skills list
  const skills = [];
  $('section').each((_, sec) => {
    const heading = $(sec).find('h2,h3').first().text().toLowerCase();
    if (!heading.includes('skill') && !($(sec).attr('id') || '').toLowerCase().includes('skill')) return;
    $(sec).find('li').each((_, li) => {
      const t = clean($(li).find('span[aria-hidden="true"]').first().text() || $(li).text());
      if (t && t.length > 1 && t.length < 60) skills.push(t);
    });
  });

  // Total experience in years
  let totalExpYears = null;
  const expMatch = html.match(/(\d+\.?\d*)\s*\+?\s*years?\s*(of\s*)?(experience|exp)/i);
  if (expMatch) {
    totalExpYears = parseFloat(expMatch[1]);
  } else if (experience.length > 0) {
    let total = 0;
    const now = new Date().getFullYear();
    experience.forEach(e => {
      const m = (e.duration || '').match(/(\d{4})\s*[–\-]\s*(\d{4}|Present|present)/i);
      if (m) {
        const start = parseInt(m[1]);
        const end   = /present/i.test(m[2]) ? now : parseInt(m[2]);
        if (start >= 1990 && end <= now + 1 && end > start) total += end - start;
      }
    });
    if (total > 0) totalExpYears = Math.min(total, 50);
  }

  const nameParts = name.split(/\s+/);

  return {
    name,
    first_name:             nameParts[0] || '',
    last_name:              nameParts.slice(1).join(' ') || '',
    headline,
    location,
    about,
    profile_url:            profileUrl,
    experience,
    education,
    skills:                 [...new Set(skills)].slice(0, 30),
    total_experience_years: totalExpYears,
  };
}

// ── Fast path: axios ──────────────────────────────────────────────────────────
async function fetchWithAxios(url) {
  const resp = await axios.get(url, {
    headers:        HEADERS,
    timeout:        15000,
    maxRedirects:   5,
    validateStatus: () => true,
  });
  console.log(`[LinkedIn] axios → HTTP ${resp.status}`);
  if (resp.status === 999 || resp.status === 403 || resp.status === 429) {
    return null; // signal: try browser
  }
  if (resp.status >= 400) {
    throw new Error(`LinkedIn returned HTTP ${resp.status}. Check the URL.`);
  }
  const html = typeof resp.data === 'string' ? resp.data : JSON.stringify(resp.data);
  // Detect login-wall even on 200
  if (html.includes('authwall') || (html.includes('Sign in') && html.includes('Join now') && !html.includes('"@type":"Person"'))) {
    return null; // signal: try browser
  }
  return html;
}

// ── Browser path: puppeteer-core + system Chrome ──────────────────────────────
async function fetchWithBrowser(url) {
  const chromePath = findChrome();
  if (!chromePath) {
    throw new Error(
      'LinkedIn blocked plain HTTP access and no Chrome/Edge was found on this server. ' +
      'Please ensure Google Chrome is installed.'
    );
  }

  console.log(`[LinkedIn] Launching Chrome at: ${chromePath}`);
  const puppeteer = require('puppeteer-core');

  const browser = await puppeteer.launch({
    executablePath: chromePath,
    headless:       'new',
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-blink-features=AutomationControlled',
      '--disable-infobars',
      '--window-size=1366,768',
    ],
  });

  try {
    const page = await browser.newPage();

    // Remove webdriver fingerprint so LinkedIn doesn't detect automation
    await page.evaluateOnNewDocument(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
      Object.defineProperty(navigator, 'plugins',   { get: () => [1, 2, 3] });
      Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'] });
    });

    await page.setUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
      '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
    );
    await page.setViewport({ width: 1366, height: 768 });
    await page.setExtraHTTPHeaders({ 'Accept-Language': 'en-US,en;q=0.9' });

    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    const status   = response?.status();
    console.log(`[LinkedIn] browser → HTTP ${status}`);

    if (status === 999 || status === 403) {
      throw new Error('LinkedIn blocked access even via browser. Check that your profile is set to public and try again later.');
    }

    // Wait a moment for JS to hydrate key elements
    await new Promise(r => setTimeout(r, 2500));

    const html = await page.content();
    return html;
  } finally {
    await browser.close();
  }
}

// ── Main exported function ────────────────────────────────────────────────────
async function scrapeLinkedInProfile(profileUrl) {
  const url = profileUrl.trim().replace(/\/$/, '');
  if (!url.includes('linkedin.com/in/')) {
    throw new Error('Please provide a valid LinkedIn profile URL (e.g. https://linkedin.com/in/yourname).');
  }

  let html = null;

  // 1. Try fast HTTP path
  try {
    html = await fetchWithAxios(url);
  } catch (err) {
    throw err; // real errors (not 999) bubble up
  }

  // 2. Fall back to real browser if LinkedIn blocked the HTTP client
  if (html === null) {
    console.log('[LinkedIn] HTTP path blocked — falling back to browser scrape');
    html = await fetchWithBrowser(url);
  }

  const result = buildResult(html, url);

  // Sanity check — if we got nothing useful, the profile may be private
  if (!result.name && !result.headline && !result.about) {
    throw new Error(
      'Could not extract profile data. LinkedIn may require login to view this profile. ' +
      'Make sure your profile visibility is set to "Public" in LinkedIn Privacy Settings.'
    );
  }

  console.log(`[LinkedIn] Extracted: name="${result.name}" headline="${result.headline}" skills=${result.skills.length}`);
  return result;
}

module.exports = { scrapeLinkedInProfile };
