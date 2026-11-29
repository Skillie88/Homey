#!/usr/bin/env node
// Over-the-air updates: the steps the release workflow, CI and the live check run.
//
//   certificate --key key.pem --out cert.pem
//       The code-signing certificate for the key (always the same bytes for the same key).
//   export --dist dir --config expo-config.json --runtime R --key key.pem --cert cert.pem
//          --repo Owner/Repo --tag vX.Y.Z --out-dir release-files [--created-at ISO]
//       Builds the update for an `expo export --platform android` folder, signs it, checks it as the
//       phone would, copies its files into --out-dir as ota-<md5><ext> (they go up as GitHub release
//       assets) and writes --out-dir/update.json (read by apps/web/scripts/publish-release.mjs).
//   check-site --site https://… --releases apps/web/releases.json [--files-dir release-files]
//       Asks the manifest endpoint what a phone asks and checks every answer: the newest update per
//       runtime is served signed, matches releases.json and every file has its SHA-256 (from GitHub,
//       or from --files-dir before anything is published); same update, other runtime and bad
//       requests get no update.
// See docs/06-distribution.md, "Updates over the air".
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { javaAvailable, clientCheck } from './java.mjs';
import { KEY_ID, buildUpdate, certificateFromKey, certificateMatchesKey, certificateSha256, checkCertificate, parseMultipart, signManifest, verifyUpdate } from './lib.mjs';

const mobile = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const [command, ...rest] = process.argv.slice(2);
const args = {};
for (let i = 0; i < rest.length; i++) {
  if (!rest[i].startsWith('--')) continue;
  const value = rest[i + 1];
  args[rest[i].slice(2)] = value === undefined || value.startsWith('--') ? true : value;
}
const fail = (message) => {
  console.error(`::error::updates: ${message}`);
  process.exit(1);
};
const need = (...names) => {
  for (const n of names) if (typeof args[n] !== 'string') fail(`--${n} is required for ${command}`);
};

/** Signature, certificate and (when given) file hashes as the phone checks them; Java too when present. */
async function check({ manifestText, signatureHeader, certificatePem, runtimeVersion, readAsset, requireJava }) {
  const problems = await verifyUpdate({ manifestText, signatureHeader, certificatePem, runtimeVersion, readAsset });
  if (javaAvailable()) {
    const r = clientCheck({ manifestText, signatureHeader, certificatePem, keyId: KEY_ID });
    if (!r.valid) problems.push(`the phone's own check (Java) says: ${r.output}`);
    else console.log("updates: the phone's own signature check (expo-updates Kotlin translated to Java, with its header parser) accepts it");
  } else if (requireJava) problems.push('javac is not available for the check with the phone’s own code');
  return problems;
}

async function main() {
  if (command === 'certificate') {
    need('key', 'out');
    const key = readFileSync(args.key, 'utf8');
    const pem = certificateFromKey(key);
    const problems = checkCertificate(pem);
    if (problems.length || !certificateMatchesKey(pem, key)) fail(`the certificate would be refused: ${problems.join('; ')}`);
    writeFileSync(args.out, pem);
    console.log(`updates: certificate written to ${args.out} (SHA-256 ${certificateSha256(pem)})`);
    return;
  }

  if (command === 'export') {
    need('dist', 'config', 'runtime', 'key', 'cert', 'repo', 'tag', 'out-dir');
    const key = readFileSync(args.key, 'utf8');
    const certificatePem = readFileSync(args.cert, 'utf8');
    if (!certificateMatchesKey(certificatePem, key)) fail('the certificate in the app is not made from this key: phones would refuse every update');
    const expoClient = JSON.parse(readFileSync(args.config, 'utf8'));
    const notes = JSON.parse(readFileSync(join(mobile, 'release-notes.json'), 'utf8'));
    const version = String(expoClient.version ?? '');
    const versionCode = Number(expoClient.extra?.versionCode ?? 0);
    if (args.tag !== `v${version}`) fail(`tag ${args.tag} does not match the app version ${version}`);
    if (!/^[0-9a-f]{40}$/.test(args.runtime)) fail(`runtime version ${args.runtime} is not a fingerprint (40 hex digits)`);
    const update = buildUpdate({
      distDir: args.dist,
      expoClient,
      runtimeVersion: args.runtime,
      createdAt: typeof args['created-at'] === 'string' ? args['created-at'] : undefined,
      assetBaseUrl: `https://github.com/${args.repo}/releases/download/${args.tag}`,
      homesty: { version, versionCode, mandatory: notes.mandatory === true, notes: { en: notes.en, si: notes.si, ta: notes.ta } },
    });
    const signature = signManifest(update.manifest, key);
    const byName = new Map(update.files.map((f) => [f.name, f.source]));
    const problems = await check({
      manifestText: update.manifest,
      signatureHeader: signature,
      certificatePem,
      runtimeVersion: args.runtime,
      readAsset: async (url) => readFileSync(byName.get(basename(url)) ?? fail(`no file for ${url}`)),
      requireJava: true,
    });
    if (problems.length) fail(`the phone would refuse this update:\n  ${problems.join('\n  ')}`);
    for (const f of update.files) copyFileSync(f.source, join(args['out-dir'], f.name));
    const record = { runtimeVersion: update.runtimeVersion, id: update.id, createdAt: update.createdAt, manifest: update.manifest, signature, certificate: certificatePem };
    writeFileSync(join(args['out-dir'], 'update.json'), `${JSON.stringify(record, null, 2)}\n`);
    const size = update.files.reduce((s, f) => s + f.size, 0);
    console.log(`updates: ${version} (${versionCode}) for runtime ${update.runtimeVersion}, update ${update.id}, created ${update.createdAt}`);
    console.log(`updates: ${update.files.length} files, ${(size / 1048576).toFixed(1)} MB in all; signed and checked as the phone checks it`);
    return;
  }

  if (command === 'check-site') {
    need('site', 'releases');
    const site = args.site.replace(/\/$/, '');
    const releases = JSON.parse(readFileSync(args.releases, 'utf8'));
    const certificatePem = releases.updateCertificate ?? null;
    const endpoint = `${site}/api/updates/manifest`;
    const ask = (headers) => fetch(endpoint, { headers: { accept: 'multipart/mixed,application/expo+json,application/json', ...headers }, redirect: 'manual' });
    const phone = (runtime, current) => ({ 'expo-protocol-version': '1', 'expo-platform': 'android', 'expo-runtime-version': runtime, 'expo-expect-signature': `sig, keyid="${KEY_ID}", alg="rsa-v1_5-sha256"`, ...(current ? { 'expo-current-update-id': current } : {}) });
    let failures = 0;
    const report = (ok, line) => {
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`);
      if (!ok) failures++;
    };
    const readAsset = async (url) => {
      if (typeof args['files-dir'] === 'string') {
        const local = join(args['files-dir'], basename(new URL(url).pathname));
        if (existsSync(local)) return readFileSync(local);
      }
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    };

    // The newest update for every runtime in releases.json (what a phone on that runtime must get).
    const newest = new Map();
    for (const r of [...(releases.releases ?? [])].filter((r) => !r.placeholder && r.update).sort((a, b) => b.versionCode - a.versionCode)) {
      if (r.runtimeVersion && !newest.has(r.runtimeVersion)) newest.set(r.runtimeVersion, r);
    }
    if (newest.size && !certificatePem) report(false, 'releases.json has updates but no updateCertificate');
    if (!newest.size) console.log('updates: no over-the-air update published yet; checking the "no update" answers only');
    for (const [runtime, r] of newest) {
      const res = await ask(phone(runtime, '00000000-0000-4000-8000-000000000000'));
      const body = await res.text();
      const type = res.headers.get('content-type') ?? '';
      const head = `${r.version} runtime ${runtime.slice(0, 12)}…:`;
      if (res.status !== 200 || !type.startsWith('multipart/mixed')) {
        report(false, `${head} expected 200 multipart/mixed, got ${res.status} ${type}`);
        continue;
      }
      report(res.headers.get('expo-protocol-version') === '1' && res.headers.get('expo-sfv-version') === '0', `${head} expo-protocol-version ${res.headers.get('expo-protocol-version')}, expo-sfv-version ${res.headers.get('expo-sfv-version')}`);
      report(/no-store|private|max-age=0/.test(res.headers.get('cache-control') ?? ''), `${head} cache-control ${res.headers.get('cache-control')}`);
      const part = parseMultipart(body, type).manifest;
      if (!part) {
        report(false, `${head} no manifest part`);
        continue;
      }
      report(part.body === r.update.manifest, `${head} the manifest served is the one in releases.json`);
      report(part.headers['expo-signature'] === r.update.signature, `${head} the signature served is the one in releases.json`);
      const problems = certificatePem ? await check({ manifestText: part.body, signatureHeader: part.headers['expo-signature'], certificatePem, runtimeVersion: runtime, readAsset }) : ['no certificate'];
      report(problems.length === 0, `${head} signed, and every file has its SHA-256${problems.length ? `:\n       ${problems.join('\n       ')}` : ''}`);
      const same = await ask(phone(runtime, r.update.id));
      report(same.status === 204, `${head} a phone that already has update ${r.update.id.slice(0, 8)}… gets ${same.status} (expected 204, no update)`);
    }
    const other = await ask(phone('0000000000000000000000000000000000000000'));
    report(other.status === 204 && other.headers.get('expo-protocol-version') === '1', `a runtime without updates gets ${other.status} (expected 204 with expo-protocol-version 1)`);
    for (const [label, headers, want] of [
      ['no runtime version', { 'expo-protocol-version': '1', 'expo-platform': 'android' }, 400],
      ['platform ios', { 'expo-protocol-version': '1', 'expo-platform': 'ios', 'expo-runtime-version': 'x' }, 400],
      ['no platform', { 'expo-protocol-version': '1', 'expo-runtime-version': 'x' }, 400],
      ['protocol version 0', { 'expo-protocol-version': '0', 'expo-platform': 'android', 'expo-runtime-version': 'x' }, 400],
    ]) {
      const res = await ask(headers);
      report(res.status === want, `${label}: ${res.status} (expected ${want})`);
    }
    if (failures) fail(`${failures} check(s) of ${endpoint} failed`);
    console.log(`updates: ${endpoint} answers as a phone needs`);
    return;
  }

  fail(`unknown command ${command ?? ''}: use certificate, export or check-site`);
}

main().catch((e) => fail(e.stack ?? String(e)));
