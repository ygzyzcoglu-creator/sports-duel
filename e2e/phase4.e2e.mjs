// End-to-end test for Aşama 4: three users run a league (create, join by code / public list, start, play a fixture),
// then rankings and public profiles. Usage: node e2e/phase4.e2e.mjs [baseUrl] [shotDir]
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const BASE = process.argv[2] ?? 'http://localhost:5173';
const SHOTS = process.argv[3];
const AVATAR = fileURLToPath(new URL('./fixtures-avatar.png', import.meta.url));
const errors = [];
const step = (m) => console.log(`✓ ${m}`);
const assert = (cond, msg) => { if (!cond) throw new Error(`ASSERT: ${msg}`); };
const stamp = Date.now() % 1e7;

const browser = await chromium.launch();
async function player(name, ctxOpts) {
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  // 4xx responses are expected in some flows (e.g. a stale turn); the app handles them.
  page.on('console', (m) => m.type() === 'error' && !/status of 4\d\d/.test(m.text()) && errors.push(`${name}: ${m.text()}`));
  page.on('dialog', (d) => d.accept());
  const username = `${name}${stamp}`;
  await page.goto(`${BASE}/login`);
  await page.getByRole('button', { name: 'Hesap Oluştur' }).first().click();
  await page.getByLabel('Kullanıcı adı').fill(username);
  await page.getByLabel('E-posta').fill(`${username}@example.test`);
  await page.getByLabel('Parola').fill('super-secret-1');
  await page.getByRole('checkbox', { name: /En az 13 yaşındayım/ }).check();
  await page.getByRole('checkbox', { name: /Kullanım Koşulları/ }).check();
  await page.getByRole('button', { name: /Hesap Oluştur ve Başla/ }).click();
  await page.getByText('Başlangıç destelerin').waitFor();
  const shot = async (n) => { if (!SHOTS) return; await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/${name}-${n}.png` }); };
  return { ctx, page, username, shot };
}

/** Plays until the end screen, answering every turn as soon as it is our move. */
async function playToEnd(p, { maxTurns = 30 } = {}) {
  let submitted = 0;
  for (let guard = 0; guard < 600; guard++) {
    if (await p.page.locator('.end-screen').isVisible()) return { submitted };
    if (await p.page.locator('.replay').isVisible()) {
      await p.page.locator('.replay-skip').click({ timeout: 2000 }).catch(() => {});
      continue;
    }
    const btn = p.page.getByRole('button', { name: 'Hamleyi Onayla' });
    if (await btn.isVisible().catch(() => false) && await btn.isEnabled().catch(() => false)) {
      await p.page.waitForTimeout(100);
      if (await p.page.locator('.end-screen, .replay').count()) continue;
      if (await p.page.getByText('Markaja alınacak rakip').isVisible()) await p.page.locator('.token-row.theirs .token').nth(1).click({ timeout: 2000 }).catch(() => {});
      await btn.click({ timeout: 2000 }).catch(() => {});
      submitted++;
      if (submitted > maxTurns) throw new Error('too many turns');
      continue;
    }
    await p.page.waitForTimeout(150);
  }
  throw new Error(`${p.username}: match did not finish`);
}


const A = await player('lia', { viewport: { width: 1360, height: 900 } });
const B = await player('ben', { ...devices['iPhone 13'] });
const C = await player('cem', { viewport: { width: 1280, height: 860 } });
step('registered 3 players (desktop, iPhone, desktop)');

// ---------- create a league ----------
await A.page.goto(`${BASE}/`);
await A.page.getByRole('link', { name: /Leagues/ }).first().click();
await A.page.getByRole('button', { name: /Yeni Lig/ }).click();
const leagueName = `Gece Ligi ${stamp % 1000}`;
await A.page.getByPlaceholder('ör. Cuma Akşamı Ligi').fill(leagueName);
await A.page.getByRole('group', { name: 'Katılımcı sayısı' }).getByRole('button', { name: '4', exact: true }).click();
await A.page.getByRole('group', { name: 'Playoff' }).getByRole('button', { name: /Final/ }).click();
await A.page.locator('.create-form').getByRole('button', { name: 'Altıgen' }).click();
await A.page.locator('.create-form').getByRole('button', { name: 'Taç' }).click();
await A.page.getByLabel('Ana renk #f5c451').click();
await A.page.getByText('Herkese açık (listede görünür').click();
await A.shot('create-form');
await A.page.getByRole('button', { name: 'Oluştur' }).click();
await A.page.getByRole('heading', { name: leagueName }).waitFor();
const code = (await A.page.locator('.small-code').textContent()).trim();
assert(/^[A-Z2-9]{8}$/.test(code), `join code ${code}`);
step(`league "${leagueName}" created with emblem; join code ${code}`);

// ---------- B joins by code (phone), C joins from the public list ----------
await B.page.goto(`${BASE}/leagues`);
await B.page.getByLabel('Lig katılım kodu').fill(code.toLowerCase());
await B.page.locator('form.code-form').getByRole('button', { name: 'Katıl' }).click();
await B.page.getByRole('heading', { name: leagueName }).waitFor();
await C.page.goto(`${BASE}/leagues`);
await C.page.locator('.people li', { hasText: leagueName }).getByRole('button', { name: 'Katıl' }).click();
await C.page.getByRole('heading', { name: leagueName }).waitFor();
// A sees both new members live (socket push), no reload
await A.page.locator('.people li', { hasText: C.username }).waitFor({ timeout: 8000 });
await A.page.locator('.people li', { hasText: B.username }).waitFor();
step('B joined by code on iPhone, C joined from public list; owner saw both live');
await A.shot('members');
await B.shot('joined');

// ---------- start the season ----------
await A.page.getByRole('button', { name: 'Sezonu Başlat' }).click();
await A.page.locator('.standings').waitFor();
assert((await A.page.locator('.standings tbody tr').count()) === 3, 'three rows in table');
await B.page.locator('.status-pill', { hasText: 'Sezon sürüyor' }).waitFor({ timeout: 8000 });
step('season started: standings + fixtures generated, members updated live');
await A.page.getByRole('tab', { name: 'Fikstür' }).click();
assert((await A.page.locator('.round').count()) === 3, '3 rounds for 3 players');
await A.shot('fixtures');

// ---------- A challenges B for their fixture; both play it ----------
await A.page.locator('.my-fixtures .fixture', { hasText: B.username }).getByRole('button', { name: 'Maçı Başlat' }).click();
await B.page.locator('.invite-card', { hasText: 'lig maçına' }).waitFor({ timeout: 8000 });
await B.shot('fixture-invite');
await B.page.locator('.invite-card').getByRole('button', { name: 'Kabul Et' }).click();
await A.page.waitForURL(/\/match\//, { timeout: 10000 });
await B.page.waitForURL(/\/match\//, { timeout: 10000 });
await A.page.getByText(`${leagueName} · Lig Maçı`).first().waitFor({ timeout: 8000 });
step('fixture challenge → invite → match opened for both');
await Promise.all([playToEnd(A), playToEnd(B)]);
await A.page.locator('.end-screen').getByText('fikstürüne işlendi').waitFor();
await A.shot('end');
await A.page.getByRole('button', { name: 'Lige Dön' }).click();
await A.page.locator('.standings').waitFor();
const played = await A.page.locator('.standings tbody tr', { hasText: A.username }).locator('td').nth(2).textContent();
assert(played.trim() === '1', `A played 1 (got ${played})`);
const fx = A.page.locator('.my-fixtures .fixture', { hasText: B.username });
assert((await fx.count()) === 0, 'played fixture no longer in "next matches"');
step('result recorded on the fixture; standings updated');
await A.shot('table');
await B.page.getByRole('button', { name: 'Lige Dön' }).click();
await B.page.locator('.standings').waitFor();
await B.shot('table');

// ---------- rankings & public profile ----------
await C.page.goto(`${BASE}/rankings`);
await C.page.getByRole('heading', { name: /^Sezon \d+$/ }).waitFor();
await C.page.getByText('Sezon Sonu Ödülleri').waitFor();
await C.shot('rankings');
await C.page.goto(`${BASE}/leagues`);
await C.page.locator('.league-card', { hasText: leagueName }).click();
await C.page.locator('.standings').getByRole('link', { name: A.username }).click();
await C.page.getByRole('heading', { name: A.username }).waitFor();
await C.page.getByRole('cell', { name: B.username }).waitFor(); // A's recent online match vs B is public
await C.page.getByRole('button', { name: 'Arkadaş Ekle' }).click();
await C.page.getByText('Arkadaşlık isteği gönderildi').first().waitFor();
step('rankings page, public profile with recent match, friend request from profile');
await C.shot('player');
await B.page.goto(`${BASE}/rankings`);
await B.page.getByText('Sezon Sonu Ödülleri').waitFor();
await B.shot('rankings');

// ---------- a cup: bracket with a bye for the top seed ----------
await A.page.goto(`${BASE}/leagues`);
await A.page.getByRole('button', { name: /Yeni Lig/ }).click();
await A.page.getByRole('group', { name: 'Tür' }).getByRole('button', { name: 'Kupa' }).click();
const cupName = `Kış Kupası ${stamp % 1000}`;
await A.page.getByPlaceholder('ör. Cuma Akşamı Ligi').fill(cupName);
await A.page.getByRole('group', { name: 'Katılımcı sayısı' }).getByRole('button', { name: '4', exact: true }).click();
await A.page.locator('.create-form').getByRole('button', { name: 'Yıldız' }).first().click();
await A.page.getByRole('button', { name: 'Oluştur' }).click();
await A.page.getByRole('heading', { name: cupName }).waitFor();
const cupCode = (await A.page.locator('.small-code').textContent()).trim();
for (const P of [B, C]) {
  await P.page.goto(`${BASE}/leagues`);
  await P.page.getByLabel('Lig katılım kodu').fill(cupCode);
  await P.page.locator('form.code-form').getByRole('button', { name: 'Katıl' }).click();
  await P.page.getByRole('heading', { name: cupName }).waitFor();
}
await A.page.locator('.people li', { hasText: C.username }).waitFor({ timeout: 8000 });
await A.page.getByRole('button', { name: 'Sezonu Başlat' }).click();
await A.page.locator('.bracket').waitFor();
assert((await A.page.locator('.bracket .fixture').count()) === 2, 'two semi-final slots (one is a bye)');
await A.page.locator('.bracket .fixture', { hasText: 'bay' }).waitFor();
step('cup created and started: seeded bracket with a bye');
await A.shot('bracket');
await B.page.reload();
await B.page.locator('.bracket').waitFor();
await B.shot('bracket');
// No horizontal page overflow on the phone (wide tables scroll inside their panel).
for (const path of ['/leagues', '/rankings', `/players/${A.username}`]) {
  await B.page.goto(`${BASE}${path}`);
  await B.page.waitForLoadState('networkidle');
  const over = await B.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert(over <= 1, `${path} overflows by ${over}px on iPhone`);
}
step('mobile: leagues, rankings, profile without horizontal overflow');

await browser.close();
if (errors.length) { console.error('Console errors:\n' + errors.join('\n')); process.exit(1); }
console.log('Aşama 4 E2E: all good');
