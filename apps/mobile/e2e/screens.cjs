/**
 * Screenshots for the website, one set per language, taken from the browser build filled with the
 * example guesthouse (?example=1&lang=…).
 *
 *   npx expo export --platform web --output-dir dist
 *   node e2e/serve.cjs dist 8787 &
 *   node e2e/screens.cjs http://localhost:8787 ../web/public/screens
 *
 * With "play" as a third argument: the same screens as Google Play wants them for the store
 * listing (JPEG, 1170 x 2280):
 *   node e2e/screens.cjs http://localhost:8787 store/play/screens play
 */
const { chromium } = require('playwright');
const fs = require('node:fs');
const sharp = require('sharp');

const BASE = process.argv[2] ?? 'http://localhost:8787';
const OUT = process.argv[3];
if (!OUT) throw new Error('usage: node e2e/screens.cjs <base-url> <output-dir> [play]');
const PLAY = process.argv[4] === 'play';
const id = (t) => `[data-testid="${t}"]`;

(async () => {
  const browser = await chromium.launch();
  for (const lang of ['en', 'si', 'ta']) {
    const context = await browser.newContext({ viewport: { width: 390, height: 760 }, deviceScaleFactor: PLAY ? 3 : 2 });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const dir = `${OUT}/${lang}`;
    fs.mkdirSync(dir, { recursive: true });
    const click = (t) => page.locator(id(t)).last().click();
    const wait = (t) => page.locator(id(t)).last().waitFor({ state: 'visible', timeout: 60_000 });
    // WebP: a fifth of the size of a PNG, which matters on a slow mobile connection.
    const shot = async (name) => {
      await page.waitForTimeout(500);
      const image = sharp(await page.screenshot());
      if (PLAY) await image.jpeg({ quality: 88 }).toFile(`${dir}/${name}.jpg`);
      else await image.webp({ quality: 82 }).toFile(`${dir}/${name}.webp`);
    };
    const home = async () => {
      for (let i = 0; i < 5 && !(await page.locator(id('tab-today')).last().isVisible()); i++) {
        await page.goBack();
        await page.waitForTimeout(300);
      }
      await click('tab-today');
    };

    await page.goto(`${BASE}/?example=1&lang=${lang}`);
    await wait('new-booking');
    await shot('today');

    // A guest in the house: extras in two taps, then the checkout and the receipt.
    await page.locator('[data-testid^="booking-"]').first().waitFor();
    const inHouse = page.locator(id('add-extra-btn'));
    const rows = page.locator('[data-testid^="booking-"]');
    for (let i = 0; i < (await rows.count()); i++) {
      await rows.nth(i).click();
      await page.waitForTimeout(600);
      if (await inHouse.last().isVisible().catch(() => false)) break;
      await home();
    }
    await click('add-extra-btn');
    await click('extra-breakfast');
    await click('extra-water');
    await shot('extras');
    await click('extras-done');
    await wait('checkout-btn');
    await click('checkout-btn');
    await wait('due-lkr');
    // Pay the whole bill in rupees, so the receipt reads "paid in full".
    const due = (await page.locator(id('due-lkr')).last().innerText()).replace(/[^0-9.]/g, '');
    await page.locator(id('tender-amount-0')).last().fill(due);
    await page.locator(id('due-lkr')).last().click(); // take the cursor out of the field
    await shot('checkout');
    await click('confirm-payment');
    await wait('receipt-text');
    await shot('receipt');

    await home();
    await click('tab-dashboard');
    await wait('dash-earned');
    // The dashboard as it opens: profit per guest.
    await shot('profit');
    // The month in numbers: the detail screen behind it.
    await click('open-month');
    await wait('dash-money');
    await shot('dashboard');
    await home();
    await click('tab-dashboard');
    await click('open-forecast');
    await page.locator('[data-testid^="forecast-"]').first().waitFor({ state: 'visible', timeout: 30_000 });
    await shot('forecast');

    if (errors.length) throw new Error(`${lang}: ${errors.join('; ')}`);
    console.log(`${lang}: screenshots written to ${dir}`);
    await context.close();
  }
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
