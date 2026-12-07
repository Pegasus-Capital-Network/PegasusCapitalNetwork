#!/usr/bin/env node
// ============================================================================
// PEGASUS — Security Headers, Navigation Sync, Dead Code & Migration Hygiene QA
// Offline deterministic checks. Run: npm run qa:hygiene
// ============================================================================
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
let passed = 0;
let failed = 0;

function check(label, cond, detail) {
  if (cond) {
    passed++;
    console.log(`  \x1b[32m✓\x1b[0m ${label}`);
  } else {
    failed++;
    console.error(`  \x1b[31m✗\x1b[0m ${label}${detail ? ' — ' + detail : ''}`);
  }
}

function walkJs(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkJs(p));
    else if (entry.isFile() && entry.name.endsWith('.js')) out.push(p);
  }
  return out;
}

console.log('\n── 1. Security Headers & CSP Report-Only (netlify.toml) ──');
const toml = fs.readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8');
check('Content-Security-Policy-Report-Only header configured on /*',
  /Content-Security-Policy-Report-Only\s*=\s*"default-src 'self'/.test(toml));

const privateRoutes = [
  '/admin', '/admin.html',
  '/admin-requests', '/admin-requests.html',
  '/admin-trust-reviews', '/admin-trust-reviews.html',
  '/showcase-admin', '/showcase-admin.html',
  '/apply-review', '/apply-review.html',
  '/admin-intelligence.html', '/admin/intelligence',
  '/admin-partner-network.html', '/admin/partner-network',
  '/crm', '/crm.html',
  '/dashboard', '/dashboard.html', '/workspace',
  '/deal-room', '/deal-room.html',
  '/deal-rooms', '/deal-rooms.html',
  '/messages', '/messages.html',
  '/profile-edit', '/profile-edit.html',
  '/lender-inbox', '/lender-inbox.html',
];

const missingNoStore = [];
for (const route of privateRoutes) {
  const esc = route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(
    `\\[\\[headers\\]\\]\\s*\\n\\s*for\\s*=\\s*"${esc}"\\s*\\n\\s*\\[headers\\.values\\][\\s\\S]*?Cache-Control\\s*=\\s*"no-store"[\\s\\S]*?X-Robots-Tag\\s*=\\s*"noindex, nofollow"`,
    'm'
  );
  if (!re.test(toml)) missingNoStore.push(route);
}
check(`All ${privateRoutes.length} admin/private routes enforce no-store + noindex`,
  missingNoStore.length === 0, missingNoStore.join(', '));

console.log('\n── 2. Navigation Single Source of Truth ──');
let navOk = false;
try {
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'sync-nav.mjs'), '--check'], { stdio: 'pipe' });
  navOk = true;
} catch (e) {
  navOk = false;
}
check('js/pegasus-core.js and js/site-nav.js match js/nav-groups.json', navOk);

console.log('\n── 3. Code Cleanliness & Admin Modularization ──');
const jsFiles = walkJs(path.join(ROOT, 'js'));
const consoleHits = [];
for (const f of jsFiles) {
  const txt = fs.readFileSync(f, 'utf8');
  if (/\bconsole\.log\s*\(/.test(txt)) consoleHits.push(path.relative(ROOT, f));
}
check(`Zero console.log() statements across all ${jsFiles.length} client JS files`,
  consoleHits.length === 0, consoleHits.join(', '));

const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
const adminLines = adminHtml.splitlines ? adminHtml.splitlines().length : adminHtml.split('\n').length;
check('admin.html is slim (< 80 lines) and loads /js/admin-console.js',
  adminLines < 80 && /<script src="\/js\/admin-console\.js\?v=/.test(adminHtml),
  `lines=${adminLines}`);

let adminSyntaxOk = false;
try {
  execFileSync(process.execPath, ['--check', path.join(ROOT, 'js', 'admin-console.js')], { stdio: 'pipe' });
  adminSyntaxOk = true;
} catch {}
check('js/admin-console.js passes node --check syntax validation', adminSyntaxOk);

check('Dead file home-legacy.html removed while 301 redirect remains',
  !fs.existsSync(path.join(ROOT, 'home-legacy.html')) &&
  /from\s*=\s*"\/home-legacy\.html"\s*\n\s*to\s*=\s*"\/"\s*\n\s*status\s*=\s*301/.test(toml));

const scenarioHtml = fs.readFileSync(path.join(ROOT, 'scenario-intake.html'), 'utf8');
check('scenario-intake.html no longer links to deprecated /lender-directory.html',
  !scenarioHtml.includes('/lender-directory.html'));

const profileEditHtml = fs.readFileSync(path.join(ROOT, 'profile-edit.html'), 'utf8');
const authCallbackHtml = fs.readFileSync(path.join(ROOT, 'auth-callback.html'), 'utf8');
check('Email change routes through whitelisted /auth-callback.html?flow=email_change',
  profileEditHtml.includes('/auth-callback.html?flow=email_change') &&
  profileEditHtml.includes('c.auth.getUser()') &&
  profileEditHtml.includes('/signin.html?next='));
check('auth-callback.html handles email_change (1-step, 2-step & expired links)',
  authCallbackHtml.includes("flow') === 'email_change'") &&
  authCallbackHtml.includes('Step 1 of 2 confirmed') &&
  authCallbackHtml.includes('Sign-in email updated'));

console.log('\n── 4. SQL Migration Numbering Hygiene ──');
const LEGACY_DUPS = new Set(['039', '115']);
const sqlDir = path.join(ROOT, 'supabase');
const prefixCounts = new Map();
for (const name of fs.readdirSync(sqlDir)) {
  const m = name.match(/^(\d+)_.*\.sql$/);
  if (!m) continue;
  prefixCounts.set(m[1], (prefixCounts.get(m[1]) || 0) + 1);
}
const newDups = [...prefixCounts.entries()]
  .filter(([num, count]) => count > 1 && !LEGACY_DUPS.has(num))
  .map(([num]) => num);
check('Zero new duplicate SQL migration prefixes (excluding legacy 039, 115)',
  newDups.length === 0, newDups.join(', '));

console.log(`\nResult: ${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
