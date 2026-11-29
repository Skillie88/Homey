// Writes a freshly built release into releases.json, which drives the download button, the
// checksum list, the in-app update check and the over-the-air update (apps/web/src/app/api/updates).
//   node apps/web/scripts/publish-release.mjs --dir release-files --tag v0.1.0 --repo Owner/Repo [--cert "AA:BB:…"] [--dry] [--out file] [--rehearsal]
// --rehearsal (the release workflow run by hand, throw-away key): this release's update is the only
// one kept and the key is not compared with the published one; never for a real release.
// When --dir holds update.json (apps/mobile/scripts/updates/cli.mjs export), the release gets its
// runtime version and signed update; the signature is checked again here before anything is written.
// The tag must equal the version in apps/mobile/app.config.ts, and its versionCode must be higher
// than every release already published (Android refuses an update that is not newer).
import { X509Certificate, createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { verifyUpdate } from '../../mobile/scripts/updates/lib.mjs';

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

// The over-the-air update of this release (made and signed by the release workflow).
const updatePath = join(args.dir, 'update.json');
let ota = null;
if (existsSync(updatePath)) {
  const u = JSON.parse(readFileSync(updatePath, 'utf8'));
  const parsed = JSON.parse(u.manifest);
  if (parsed.id !== u.id || parsed.runtimeVersion !== u.runtimeVersion || parsed.createdAt !== u.createdAt) fail('update.json does not describe its own manifest');
  if (parsed.extra?.homesty?.versionCode !== versionCode) fail(`the update is for versionCode ${parsed.extra?.homesty?.versionCode}, not ${versionCode}`);
  const filesUrl = `https://github.com/${args.repo}/releases/download/${args.tag}/`;
  for (const a of [parsed.launchAsset, ...parsed.assets]) if (!a.url.startsWith(filesUrl)) fail(`update file ${a.url} is not in this release`);
  // A phone carries the certificate of the APK it was installed from: a different one would make
  // every phone refuse every update from now on.
  const keyOf = (pem) => new X509Certificate(pem).publicKey.export({ type: 'spki', format: 'der' }).toString('hex');
  if (!args.rehearsal && manifest.updateCertificate && keyOf(manifest.updateCertificate) !== keyOf(u.certificate)) fail('the update is signed with a different key than the published ones: phones would refuse it. Put the original keystore back.');
  const problems = await verifyUpdate({ manifestText: u.manifest, signatureHeader: u.signature, certificatePem: u.certificate, runtimeVersion: u.runtimeVersion });
  if (problems.length) fail(`phones would refuse the update: ${problems.join('; ')}`);
  ota = u;
}

manifest.releases = [
  {
    versionCode,
    version,
    date: new Date().toISOString().slice(0, 10),
    mandatory: notes.mandatory === true,
    minSupportedVersionCode: Number.isInteger(notes.minSupportedVersionCode) ? notes.minSupportedVersionCode : 1,
    notes: { en: notes.en, si: notes.si, ta: notes.ta },
    apks,
    ...(ota ? { runtimeVersion: ota.runtimeVersion, update: { id: ota.id, createdAt: ota.createdAt, manifest: ota.manifest, signature: ota.signature } } : {}),
  },
  // Only the newest update of a runtime is ever served: older ones of the same runtime are dropped.
  ...kept.map((r) => {
    if (!ota || !r.update || (r.runtimeVersion !== ota.runtimeVersion && !args.rehearsal)) return r;
    const { update: _superseded, ...rest } = r;
    return rest;
  }),
];
if (ota) manifest.updateCertificate = ota.certificate;
if (typeof args.cert === 'string' && args.cert.trim()) {
  const cert = args.cert.replace(/^.*SHA-?256:?/i, '').replace(/[^0-9a-fA-F]/g, '').toLowerCase();
  if (cert.length !== 64) fail('--cert is not a SHA-256 fingerprint');
  if (manifest.signingCertSha256 && manifest.signingCertSha256 !== cert) fail('this build is signed with a different key than the releases before it: phones would refuse the update');
  manifest.signingCertSha256 = cert;
}

const text = `${JSON.stringify(manifest, null, 2)}\n`;
// --dry prints; --out writes elsewhere (the rehearsal serves it from a local build of the site).
if (args.dry) console.log(text.length > 20000 ? `${text.slice(0, 20000)}\n… (${text.length} characters)` : text);
if (typeof args.out === 'string') writeFileSync(args.out, text);
else if (!args.dry) writeFileSync(manifestPath, text);
console.log(`publish-release: ${version} (${versionCode}), ${apks.map((a) => `${a.abi} ${(a.size / 1048576).toFixed(1)} MB`).join(', ')}${ota ? `, over the air: update ${ota.id} for runtime ${ota.runtimeVersion}` : ', no over-the-air update'}${args.dry && typeof args.out !== 'string' ? ' [dry run, nothing written]' : ''}`);
