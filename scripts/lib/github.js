/**
 * Zero-dependency GitHub REST API client for opening deduplicated watcher issues,
 * monthly staleness verification queues, and LLM triage Draft Pull Requests.
 */
const { USER_AGENT } = require('./zip-xlsx');

function getRepoContext() {
  const token = process.env.GITHUB_TOKEN || '';
  const repo = process.env.GITHUB_REPOSITORY || 'MysticLiu/canada-ai-data-centres';
  return { token, repo };
}

async function ghRequest(endpoint, { method = 'GET', body = null } = {}) {
  const { token, repo } = getRepoContext();
  if (!token) throw new Error('GITHUB_TOKEN is not set');
  const url = endpoint.startsWith('http')
    ? endpoint
    : `https://api.github.com/repos/${repo}${endpoint}`;
  const res = await fetch(url, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': USER_AGENT,
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000)
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`GitHub API ${method} ${endpoint} failed [${res.status}]: ${text.slice(0, 300)}`);
  }
  return text ? JSON.parse(text) : null;
}

/**
 * Ensures labels exist cleanly before assigning them.
 */
async function ensureLabels(labels) {
  const palette = {
    'watcher-alert': '1d76db',
    'needs-verification': 'fbca04',
    'needs-review': 'd93f0b',
    'automated-triage': '5319e7',
    'staleness-audit': 'e99695',
    'link-rot': 'b60205'
  };
  for (const name of labels) {
    try {
      await ghRequest('/labels', {
        method: 'POST',
        body: { name, color: palette[name] || '0e8a16' }
      });
    } catch {
      // Label already exists or insufficient permission — safe to ignore
    }
  }
}

/**
 * Opens a new GitHub Issue or updates an existing open issue matching `dedupeKey`,
 * preventing duplicate alert spam across scheduled cron runs.
 */
async function upsertIssue({ title, body, labels = [], dedupeKey }) {
  const marker = `<!-- registry-key:${dedupeKey} -->`;
  const fullBody = `${body}\n\n${marker}`;
  await ensureLabels(labels);

  const openIssues = await ghRequest('/issues?state=open&per_page=100');
  const existing = (openIssues || []).find(i => !i.pull_request && (i.body || '').includes(marker));

  if (existing) {
    await ghRequest(`/issues/${existing.number}`, {
      method: 'PATCH',
      body: { title, body: fullBody, labels }
    });
    return { action: 'updated', number: existing.number, url: existing.html_url };
  }

  const created = await ghRequest('/issues', {
    method: 'POST',
    body: { title, body: fullBody, labels }
  });
  return { action: 'created', number: created.number, url: created.html_url };
}

/**
 * Opens a Draft Pull Request for human review (60-second verify & merge).
 */
async function openDraftPr({ head, base = 'main', title, body, labels = ['needs-review', 'automated-triage'] }) {
  await ensureLabels(labels);
  const pr = await ghRequest('/pulls', {
    method: 'POST',
    body: { title, head, base, body, draft: true }
  });
  if (labels.length && pr?.number) {
    await ghRequest(`/issues/${pr.number}/labels`, {
      method: 'POST',
      body: { labels }
    });
  }
  return { number: pr.number, url: pr.html_url };
}

module.exports = { getRepoContext, ghRequest, upsertIssue, openDraftPr };
