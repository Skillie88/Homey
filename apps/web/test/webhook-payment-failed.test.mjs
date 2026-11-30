// A renewal that could not be paid. The invoice names its subscription in a different place depending
// on the API version of the webhook endpoint (the event is rendered in that version, not in the one
// the code pins), so every shape must lead to the subscription; the row then says past_due (Cloud on,
// "the payment could not be taken"), and a later payment brings it back to active.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { P, chain, subscription } from './fakes.mjs';

const shapes = {
  // 2025-03-31.basil and later: parent.subscription_details.subscription.
  'basil and later': { apiVersion: '2026-11-18.endive', invoice: { id: 'in_1', object: 'invoice', parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_1', metadata: {} } } } },
  // Endpoints created before 2025-03-31: invoice.subscription.
  'before basil': { apiVersion: '2024-06-20', invoice: { id: 'in_2', object: 'invoice', subscription: 'sub_1' } },
  // Only the lines say it (parent missing or not filled in): lines[].parent.subscription_item_details.
  'lines only': { apiVersion: '2026-11-18.endive', invoice: { id: 'in_3', object: 'invoice', parent: null, lines: { object: 'list', data: [{ id: 'il_1', object: 'line_item', parent: { type: 'subscription_item_details', subscription_item_details: { subscription: 'sub_1', subscription_item: 'si_sub_1' } } }] } } },
  // The same, before basil: lines[].subscription.
  'lines only, before basil': { apiVersion: '2024-06-20', invoice: { id: 'in_4', object: 'invoice', lines: { object: 'list', data: [{ id: 'il_2', object: 'line_item', subscription: { id: 'sub_1', object: 'subscription' } }] } } },
};

for (const [name, { apiVersion, invoice }] of Object.entries(shapes)) {
  test(`invoice.payment_failed, ${name}: the row says the payment is due, and invoice.paid brings it back`, async () => {
    const c = await chain();
    c.api.subs.set('sub_1', subscription('sub_1', 'active'));
    await c.send('customer.subscription.created', { id: 'sub_1', object: 'subscription' });
    c.api.subs.set('sub_1', subscription('sub_1', 'past_due'));
    const answer = await c.send('invoice.payment_failed', invoice, { apiVersion });
    assert.deepEqual([answer.status, answer.body.handled], [200, true]);
    assert.equal(c.row().status, 'past_due');
    c.api.subs.set('sub_1', subscription('sub_1', 'active'));
    const paid = await c.send('invoice.paid', invoice, { apiVersion });
    assert.deepEqual([paid.status, paid.body.handled], [200, true]);
    assert.equal(c.row(P).status, 'active');
  });
}

test('an invoice that belongs to no subscription is acknowledged and changes nothing', async () => {
  const c = await chain();
  const answer = await c.send('invoice.payment_failed', { id: 'in_5', object: 'invoice', parent: null, lines: { object: 'list', data: [] } });
  assert.deepEqual(answer, { status: 200, body: { received: true, handled: false } });
  assert.equal(c.api.calls.length, 0);
});
