#!/usr/bin/env node
/**
 * Weekly LLM-Assisted Triage Pipeline for Unstructured Canadian AI Data Centre Filings
 *
 * 1. Discovers recent unstructured disclosures from:
 *    - SEC EDGAR Full-Text Search API (8-K, 6-K, 10-Q, 10-K mentioning Canadian data centres)
 *    - Public RSS feeds covering Canadian municipal council portals (CivicWeb, eScribe, AUC, Régie) & newswires
 * 2. Deduplicates against data/watchers/triage-seen.json.
 * 3. Default (no API key, or --queue): saves each new candidate with a short excerpt to
 *    data/watchers/triage-queue.json for the weekly Claude Code review (.claude/skills/weekly-registry-update),
 *    so no external LLM is called. With a BYOK key (GEMINI_API_KEY or OPENAI_API_KEY) and no --queue, extracts
 *    candidate updates into a strict JSON diff requiring a VERBATIM QUOTE + PRIMARY URL (steps 4 below).
 * 4. Verifies every verbatim quote against the actual fetched source text (anti-hallucination gate),
 *    applies verified patches to data/sites/*.json + data/changelog.json, runs scripts/validate.js + scripts/build.js,
 *    and opens a Draft Pull Request (`needs-review`, `automated-triage`) for 60-second human approval.
 *
 * Flags:
 *   --queue      Queue candidates for the weekly Claude review even if an LLM key is set (what the workflow uses)
 *   --dry-run    Run discovery and print candidates without calling LLM or writing files
 *   --apply      Apply verified LLM patches locally & run validate/build
 *   --open-pr    Create branch `triage/weekly-YYYY-MM-DD`, push, and open a Draft PR (requires GITHUB_TOKEN)
 *   --days=14    Lookback window in days for SEC EDGAR search (default: 14)
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { USER_AGENT, SEC_USER_AGENT, decodeXmlEntities, classifySource } = require('../lib/zip-xlsx');
const { loadSnapshot, saveSnapshot, loadAtlasSites } = require('../lib/diff');
const { openDraftPr, upsertIssue, getRepoContext } = require('../lib/github');

const ROOT = path.resolve(__dirname, '..', '..');
const SEEN_PATH = path.join(ROOT, 'data', 'watchers', 'triage-seen.json');

const ALLOWED_STAGES = new Set(['Online', 'Construction', 'Planning & permits', 'Proposed']);
const ALLOWED_BASES = new Set(['IT', 'Facility', 'Power', 'System', 'Unspecified', 'Unknown']);

const RSS_FEEDS = [
  {
    name: 'GlobeNewswire Canada Direct Releases',
    url: 'https://www.globenewswire.com/RssFeed/country/Canada/feedTitle/GlobeNewswire%20-%20News%20from%20Canada',
    filterKeywords: true
  },
  {
    name: 'Government of Canada Official News Feed',
    url: 'https://api.io.canada.ca/io-server/gc/news/en/v2?sort=publishedDate&orderBy=desc&pick=50&format=atom',
    filterKeywords: true
  },
  {
    name: 'Canadian Municipal & Regulatory Portals',
    url: 'https://news.google.com/rss/search?q=(site:civicweb.net+OR+site:escribemeetings.com+OR+site:auc.ab.ca+OR+site:regie-energie.qc.ca+OR+site:oakville.ca+OR+site:vaughan.ca+OR+site:toronto.ca)+("data+centre"+OR+"data+center"+OR+"centre+de+données")&hl=en-CA&gl=CA&ceid=CA:en',
    filterKeywords: false
  },
  {
    name: 'Canadian AI Data Centre Wires & Filings',
    url: 'https://news.google.com/rss/search?q=("AI+data+centre"+OR+"AI+data+center"+OR+"sovereign+AI"+OR+"hyperscale+data+centre")+(Alberta+OR+Ontario+OR+Quebec+OR+"British+Columbia"+OR+Saskatchewan+OR+"Nova+Scotia")+when:14d&hl=en-CA&gl=CA&ceid=CA:en',
    filterKeywords: false
  }
];

const FEED_DC_KEYWORD_RE = /data\s*cent(?:re|er)|sovereign\s+ai|ai\s+compute|ai\s+infrastructure|hyperscale|gpu\s+cloud|colocation|megawatt|\bmw\b.*(?:compute|ai|server)/i;
const SEC_INFRA_RE = /\b(\d+(?:\.\d+)?\s*(?:mw|gw|megawatt|gigawatt)|colocation|hyperscale|powered\s+shell|data\s+hall|ai\s+factory|ai\s+fabric|gpu\s+(?:cloud|cluster|server|infrastructure)|interconnection|substation|blackwell|h100|h200|b200|b300|gb200|gb300)\b/i;

// Strict Reputable Source Allowlist: blocks SEO blogs, scrapers, and unverified aggregators
const REPUTABLE_DOMAIN_SUFFIXES = [
  '.gc.ca', '.canada.ca', '.ab.ca', '.gov.bc.ca', '.ontario.ca', '.quebec.ca', '.gouv.qc.ca',
  '.gnb.ca', '.novascotia.ca', '.saskatchewan.ca', '.manitoba.ca', '.gov.nl.ca',
  'civicweb.net', 'escribemeetings.com'
];
const REPUTABLE_EXACT_HOSTS = new Set([
  'sec.gov', 'sedarplus.ca', 'aeso.ca', 'ieso.ca', 'auc.ab.ca', 'oeb.ca', 'bcuc.com', 'regie-energie.qc.ca',
  'majorprojects.alberta.ca', 'iaac-aeic.gc.ca', 'lobbycanada.gc.ca', 'lobbyistsregistrar.bc.ca',
  'toronto.ca', 'secure.toronto.ca', 'oakville.ca', 'vaughan.ca', 'edmonton.ca', 'engaged.edmonton.ca',
  'calgary.ca', 'kamloops.ca', 'vancouver.ca', 'yourparkland.ca', 'thecityofchestermere.ca', 'olds.ca',
  'globenewswire.com', 'newswire.ca', 'businesswire.com', 'prnewswire.com', 'newsfilecorp.com',
  'reuters.com', 'bloomberg.com', 'datacenterdynamics.com', 'theglobeandmail.com', 'cbc.ca',
  'financialpost.com', 'thelogic.co', 'betakit.com', 'biv.com', 'globalnews.ca', 'news.google.com'
]);

function isReputableTriageUrl(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '').toLowerCase();
    if (REPUTABLE_EXACT_HOSTS.has(host)) return true;
    return REPUTABLE_DOMAIN_SUFFIXES.some(sfx => host.endsWith(sfx));
  } catch {
    return false;
  }
}

function unwrapFeedUrl(rawLink) {
  try {
    const u = new URL(rawLink);
    const embedded = u.searchParams.get('url');
    if (embedded && embedded.startsWith('http')) return embedded;
  } catch {}
  return rawLink;
}

function normalizeForQuoteMatch(s) {
  return String(s || '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function htmlToPlainText(html) {
  return decodeXmlEntities(
    String(html || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  ).replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------------------
// 1. Discovery: SEC EDGAR EFTS + Public RSS Feeds
// ---------------------------------------------------------------------------
async function discoverSecFilings(days = 14) {
  const end = new Date().toISOString().slice(0, 10);
  const start = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const queries = [
    '"data center" "Alberta"',
    '"data center" "Ontario"',
    '"data center" "Quebec"',
    '"data center" "British Columbia"',
    '"data centre" "Canada"',
    '"AI compute" "Canada"'
  ];
  const items = [];
  const seenDocs = new Set();

  for (const rawQ of queries) {
    const url = `https://efts.sec.gov/LATEST/search-index?q=${encodeURIComponent(rawQ)}&dateRange=custom&startdt=${start}&enddt=${end}&forms=8-K,6-K,10-Q,10-K`;
    const res = await fetch(url, {
      headers: { 'User-Agent': SEC_USER_AGENT, 'Accept': 'application/json' },
      signal: AbortSignal.timeout(15000)
    });
    if (!res.ok) continue;
    const data = await res.json();
    for (const h of (data?.hits?.hits || []).slice(0, 5)) {
      if (seenDocs.has(h._id)) continue;
      seenDocs.add(h._id);
      const src = h._source || {};
      const cik = String((src.ciks || [])[0] || '').replace(/^0+/, '');
      const adsh = String(src.adsh || '').replace(/-/g, '');
      const docFile = String(h._id || '').split(':')[1] || '';
      if (!cik || !adsh || !docFile) continue;
      const docUrl = `https://www.sec.gov/Archives/edgar/data/${cik}/${adsh}/${docFile}`;
      items.push({
        id: `sec:${h._id}`,
        channel: 'SEC EDGAR',
        title: `${(src.display_names || [])[0] || 'SEC Issuer'} · ${src.form || 'Filing'} (${src.file_date || ''})`,
        url: docUrl,
        date: src.file_date || end,
        fetchHeaders: { 'User-Agent': SEC_USER_AGENT }
      });
    }
  }
  return items.slice(0, 14);
}

async function discoverRssItems() {
  const items = [];
  for (const feed of RSS_FEEDS) {
    try {
      const res = await fetch(feed.url, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(15000)
      });
      if (!res.ok) continue;
      const xml = await res.text();
      // Support both RSS <item> and Atom <entry>
      const blocks = [
        ...[...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].map(m => m[1]),
        ...[...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/gi)].map(m => m[1])
      ];
      for (const block of blocks) {
        const title = decodeXmlEntities((block.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').replace(/<!\[CDATA\[|\]\]>/g, '').trim();
        const rssLink = ((block.match(/<link>([\s\S]*?)<\/link>/i) || [])[1] || '').trim();
        const atomLink = ((block.match(/<link[^>]+href="([^"]+)"/i) || [])[1] || '').trim();
        const rawLink = decodeXmlEntities(rssLink || atomLink);
        const link = unwrapFeedUrl(rawLink);
        const pubDate = ((block.match(/<(?:pubDate|published|updated)>([\s\S]*?)<\/(?:pubDate|published|updated)>/i) || [])[1] || '').trim();
        const desc = htmlToPlainText(((block.match(/<(?:description|summary|content)[^>]*>([\s\S]*?)<\/(?:description|summary|content)>/i) || [])[1] || ''));
        if (!title || !link || !link.startsWith('http')) continue;
        if (!isReputableTriageUrl(link)) continue;
        if (feed.filterKeywords && !FEED_DC_KEYWORD_RE.test(title + ' ' + desc)) continue;
        items.push({
          id: `rss:${link}`,
          channel: feed.name,
          title,
          url: link,
          date: pubDate ? new Date(pubDate).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10),
          snippet: desc,
          fetchHeaders: { 'User-Agent': USER_AGENT }
        });
      }
    } catch {
      // Continue across feeds
    }
  }
  return items.slice(0, 16);
}

async function fetchCandidateText(item, maxChars = 12000) {
  try {
    const res = await fetch(item.url, {
      headers: item.fetchHeaders || { 'User-Agent': USER_AGENT },
      redirect: 'follow',
      signal: AbortSignal.timeout(15000)
    });
    if (!res.ok) return item.snippet || '';
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('text') && !ct.includes('json') && !ct.includes('xml')) return item.snippet || '';
    const raw = await res.text();
    const plain = htmlToPlainText(raw);
    return plain.slice(0, maxChars);
  } catch {
    return item.snippet || '';
  }
}

// ---------------------------------------------------------------------------
// 1b. Queue mode (no API key): save candidates for the weekly Claude review
// ---------------------------------------------------------------------------
const QUEUE_PATH = path.join(ROOT, 'data', 'watchers', 'triage-queue.json');
const QUEUE_KEEP_DAYS = 120;
const REVIEW_LOG_PATH = path.join(ROOT, 'data', 'watchers', 'review-log.json');
const QUEUE_ABOUT = 'Filings and news found by the Tuesday scan (scripts/triage/llm-triage.js), waiting for the weekly Claude review. The scan only adds items here; the review logs each outcome under queue in review-log.json (node scripts/weekly-review.js item ...), so the two never edit the same file. Items whose outcome was logged more than 120 days ago drop out; triage-seen.json keeps the dedupe history.';
const CANADA_RE = /\b(?:canada|canadian|alberta|ontario|qu[eé]bec|british columbia|manitoba|saskatchewan|nova scotia|new brunswick|newfoundland|prince edward island|yukon|northwest territories|nunavut|calgary|edmonton|toronto|montr[eé]al|vancouver|ottawa|winnipeg|regina|saskatoon|halifax)\b/i;
const EXCERPT_KEY_RE = /data\s*cent(?:re|er)s?|centres?\s+de\s+donn[eé]es|\b\d+(?:\.\d+)?\s*(?:mw|gw|megawatts?|gigawatts?)\b|hyperscale|colocation|\bgpus?\b|ai\s+(?:compute|factory|infrastructure)/gi;
const MW_RE = /\b(\d{1,3}(?:,\d{3})*(?:\.\d+)?)\s*(mw|gw|megawatts?|gigawatts?)\b/gi;

/** Up to two short windows of text around data-centre or capacity terms, preferring windows near a Canadian place name. */
function buildExcerpt(text, maxWindows = 2, half = 110) {
  const plain = String(text || '').replace(/\s+/g, ' ').trim();
  if (!plain) return '';
  const hits = [...plain.matchAll(EXCERPT_KEY_RE)].map(m => m.index);
  if (hits.length === 0) return plain.length > 2 * half ? `${plain.slice(0, 2 * half).trim()}…` : plain;
  const ranked = hits
    .map(i => ({ i, near: CANADA_RE.test(plain.slice(Math.max(0, i - 300), i + 300)) }))
    .sort((a, b) => Number(b.near) - Number(a.near) || a.i - b.i);
  const picked = [];
  for (const { i } of ranked) {
    if (picked.length >= maxWindows) break;
    if (picked.some(p => Math.abs(p - i) < 2 * half)) continue;
    picked.push(i);
  }
  return picked.sort((a, b) => a - b).map(i => {
    const start = Math.max(0, i - half);
    const end = Math.min(plain.length, i + half);
    return `${start > 0 ? '…' : ''}${plain.slice(start, end).trim()}${end < plain.length ? '…' : ''}`;
  }).join(' ');
}

/** Distinct capacity figures in the text, such as "300 MW" or "1.2 GW" (at most six). */
function mwMentions(text) {
  const out = [];
  for (const m of String(text || '').matchAll(MW_RE)) {
    const figure = `${m[1]} ${/^g/i.test(m[2]) ? 'GW' : 'MW'}`;
    if (!out.includes(figure)) out.push(figure);
    if (out.length >= 6) break;
  }
  return out;
}

/**
 * Appends new items (the first occurrence of an id wins) and drops items whose outcome was logged
 * (review-log.json queue: id -> {date}) more than QUEUE_KEEP_DAYS before today.
 */
function mergeQueueItems(existing, added, today, logged = {}) {
  const cutoff = new Date(Date.parse(`${today}T00:00:00Z`) - QUEUE_KEEP_DAYS * 86400000).toISOString().slice(0, 10);
  const known = new Set();
  const out = [];
  for (const item of [...(existing || []), ...(added || [])]) {
    if (!item || !item.id || known.has(item.id)) continue;
    known.add(item.id);
    const outcome = logged[item.id];
    if (outcome && outcome.date && outcome.date < cutoff) continue;
    out.push(item);
  }
  return out;
}

async function queueForClaude(fresh, seenSet) {
  const today = new Date().toISOString().slice(0, 10);
  const queue = loadSnapshot(QUEUE_PATH) || {};
  const existing = Array.isArray(queue.items) ? queue.items : [];
  const known = new Set(existing.map(i => i.id));
  const added = [];
  let filtered = 0;
  let retryLater = 0;
  for (const item of fresh) {
    if (known.has(item.id)) { seenSet.add(item.id); continue; }
    if (!isReputableTriageUrl(item.url)) { seenSet.add(item.id); filtered++; continue; }
    // Google News links are redirect pages, so keep the feed's own text; the weekly review opens the original.
    const isAggregator = /(^|\.)news\.google\.com$/i.test(new URL(item.url).hostname);
    const text = isAggregator
      ? [item.title, item.snippet].filter(Boolean).join(' — ')
      : await fetchCandidateText(item, item.channel === 'SEC EDGAR' ? 400000 : 12000);
    if (!text) { retryLater++; continue; } // fetch failed and no feed text: try again next week
    if (item.channel === 'SEC EDGAR' && !SEC_INFRA_RE.test(text)) { seenSet.add(item.id); filtered++; continue; }
    added.push({
      id: item.id,
      channel: item.channel,
      title: item.title,
      url: item.url,
      date: item.date,
      found: today,
      canada: CANADA_RE.test(`${item.title} ${text}`),
      mw: mwMentions(text),
      excerpt: buildExcerpt(text)
    });
    seenSet.add(item.id);
  }
  const logged = loadSnapshot(REVIEW_LOG_PATH)?.queue || {};
  const items = mergeQueueItems(existing, added, today, logged);
  const stamp = new Date().toISOString();
  saveSnapshot(QUEUE_PATH, { _about: QUEUE_ABOUT, updated_at: stamp, items });
  saveSnapshot(SEEN_PATH, { updated_at: stamp, seen_ids: [...seenSet].slice(-500) });
  const waiting = items.filter(i => !logged[i.id]).length;
  console.log(`Queued ${added.length} new item(s) for the weekly Claude review (${filtered} filtered out, ${retryLater} to retry next week). ${waiting} item(s) now wait in data/watchers/triage-queue.json.`);
}

// ---------------------------------------------------------------------------
// 2. Provider-Agnostic LLM Extraction (Gemini / OpenAI)
// ---------------------------------------------------------------------------
// Providers retire models regularly; if a run fails with a 404 / model-not-found error, update these IDs.
const GEMINI_MODEL = 'gemini-3.8-flash';
const OPENAI_MODEL = 'gpt-6-luna';
const LLM_TIMEOUT_MS = 180000;

function selectLlmProvider() {
  if (process.env.GEMINI_API_KEY) return { provider: 'gemini', key: process.env.GEMINI_API_KEY };
  if (process.env.OPENAI_API_KEY) return { provider: 'openai', key: process.env.OPENAI_API_KEY };
  return null;
}

async function callLlmExtractor(llm, promptPayload) {
  const systemPrompt = [
    'You are an institutional Canadian infrastructure analyst maintaining the Canada AI Data Centre Living Registry.',
    'Given a compact index of existing atlas sites and a batch of newly fetched primary filings/articles, extract ONLY concrete, verifiable updates to existing Canadian AI data centre records.',
    'STRICT RULES:',
    '1. Every update MUST include an exact `verbatim_quote` copied character-for-character (minimum 30 characters) from the provided document text.',
    '2. Every update MUST cite the exact `primary_url` provided in the input batch. Never invent URLs.',
    '3. Only update fields that are explicitly supported by the verbatim quote: `stage` (Online|Construction|Planning & permits|Proposed), `mw` (number), `basis` (IT|Facility|Power|System|Unspecified|Unknown), `cod_year` (integer), `target_cod_initial` (e.g. 2027-Q4), `cod_label`, and `notes_append` (1 crisp factual sentence).',
    '4. If a document is irrelevant, promotional fluff with no concrete milestone/capacity/date change, or does not match an existing site with certainty, return an empty `updates` array.',
    'Return strictly valid JSON: {"updates":[{"site_id":"...","primary_url":"...","source_title":"...","verbatim_quote":"...","summary":"...","fields":{},"regulatory_id":null}]}'
  ].join('\n');

  const userContent = JSON.stringify(promptPayload);

  if (llm.provider === 'gemini') {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': llm.key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userContent }] }],
        generationConfig: { responseMimeType: 'application/json' }
      }),
      signal: AbortSignal.timeout(LLM_TIMEOUT_MS)
    });
    if (!res.ok) throw new Error(`Gemini API failed [${res.status}]: ${(await res.text()).slice(0, 250)}`);
    const json = await res.json();
    const text = json?.candidates?.[0]?.content?.parts?.[0]?.text || '{"updates":[]}';
    return JSON.parse(text);
  }

  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${llm.key}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: OPENAI_MODEL,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent }
      ]
    }),
    signal: AbortSignal.timeout(LLM_TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`OpenAI API failed [${res.status}]: ${(await res.text()).slice(0, 250)}`);
  const json = await res.json();
  const text = json?.choices?.[0]?.message?.content || '{"updates":[]}';
  return JSON.parse(text);
}

// ---------------------------------------------------------------------------
// 3. Anti-Hallucination Gate & Non-Destructive Patch Application
// ---------------------------------------------------------------------------
function verifyAndApplyUpdates(updates, candidatesByUrl, atlasMap) {
  const verified = [];
  const rejected = [];
  const today = new Date().toISOString().slice(0, 10);
  const ym = today.slice(0, 7);

  for (const u of updates || []) {
    const cand = candidatesByUrl.get(u.primary_url);
    if (!cand) {
      rejected.push({ reason: 'primary_url not in fetched candidate batch', update: u });
      continue;
    }
    const site = atlasMap.get(u.site_id);
    if (!site) {
      rejected.push({ reason: `unknown site_id "${u.site_id}"`, update: u });
      continue;
    }
    const quoteNorm = normalizeForQuoteMatch(u.verbatim_quote);
    const bodyNorm = normalizeForQuoteMatch(cand.text);
    if (quoteNorm.length < 25 || !bodyNorm.includes(quoteNorm)) {
      rejected.push({ reason: 'verbatim_quote failed exact substring check against fetched primary document', update: u });
      continue;
    }

    const fields = u.fields || {};
    const appliedDiffs = [];

    if (fields.stage && ALLOWED_STAGES.has(fields.stage) && fields.stage !== site.stage) {
      appliedDiffs.push(`stage: ${site.stage} → ${fields.stage}`);
      site.stage = fields.stage;
    }
    if (typeof fields.mw === 'number' && fields.mw > 0 && fields.mw !== site.capacity.mw) {
      appliedDiffs.push(`mw: ${site.capacity.mw ?? 'null'} → ${fields.mw}`);
      site.capacity.mw = fields.mw;
    }
    if (fields.basis && ALLOWED_BASES.has(fields.basis) && fields.basis !== site.capacity.basis && site.capacity.mw !== null) {
      appliedDiffs.push(`basis: ${site.capacity.basis} → ${fields.basis}`);
      site.capacity.basis = fields.basis;
    }
    if (typeof fields.cod_year === 'number' && fields.cod_year >= 2025 && fields.cod_year <= 2035 && fields.cod_year !== site.timeline.cod_year) {
      appliedDiffs.push(`cod_year: ${site.timeline.cod_year ?? 'null'} → ${fields.cod_year}`);
      site.timeline.cod_year = fields.cod_year;
      if (fields.target_cod_initial) site.timeline.target_cod_initial = String(fields.target_cod_initial);
      if (fields.cod_label) site.timeline.cod_label = String(fields.cod_label);
      site.timeline.cod_status = site.stage === 'Online' ? 'Commissioned' : 'Targeted';
    }
    if (fields.notes_append && typeof fields.notes_append === 'string') {
      const cleanNote = fields.notes_append.trim();
      if (cleanNote && !site.notes.includes(cleanNote)) {
        site.notes = `${site.notes} ${cleanNote}`.trim();
        appliedDiffs.push('notes updated');
      }
    }

    if (!appliedDiffs.length) {
      rejected.push({ reason: 'no net field changes after validation', update: u });
      continue;
    }

    // Deterministic source classification (never trusting LLM tier claims)
    const srcTitle = String(u.source_title || cand.title).slice(0, 120);
    const classified = classifySource(srcTitle, u.primary_url);
    if (!site.evidence.sources.some(s => s.url === u.primary_url)) {
      site.evidence.sources.push({
        title: srcTitle,
        url: u.primary_url,
        tier: classified.tier,
        kind: classified.kind
      });
    }
    const tierLabels = {
      1: 'Tier 1 · Regulatory / Public Filing',
      2: 'Tier 2 · Audited Securities Filing',
      3: 'Tier 3 · Proponent / Official Release',
      4: 'Tier 4 · Third-Party / Secondary Estimate'
    };
    const bestTier = Math.min(...site.evidence.sources.map(s => s.tier));
    site.evidence.verification_tier = bestTier;
    site.evidence.verification_label = tierLabels[bestTier];
    site.evidence.review_month = ym;
    site.evidence.last_verified = today;

    if (u.regulatory_id && u.regulatory_id.authority && u.regulatory_id.id) {
      const exists = site.evidence.regulatory_ids.some(r => r.id === u.regulatory_id.id);
      if (!exists) {
        site.evidence.regulatory_ids.push({
          authority: String(u.regulatory_id.authority),
          id: String(u.regulatory_id.id),
          kind: String(u.regulatory_id.kind || classified.kind),
          url: u.primary_url
        });
      }
    }

    site.status_history.unshift({
      date: today,
      stage: site.stage,
      summary: String(u.summary || appliedDiffs.join('; ')),
      source_url: u.primary_url
    });

    verified.push({
      site_id: site.id,
      site_name: site.name,
      tier: classified.tier,
      diffs: appliedDiffs,
      summary: u.summary || appliedDiffs.join('; '),
      verbatim_quote: u.verbatim_quote,
      primary_url: u.primary_url,
      updatedSite: site
    });
  }

  return { verified, rejected };
}

function buildPrBody(verified, rejected, providerName) {
  const lines = [
    '## Weekly Automated LLM Triage — Draft PR (`needs-review`)',
    '',
    `Extracted via **${providerName}** with strict verbatim-quote verification and deterministic Primary-Filing-First tiering.`,
    '',
    '### 60-Second Verification Checklist',
    '- [ ] Click each **Primary URL** below and confirm the verbatim quote matches the official disclosure.',
    '- [ ] Review the diff under `data/sites/*.json` and `data/changelog.json`.',
    '- [ ] Mark Ready for Review and **Merge** (CI validates schema & compiled `data.js` / `feed.xml` / `changes.json` automatically).',
    '',
    '### Proposed Verified Updates',
    '| Site | Deterministic Tier | Field Diffs | Primary Source |',
    '| :--- | :---: | :--- | :--- |'
  ];

  for (const v of verified) {
    lines.push(`| \`${v.site_id}\` **${v.site_name}** | **T${v.tier}** | ${v.diffs.join('<br>')} | [Primary Source](${v.primary_url}) |`);
  }

  lines.push('', '### Verbatim Evidence Quotes');
  for (const v of verified) {
    lines.push(`#### \`${v.site_id}\` — ${v.site_name}`);
    lines.push(`> "${v.verbatim_quote}"`);
    lines.push(`— [Primary URL](${v.primary_url}) · *${v.summary}*`, '');
  }

  if (rejected.length) {
    lines.push(`<details><summary>Rejected / filtered candidates (${rejected.length})</summary>\n`);
    for (const r of rejected) {
      lines.push(`- \`${r.update?.site_id || '?'}\`: ${r.reason}`);
    }
    lines.push('\n</details>');
  }

  return lines.join('\n');
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const queueOnly = args.includes('--queue');
  const applyFlag = args.includes('--apply') || args.includes('--open-pr');
  const openPr = args.includes('--open-pr');
  const daysArg = args.find(a => a.startsWith('--days='));
  const days = daysArg ? Number(daysArg.slice(7)) : 14;

  const seenSnap = loadSnapshot(SEEN_PATH) || { seen_ids: [] };
  const seenSet = new Set(seenSnap.seen_ids || []);

  // Step 1: Discover recent unstructured candidates
  const [secItems, rssItems] = await Promise.all([
    discoverSecFilings(days).catch(e => { console.warn('SEC EFTS warning:', e.message); return []; }),
    discoverRssItems().catch(e => { console.warn('RSS warning:', e.message); return []; })
  ]);

  const fresh = [...secItems, ...rssItems].filter(item => !seenSet.has(item.id));
  console.log(`Discovered ${secItems.length} SEC EDGAR filings + ${rssItems.length} RSS items (${fresh.length} unseen).`);

  if (dryRun) {
    for (const item of fresh.slice(0, 12)) {
      console.log(`  [${item.channel}] ${item.date} · ${item.title} -> ${item.url}`);
    }
    return;
  }

  const llm = selectLlmProvider();
  if (queueOnly || !llm) {
    // No external LLM call: save the candidates for the weekly Claude review instead.
    await queueForClaude(fresh, seenSet);
    return;
  }

  if (fresh.length === 0) {
    console.log('No new unseen unstructured candidates to triage.');
    return;
  }

  // Fetch plain text for top 12 fresh candidates and enforce reputable domain + infra relevance gate
  const batch = fresh.filter(item => isReputableTriageUrl(item.url)).slice(0, 12);
  const candidatesByUrl = new Map();
  const docsForLlm = [];
  for (const item of batch) {
    const text = await fetchCandidateText(item);
    if (text.length < 80) continue;
    // Reject SEC filings that only mention "data center" in boilerplate IT risk factors with no MW/GPU/infra signals
    if (item.channel === 'SEC EDGAR' && !SEC_INFRA_RE.test(text)) continue;
    const enriched = { ...item, text };
    candidatesByUrl.set(item.url, enriched);
    docsForLlm.push({
      channel: item.channel,
      date: item.date,
      title: item.title,
      primary_url: item.url,
      text: text.slice(0, 5000)
    });
  }

  const atlasSites = loadAtlasSites(ROOT);
  const atlasMap = new Map(atlasSites.map(s => [s.id, s]));
  const siteIndex = atlasSites.map(s => ({
    id: s.id,
    name: s.name,
    city: s.location.city,
    prov: s.location.province,
    stage: s.stage,
    mw: s.capacity.mw,
    owner: s.ownership.landlord_developer
  }));

  console.log(`Sending ${docsForLlm.length} documents to LLM extractor (${llm.provider})...`);
  const extracted = await callLlmExtractor(llm, { existing_sites: siteIndex, documents: docsForLlm });
  const { verified, rejected } = verifyAndApplyUpdates(extracted.updates, candidatesByUrl, atlasMap);

  console.log(`Extraction finished: ${verified.length} verified updates, ${rejected.length} rejected by guardrails.`);
  if (verified.length === 0) {
    if (applyFlag) {
      for (const item of batch) seenSet.add(item.id);
      saveSnapshot(SEEN_PATH, { updated_at: new Date().toISOString(), seen_ids: [...seenSet].slice(-500) });
    }
    return;
  }

  if (!applyFlag) {
    console.log(JSON.stringify(verified.map(v => ({ site_id: v.site_id, diffs: v.diffs, quote: v.verbatim_quote, url: v.primary_url })), null, 2));
    return;
  }

  // Write verified site updates + changelog + seen cache
  const today = new Date().toISOString().slice(0, 10);
  const changelogPath = path.join(ROOT, 'data', 'changelog.json');
  const changelog = JSON.parse(fs.readFileSync(changelogPath, 'utf8'));

  for (const v of verified) {
    fs.writeFileSync(path.join(ROOT, 'data', 'sites', `${v.site_id}.json`), JSON.stringify(v.updatedSite, null, 2) + '\n', 'utf8');
    changelog.unshift({
      id: `chg-${today}-triage-${v.site_id}`,
      date: today,
      type: v.tier <= 2 ? 'filing' : 'milestone',
      site_id: v.site_id,
      title: `${v.site_name}: ${v.summary}`,
      summary: `${v.diffs.join('; ')} — "${v.verbatim_quote.slice(0, 180)}"`,
      source_url: v.primary_url
    });
  }
  fs.writeFileSync(changelogPath, JSON.stringify(changelog, null, 2) + '\n', 'utf8');
  for (const item of batch) seenSet.add(item.id);
  saveSnapshot(SEEN_PATH, { updated_at: new Date().toISOString(), seen_ids: [...seenSet].slice(-500) });

  // Strict validation & compile gate before opening PR
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'validate.js')], { cwd: ROOT, stdio: 'inherit' });
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build.js')], { cwd: ROOT, stdio: 'inherit' });

  if (openPr) {
    const branch = `triage/weekly-${today}`;
    execFileSync('git', ['checkout', '-B', branch], { cwd: ROOT, stdio: 'inherit' });
    execFileSync('git', ['add', 'data/', 'data.js', 'dataset.csv', 'feed.xml', 'changes.json'], { cwd: ROOT, stdio: 'inherit' });
    execFileSync('git', ['commit', '-m', `Triage(${today}): ${verified.length} candidate filing update(s) for verification`], { cwd: ROOT, stdio: 'inherit' });
    execFileSync('git', ['push', '-f', 'origin', branch], { cwd: ROOT, stdio: 'inherit' });

    const prBody = buildPrBody(verified, rejected, llm.provider);
    try {
      const pr = await openDraftPr({
        head: branch,
        base: 'main',
        title: `[Triage] Weekly filing updates (${today}) — ${verified.length} site(s)`,
        body: prBody,
        labels: ['needs-review', 'automated-triage']
      });
      console.log(`✓ Opened Draft PR #${pr.number}: ${pr.url}`);
    } catch (prErr) {
      console.warn(`Draft PR creation blocked (${prErr.message}); falling back to Triage Issue with 1-click PR link.`);
      const { repo } = getRepoContext();
      const compareUrl = `https://github.com/${repo}/compare/main...${encodeURIComponent(branch)}?expand=1`;
      const issue = await upsertIssue({
        title: `[Triage Ready] Weekly filing updates (${today}) — ${verified.length} site(s)`,
        body: `> **1-Click Review & Merge:** [Open Pull Request for \`${branch}\`](${compareUrl})\n> *(Tip: Enable "Allow GitHub Actions to create and approve pull requests" in Settings → Actions → General so future runs open Draft PRs directly.)*\n\n${prBody}`,
        labels: ['needs-review', 'automated-triage'],
        dedupeKey: `triage-branch-${today}`
      });
      console.log(`✓ Opened Triage Issue #${issue.number}: ${issue.url}`);
    }
  }
}

if (require.main === module) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { buildExcerpt, mwMentions, mergeQueueItems };
