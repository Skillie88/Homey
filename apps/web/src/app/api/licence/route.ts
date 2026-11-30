import { buildLicencePayload, signLicence } from '@homey/core';

import { fail, isUuid, json } from '@/lib/http';
import { bearer, cloudEnv, getSubscription, memberRole, userFromToken } from '@/lib/supabase-server';

/**
 * GET /api/licence?property=<property id>   Authorization: Bearer <Supabase access token>
 * Returns a signed token the app stores and verifies offline (packages/core/src/licence.ts).
 * A lapsed or missing subscription, or one that does not grant Cloud (the row's grants_cloud, the
 * same value the server's gates read), still gets a token: plan "free". The app then switches Cloud
 * features off and keeps every record readable and exportable.
 */
export async function GET(request: Request) {
  const env = cloudEnv();
  const signingKey = process.env.LICENCE_SIGNING_KEY;
  if (!env || !signingKey) return fail(503, 'not_configured', 'Cloud licensing is not configured on this deployment.');

  const propertyId = new URL(request.url).searchParams.get('property');
  if (!isUuid(propertyId)) return fail(400, 'invalid_property');
  const token = bearer(request);
  if (!token) return fail(401, 'not_signed_in');

  try {
    const user = await userFromToken(env, token);
    if (!user) return fail(401, 'not_signed_in');
    if (!(await memberRole(env, propertyId, user.id))) return fail(403, 'not_a_member');
    const sub = await getSubscription(env, propertyId);
    const payload = buildLicencePayload(
      { propertyId, plan: sub?.plan ?? null, status: sub?.status ?? null, grantsCloud: sub?.grants_cloud ?? null, currentPeriodEnd: sub?.current_period_end ?? null, cancelAt: sub?.cancel_at ?? null },
      new Date().toISOString(),
    );
    return json({ token: signLicence(payload, signingKey), payload });
  } catch {
    return fail(502, 'upstream_error', 'Could not read the subscription. Try again.');
  }
}
