import { packageName, published, signingCertSha256 } from '@/lib/releases';

/** GET /api/checksums → SHA-256 of every file of the newest release, in `sha256sum` format, as plain text. */
export function GET() {
  const latest = published()[0];
  const lines = latest
    ? [`# ${packageName} ${latest.version} (${latest.versionCode}), ${latest.date}`, ...latest.apks.map((a) => `${a.sha256}  ${a.url.split('/').pop()}`)]
    : ['# No release published yet.'];
  if (signingCertSha256) lines.push('', `# Signing certificate SHA-256: ${signingCertSha256}`);
  return new Response(`${lines.join('\n')}\n`, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=300' } });
}
