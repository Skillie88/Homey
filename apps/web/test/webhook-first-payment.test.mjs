// The first payment of a guesthouse: whatever order Stripe delivers the events in, and however often,
// the row ends as the paid subscription. Run: node --test apps/web/test/*.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { NOW, P, chain, events, orders, subscription } from './fakes.mjs';

test('first payment, every order of the three events, each delivered twice', async () => {
  const sequences = orders([events.created('sub_1'), events.completed('sub_1'), events.updated('sub_1')]);
  for (const sequence of sequences) {
    const c = await chain();
    c.api.subs.set('sub_1', subscription('sub_1', 'active'));
    for (const [type, object] of [...sequence, ...sequence]) {
      const answer = await c.send(type, object);
      assert.equal(answer.status, 200, `${type}: ${JSON.stringify(answer.body)}`);
    }
    assert.deepEqual(
      { ...c.row(), updated_at: undefined },
      { property_id: P, stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1', plan: 'cloud', status: 'active', current_period_end: new Date((NOW + 30 * 86_400) * 1000).toISOString(), cancel_at: null, updated_at: undefined },
    );
  }
});

test('a wrong signature is refused before anything is read', async () => {
  const c = await chain();
  c.api.subs.set('sub_1', subscription('sub_1', 'active'));
  const [type, object] = events.created('sub_1');
  const { payload, header } = await (await import('./fakes.mjs')).signed(c.stripe, type, object, { secret: 'whsec_other' });
  const answer = await c.billing.handleWebhook(c.deps, payload, header);
  assert.equal(answer.status, 400);
  assert.equal(c.api.calls.length, 0);
  assert.equal(c.row(), null);
});

test('a Checkout that is not a subscription, and events we do not handle, are acknowledged and change nothing', async () => {
  const c = await chain();
  assert.deepEqual((await c.send('checkout.session.completed', { id: 'cs_2', object: 'checkout.session', mode: 'payment' })).body, { received: true, handled: false });
  assert.deepEqual((await c.send('charge.refunded', { id: 'ch_1', object: 'charge' })).body, { received: true, handled: false });
  assert.equal(c.row(), null);
});
