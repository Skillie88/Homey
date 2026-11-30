// Which deliveries Stripe should try again. One that can never match (Stripe does not know the
// subscription, or it belongs to no guesthouse of ours) is acknowledged and logged, so Stripe does not
// retry it for days; one that failed for a passing reason (Stripe or the database not answering) is
// answered 500, so Stripe delivers it again.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { chain, events, subscription } from './fakes.mjs';

test('a subscription Stripe does not know: acknowledged, logged, nothing written', async () => {
  for (const [type, object] of [events.updated('sub_missing'), events.completed('sub_missing'), events.failed('sub_missing')]) {
    const c = await chain();
    const logged = [];
    c.deps.log = (what, detail) => logged.push([what, detail.result]);
    const answer = await c.send(type, object);
    assert.deepEqual(answer, { status: 200, body: { received: true, handled: false, result: 'unknown_subscription' } }, type);
    assert.deepEqual(logged, [['webhook_ignored', 'unknown_subscription']]);
    assert.equal(c.store.writes, 0);
  }
});

test('a subscription that names no guesthouse of ours: acknowledged, logged, nothing written', async () => {
  const c = await chain();
  const logged = [];
  c.deps.log = (what, detail) => logged.push([what, detail.result]);
  c.api.subs.set('sub_nometa', subscription('sub_nometa', 'active', { property: null }));
  assert.deepEqual(await c.send(...events.updated('sub_nometa')), { status: 200, body: { received: true, handled: false, result: 'no_property' } });
  assert.deepEqual(logged, [['webhook_ignored', 'no_property']]);
  assert.equal(c.store.writes, 0);
});

test('Stripe or the database not answering: 500, and the same delivery succeeds later', async () => {
  const c = await chain();
  c.api.subs.set('sub_1', subscription('sub_1', 'active'));
  c.api.failNext = 1;
  assert.equal((await c.send(...events.created('sub_1'))).status, 500);
  c.store.failNext = 1;
  assert.equal((await c.send(...events.created('sub_1'))).status, 500);
  assert.equal(c.row(), null);
  assert.equal((await c.send(...events.created('sub_1'))).status, 200);
  assert.equal(c.row().status, 'active');
});
