// Changes an owner makes in "Manage payment" (the Stripe portal): stop at the end of the paid period,
// change it again, switch between monthly and yearly.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { NOW, chain, events, subscription } from './fakes.mjs';

const DAY = 86_400;
const iso = (t) => new Date(t * 1000).toISOString();

test('stop at the end of the period: Cloud stays on until then, the row says until when, then it ends', async () => {
  const c = await chain();
  const end = NOW + 20 * DAY;
  c.api.subs.set('sub_1', subscription('sub_1', 'active', { end }));
  await c.send(...events.created('sub_1'));
  assert.equal(c.row().cancel_at, null);
  // Older API versions mark it with cancel_at_period_end only, newer ones fill in cancel_at too.
  for (const shape of [{ cancelAtPeriodEnd: true }, { cancelAtPeriodEnd: true, cancelAt: end }, { cancelAt: end }]) {
    c.api.subs.set('sub_1', subscription('sub_1', 'active', { end, ...shape }));
    await c.send(...events.updated('sub_1'));
    assert.deepEqual([c.row().status, c.row().cancel_at, c.row().current_period_end], ['active', iso(end), iso(end)], JSON.stringify(shape));
  }
  // The owner changes their mind.
  c.api.subs.set('sub_1', subscription('sub_1', 'active', { end }));
  await c.send(...events.updated('sub_1'));
  assert.equal(c.row().cancel_at, null);
  // Or not: at the end of the period Stripe ends it.
  c.api.subs.set('sub_1', subscription('sub_1', 'canceled', { end, cancelAt: end, cancelAtPeriodEnd: true }));
  await c.send(...events.deleted('sub_1'));
  assert.equal(c.row().status, 'canceled');
});

test('monthly to yearly and back in the portal: still Cloud, with the new period end', async () => {
  const c = await chain();
  c.api.subs.set('sub_1', subscription('sub_1', 'active', { price: 'price_month', end: NOW + 30 * DAY }));
  await c.send(...events.created('sub_1'));
  c.api.subs.set('sub_1', subscription('sub_1', 'active', { price: 'price_year', end: NOW + 365 * DAY }));
  await c.send(...events.updated('sub_1'));
  assert.deepEqual([c.row().plan, c.row().current_period_end], ['cloud', iso(NOW + 365 * DAY)]);
  c.api.subs.set('sub_1', subscription('sub_1', 'active', { price: 'price_month', end: NOW + 30 * DAY }));
  await c.send(...events.updated('sub_1'));
  assert.deepEqual([c.row().plan, c.row().current_period_end], ['cloud', iso(NOW + 30 * DAY)]);
});
