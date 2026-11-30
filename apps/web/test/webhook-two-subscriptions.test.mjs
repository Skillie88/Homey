// Two subscriptions for one guesthouse (an old one that ended, a new one paid; or two paid at once).
// The row stands for one of them, and which one never depends on the order or the number of deliveries.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { NOW, P, P2, chain, events, orders, subscription } from './fakes.mjs';

const DAY = 86_400;
const pick = (row) => row && { sub: row.stripe_subscription_id, status: row.status, plan: row.plan };

test('the old subscription ended, a new one is paid: every order of every event ends on the new one', async () => {
  const all = [events.updated('sub_old'), events.deleted('sub_old'), events.created('sub_new'), events.completed('sub_new'), events.updated('sub_new')];
  let runs = 0;
  for (const sequence of orders(all)) {
    const c = await chain();
    // What the row said before: the old subscription, payment due.
    c.store.rows.set(P, { property_id: P, stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_old', plan: 'cloud', status: 'past_due', current_period_end: null, updated_at: 'before' });
    c.api.subs.set('sub_old', subscription('sub_old', 'canceled', { created: NOW - 60 * DAY, end: NOW - DAY }));
    c.api.subs.set('sub_new', subscription('sub_new', 'active', { created: NOW, price: 'price_year', end: NOW + 365 * DAY }));
    for (const [type, object] of [...sequence, sequence[0]]) assert.equal((await c.send(type, object)).status, 200);
    assert.deepEqual(pick(c.row()), { sub: 'sub_new', status: 'active', plan: 'cloud' }, sequence.map((e) => `${e[0]}:${e[1].subscription ?? e[1].id}`).join(' → '));
    runs++;
  }
  assert.equal(runs, 120);
});

test('two paid subscriptions for one guesthouse: the newer one stands in either order, and it is logged', async () => {
  for (const sequence of orders([events.created('sub_a'), events.created('sub_b')])) {
    const c = await chain();
    const logged = [];
    c.deps.log = (what) => logged.push(what);
    c.api.subs.set('sub_a', subscription('sub_a', 'active', { created: NOW - 10 }));
    c.api.subs.set('sub_b', subscription('sub_b', 'active', { created: NOW, customer: 'cus_2' }));
    for (const [type, object] of [...sequence, ...sequence]) await c.send(type, object);
    assert.deepEqual(pick(c.row()), { sub: 'sub_b', status: 'active', plan: 'cloud' });
    assert.equal(c.row().stripe_customer_id, 'cus_2');
    assert.ok(logged.includes('two_live_subscriptions'), logged.join(','));
  }
});

test('a payment that can still be fixed outranks one that ended, but not one that is paid', async () => {
  const c = await chain();
  c.api.subs.set('sub_old', subscription('sub_old', 'canceled', { created: NOW - 60 * DAY }));
  c.api.subs.set('sub_due', subscription('sub_due', 'unpaid', { created: NOW - 30 * DAY }));
  await c.send(...events.updated('sub_due'));
  await c.send(...events.deleted('sub_old'));
  assert.deepEqual(pick(c.row()), { sub: 'sub_due', status: 'unpaid', plan: 'cloud' });
  c.api.subs.set('sub_new', subscription('sub_new', 'active', { created: NOW - 40 * DAY }));
  await c.send(...events.created('sub_new'));
  await c.send(...events.updated('sub_due'));
  assert.deepEqual(pick(c.row()), { sub: 'sub_new', status: 'active', plan: 'cloud' });
});

test('a delivery for the old subscription that lands while the new one is being written does not win', async () => {
  const c = await chain();
  c.store.rows.set(P, { property_id: P, stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_old', plan: 'cloud', status: 'active', current_period_end: null, updated_at: 'before' });
  c.api.subs.set('sub_old', subscription('sub_old', 'canceled', { created: NOW - 60 * DAY }));
  c.api.subs.set('sub_new', subscription('sub_new', 'active', { created: NOW }));
  // Between reading the row and writing it, the handler for "deleted: sub_old" is overtaken by the one for sub_new.
  c.store.beforeWrite = async () => assert.equal((await c.send(...events.created('sub_new'))).status, 200);
  assert.equal((await c.send(...events.deleted('sub_old'))).status, 200);
  assert.deepEqual(pick(c.row()), { sub: 'sub_new', status: 'active', plan: 'cloud' });
});

test('a handler that read Stripe before a later change cannot write the older state over the newer one', async () => {
  const c = await chain();
  c.api.subs.set('sub_1', subscription('sub_1', 'active'));
  await c.send(...events.created('sub_1'));
  c.store.beforeWrite = async () => {
    c.api.subs.set('sub_1', subscription('sub_1', 'canceled'));
    await c.send(...events.deleted('sub_1'));
  };
  c.api.subs.set('sub_1', subscription('sub_1', 'active', { end: NOW + 60 * DAY })); // a renewal, read by the first handler
  await c.send(...events.updated('sub_1'));
  assert.deepEqual(pick(c.row()), { sub: 'sub_1', status: 'canceled', plan: 'cloud' });
});

test('Checkout: never a second one while a subscription can still be paid or fixed', async () => {
  for (const status of ['active', 'trialing', 'past_due', 'unpaid', 'incomplete', 'paused']) {
    const c = await chain();
    const row = { property_id: P, stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_x', plan: 'cloud', status, current_period_end: null };
    assert.equal(await c.billing.checkoutBlocker(c.deps, { propertyId: P, row, email: 'owner@example.test' }), 'already_subscribed', status);
  }
  for (const status of ['canceled', 'incomplete_expired', null]) {
    const c = await chain();
    const row = status && { property_id: P, stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_x', plan: 'cloud', status, current_period_end: null };
    c.api.subs.set('sub_x', subscription('sub_x', status ?? 'canceled'));
    assert.equal(await c.billing.checkoutBlocker(c.deps, { propertyId: P, row, email: 'owner@example.test' }), null, String(status));
  }
});

test('Checkout: a paid subscription Stripe knows and the row does not yet (late or lost webhook) stops a second payment and fills the row', async () => {
  // By the owner's e-mail address: the first payment, before its webhook arrived.
  const c = await chain();
  c.api.customers.push({ id: 'cus_9', object: 'customer', email: 'owner@example.test' });
  c.api.subs.set('sub_9', subscription('sub_9', 'active', { customer: 'cus_9' }));
  c.api.subs.set('sub_other', subscription('sub_other', 'active', { customer: 'cus_9', property: P2 }));
  assert.equal(await c.billing.checkoutBlocker(c.deps, { propertyId: P, row: null, email: 'owner@example.test' }), 'already_subscribed');
  assert.deepEqual(pick(c.row()), { sub: 'sub_9', status: 'active', plan: 'cloud' });
  // The other guesthouse of the same owner is a separate Cloud: its payment does not block this one.
  const d = await chain();
  d.api.customers.push({ id: 'cus_9', object: 'customer', email: 'owner@example.test' });
  d.api.subs.set('sub_other', subscription('sub_other', 'active', { customer: 'cus_9', property: P2 }));
  assert.equal(await d.billing.checkoutBlocker(d.deps, { propertyId: P, row: null, email: 'owner@example.test' }), null);
  // By the customer of an ended subscription, whose owner has since changed e-mail address.
  const e = await chain();
  e.api.subs.set('sub_old', subscription('sub_old', 'canceled', { created: NOW - 60 * DAY }));
  e.api.subs.set('sub_new', subscription('sub_new', 'active'));
  const row = { property_id: P, stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_old', plan: 'cloud', status: 'canceled', current_period_end: null, updated_at: 'before' };
  e.store.rows.set(P, row);
  assert.equal(await e.billing.checkoutBlocker(e.deps, { propertyId: P, row, email: 'new-address@example.test' }), 'already_subscribed');
  assert.deepEqual(pick(e.row()), { sub: 'sub_new', status: 'active', plan: 'cloud' });
});
