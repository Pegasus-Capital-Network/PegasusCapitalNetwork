#!/usr/bin/env node
// ============================================================================
// PEGASUS — Deal Rooms Vault, Invites, NDA & Config QA Audit
// Offline deterministic checks (no live DB or network calls required).
// Run: npm run qa:dealroom
// ============================================================================
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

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

async function main() {
  console.log('\n── 1. Migration 118 (Vault, Invites, NDA SQL Security) ──');
  const sqlPath = path.join(ROOT, 'supabase', '118_deal_room_vault_invites_nda.sql');
  const sql = fs.readFileSync(sqlPath, 'utf8');

  check('Migration 118 file exists and is non-empty', sql.length > 5000);
  check('Creates private deal-docs bucket (public = false)',
    /insert into storage\.buckets[\s\S]*?'deal-docs'[\s\S]*?false/i.test(sql) &&
    /on conflict \(id\) do update set[\s\S]*?public\s*=\s*false/i.test(sql));
  check('Storage bucket MIME allowlist excludes HTML & SVG',
    !/text\/html/i.test(sql) && !/image\/svg\+xml/i.test(sql));
  check('Enforces path traversal guard (%..%) and room prefix',
    sql.includes("'%..%'") && sql.includes("deal_room_id::text || '/%'"));
  const sqlNoComments = sql.replace(/--[^\n]*/g, '');
  check('Zero grants to anon role', !/grant\s+[^;]*\bto\s+[^;]*\banon\b/i.test(sqlNoComments));
  check('is_room_member excludes revoked/declined participants',
    /create or replace function public\.is_room_member[\s\S]*?status in \('active','invited'\)/i.test(sql));
  check('has_room_nda_clearance checks require_nda and nda_accepted_at',
    /create or replace function public\.has_room_nda_clearance[\s\S]*?require_nda[\s\S]*?nda_accepted_at is not null/i.test(sql));
  check('deal_room_nda_acceptances has RLS enabled',
    /alter table public\.deal_room_nda_acceptances enable row level security/i.test(sql));

  const requiredRpcs = [
    'search_deal_room_invitees',
    'invite_deal_room_participant',
    'accept_deal_room_invite',
    'revoke_deal_room_participant',
    'accept_deal_room_nda',
    'register_deal_room_document',
    'delete_deal_room_document',
    'update_deal_room_settings',
  ];
  for (const fn of requiredRpcs) {
    const reDef = new RegExp(`create or replace function public\\.${fn}[\\s\\S]*?security definer[\\s\\S]*?set search_path = public`, 'i');
    const reRevoke = new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\) from public, anon`, 'i');
    const reGrant = new RegExp(`grant execute on function public\\.${fn}\\([^)]*\\) to authenticated`, 'i');
    check(`RPC ${fn}: SECURITY DEFINER + search_path + explicit grants`,
      reDef.test(sql) && reRevoke.test(sql) && reGrant.test(sql));
  }

  console.log('\n── 2. Serverless Invite Function (deal-room-invite.js) ──');
  const inviteFn = require(path.join(ROOT, 'netlify', 'functions', 'deal-room-invite.js'));

  const res405 = await inviteFn.handler({ httpMethod: 'GET', headers: {} });
  check('Rejects non-POST with 405', res405.statusCode === 405);

  const res400Json = await inviteFn.handler({ httpMethod: 'POST', headers: {}, body: '{bad' });
  check('Rejects invalid JSON with 400', res400Json.statusCode === 400);

  const res400Missing = await inviteFn.handler({ httpMethod: 'POST', headers: {}, body: '{}' });
  check('Rejects missing room/participant IDs with 400', res400Missing.statusCode === 400);

  // Temporarily supply dummy Supabase env to test 401 before network
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'dummy-key';
  const res401 = await inviteFn.handler({
    httpMethod: 'POST',
    headers: {},
    body: JSON.stringify({ deal_room_id: '11111111-1111-1111-1111-111111111111', participant_id: '22222222-2222-2222-2222-222222222222' }),
  });
  if (prevUrl === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = prevUrl;
  if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;

  check('Rejects missing Bearer token with 401 + no-store header',
    res401.statusCode === 401 && res401.headers['Cache-Control'] === 'no-store');

  const internalUrl = inviteFn.buildInviteUrl('room-1', 'tok-abc', false, 'https://pegasuscapitalnetwork.com');
  check('Internal invite URL routes directly to /deal-room.html',
    internalUrl === 'https://pegasuscapitalnetwork.com/deal-room.html?id=room-1&invite=tok-abc');

  const externalUrl = inviteFn.buildInviteUrl('room-1', 'tok-abc', true, 'https://pegasuscapitalnetwork.com');
  check('External invite URL routes via /signup.html?next=...',
    externalUrl.startsWith('https://pegasuscapitalnetwork.com/signup.html?next=%2Fdeal-room.html'));

  const mail = inviteFn.buildInviteEmail({
    inviterName: 'Alex <script>alert(1)</script>',
    roomName: 'Tower "A" & Co',
    role: 'Lender',
    requireNda: true,
    note: '<img src=x onerror=alert(1)>',
    inviteUrl: internalUrl,
  });
  check('Invite email escapes HTML/XSS payloads',
    !mail.html.includes('<script>') && !mail.html.includes('<img src=x') &&
    mail.html.includes('&lt;script&gt;') && mail.html.includes('NDA acknowledgment'));

  console.log('\n── 3. Client Module (js/pegasus-dealroom.js) & HTML Pages ──');
  const clientCode = fs.readFileSync(path.join(ROOT, 'js', 'pegasus-dealroom.js'), 'utf8');
  check('Old placeholder toast stub removed',
    !clientCode.includes('File upload connects to your storage bucket'));

  const sandbox = {
    window: {
      PegAPI: { WF: ['draft', 'submitted', 'closed'] },
      PegStore: { get: () => ({ mode: 'demo', dealRooms: [], profile: { full_name: 'Tester' }, user: { id: 'u1' } }), set: () => {} },
      PegSB: { ready: Promise.resolve(null) },
      Pegasus: { modal: () => {}, closeModal: () => {}, toast: () => {}, fmt: n => '$' + n },
      location: { origin: 'https://pegasuscapitalnetwork.com', search: '', pathname: '/deal-room.html' },
      crypto: require('node:crypto').webcrypto,
    },
    document: { getElementById: () => null, querySelectorAll: () => [] },
    navigator: { userAgent: 'qa-test' },
    URLSearchParams,
    console,
    setTimeout,
    clearTimeout,
  };
  vm.runInNewContext(clientCode, sandbox);
  const PR = sandbox.window.PegRoom;

  check('PegRoom exports vault, invite, and NDA APIs',
    PR && typeof PR.uploadVaultFiles === 'function' &&
    typeof PR.openInviteModal === 'function' &&
    typeof PR.submitNda === 'function' &&
    typeof PR.openNdaSettings === 'function' &&
    typeof PR.revokeAccess === 'function');

  check('sanitizeFilename strips traversal & unsafe chars',
    PR.sanitizeFilename('../../../My Secret Deck (v2)!.pdf') === 'My-Secret-Deck-v2-.pdf');
  check('formatBytes formats KB and MB accurately',
    PR.formatBytes(1536) === '1.5 KB' && PR.formatBytes(5 * 1024 * 1024) === '5.0 MB');
  check('validateUploadFile accepts valid PDF',
    PR.validateUploadFile({ name: 'OM.pdf', size: 102400, type: 'application/pdf' }).ok === true);
  check('validateUploadFile rejects >50MB file',
    PR.validateUploadFile({ name: 'Huge.pdf', size: 51 * 1024 * 1024, type: 'application/pdf' }).ok === false);
  check('validateUploadFile rejects HTML/SVG/JS uploads',
    !PR.validateUploadFile({ name: 'evil.html', size: 100, type: 'text/html' }).ok &&
    !PR.validateUploadFile({ name: 'xss.svg', size: 100, type: 'image/svg+xml' }).ok &&
    !PR.validateUploadFile({ name: 'run.js', size: 100, type: 'application/javascript' }).ok);
  check('isPreviewableMime detects PDF & images only',
    PR.isPreviewableMime('application/pdf', 'a.pdf') === 'pdf' &&
    PR.isPreviewableMime('image/png', 'a.png') === 'image' &&
    PR.isPreviewableMime('application/zip', 'a.zip') === null);

  const dealRoomHtml = fs.readFileSync(path.join(ROOT, 'deal-room.html'), 'utf8');
  check('deal-room.html redirects unauth visitors via /signin.html?next=...',
    dealRoomHtml.includes("/signin.html?next=") && dealRoomHtml.includes('pegasus-dealroom.js?v='));

  const dealRoomsHtml = fs.readFileSync(path.join(ROOT, 'deal-rooms.html'), 'utf8');
  check('deal-rooms.html uses _drRenderRooms (no duplicate grid on filter)',
    dealRoomsHtml.includes('window._drRenderRooms(rooms);') && dealRoomsHtml.includes('pegasus-dealroom.js?v='));

  console.log('\n── 4. Config & QA Hygiene (netlify.toml, package.json) ──');
  const toml = fs.readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8');
  const froms = [...toml.matchAll(/^\s*from\s*=\s*"([^"]+)"/gm)].map(m => m[1]);
  const dupFroms = froms.filter((v, i) => froms.indexOf(v) !== i);
  check('netlify.toml has zero duplicate redirect `from` rules', dupFroms.length === 0, dupFroms.join(', '));
  check('/lender-directory.html redirects to /lenders',
    /from\s*=\s*"\/lender-directory\.html"\s*\n\s*to\s*=\s*"\/lenders"/.test(toml));

  const schedFns = [...toml.matchAll(/^\[functions\."([^"]+)"\]/gm)].map(m => m[1]);
  const missingSched = schedFns.filter(fn => !fs.existsSync(path.join(ROOT, 'netlify', 'functions', fn + '.js')));
  check(`All ${schedFns.length} scheduled functions exist on disk`, missingSched.length === 0, missingSched.join(', '));

  const pkg = fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8');
  check('package.json has zero legacy pegasuslendersgroup.com QA URLs', !pkg.includes('pegasuslendersgroup.com'));

  console.log(`\nResult: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
