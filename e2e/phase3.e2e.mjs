// End-to-end test for Aşama 3: two real users (desktop + phone) play each other online.
// Usage: node e2e/phase3.e2e.mjs [baseUrl] [shotDir]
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

const A = await player('alex', { viewport: { width: 1360, height: 900 } });
const B = await player('bora', { ...devices['iPhone 13'] });
step(`registered ${A.username} (desktop) and ${B.username} (iPhone)`);

// ---------- friends ----------
await A.page.goto(`${BASE}/friends`);
await B.page.goto(`${BASE}/friends`);
await A.page.getByLabel('Kullanıcı ara').fill(B.username);
await A.page.locator('.people li', { hasText: B.username }).getByRole('button', { name: 'Ekle' }).click();
await A.page.getByText('istek gönderildi').first().waitFor();
// B receives it live (socket push), without reloading
await B.page.locator('.people li', { hasText: A.username }).getByRole('button', { name: 'Kabul' }).click({ timeout: 8000 });
await A.page.locator('.people li.online', { hasText: B.username }).waitFor({ timeout: 8000 });
step('friend request sent, received live, accepted; presence shows online');
await A.shot('friends');

// ---------- friendly invite + full PvP match ----------
const fr = A.page.locator('.people li', { hasText: B.username });
await fr.getByRole('button', { name: 'Maça Davet Et' }).click();
await fr.getByRole('button', { name: /Football/ }).click();
await B.page.locator('.invite-card').waitFor({ timeout: 8000 });
await B.shot('invite');
await B.page.getByRole('button', { name: 'Kabul Et' }).click();
await Promise.all([A.page.waitForURL('**/match/**', { timeout: 10000 }), B.page.waitForURL('**/match/**', { timeout: 10000 })]);
assert(A.page.url() === B.page.url(), 'both players are in the same match');
await A.page.locator('.scoreboard').waitFor();
await B.page.locator('.scoreboard').waitFor();
assert(await A.page.locator('.sb-meta', { hasText: 'Dostluk' }).isVisible(), 'mode label');
step('invite accepted → both players entered the same match');
await A.shot('pvp-start');

// A moves first and must see the waiting state until B moves
await A.page.getByRole('button', { name: 'Hamleyi Onayla' }).click();
await A.page.getByText('Hamlen gönderildi').waitFor();
await A.page.getByText('Rakip düşünüyor').waitFor();
await A.shot('pvp-waiting');
step('first mover waits for the opponent (live status)');

const [ra, rb] = await Promise.all([playToEnd(A), playToEnd(B)]);
const ta = await A.page.locator('.end-title').innerText();
const tb = await B.page.locator('.end-title').innerText();
const ok = (ta === 'BERABERLİK' && tb === 'BERABERLİK') || (ta === 'GALİBİYET' && tb === 'MAĞLUBİYET') || (ta === 'MAĞLUBİYET' && tb === 'GALİBİYET');
assert(ok, `consistent results: ${ta} / ${tb}`);
assert(await A.page.locator('.end-score b').innerText() === await B.page.locator('.end-score b').innerText(), 'same score on both screens');
assert(await A.page.getByText('Dostluk ve özel oda maçları coin vermez').isVisible(), 'friendly pays no coins');
step(`friendly match finished: ${A.username} ${ta}, ${B.username} ${tb} (${ra.submitted + 1}/${rb.submitted} moves)`);
await A.shot('pvp-end');
await B.shot('pvp-end');

// ---------- ranked matchmaking ----------
await A.page.goto(`${BASE}/online?sport=basketball`);
await B.page.goto(`${BASE}/online?sport=basketball`);
await A.page.getByRole('button', { name: 'Dereceli Ara' }).click();
await A.page.getByText('Rakip aranıyor').waitFor();
await A.shot('queue');
await B.page.getByRole('button', { name: 'Dereceli Ara' }).click();
await Promise.all([A.page.waitForURL('**/match/**', { timeout: 10000 }), B.page.waitForURL('**/match/**', { timeout: 10000 })]);
assert(A.page.url() === B.page.url(), 'ranked: same match');
await A.page.locator('.scoreboard').waitFor();
await B.page.locator('.scoreboard').waitFor();
step('ranked matchmaking paired the two queued players');
await B.page.getByRole('button', { name: 'Teslim ol' }).click();
await A.page.locator('.end-screen').waitFor({ timeout: 10000 });
await B.page.locator('.end-screen').waitFor({ timeout: 10000 });
assert((await A.page.locator('.end-title').innerText()) === 'GALİBİYET', 'opponent forfeit = win');
// Aşama 6 anti-boosting: an early forfeit only rates the player who gave up.
assert(await A.page.getByText('bu galibiyet derecene işlenmedi').isVisible(), 'early forfeit: winner is told it was not rated');
assert(await B.page.locator('.rating-change .down').isVisible(), 'loser rating goes down');
step('ranked early forfeit → loser loses rating, winner unrated with an explanation');
await A.shot('ranked-end');

// ---------- private room ----------
await A.page.goto(`${BASE}/online?sport=football`);
await A.page.getByRole('button', { name: 'Oda Oluştur' }).click();
const code = (await A.page.locator('.room-code').innerText()).trim();
assert(/^[A-Z2-9]{6}$/.test(code), `room code ${code}`);
await A.shot('room');
await B.page.goto(`${BASE}/online?sport=football`);
await B.page.getByLabel('Oda kodu').fill(code.toLowerCase());
await B.page.getByRole('button', { name: 'Katıl' }).click();
await Promise.all([A.page.waitForURL('**/match/**', { timeout: 10000 }), B.page.waitForURL('**/match/**', { timeout: 10000 })]);
await B.page.locator('.scoreboard').waitFor();
assert(await B.page.locator('.sb-meta', { hasText: 'Özel Oda' }).isVisible(), 'private room mode');
step(`private room ${code} → match started for both`);
await A.page.locator('.scoreboard').waitFor();
await A.page.getByRole('button', { name: 'Teslim ol' }).click();
await B.page.locator('.end-screen').waitFor({ timeout: 10000 });

// ---------- profile: avatar + history + ratings ----------
await A.page.goto(`${BASE}/profile`);
await A.page.getByLabel('Profil fotoğrafı seç').setInputFiles(AVATAR);
await A.page.locator('.profile-head .avatar img').waitFor();
await A.page.locator('.topbar .avatar img').waitFor();
await A.page.locator('table.history tbody tr').nth(2).waitFor();
assert(await A.page.locator('table.history tbody tr').count() === 3, 'three matches in history');
// A won the ranked game by an early forfeit, which is not rated; B (who forfeited) has a rating.
assert(await A.page.locator('.rating-tile .tier').count() === 0, 'early-forfeit win is not rated');
await B.page.goto(`${BASE}/profile`);
await B.page.locator('.rating-tile .tier').first().waitFor();
assert(await B.page.locator('.rating-tile .tier').count() === 1, 'forfeiter has one ranked rating');
step('avatar upload, match history (3) and ranked rating on profile');
await A.shot('profile');

// ---------- session resume from the refresh cookie ----------
await A.page.evaluate(() => localStorage.removeItem('sd.token'));
await A.page.reload();
await A.page.locator('.topbar .avatar-chip', { hasText: A.username }).waitFor();
step('access token removed → session resumed silently from the httpOnly refresh cookie');
await A.page.goto(`${BASE}/profile`);
await A.page.getByRole('button', { name: 'Çıkış yap' }).click();
await A.page.waitForURL('**/login');
await A.page.goto(`${BASE}/`);
await A.page.waitForURL('**/login');
step('logout revokes the session (no silent resume afterwards)');

// mobile overflow check on the online and friends pages
for (const path of ['/online', '/friends']) {
  await B.page.goto(`${BASE}${path}`);
  await B.page.locator('.online-modes, .people').first().waitFor();
  const [sw, iw] = await B.page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  assert(sw <= iw, `no horizontal overflow on mobile ${path} (${sw} > ${iw})`);
  await B.shot(path.slice(1));
}
step('mobile layout without horizontal overflow');

await browser.close();
if (errors.length) { console.error('Console errors:\n' + errors.join('\n')); process.exit(1); }
console.log('ALL PHASE 3 E2E CHECKS PASSED');
