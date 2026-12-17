// End-to-end test for Aşama 5: packs (odds, opening), sandbox gem purchase, Legends pack, quests,
// player-to-player market (desktop seller → iPhone buyer), quick sell, mobile layout.
// Usage: node e2e/phase5.e2e.mjs [baseUrl] [shotDir]   (needs the dev DB; sets the seller's level with psql)
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const BASE = process.argv[2] ?? 'http://localhost:5173';
const SHOTS = process.argv[3];
import { execFileSync } from 'node:child_process';
const DB = process.env.DATABASE_URL ?? 'postgres://sportsduel:sportsduel@localhost:5432/sportsduel';
const sql = (q) => execFileSync('psql', [DB, '-Atc', q]).toString().trim();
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

const topCoins = async (p) => Number((await p.page.locator('.currency.coins').innerText()).replace(/\D/g, ''));
const topGems = async (p) => Number((await p.page.locator('.currency.gems').innerText()).replace(/\D/g, ''));

const A = await player('mia', { viewport: { width: 1360, height: 900 } });
const B = await player('can', { ...devices['iPhone 13'] });
step('registered desktop + iPhone players');

// ---- main menu: economy sections unlocked
for (const t of ['Packs', 'Shop', 'Card Market', 'Quests']) {
  const tile = A.page.locator('.menu-tile', { hasText: t });
  assert(!(await tile.getAttribute('class')).includes('locked'), `${t} tile still locked`);
}
step('menu: Packs, Shop, Card Market, Quests are live');

// ---- packs: odds + open a Basic pack with coins
await A.page.locator('.menu-tile', { hasText: 'Packs' }).click();
await A.page.locator('[data-pack="basic"]').waitFor();
assert(await A.page.locator('.pack-tile').count() === 7, 'seven packs listed');
await A.page.locator('[data-pack="legends"]').getByRole('button', { name: 'Olasılıklar' }).click();
await A.page.locator('.odds-modal').getByText('Şans garantisi').waitFor();
assert(await A.page.locator('.odds-modal tbody tr').count() === 2, 'legends odds: two slot rows');
await A.shot('01-legends-odds');
await A.page.getByRole('button', { name: 'Kapat' }).click();
await A.shot('02-packs');
const coins0 = await topCoins(A);
await A.page.locator('[data-pack="basic"] .pack-actions .btn').first().click();
await A.page.locator('.opening-cards .flip').first().waitFor();
assert(await A.page.locator('.opening-cards .flip').count() === 5, 'basic pack: 5 cards');
await A.page.waitForTimeout(700);
await A.shot('03-opening-facedown');
await A.page.getByRole('button', { name: 'Hepsini çevir' }).click();
await A.page.waitForTimeout(900);
assert(await A.page.locator('.flip.up .bound-tag.trade').count() === 5, 'coin cards are tradable');
await A.shot('04-opening-revealed');
await A.page.getByRole('button', { name: 'Tamam' }).click();
assert(await topCoins(A) === coins0 - 300, 'top bar coins debited by 300');
step('packs: odds table, Basic pack opened (5 tradable cards, −300 coins)');

// ---- shop: sandbox purchase, clearly labelled
await A.page.goto(`${BASE}/shop`);
await A.page.getByTestId('sandbox-notice').waitFor();
assert((await A.page.getByTestId('sandbox-notice').innerText()).includes('Gerçek para çekilmez'), 'sandbox label');
await A.shot('05-shop');
for (const id of ['gems-100', 'gems-550']) {
  await A.page.locator(`[data-bundle="${id}"] .btn`).click();
  await A.page.waitForURL(/\/shop\/sandbox\//);
  await A.page.getByText('TEST ÖDEMESİ').waitFor();
  if (id === 'gems-100') await A.shot('06-sandbox-checkout');
  await A.page.getByRole('button', { name: 'Test ödemesini onayla' }).click();
  await A.page.waitForURL(/\/shop\?purchase=/);
  await A.page.getByText('Ödeme tamamlandı').waitFor();
}
await A.page.waitForTimeout(300);
assert(await topGems(A) === 650, `gems after two test purchases: ${await topGems(A)}`);
assert(await A.page.locator('table.history tbody tr').count() === 2, 'purchase history rows');
step('shop: two sandbox purchases credited 650 Gems, history shown');

// ---- Legends pack (gems only) with its cinematic
await A.page.goto(`${BASE}/packs`);
await A.page.locator('[data-pack="legends"]').waitFor();
assert(await A.page.locator('[data-pack="legends"] .pack-actions .btn.gem').count() === 1, 'legends: gems price only');
await A.page.locator('[data-pack="legends"] .btn.gem').click();
await A.page.locator('.cine-legends .intro-text').waitFor();
await A.page.waitForTimeout(600);
await A.shot('07-legends-cinematic');
await A.page.getByRole('button', { name: 'Hepsini çevir' }).click({ timeout: 6000 });
await A.page.waitForTimeout(900);
assert(await A.page.locator('.flip.up .gcard.legend').count() === 1, 'one Legends card');
assert(await A.page.locator('.flip.up .bound-tag.trade').count() === 0, 'gem cards are account-bound');
await A.shot('08-legends-revealed');
await A.page.getByRole('button', { name: 'Tamam' }).click();
assert(await topGems(A) === 50, 'gems debited by 600');
step('Legends pack: cinematic, 1 Legends card + 3 Rare+, all account-bound, −600 Gems');

// ---- quests
await A.page.goto(`${BASE}/quests`);
await A.page.getByText('Günlük görevler').waitFor();
assert(await A.page.locator('.quests-page .quest-list').first().locator('.quest').count() === 3, 'three daily quests');
assert(await A.page.locator('[data-quest="packs-10"]').count() === 1, 'achievements listed');
await A.shot('09-quests');
step('quests: 3 daily, season quests, achievements');

// ---- market: A lists a tradable card (needs level 3), B buys it on iPhone
sql(`UPDATE users SET level=3 WHERE username='${A.username}'`);
await A.page.goto(`${BASE}/market`);
await A.page.getByRole('button', { name: 'Sat', exact: true }).click();
await A.page.locator('.market-page .card-grid .gcard').first().click();
await A.page.getByRole('button', { name: 'Pazara çıkar' }).waitFor();
const soldName = (await A.page.locator('.sell-form h3').innerText()).trim();
await A.shot('10-market-sell');
await A.page.getByRole('button', { name: 'Pazara çıkar' }).click();
await A.page.getByText("pazara çıkarıldı").waitFor();
const price = Number(sql(`SELECT price FROM market_listings l JOIN users u ON u.id=l.seller_id WHERE u.username='${A.username}' AND status='active'`));
step(`market: A listed “${soldName}” for ${price} coins`);

const sellerCoins = await topCoins(A);
await B.page.goto(`${BASE}/market`);
await B.page.getByPlaceholder('Kart ara…').fill(soldName);
const listing = B.page.locator('.listing', { hasText: A.username });
await listing.waitFor();
await B.shot('11-market-browse');
const bCoins = await topCoins(B);
await listing.getByRole('button', { name: 'Satın al' }).click();
await B.page.getByText('satın alındı').waitFor();
await B.page.waitForTimeout(300);
assert(await topCoins(B) === bCoins - price, 'buyer debited');
const fee = Math.max(1, Math.floor(price * 5 / 100));
await A.page.waitForFunction((v) => Number(document.querySelector('.currency.coins')?.textContent?.replace(/\D/g, '')) === v, sellerCoins + price - fee, { timeout: 5000 });
step(`market: B bought on iPhone; seller credited ${price - fee} live via push (fee ${fee})`);

// ---- B's collection shows the bought card as tradable; quick sell it
await B.page.goto(`${BASE}/collection`);
await B.page.locator('.gcard', { hasText: soldName }).first().click();
await B.page.locator('.instances .bound-tag.trade').first().waitFor();
await B.shot('12-collection-detail');
const before = await topCoins(B);
await B.page.locator('.instances').getByRole('button', { name: /Hızlı sat/ }).first().click();
await B.page.locator('.instances [role="status"]').waitFor();
await B.page.waitForTimeout(300);
assert(await topCoins(B) > before, 'quick sell paid coins');
step('collection: bought card tradable, quick-sold for coins');

// ---- mobile layout
for (const path of ['/packs', '/shop', '/market', '/quests']) {
  await B.page.goto(`${BASE}${path}`);
  await B.page.locator('.page-head h1').waitFor();
  await B.page.waitForTimeout(400);
  const over = await B.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert(over <= 1, `${path} overflows by ${over}px on iPhone`);
}
await B.page.goto(`${BASE}/packs`);
await B.page.locator('[data-pack="starter"] .pack-actions .btn').first().click();
await B.page.locator('.opening-cards .flip').first().waitFor();
await B.page.getByRole('button', { name: 'Hepsini çevir' }).click();
await B.page.waitForTimeout(900);
await B.shot('13-mobile-opening');
step('mobile: packs, shop, market, quests without overflow; Starter opening on iPhone');

await browser.close();
if (errors.length) { console.error('Console errors:\n' + errors.join('\n')); process.exit(1); }
console.log('PHASE 5 E2E OK');
