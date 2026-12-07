#!/usr/bin/env node
// ============================================================================
// PEGASUS — Navigation Single Source of Truth Sync
// Reads js/nav-groups.json and keeps NAV_GROUPS (js/pegasus-core.js) and
// GROUPS (js/site-nav.js) 100% identical with zero extra browser HTTP requests.
//
// Usage:
//   node scripts/sync-nav.mjs          # sync both files from js/nav-groups.json
//   node scripts/sync-nav.mjs --check  # exit 1 if either file drifted
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = path.join(ROOT, 'js', 'nav-groups.json');
const CHECK_ONLY = process.argv.includes('--check');

const groups = JSON.parse(fs.readFileSync(SOURCE, 'utf8'));

function jsStr(s) {
  return "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
}

function renderArray(varName, indent) {
  const inner = groups
    .map(([label, items]) => {
      const rows = items
        .map(([title, href, sub]) => `${indent}    [${jsStr(title)},${jsStr(href)},${jsStr(sub)}]`)
        .join(',\n');
      return `${indent}  [${jsStr(label)},[\n${rows}\n${indent}  ]]`;
    })
    .join(',\n');
  return `${indent}var ${varName}=[\n${inner}\n${indent}];`;
}

const TARGETS = [
  {
    file: path.join(ROOT, 'js', 'pegasus-core.js'),
    varName: 'NAV_GROUPS',
    indent: '  ',
    pattern: /  var NAV_GROUPS=\[[\s\S]*?\n  \];/,
  },
  {
    file: path.join(ROOT, 'js', 'site-nav.js'),
    varName: 'GROUPS',
    indent: '  ',
    pattern: /  var GROUPS=\[[\s\S]*?\n  \];/,
  },
];

let drifted = false;
for (const t of TARGETS) {
  const rel = path.relative(ROOT, t.file);
  const src = fs.readFileSync(t.file, 'utf8');
  if (!t.pattern.test(src)) {
    console.error(`ERROR: Could not locate var ${t.varName}=[...]; block in ${rel}`);
    process.exit(1);
  }
  const rendered = renderArray(t.varName, t.indent);
  const next = src.replace(t.pattern, rendered);
  if (next !== src) {
    drifted = true;
    if (CHECK_ONLY) {
      console.error(`DRIFT: ${rel} (${t.varName}) does not match js/nav-groups.json. Run: npm run nav:sync`);
    } else {
      fs.writeFileSync(t.file, next, 'utf8');
      console.log(`Synced ${rel} (${t.varName}) from js/nav-groups.json`);
    }
  } else {
    console.log(`OK: ${rel} (${t.varName}) matches js/nav-groups.json`);
  }
}

if (CHECK_ONLY && drifted) process.exit(1);
