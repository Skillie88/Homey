/** GET /api/version → which commit this deployment was built from (set by Vercel; null elsewhere). */
export function GET() {
  return Response.json({ commit: process.env.VERCEL_GIT_COMMIT_SHA ?? null }, { headers: { 'Cache-Control': 'no-store' } });
}
