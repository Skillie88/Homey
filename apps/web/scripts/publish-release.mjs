// Writes a freshly built release into releases.json, which drives the download button, the
// checksum list and the in-app update check.
//   node apps/web/scripts/publish-release.mjs --dir release-files --tag v0.1.0 --repo Owner/Repo [--cert "AA:BB:…"] [--dry]
// The tag must equal the version in apps/mobile/app.config.ts, and its versionCode must be higher
// than every release already published (Android refuses an update that is not newer).
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const argv = process.argv.slice(2);
const args = {};
for (let i = 0; i < argv.length; i++) {
  if (!argv[i].startsWith('--')) continue;
  const value = argv[i + 1];
  args[argv[i].slice(2)] = value === undefined || value.startsWith('--') ? true : value;
}
const fail = (message) => {
  console.error(`publish-release: ${message}`);
  process.exit(1);
};
for (const need of ['dir', 'tag', 'repo']) if (typeof args[need] !== 'string') fail(`--${need} is required`);

const appConfig = readFileSync(join(root, 'apps/mobile/app.config.ts'), 'utf8');
const version = appConfig.match(/const VERSION = '([^']+)'/)?.[1];
const versionCode = Number(appConfig.match(/const VERSION_CODE = (\d+)/)?.[1]);
if (!version || !Number.isInteger(versionCode) || versionCode < 1) fail('could not read VERSION / VERSION_CODE from apps/mobile/app.config.ts');
if (args.tag !== `v${version}`) fail(`tag ${args.tag} does not match the app version ${version}: change VERSION and VERSION_CODE in apps/mobile/app.config.ts first, then tag v${version}`);

const ABIS = ['arm64-v8a', 'armeabi-v7a', 'x86_64', 'universal'];
const apks = readdirSync(args.dir)
  .filter((f) => f.endsWith('.apk'))
  .map((file) => {
    const abi = ABIS.find((a) => file === `homesty-${version}-${a}.apk`);
    if (!abi) fail(`unexpected file name ${file}`);
    const path = join(args.dir, file);
    return { abi, url: `https://github.com/${args.repo}/releases/download/${args.tag}/${file}`, sha256: createHash('sha256').update(readFileSync(path)).digest('hex'), size: statSync(path).size };
  })
  .sort((a, b) => ABIS.indexOf(a.abi) - ABIS.indexOf(b.abi));
if (apks.length === 0) fail(`no APK files in ${args.dir}`);

const manifestPath = join(root, 'apps/web/releases.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
// Example entries go; a re-run of the same release replaces its own entry.
const kept = manifest.releases.filter((r) => !r.placeholder && r.versionCode !== versionCode);
const newest = Math.max(0, ...kept.map((r) => r.versionCode));
if (versionCode < newest) fail(`versionCode ${versionCode} is not higher than the published ${newest}: raise VERSION_CODE in apps/mobile/app.config.ts`);

const notes = JSON.parse(readFileSync(join(root, 'apps/mobile/release-notes.json'), 'utf8'));
for (const lang of ['en', 'si', 'ta']) if (typeof notes[lang] !== 'string' || !notes[lang].trim()) fail(`apps/mobile/release-notes.json has no text for ${lang}`);

manifest.releases = [
  {
    versionCode,
    version,
    date: new Date().toISOString().slice(0, 10),
    mandatory: notes.mandatory === true,
    minSupportedVersionCode: Number.isInteger(notes.minSupportedVersionCode) ? notes.minSupportedVersionCode : 1,
    notes: { en: notes.en, si: notes.si, ta: notes.ta },
    apks,
  },
  ...kept,
];
if (typeof args.cert === 'string' && args.cert.trim()) {
  const cert = args.cert.replace(/^.*SHA-?256:?/i, '').replace(/[^0-9a-fA-F]/g, '').toLowerCase();
  if (cert.length !== 64) fail('--cert is not a SHA-256 fingerprint');
  if (manifest.signingCertSha256 && manifest.signingCertSha256 !== cert) fail('this build is signed with a different key than the releases before it: phones would refuse the update');
  manifest.signingCertSha256 = cert;
}

const text = `${JSON.stringify(manifest, null, 2)}\n`;
if (args.dry) console.log(text);
else writeFileSync(manifestPath, text);
console.log(`publish-release: ${version} (${versionCode}), ${apks.map((a) => `${a.abi} ${(a.size / 1048576).toFixed(1)} MB`).join(', ')}${args.dry ? ' [dry run, nothing written]' : ''}`);
