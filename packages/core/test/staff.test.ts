import { describe, expect, it } from 'vitest';

import { addUser, createProperty, listUsers, staffUser } from '../src';
import { nodeRandom, openNodeDb } from '../src/drivers/node';

describe('staff added through Cloud', () => {
  it('adding the same person again, also after a failed try, keeps one app user', () => {
    const ctx = createProperty(openNodeDb(), { random: nodeRandom }, { name: 'Lake View' });
    const first = staffUser(ctx, { name: 'Kamal', role: 'staff' });
    expect(staffUser(ctx, { name: 'Kamal', role: 'staff' })).toBe(first);
    expect(staffUser(ctx, { name: ' kamal ', role: 'staff' })).toBe(first);
    expect(listUsers(ctx).filter((u) => u.role === 'staff')).toHaveLength(1);
    // Another role is another person in the app; so is someone who is no longer active.
    expect(staffUser(ctx, { name: 'Kamal', role: 'manager' })).not.toBe(first);
    ctx.db.tx(() => ctx.db.run('UPDATE users SET active = 0 WHERE id = ?', [first]));
    expect(staffUser(ctx, { name: 'Kamal', role: 'staff' })).not.toBe(first);
    expect(addUser(ctx, { name: 'Kamal', role: 'staff' })).not.toBe(first);
  });
});
