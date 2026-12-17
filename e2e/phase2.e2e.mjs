// End-to-end test for Aşama 2: plays a full bot match in each sport.
// Usage: node e2e/phase2.e2e.mjs [baseUrl] [shotDir]
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const BASE = process.argv[2] ?? 'http://localhost:5173';
const SHOTS = process.argv[3];
const errors = [];
const step = (m) => console.log(`✓ ${m}`);
const assert = (cond, msg) => { if (!cond) throw new Error(`ASSERT: ${msg}`); };

const browser = await chromium.launch();

async function register(page, user) {
  await page.goto(`${BASE}/login`);
  await page.getByRole('button', { name: 'Hesap Oluştur' }).first().click();
  await page.getByLabel('Kullanıcı adı').fill(user);
  await page.getByLabel('E-posta').fill(`${user}@example.test`);
  await page.getByLabel('Parola').fill('super-secret-1');
  await page.getByRole('checkbox', { name: /En az 13 yaşındayım/ }).check();
  await page.getByRole('checkbox', { name: /Kullanım Koşulları/ }).check();
  await page.getByRole('button', { name: /Hesap Oluştur ve Başla/ }).click();
  await page.getByText('Başlangıç destelerin').waitFor();
}

// Bot level for the full matches: Kolay | Normal | Zor (env E2E_BOT_LEVEL).
const LEVEL = process.env.E2E_BOT_LEVEL ?? 'Normal';

async function playMatch(page, sport, prefix) {
  const shot = async (name) => { if (!SHOTS) return; await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/${prefix}-${name}.png` }); };
  await page.goto(`${BASE}/arena/${sport}`);
  await page.locator('.level-hint').waitFor(); // difficulty hint shown
  await shot('arena');
  await page.getByRole('button', { name: LEVEL }).click();
  await page.waitForURL('**/match/**');
  await page.locator('.scoreboard').waitFor();
  step(`${sport}: match started vs ${LEVEL} bot`);
  await shot('match-start');

  let turns = 0, replays = 0, cardsPlayed = 0;
  for (let guard = 0; guard < 60; guard++) {
    if (await page.locator('.end-screen').isVisible()) break;
    if (await page.locator('.replay').isVisible()) {
      if (replays === 1) await shot('replay');
      replays++;
      await page.locator('.replay-skip').click();
      await page.locator('.replay').waitFor({ state: 'hidden' });
      continue;
    }
    const submit = page.getByRole('button', { name: 'Hamleyi Onayla' });
    if (await submit.isVisible() && await submit.isEnabled()) {
      await page.waitForTimeout(150);
      if (await page.locator('.end-screen, .replay').count()) continue;
      // vary plans and try to play one playable card
      const plans = page.locator('.plan');
      const n = await plans.count();
      await plans.nth(turns % n).click({ timeout: 5000 });
      if (await page.getByText('Markaja alınacak rakip').isVisible()) await page.locator('.token-row.theirs .token').nth(1).click();
      const playable = page.locator('.hand-card:not(.blocked) .gcard');
      if (turns % 2 === 0 && await playable.count()) {
        await playable.first().click();
        if (await page.locator('.targeting').isVisible()) await page.locator('.token.targetable').first().click();
        if (await page.locator('.hand-card.chosen').count()) cardsPlayed++;
      }
      if (turns === 2) await shot('composing');
      await submit.click();
      turns++;
      await page.waitForFunction(() => document.querySelector('.replay') || document.querySelector('.end-screen') || document.querySelector('.waiting'), null, { timeout: 10000 });
      continue;
    }
    await page.waitForTimeout(200);
  }
  await page.locator('.end-screen').waitFor({ timeout: 15000 });
  const title = await page.locator('.end-title').innerText();
  const score = await page.locator('.end-score b').innerText();
  assert(turns >= (sport === 'football' ? 12 : 16), `${sport}: expected full match, played ${turns} turns`);
  assert(replays >= turns, `${sport}: every turn should be replayed (${replays}/${turns})`);
  step(`${sport}: ${turns} turns, ${replays} replays, ${cardsPlayed} card turns → ${title} ${score}`);
  await shot('end');
  return { title, score };
}

// Desktop: football
{
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await register(page, `e2m_${Date.now() % 1e8}`);
  try { await playMatch(page, 'football', 'd-fb'); } catch (e) { if (SHOTS) await page.screenshot({ path: `${SHOTS}/FAIL.png` }); console.log(await page.locator('.sb-meta').innerText().catch(() => '')); throw e; }

  // rewards reached the profile and history
  await page.goto(`${BASE}/profile`);
  await page.locator('table.history tbody tr').first().waitFor();
  assert(await page.locator('table.history tbody tr').count() === 1, 'one match in history');
  step('profile shows match history');
  if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/d-profile.png`, fullPage: true }); }

  // forfeit flow + resume banner
  await page.goto(`${BASE}/arena/football`);
  await page.getByRole('button', { name: 'Kolay' }).click();
  await page.waitForURL('**/match/**');
  await page.locator('.scoreboard').waitFor();
  await page.goto(`${BASE}/arena/basketball`);
  await page.getByText('Devam eden bir maçın var').waitFor();
  step('arena shows resume banner for an active match');
  await page.getByRole('link', { name: 'Maça Dön' }).click();
  await page.locator('.scoreboard').waitFor();
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Teslim ol' }).click();
  await page.locator('.end-screen').waitFor();
  assert((await page.locator('.end-title').innerText()).includes('MAĞLUBİYET'), 'forfeit is a loss');
  step('forfeit → loss end screen');
  await ctx.close();
}

// Mobile: basketball
{
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await register(page, `e2b_${Date.now() % 1e8}`);
  await playMatch(page, 'basketball', 'm-bb');
  await page.getByRole('button', { name: 'Arenaya Dön' }).click().catch(() => {});
  await page.goto(`${BASE}/arena/basketball`);
  await ctx.close();
}

await browser.close();
const relevant = errors.filter((e) => !/favicon/.test(e));
if (relevant.length) { console.error('Console errors:\n' + relevant.join('\n')); process.exit(1); }
console.log('ALL PHASE 2 E2E CHECKS PASSED');
