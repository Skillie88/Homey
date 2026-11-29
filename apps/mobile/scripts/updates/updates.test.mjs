// Over-the-air updates, end to end on a real `expo export --platform android`:
// key → certificate → manifest → signature → the website's answer → the phone's checks.
// Green when the phone would accept the update; red for one changed byte of the manifest or of any
// file, another key, no signature, a wrong certificate. The signature is also checked by the phone's
// own code (expo-updates' Kotlin, translated to Java, with its Java header parser) when javac exists;
// HOMESTY_REQUIRE_JAVA=1 (CI) makes that part mandatory.
//   node --test apps/mobile/scripts/updates/updates.test.mjs
// HOMESTY_EXPORT_DIR=<dir> reuses an export instead of making one (about half a minute).
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import forge from 'node-forge';

import { otaManifestResponse } from '../../../../packages/core/src/update.ts';
import { clientCheck, javaAvailable } from './java.mjs';
import { buildUpdate, certificateFromKey, certificateMatchesKey, checkCertificate, parseMultipart, signManifest, verifyUpdate } from './lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const mobile = join(here, '..', '..');
const java = javaAvailable();
if (process.env.HOMESTY_REQUIRE_JAVA === '1') assert.ok(java, 'javac is required for the check with the phone’s own code');

const newKey = (bits = 2048) => generateKeyPairSync('rsa', { modulusLength: bits }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const RUNTIME = 'f'.repeat(40);
const BASE = 'https://github.com/Owner/Repo/releases/download/v9.9.9';

let dist;
let expoClient;
const key = newKey();
const certificate = certificateFromKey(key);
let update;
let signature;
let files;

/** What the phone does with the website's answer: read the multipart part, check it, fetch every file. */
async function phoneAccepts({ manifestText, signatureHeader, certificatePem = certificate, fileDir }) {
  const { body, contentType } = otaManifestResponse(manifestText, signatureHeader, 'homesty-test');
  const part = parseMultipart(body, contentType).manifest;
  assert.ok(part, 'the answer has a manifest part');
  const problems = await verifyUpdate({
    manifestText: part.body,
    signatureHeader: part.headers['expo-signature'],
    certificatePem,
    runtimeVersion: RUNTIME,
    readAsset: async (url) => readFileSync(join(fileDir ?? files, basename(new URL(url).pathname))),
  });
  const phone = java ? clientCheck({ manifestText: part.body, signatureHeader: part.headers['expo-signature'] ?? '', certificatePem }) : null;
  return { problems, phone };
}

before(() => {
  dist = process.env.HOMESTY_EXPORT_DIR;
  if (!dist) {
    dist = mkdtempSync(join(tmpdir(), 'homesty-export-'));
    execFileSync('npx', ['expo', 'export', '--platform', 'android', '--output-dir', dist], { cwd: mobile, stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, CI: '1', NODE_ENV: 'production' } });
  }
  expoClient = JSON.parse(execFileSync('npx', ['expo', 'config', '--type', 'public', '--json'], { cwd: mobile, encoding: 'utf8' }));
  update = buildUpdate({ distDir: dist, expoClient, runtimeVersion: RUNTIME, createdAt: '2026-11-29T10:00:00.000Z', assetBaseUrl: BASE, homesty: { version: '9.9.9', versionCode: 99, mandatory: false, notes: { en: 'New', si: 'අලුත්', ta: 'புதியது' } } });
  signature = signManifest(update.manifest, key);
  files = mkdtempSync(join(tmpdir(), 'homesty-files-'));
  for (const f of update.files) copyFileSync(f.source, join(files, f.name));
});

describe('certificate made from the release key', () => {
  it('is the same every time for the same key, holds that key and is what the phone requires', () => {
    assert.equal(certificateFromKey(key), certificate);
    assert.ok(certificateMatchesKey(certificate, key));
    assert.deepEqual(checkCertificate(certificate), []);
    assert.notEqual(certificateFromKey(newKey()), certificate);
  });

  it('can be made from the key inside an Android keystore (PKCS#12, RSA 4096, alias homey)', { skip: spawnSync('keytool', ['-help']).error ? 'no keytool' : false }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'homesty-keystore-'));
    const ks = join(dir, 'release.keystore');
    execFileSync('keytool', ['-genkeypair', '-keystore', ks, '-storetype', 'PKCS12', '-alias', 'homey', '-keyalg', 'RSA', '-keysize', '4096', '-validity', '10000', '-storepass', 'test-only-password-123', '-dname', 'CN=Homesty, O=Test, C=NL'], { stdio: 'ignore' });
    const out = join(dir, 'key.pem');
    execFileSync(join(here, 'key-from-keystore.sh'), [ks, 'homey', out], { env: { ...process.env, KEYSTORE_PASSWORD: 'test-only-password-123' }, stdio: 'ignore' });
    const pem = readFileSync(out, 'utf8');
    const cert = certificateFromKey(pem);
    assert.deepEqual(checkCertificate(cert), []);
    assert.equal(forge.pki.certificateFromPem(cert).publicKey.n.bitLength(), 4096);
    const r = spawnSync(join(here, 'key-from-keystore.sh'), [ks, 'homey', join(dir, 'no.pem')], { env: { ...process.env, KEYSTORE_PASSWORD: 'wrong' } });
    assert.notEqual(r.status, 0);
    assert.equal(existsSync(join(dir, 'no.pem')), false);
  });
});

describe('update from a real expo export', () => {
  it('describes the export: Hermes bundle as launch asset, every file with key, extension and SHA-256', () => {
    const m = JSON.parse(update.manifest);
    const meta = JSON.parse(readFileSync(join(dist, 'metadata.json'), 'utf8')).fileMetadata.android;
    assert.equal(m.runtimeVersion, RUNTIME);
    assert.equal(m.launchAsset.fileExtension, '.bundle');
    assert.ok(meta.bundle.endsWith('.hbc'));
    assert.equal(m.assets.length, meta.assets.length);
    assert.ok([m.launchAsset, ...m.assets].every((a) => /^[0-9a-f]{32}$/.test(a.key) && a.url === `${BASE}/ota-${a.key}${a.fileExtension}` && /^[A-Za-z0-9_-]{43}$/.test(a.hash)));
    assert.equal(m.extra.expoClient.extra.store, 'site');
    assert.equal(m.extra.homesty.notes.si, 'අලුත්');
    assert.ok(!/[^\x00-\x7f]/.test(update.manifest), 'the signed text is plain ASCII');
  });

  it('is the same update when exported again (id follows from the content)', () => {
    const again = buildUpdate({ distDir: dist, expoClient, runtimeVersion: RUNTIME, createdAt: '2026-11-29T10:00:00.000Z', assetBaseUrl: BASE, homesty: JSON.parse(update.manifest).extra.homesty });
    assert.equal(again.manifest, update.manifest);
    assert.match(update.id, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('refuses to make an update from the Google Play configuration', () => {
    const play = { ...expoClient, extra: { ...expoClient.extra, store: 'play' } };
    assert.throws(() => buildUpdate({ distDir: dist, expoClient: play, runtimeVersion: RUNTIME, assetBaseUrl: BASE }), /Google Play/);
  });
});

describe('what the phone accepts', () => {
  it('accepts the signed update as the website serves it: signature, certificate and every file', async () => {
    const { problems, phone } = await phoneAccepts({ manifestText: update.manifest, signatureHeader: signature });
    assert.deepEqual(problems, []);
    if (phone) assert.equal(phone.output, 'VALID');
  });

  it('refuses one changed byte of the manifest', async () => {
    const tampered = update.manifest.replace('"createdAt":"2026-11-29T10:00:00.000Z"', '"createdAt":"2026-11-29T10:00:00.001Z"');
    assert.notEqual(tampered, update.manifest);
    const { problems, phone } = await phoneAccepts({ manifestText: tampered, signatureHeader: signature });
    assert.ok(problems.includes('signature does not match the manifest'), problems.join('; '));
    if (phone) assert.match(phone.output, /^INVALID: Incorrect signature/);
  });

  it('refuses one changed byte of any file (bundle, font, image)', async () => {
    const m = JSON.parse(update.manifest);
    const picks = [m.launchAsset, m.assets.find((a) => a.fileExtension === '.ttf'), m.assets.find((a) => a.fileExtension === '.png')].filter(Boolean);
    assert.ok(picks.length >= 2);
    for (const a of picks) {
      const dir = mkdtempSync(join(tmpdir(), 'homesty-tampered-'));
      for (const f of update.files) copyFileSync(f.source, join(dir, f.name));
      const name = `ota-${a.key}${a.fileExtension}`;
      const bytes = readFileSync(join(dir, name));
      bytes[Math.floor(bytes.length / 2)] ^= 1;
      writeFileSync(join(dir, name), bytes);
      const { problems } = await phoneAccepts({ manifestText: update.manifest, signatureHeader: signature, fileDir: dir });
      assert.equal(problems.length, 1, problems.join('; '));
      assert.match(problems[0], /SHA-256 differs from the manifest/);
    }
  });

  it('refuses an update signed with another key, or not signed, or for another key id', async () => {
    const other = await phoneAccepts({ manifestText: update.manifest, signatureHeader: signManifest(update.manifest, newKey()) });
    assert.ok(other.problems.includes('signature does not match the manifest'));
    if (other.phone) assert.match(other.phone.output, /^INVALID/);

    const unsigned = await verifyUpdate({ manifestText: update.manifest, signatureHeader: null, certificatePem: certificate });
    assert.ok(unsigned.includes('no expo-signature header'));

    const keyid = signature.replace('keyid="main"', 'keyid="root"');
    const wrongId = await phoneAccepts({ manifestText: update.manifest, signatureHeader: keyid });
    assert.ok(wrongId.problems.some((p) => /keyid/.test(p)));
    if (wrongId.phone) assert.match(wrongId.phone.output, /keyid=root from signature not found/);
  });

  it('refuses a certificate without "code signing" or outside its dates', async () => {
    const forgeKey = forge.pki.privateKeyFromPem(createPrivateKey(key).export({ type: 'pkcs1', format: 'pem' }).toString());
    const make = (exts, from, to) => {
      const c = forge.pki.createCertificate();
      c.publicKey = forge.pki.setRsaPublicKey(forgeKey.n, forgeKey.e);
      c.serialNumber = '01';
      c.validity.notBefore = from;
      c.validity.notAfter = to;
      c.setSubject([{ name: 'commonName', value: 'x' }]);
      c.setIssuer([{ name: 'commonName', value: 'x' }]);
      c.setExtensions(exts);
      c.sign(forgeKey, forge.md.sha256.create());
      return forge.pki.certificateToPem(c);
    };
    const noEku = make([{ name: 'keyUsage', critical: true, digitalSignature: true }], new Date('2000-01-01'), new Date('2049-01-01'));
    const expired = make([{ name: 'keyUsage', critical: true, digitalSignature: true }, { name: 'extKeyUsage', critical: true, codeSigning: true }], new Date('2000-01-01'), new Date('2001-01-01'));
    for (const [pem, why] of [[noEku, /code signing/], [expired, /not valid now/]]) {
      const { problems, phone } = await phoneAccepts({ manifestText: update.manifest, signatureHeader: signature, certificatePem: pem });
      assert.ok(problems.some((p) => why.test(p)), problems.join('; '));
      if (phone) assert.match(phone.output, /^INVALID/);
    }
  });

  it('refuses a manifest for other native code', async () => {
    const problems = await verifyUpdate({ manifestText: update.manifest, signatureHeader: signature, certificatePem: certificate, runtimeVersion: 'e'.repeat(40) });
    assert.ok(problems.some((p) => /runtimeVersion/.test(p)));
  });
});
