// End-to-end smoke test for Aşama 1. Usage: node e2e/phase1.e2e.mjs [baseUrl] [shotDir]
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const BASE = process.argv[2] ?? 'http://localhost:5173';
const SHOTS = process.argv[3];
const user = `e2e_${Date.now() % 1e8}`;
const errors = [];
const step = (m) => console.log(`✓ ${m}`);
const assert = (cond, msg) => { if (!cond) throw new Error(`ASSERT: ${msg}`); };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
const shot = async (name, p = page) => { if (!SHOTS) return; await p.waitForTimeout(600); await p.screenshot({ path: `${SHOTS}/${name}.png` }); };

await page.goto(BASE);
await page.waitForURL('**/login');
await shot('01-login');
await page.getByRole('button', { name: 'Hesap Oluştur' }).first().click();
await page.getByLabel('Kullanıcı adı').fill(user);
await page.getByLabel('E-posta').fill(`${user}@example.test`);
await page.getByLabel('Parola').fill('super-secret-1');
await page.getByRole('checkbox', { name: /En az 13 yaşındayım/ }).check();
await page.getByRole('checkbox', { name: /Kullanım Koşulları/ }).check();
await page.getByRole('button', { name: /Hesap Oluştur ve Başla/ }).click();
await page.getByText('Başlangıç destelerin').waitFor();
await page.locator('.currency.coins', { hasText: '500' }).waitFor();
step('register → welcome + 500 coins');
await shot('02-menu');

// Since Aşama 5 every menu section is live: no tile may claim to be locked.
assert(await page.locator('.menu-tile.locked').count() === 0, 'no locked menu tiles remain');
await page.getByRole('link', { name: /Packs/ }).click();
await page.locator('.pack-tile').first().waitFor();
step('all menu sections live (Packs opens the pack store)');
await page.goto(`${BASE}/`);

// Collection
await page.getByRole('link', { name: /My Collection/ }).click();
await page.locator('.gcard').first().waitFor();
const ownedFb = await page.locator('.gcard').count();
assert(ownedFb === 11 + 9, `expected 20 distinct owned football cards, got ${ownedFb}`);
step(`collection shows ${ownedFb} owned football cards`);
await shot('03-collection');
await page.getByLabel('Tüm kataloğu göster').check();
await page.getByLabel('Nadirlik').selectOption('mythic');
await page.locator('.gcard.legend').first().waitFor();
step('full catalog shows locked Legends placeholders');
await shot('04-collection-mythic');
await page.getByLabel('Nadirlik').selectOption('all');
await page.getByLabel('Tüm kataloğu göster').uncheck();
await page.locator('.gcard.kind-player').first().click();
await page.getByRole('dialog').getByText('İstatistikler').waitFor();
await shot('05-card-detail');
await page.keyboard.press('Escape');
step('card detail modal');

await page.getByRole('button', { name: /Basketball/ }).click();
await page.waitForURL('**sport=basketball');
await page.waitForFunction(() => document.querySelectorAll('.gcard.sport-basketball').length === 5 + 10);
step('basketball collection');
await shot('06-collection-bb');

// Deck builder: duplicate active deck, switch formation, fix lineup, save, activate
await page.goto(`${BASE}/decks/football`);
await page.getByText('Deste geçerli ve maça hazır').waitFor();
await shot('07-deck-builder');
await page.getByRole('button', { name: /Yeni/ }).click();
await page.getByRole('button', { name: /1-1-1-2/ }).click();
await page.getByRole('button', { name: /Kaydet/ }).click();
await page.locator('.toast.ok').waitFor();
step('saved copy with twin-strike formation');
// Open a slot picker and choose a player
await page.locator('.slot').nth(4).locator('.gcard, .slot-empty').first().click();
await page.getByRole('dialog', { name: 'Oyuncu seç' }).locator('.gcard').first().waitFor();
await shot('08-slot-picker');
await page.getByRole('dialog', { name: 'Oyuncu seç' }).locator('.gcard').first().click();
await page.getByRole('button', { name: 'Boşlukları otomatik doldur' }).click();
const valid = await page.getByText('Deste geçerli ve maça hazır').isVisible();
if (await page.getByRole('button', { name: /Kaydet/ }).isEnabled()) {
  await page.getByRole('button', { name: /Kaydet/ }).click();
  await page.locator('.toast.ok').waitFor();
}
assert(valid, 'deck should be valid after autofill');
await page.getByRole('button', { name: 'Aktif yap' }).click();
await page.locator('.toast.ok', { hasText: 'Aktif deste' }).waitFor();
step('activated new deck');
// Remove a tactic → draft invalid, activation-related guard visible
await page.locator('.tactic-row.in .stepper button[aria-label="Çıkar"]').first().click();
await page.getByText(/Taktik destesi tam 12 kart/).waitFor();
step('client-side validation shows tactic rule');
await shot('09-deck-invalid');

await page.goto(`${BASE}/decks/basketball`);
await page.getByText('Deste geçerli ve maça hazır').waitFor();
await shot('10-deck-basketball');
step('basketball deck builder');

await page.goto(`${BASE}/arena/football`);
await page.getByText('Aktif Deste').waitFor();
await page.getByText('1-1-1-2 · Çift Forvet').waitFor();
await shot('11-arena');
step('arena shows new active deck');

await page.goto(`${BASE}/profile`);
await page.getByText('Toplam kart').waitFor();
await shot('12-profile');
step('profile');

// Mobile
const mobile = await browser.newContext({ ...devices['iPhone 13'] });
const mp = await mobile.newPage();
mp.on('pageerror', (e) => errors.push(e.message));
await mp.goto(`${BASE}/login`);
await mp.getByLabel('Kullanıcı adı veya e-posta').fill(user);
await mp.getByLabel('Parola').fill('super-secret-1');
await mp.getByRole('button', { name: 'Giriş Yap' }).last().click();
await mp.getByText('Football Arena').waitFor();
await shot('13-mobile-menu', mp);
await mp.goto(`${BASE}/collection`);
await mp.locator('.gcard').first().waitFor();
await shot('14-mobile-collection', mp);
await mp.goto(`${BASE}/decks/football`);
await mp.locator('.field').waitFor();
await shot('15-mobile-deck', mp);
const overflow = await mp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
assert(!overflow, 'no horizontal overflow on mobile');
step('mobile login + layout without horizontal overflow');

await browser.close();
if (errors.length) { console.error('Browser errors:', errors); process.exit(1); }
console.log('E2E OK');
