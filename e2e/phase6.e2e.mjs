// End-to-end test for Aşama 6: registration consent, legal pages, report + block, moderator ban,
// data export + account deletion, mobile layout, and the production build as an installable PWA.
// Usage: node e2e/phase6.e2e.mjs [devBaseUrl] [prodBaseUrl] [shotDir]
//   devBaseUrl  — Vite dev client (default http://localhost:5173), needs the dev DB
//   prodBaseUrl — production server serving the built client (default http://localhost:8080, e.g. docker compose);
//                 pass "-" to skip the PWA part.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const BASE = process.argv[2] ?? 'http://localhost:5173';
const PROD = process.argv[3] ?? 'http://localhost:8080';
const SHOTS = process.argv[4];
const errors = [];
const step = (m) => console.log(`✓ ${m}`);
const assert = (cond, msg) => { if (!cond) throw new Error(`ASSERT: ${msg}`); };
const stamp = Date.now() % 1e7;
const PASSWORD = 'super-secret-1';

const browser = await chromium.launch();
async function open(name, ctxOpts, base = BASE) {
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  // Expected 4xx (a refused request, a banned session) are handled by the app.
  page.on('console', (m) => m.type() === 'error' && !/status of 4\d\d/.test(m.text()) && errors.push(`${name}: ${m.text()}`));
  page.on('dialog', (d) => d.accept());
  const shot = async (n) => { if (!SHOTS) return; await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/${name}-${n}.png` }); };
  return { ctx, page, shot, base };
}
async function register(p, username) {
  await p.page.goto(`${p.base}/login`);
  await p.page.getByRole('button', { name: 'Hesap Oluştur' }).first().click();
  await p.page.getByLabel('Kullanıcı adı').fill(username);
  await p.page.getByLabel('E-posta').fill(`${username}@example.test`);
  await p.page.getByLabel('Parola').fill(PASSWORD);
  await p.page.getByRole('checkbox', { name: /En az 13 yaşındayım/ }).check();
  await p.page.getByRole('checkbox', { name: /Kullanım Koşulları/ }).check();
  await p.page.getByRole('button', { name: /Hesap Oluştur ve Başla/ }).click();
  await p.page.getByText('Başlangıç destelerin').waitFor();
  return { ...p, username };
}
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

// ---------- consent + legal pages (signed out) ----------
const guest = await open('guest', { ...devices['iPhone 13'] });
await guest.page.goto(`${BASE}/login`);
await guest.page.getByRole('button', { name: 'Hesap Oluştur' }).first().click();
await guest.page.getByLabel('Kullanıcı adı').fill(`nocons${stamp}`);
await guest.page.getByLabel('E-posta').fill(`nocons${stamp}@example.test`);
await guest.page.getByLabel('Parola').fill(PASSWORD);
await guest.page.getByRole('button', { name: /Hesap Oluştur ve Başla/ }).click();
await guest.page.waitForTimeout(500);
assert(guest.page.url().endsWith('/login'), 'registration without consent stays on the form');
const apiNoConsent = await guest.page.evaluate(async (u) => (await fetch('/api/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username: u, email: `${u}@example.test`, password: 'super-secret-1' }) })).status, `nocons${stamp}`);
assert(apiNoConsent === 400, `API refuses registration without consent (got ${apiNoConsent})`);
step('registration needs the age + terms boxes (form and API)');

assert(await guest.page.locator('.legal-footer').getByRole('link', { name: /Olasılık/ }).isVisible(), 'legal footer on the login page');
await guest.page.goto(`${BASE}/legal/odds`);
await guest.page.locator('.odds-table').first().waitFor();
assert(await guest.page.locator('.odds-table').count() >= 3, 'odds tables for the packs');
assert(await guest.page.getByText('Legends').first().isVisible(), 'Legends pack disclosed');
assert(await overflow(guest.page) <= 1, 'odds page fits the iPhone');
await guest.shot('odds');
for (const doc of ['terms', 'privacy']) {
  await guest.page.goto(`${BASE}/legal/${doc}`);
  await guest.page.locator('h1').waitFor();
  assert(await guest.page.getByText(/TASLAK/).first().isVisible(), `${doc} is marked as a draft`);
}
step('legal pages public, odds disclosed, drafts clearly marked');

// ---------- report + block ----------
const A = await register(await open('ayla', { viewport: { width: 1360, height: 900 } }), `ayla${stamp}`);
const B = await register(await open('berk', { ...devices['iPhone 13'] }), `berk${stamp}`);
const M = await register(await open('mod', { viewport: { width: 1360, height: 900 } }), `mod${stamp}`);
step('registered reporter (desktop), target (iPhone), moderator (desktop)');

await A.page.goto(`${BASE}/players/${B.username}`);
await A.page.getByRole('button', { name: 'Şikâyet et' }).click();
const dialog = A.page.getByRole('dialog', { name: 'Oyuncuyu şikâyet et' });
await dialog.getByText('Uygunsuz kullanıcı adı veya fotoğraf').click();
await dialog.locator('textarea').fill('e2e: test şikâyeti');
await A.shot('report');
await dialog.getByRole('button', { name: 'Gönder' }).click();
await A.page.getByText('Şikâyetin moderatörlere iletildi').waitFor();
await A.page.getByRole('button', { name: 'Engelle' }).click();
await A.page.getByText(`${B.username} engellendi`).waitFor();
step('report sent and player blocked from the profile page');

const blockedReq = await B.page.evaluate(async (u) => (await fetch('/api/friends/request', { method: 'POST',
  headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('sd.token')}` },
  body: JSON.stringify({ username: u }) })).status, A.username);
assert(blockedReq === 403, `blocked player cannot send a friend request (got ${blockedReq})`);
await A.page.goto(`${BASE}/profile`);
await A.page.getByRole('heading', { name: 'Hesap ve gizlilik' }).waitFor();
await A.page.locator('.account-panel li', { hasText: B.username }).waitFor(); // block list shows the blocked player
assert(!(await A.page.getByRole('link', { name: /Moderasyon/ }).count()), 'players see no moderation link');
step('blocked player refused; block list on profile');

// ---------- moderator ban (role granted only through the CLI) ----------
execFileSync('npm', ['run', '-s', 'grant-role', '-w', 'server', '--', M.username, 'moderator'], { stdio: 'pipe' });
await M.page.goto(`${BASE}/admin`);
const row = M.page.locator('tr', { hasText: B.username });
await row.first().waitFor();
await M.shot('admin');
await row.first().getByRole('button', { name: '7 gün' }).click();
await row.first().waitFor({ state: 'detached' });
step('moderator (granted via CLI) sees the report and bans for 7 days');

await B.page.goto(`${BASE}/collection`);
await B.page.waitForURL('**/login', { timeout: 10000 });
await B.page.getByRole('alert').filter({ hasText: /askıya/ }).waitFor();
await B.shot('banned');
await B.page.getByLabel('Kullanıcı adı veya e-posta').fill(B.username);
await B.page.getByLabel('Parola').fill(PASSWORD);
await B.page.getByRole('button', { name: 'Giriş Yap' }).last().click();
await B.page.getByRole('alert').filter({ hasText: /askıya/ }).waitFor();
step('banned player is signed out with the reason and cannot sign in');

// ---------- data export + account deletion ----------
await A.page.goto(`${BASE}/profile`);
const [download] = await Promise.all([A.page.waitForEvent('download'), A.page.getByRole('button', { name: 'Verilerimi indir (JSON)' }).click()]);
const exported = JSON.parse(readFileSync(await download.path(), 'utf8'));
assert(exported.user?.username === A.username && Array.isArray(exported.cards) && exported.cards.length > 10, 'export holds the account and cards');
step(`data export downloaded (${download.suggestedFilename()}, ${exported.cards.length} cards)`);

await A.page.getByRole('button', { name: 'Hesabı sil' }).click();
await A.page.getByLabel('Parola').fill(PASSWORD);
await A.page.getByLabel(/HESABIMI SIL/).fill('HESABIMI SIL');
await A.shot('delete');
await A.page.getByRole('button', { name: 'Hesabımı kalıcı olarak sil' }).click();
await A.page.waitForURL('**/login');
await A.page.getByLabel('Kullanıcı adı veya e-posta').fill(A.username);
await A.page.getByLabel('Parola').fill(PASSWORD);
await A.page.getByRole('button', { name: 'Giriş Yap' }).last().click();
await A.page.getByRole('alert').waitFor();
const gone = await M.page.evaluate(async (u) => (await fetch(`/api/players/${u}`, { headers: { authorization: `Bearer ${localStorage.getItem('sd.token')}` } })).status, A.username);
assert(gone === 404, `deleted player's profile is gone (got ${gone})`);
step('account deleted: signed out, cannot sign in, profile no longer public');

// ---------- mobile: moderation + profile ----------
await M.page.setViewportSize({ width: 390, height: 844 });
for (const path of ['/admin', '/profile']) {
  await M.page.goto(`${BASE}${path}`);
  await M.page.locator('.page-head h1, .profile-head').first().waitFor();
  await M.page.waitForTimeout(300);
  assert(await overflow(M.page) <= 1, `${path} overflows on a phone`);
}
step('moderation and profile pages fit a phone');

// ---------- production build: PWA + offline page ----------
if (PROD !== '-') {
  const P = await open('prod', { ...devices['Pixel 7'] }, PROD);
  const res = await P.page.goto(`${PROD}/`);
  assert(res.headers()['content-security-policy']?.includes("default-src 'self'"), 'CSP header in production');
  const manifest = await P.page.evaluate(async () => (await fetch(document.querySelector('link[rel=manifest]').href)).json());
  assert(manifest.display === 'standalone' && manifest.icons.some((i) => i.purpose === 'maskable'), 'installable manifest');
  await P.page.evaluate(() => navigator.serviceWorker.ready);
  step('production: CSP, web manifest and service worker active');

  const prodUser = await register(P, `pwa${stamp}`);
  await prodUser.page.reload();
  await prodUser.page.locator('.topbar .avatar-chip', { hasText: prodUser.username }).waitFor();
  step('production: register + session survives a reload (Secure refresh cookie)');

  await P.page.reload(); // make sure this page is controlled by the worker
  await P.ctx.setOffline(true);
  await P.page.goto(`${PROD}/collection`).catch(() => undefined);
  await P.page.getByText('Bağlantı yok').waitFor();
  await P.shot('offline');
  await P.ctx.setOffline(false);
  // The app's own background requests fail while offline — expected, not an error of the page.
  for (let i = errors.length - 1; i >= 0; i--) if (errors[i].includes('ERR_INTERNET_DISCONNECTED')) errors.splice(i, 1);
  await P.page.getByRole('link', { name: 'Yeniden dene' }).click();
  await P.page.locator('.topbar .avatar-chip').waitFor();
  step('production: offline navigation shows the offline page; "Yeniden dene" returns to the game');
}

await browser.close();
if (errors.length) { console.log('Console errors:'); for (const e of errors) console.log(e); process.exit(1); }
console.log('PHASE 6 E2E OK');
