/**
 * Deterministic snapshot diff engine for government watcher tables.
 */
const fs = require('fs');
const path = require('path');

function loadSnapshot(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function saveSnapshot(filePath, payload) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
}

/**
 * Compares previous vs current keyed maps over specified tracked fields.
 * Returns { isBaseline, added, removed, changed }.
 */
function diffRecords(prevRecords, nextRecords, trackedFields) {
  if (!prevRecords) {
    return {
      isBaseline: true,
      added: [],
      removed: [],
      changed: []
    };
  }
  const added = [];
  const removed = [];
  const changed = [];

  for (const [key, next] of Object.entries(nextRecords)) {
    if (!(key in prevRecords)) {
      added.push({ key, record: next });
      continue;
    }
    const prev = prevRecords[key];
    const deltas = [];
    for (const f of trackedFields) {
      const a = prev[f] ?? null;
      const b = next[f] ?? null;
      if (JSON.stringify(a) !== JSON.stringify(b)) {
        deltas.push({ field: f, before: a, after: b });
      }
    }
    if (deltas.length) {
      changed.push({ key, name: next.name || prev.name || key, deltas, record: next });
    }
  }

  for (const [key, prev] of Object.entries(prevRecords)) {
    if (!(key in nextRecords)) {
      removed.push({ key, record: prev });
    }
  }

  return { isBaseline: false, added, removed, changed };
}

/**
 * Loads all site JSON files from data/sites/ to enable cross-referencing
 * government queue IDs against existing atlas records.
 */
function loadAtlasSites(rootDir) {
  const dir = path.join(rootDir, 'data', 'sites');
  return fs.readdirSync(dir)
    .filter(f => f.endsWith('.json'))
    .sort()
    .map(f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
}

module.exports = { loadSnapshot, saveSnapshot, diffRecords, loadAtlasSites };
