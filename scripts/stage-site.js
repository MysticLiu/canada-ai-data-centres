#!/usr/bin/env node
/**
 * Stages only the clean static web files into _site/ for GitHub Pages deployment
 * (excludes scripts/, .github/, and internal data/ source files from the Pages artifact).
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, '_site');
const ASSETS = [
  '.nojekyll',
  'index.html',
  'style.css',
  'app.js',
  'map.js',
  'data.js',
  'terrain.webp',
  'Inter.ttf',
  'Inter-LICENSE.txt',
  'feed.xml',
  'changes.json',
  'dataset.csv'
];

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

for (const file of ASSETS) {
  const src = path.join(ROOT, file);
  if (!fs.existsSync(src)) throw new Error(`Required static asset missing: ${file}`);
  fs.copyFileSync(src, path.join(OUT, file));
}
console.log(`Staged ${ASSETS.length} static assets into _site/ for GitHub Pages.`);
