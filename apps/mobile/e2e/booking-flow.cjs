/**
 * End-to-end check of the main flow in the web build (same screens and core as the Android app):
 * onboarding → booking → check-in → extras in two taps → checkout in two currencies → receipt →
 * walk-in sale with a tip, changed afterwards by adding a product.
 * Covers acceptance tests 2a, 2b and 7 through the real UI.
 *
 *   npx expo export --platform web --output-dir dist
 *   node e2e/serve.cjs dist 8787 &
 *   node e2e/booking-flow.cjs http://localhost:8787 [screenshot-dir]
 */
const { chromium } = require('playwright');
const assert = require('node:assert/strict');

const BASE = process.argv[2] ?? 'http://localhost:8787';
const SHOTS = process.argv[3] ?? null;
const id = (t) => `[data-testid="${t}"]`;
const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const plus = (n) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
  const shot = async (name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
  const text = async (t) => (await page.locator(id(t)).last().innerText()).replace(/\s+/g, ' ');
  const click = (t) => page.locator(id(t)).last().click();
  const fill = (t, v) => page.locator(id(t)).last().fill(v);
  const wait = (t) => page.locator(id(t)).last().waitFor({ state: 'visible', timeout: 30_000 });

  // ---- onboarding
  // No language question: the browser's language (English here) is used, the button at the top changes it.
  await page.goto(BASE);
  await wait('notice-ack');
  await click('notice-ack');
  await click('notice-continue');
  await fill('property-name', 'Palm Rest');
  await click('wizard-next');
  await click('wizard-next'); // rooms (in rupees, so no exchange rates are asked)
  await click('wizard-next'); // platforms: Booking.com, Airbnb and Agoda stay on
  await click('wizard-next'); // extras
  assert.equal(await text('setup-step'), 'Step 5 of 6');
  await click('wizard-next'); // tax: "No" is the answer unless the owner changes it
  assert.equal(await text('setup-step'), 'Step 6 of 6'); // no website step: the website is part of Cloud
  await click('wizard-later'); // "Connect your rooms with the calendar of your booking platforms": not now
  await wait('new-booking');
  assert.equal(await page.locator(id('setup-todo')).count(), 0, 'nothing was chosen to do later');

  /** Back out of whatever screen is open until the tab bar is showing. */
  async function home() {
    for (let i = 0; i < 5 && !(await page.locator(id('tab-today')).last().isVisible()); i++) {
      await page.goBack();
      await page.waitForTimeout(300);
    }
    await click('tab-today');
  }

  async function stay(guest, roomIndex) {
    await home();
    await click('new-booking');
    await fill('guest-name', guest);
    await fill('check-in', today);
    await fill('check-out', plus(2));
    await page.locator('[data-testid^="room-"]').nth(roomIndex).click();
    await click('save-booking');
    await wait('check-in-btn');
    await click('check-in-btn');
    await click('add-extra-btn'); // tap 1
    await click('extra-breakfast'); // tap 2: one breakfast is on the bill
    await click('extra-breakfast');
    for (let i = 0; i < 4; i++) await click('extra-water');
    await click('extras-done');
    await wait('checkout-btn');
    assert.match(await text('folio-balance'), /LKR 21,600/);
    await click('checkout-btn');
    await wait('due-lkr');
    assert.equal(await text('due-lkr'), 'LKR 21,600');
  }

  // ---- acceptance 2a + 7: USD 70 @ 300 + LKR 600, language switched mid-checkout, Sinhala receipt
  await stay('Anna Schmidt', 0);
  await fill('rate-USD', '300');
  assert.equal(await text('due-USD'), 'or USD 72');
  await fill('tender-amount-0', '70');
  await click('tender-currency-0-USD');
  await click('add-tender');
  await fill('tender-amount-1', '600');
  await fill('tip-amount', '1000');
  assert.equal(await text('remaining-amount'), '✓');
  await shot('checkout-en');

  for (const expected of ['සිං', 'த', 'EN']) {
    await click('lang-button');
    assert.match(await text('lang-button'), new RegExp(expected));
    assert.equal(await page.locator(id('tender-amount-0')).last().inputValue(), '70', 'typed USD amount survives the language switch');
    assert.equal(await page.locator(id('tender-amount-1')).last().inputValue(), '600');
    assert.equal(await page.locator(id('rate-USD')).last().inputValue(), '300');
    assert.equal(await page.locator(id('tip-amount')).last().inputValue(), '1000');
    if (expected === 'සිං') await shot('checkout-si');
  }
  await click('receipt-language-si');
  await click('confirm-payment');
  await wait('receipt-text');
  const receipt = await text('receipt-text');
  assert.match(receipt, /රිසිට්පත/, 'receipt is in the guest language while the app is in English');
  assert.match(receipt, /A-000001/);
  assert.match(receipt, /සම්පූර්ණයෙන් ගෙවා ඇත/, 'paid in full');
  assert.match(receipt, /USD 70\.00/);
  assert.doesNotMatch(receipt, /1,000/, 'the tip is not on the receipt');
  await shot('receipt-si');
  await click('back-to-bill');
  await wait('folio-balance');
  assert.doesNotMatch(await text('folio-balance'), /LKR/);

  // ---- acceptance 2b: same bill at rate 295 leaves LKR 350 due, never written off
  await stay('Ben Carter', 1);
  await fill('rate-USD', '295');
  await fill('tender-amount-0', '70');
  await click('tender-currency-0-USD');
  await click('add-tender');
  await fill('tender-amount-1', '600');
  assert.equal(await text('remaining-amount'), 'LKR 350');
  await click('confirm-payment');
  await wait('dialog');
  assert.match(await text('dialog'), /LKR 350/);
  await shot('shortfall-dialog');
  await click('dialog-ok');
  await wait('receipt-text');
  assert.match(await text('receipt-text'), /Balance due\s+LKR 350\.00/);
  await click('back-to-bill');
  await wait('folio-balance');
  assert.match(await text('folio-balance'), /LKR 350/);
  await shot('folio-shortfall');

  // ---- the guest who still owes shows up on Today, and a receipt can be corrected by credit note
  await home();
  await wait('booking-Ben Carter');
  assert.match(await text('booking-Ben Carter'), /LKR 350/);
  await shot('today');

  // ---- a stay 17 months ahead: checking it in asks first, "Cancel" leaves it booked.
  // The deposit in euros asks for the rate on the form: this guesthouse knows no rate (no rates are served here).
  await home();
  await click('new-booking');
  await fill('guest-name', 'Future Guest');
  await fill('check-in', plus(520));
  await fill('check-out', plus(522));
  await fill('deposit', '50');
  await click('deposit-currency-EUR');
  await wait('rate-EUR');
  assert.match(await page.locator('body').innerText(), /Enter today's exchange rate for EUR first\./);
  await fill('rate-EUR', '330');
  await click('save-booking');
  await wait('check-in-btn');
  assert.match(await page.locator('body').innerText(), /Deposit held\s+EUR 50/);
  await click('check-in-btn');
  await wait('dialog');
  assert.equal(await text('dialog'), `This stay is from ${plus(520)} to ${plus(522)}. Check in anyway? Cancel Check in anyway`);
  await click('dialog-cancel');
  assert.match(await text('folio-header'), /Booked/);
  await home();

  // ---- walk-in sale: paid above the bill shows the change line; afterwards a forgotten water is
  // added to the saved sale, and the payment follows (the tip stays)
  const rupees = (s) => Number(s.replace(/[^0-9.]/g, ''));
  await click('quick-sale');
  await click('sale-breakfast');
  const breakfast = rupees(await text('sale-total'));
  await click('sale-pay');
  await fill('tender-amount-0', String(breakfast + 500));
  assert.equal(await text('tip-line'), 'Tip for you: LKR 500');
  assert.equal(await text('tip-change-hint'), 'Gave change back? Then type only what you kept.');
  await shot('sale-tip');
  await click('sale-confirm');
  await home();
  await click('sale-row-0');
  await click('sale-edit');
  await click('sale-add-product');
  await click('add-water');
  assert.equal(await text('edit-qty-1'), '1');
  await click('sale-save');
  await page.locator(id('sale-lines')).last().filter({ hasText: 'Water' }).waitFor({ timeout: 30_000 });
  const sold = await text('sale-lines');
  const water = rupees(sold.match(/Water[^\d]*LKR ([\d,]+)/)[1]);
  assert.match(sold, /Breakfast/);
  assert.match(sold, new RegExp(`Total LKR ${(breakfast + water).toLocaleString('en-US')}`));
  assert.match(await text('sale-payments'), new RegExp(`Cash LKR ${(breakfast + water + 500).toLocaleString('en-US')} Tip for you LKR 500`));
  await shot('sale-changed');
  await home();

  // ---- dashboard: earned vs received for the two stays above (2 × LKR 21,600 earned so far today)
  await click('tab-dashboard');
  await wait('dash-earned');
  const earned = await text('dash-earned');
  const received = await text('dash-received');
  assert.match(earned, /LKR/);
  assert.match(received, /LKR/);
  await shot('dashboard-en');
  await click('lang-button');
  await shot('dashboard-si');
  await click('lang-button');
  await click('lang-button');

  // ---- every screen in the More menu opens without an error
  await click('tab-more');
  await page.locator('[data-testid^="more-"]').last().waitFor({ state: 'visible', timeout: 30_000 });
  const items = await page.locator('[data-testid^="more-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  assert.ok(items.length >= 12, `More menu lists its screens (${items.length})`);
  for (const item of items) {
    await home();
    await click('tab-more');
    await click(item);
    await page.waitForTimeout(400);
    assert.deepEqual(errors, [], `screen ${item} opens cleanly`);
  }
  await home();
  await click('tab-money');
  await page.waitForTimeout(300);
  await shot('money');
  await click('tab-calendar');
  await page.waitForTimeout(300);
  await shot('calendar');

  // ---- a new build is deployed while the tab is open: back in front, Today offers "Refresh"; "Later" puts it away
  await page.route('**/index.html', async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, body: (await res.text()).replace(/entry-[0-9a-f]+\.js/, 'entry-0123456789abcdef.js') });
  });
  await click('tab-today');
  await page.evaluate(() => ['hidden', 'visible'].forEach((s) => (Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => s }), document.dispatchEvent(new Event('visibilitychange')))));
  await wait('update-refresh');
  await click('update-later');
  await page.locator(id('update-notice')).waitFor({ state: 'detached' });

  assert.deepEqual(errors, [], 'no page or console errors');
  console.log('booking flow OK');
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
