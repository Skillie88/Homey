import { type Ctx, type Db, DomainError, acknowledgeNotice, enableSync, ensureDeviceId, getProperty, joinProperty, openSession, pullNew } from '@homey/core';

import { CloudError, SubscriptionLapsedError, claimProperty, createSupabaseTransport, registerDevice } from '@/lib/cloud';
import { type Membership, cloudConfig, cloudDeletedAt, currentSession, fetchMemberships, linkAccount, linkedAccount, markCloudDeleted } from '@/lib/cloudSession';

type Host = Parameters<typeof openSession>[1];

/**
 * A second phone, a staff phone, or the browser after signing in: register this device with the
 * guesthouse and download its data. Afterwards the database holds the same guesthouse as the
 * owner's phone and keeps in step with it.
 */
export async function joinMembership(db: Db, host: Host, m: Membership, deviceName: string): Promise<Ctx> {
  const session = await currentSession();
  const cfg = cloudConfig();
  const deviceId = ensureDeviceId(db, host.random);
  const device = await registerDevice(cfg, { propertyId: m.property_id, deviceId, deviceName });
  const transport = createSupabaseTransport(cfg);
  // The guesthouse exists on another device but has never reached the Cloud (no active plan there
  // yet): joining would leave an empty shell here. Say so, and leave this device untouched.
  const first = await transport.pull(m.property_id, deviceId, 0, 1);
  if (first.rows.length === 0 && !first.more) throw new DomainError('cloud_empty');
  const ctx = joinProperty(db, host, { propertyId: m.property_id, userId: m.app_user_id ?? 'pending', series: device.series });
  enableSync(db);
  await pullNew(ctx, transport);
  if (!m.app_user_id) {
    // The owner on another device: act as the owner user that arrived with the data.
    const ownerId = db.scalar<string | null>("SELECT id FROM users WHERE role = 'owner' ORDER BY updated_at LIMIT 1", [], null);
    if (ownerId) db.tx(() => db.setMeta('user_id', ownerId));
  }
  linkAccount(db, session);
  acknowledgeNotice(db, new Date().toISOString());
  return openSession(db, host) ?? ctx;
}

/**
 * The browser, signed in on the website, with nothing stored yet: if the account already has a
 * guesthouse (set up on the phone), open that one. Null when the account has none: then the
 * visitor sets one up here.
 */
export async function joinFromAccount(db: Db, host: Host): Promise<Ctx | null> {
  const memberships = await fetchMemberships();
  const mine = memberships.find((m) => m.role === 'owner') ?? memberships[0];
  return mine ? joinMembership(db, host, mine, 'Browser') : null;
}

/**
 * Attach the guesthouse on this device to the signed-in account and, once the Cloud plan is
 * active, switch synchronisation on. Safe to call again and again:
 *  - 'needs_plan': the guesthouse now belongs to the account (it shows on the account page, where
 *    the plan is chosen), but the server takes no data yet.
 *  - 'connected':  this device is registered and its data will be uploaded with the next sync.
 *  - 'deleted':    the owner deleted its Cloud data; nothing was sent. Only `again` (the owner said
 *    so on the Cloud screen) links and uploads it again. The server holds the same rule.
 * Refused with `other_account` when the guesthouse is linked to another account than the one signed in.
 */
export async function connectProperty(ctx: Ctx, opts: { again?: boolean } = {}): Promise<'connected' | 'needs_plan' | 'deleted'> {
  if (cloudDeletedAt(ctx.db) && !opts.again) return 'deleted';
  const session = await currentSession();
  const linked = linkedAccount(ctx.db);
  if (linked && linked.id !== session.userId) throw new CloudError('other_account', `Linked to ${linked.email}`, 403);
  const cfg = cloudConfig();
  try {
    await claimProperty(cfg, ctx.propertyId, !!opts.again);
  } catch (e) {
    // Deleted from another device or on the website: remember it here too.
    if (e instanceof CloudError && e.code === 'property_deleted') {
      markCloudDeleted(ctx.db, new Date().toISOString());
      return 'deleted';
    }
    throw e;
  }
  linkAccount(ctx.db, session);
  const series = ctx.db.scalar<string>('SELECT series FROM devices WHERE id = ?', [ctx.deviceId], 'A');
  try {
    await registerDevice(cfg, { propertyId: ctx.propertyId, deviceId: ctx.deviceId, deviceName: getProperty(ctx).name, preferredSeries: series });
  } catch (e) {
    if (e instanceof SubscriptionLapsedError) return 'needs_plan';
    throw e;
  }
  enableSync(ctx.db);
  return 'connected';
}
