// Over-the-air updates of the app's JavaScript, served by our own website (no Expo account, no EAS).
// One place for what the release workflow, the website check and the tests share:
//   certificateFromKey  the code-signing certificate the app carries, made from the release key
//   buildUpdate         the update manifest for an `expo export --platform android` folder
//   signManifest        its signature, in the `expo-signature` header format
//   verifyUpdate        the checks the phone makes before it uses an update (expo-updates 58,
//                       android/.../codesigning/*.kt, loader/FileDownloader.kt, UpdatesUtils.kt)
//   parseMultipart      reads the manifest endpoint's answer (its format: packages/core/src/update.ts)
// See docs/06-distribution.md, "Updates over the air".
import { X509Certificate, createHash, createPrivateKey, createPublicKey, sign as rsaSign, verify as rsaVerify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import forge from 'node-forge';

/** What the app is told to expect (app.config.ts `codeSigningMetadata`). */
export const KEY_ID = 'main';
export const ALGORITHM = 'rsa-v1_5-sha256';
const CODE_SIGNING_EKU = '1.3.6.1.5.5.7.3.3';
/** The certificate is valid from 2000 (a phone with a wrong clock still accepts it) to the end of 2049. */
const NOT_BEFORE = new Date('2000-01-01T00:00:00Z');
const NOT_AFTER = new Date('2049-12-31T23:59:59Z');
const COMMON_NAME = 'Homesty updates';

const base64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const sha256Base64url = (buf) => base64url(createHash('sha256').update(buf).digest());
const sha256hex = (buf) => createHash('sha256').update(buf).digest('hex');

/**
 * The self-signed code-signing certificate for the release key, as PEM. Deterministic: the same key
 * always gives the same bytes (fixed serial from the public key, fixed dates, PKCS#1 v1.5 signature),
 * so every build can make it again from the key in the repository secrets and nothing new has to be
 * stored. expo-updates requires Key Usage "digital signature" and Extended Key Usage "code signing",
 * which the Android keystore certificate does not have; that is why this second certificate exists
 * for the same key.
 */
export function certificateFromKey(privateKeyPem) {
  const privateKey = forge.pki.privateKeyFromPem(normalisePrivateKeyPem(privateKeyPem));
  const publicKey = forge.pki.setRsaPublicKey(privateKey.n, privateKey.e);
  const cert = forge.pki.createCertificate();
  cert.publicKey = publicKey;
  const spki = forge.asn1.toDer(forge.pki.publicKeyToAsn1(publicKey)).getBytes();
  // 16 hex digits of the key's hash, first bit cleared: a positive serial number.
  const digest = sha256hex(Buffer.from(spki, 'binary'));
  cert.serialNumber = (parseInt(digest[0], 16) & 7).toString(16) + digest.slice(1, 16);
  cert.validity.notBefore = NOT_BEFORE;
  cert.validity.notAfter = NOT_AFTER;
  const name = [{ name: 'commonName', value: COMMON_NAME }];
  cert.setSubject(name);
  cert.setIssuer(name);
  cert.setExtensions([
    { name: 'keyUsage', critical: true, digitalSignature: true, keyCertSign: false, nonRepudiation: false, keyEncipherment: false, dataEncipherment: false },
    { name: 'extKeyUsage', critical: true, codeSigning: true },
  ]);
  cert.sign(privateKey, forge.md.sha256.create());
  return forge.pki.certificateToPem(cert).replace(/\r\n/g, '\n');
}

/** Any unencrypted RSA private key PEM (PKCS#1 or PKCS#8) as PKCS#1, which node-forge reads. */
function normalisePrivateKeyPem(pem) {
  return createPrivateKey(pem).export({ type: 'pkcs1', format: 'pem' }).toString();
}

/** True when the certificate holds the public key of this private key. */
export function certificateMatchesKey(certificatePem, privateKeyPem) {
  const fromCert = new X509Certificate(certificatePem).publicKey.export({ type: 'spki', format: 'der' });
  const fromKey = createPublicKey(createPrivateKey(privateKeyPem)).export({ type: 'spki', format: 'der' });
  return fromCert.equals(fromKey);
}

/** SHA-256 (hex) of a certificate's DER bytes, for logs and releases.json. */
export function certificateSha256(certificatePem) {
  return new X509Certificate(certificatePem).fingerprint256.replace(/:/g, '').toLowerCase();
}

const CONTENT_TYPES = { ttf: 'font/ttf', otf: 'font/otf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', json: 'application/json', wasm: 'application/wasm' };

/** Turns `{ "x": "ශ" }` into `{ "x": "\u0dc1" }`: the signed text is plain ASCII, so no proxy or charset can change its bytes. */
const asciiJson = (value) => JSON.stringify(value).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/**
 * The update manifest (Expo Updates protocol v1) for an `expo export --platform android` folder.
 * Files are named after their MD5 (the key the phone stores them under) and served from `assetBaseUrl`
 * (`<assetBaseUrl>/ota-<key><ext>`). Every file carries its SHA-256: the phone refuses a file that differs.
 * `homesty` holds what the card on Today shows (version, notes) so the phone has it offline.
 * Returns the manifest text exactly as it is signed and served, and the files to publish.
 */
export function buildUpdate({ distDir, expoClient, runtimeVersion, createdAt, assetBaseUrl, homesty }) {
  if (!runtimeVersion || typeof runtimeVersion !== 'string') throw new Error('runtimeVersion is required');
  if (!/^https:\/\/\S+[^/]$/.test(assetBaseUrl)) throw new Error(`assetBaseUrl must be an https address without a trailing slash: ${assetBaseUrl}`);
  if (expoClient?.extra?.store === 'play') throw new Error('this export was configured for the Google Play build; over-the-air updates are for the website build only');
  const metadata = JSON.parse(readFileSync(join(distDir, 'metadata.json'), 'utf8'));
  const android = metadata?.fileMetadata?.android;
  if (!android?.bundle) throw new Error(`${distDir}/metadata.json has no Android bundle: run expo export --platform android`);
  const files = [];
  const entry = (path, ext, launch) => {
    const bytes = readFileSync(join(distDir, path));
    const key = createHash('md5').update(bytes).digest('hex');
    const fileExtension = launch ? '.bundle' : `.${ext}`;
    const name = `ota-${key}${fileExtension}`;
    if (!files.some((f) => f.name === name)) files.push({ name, source: join(distDir, path), size: bytes.length });
    return {
      hash: sha256Base64url(bytes),
      key,
      fileExtension,
      contentType: launch ? 'application/javascript' : CONTENT_TYPES[ext] ?? 'application/octet-stream',
      url: `${assetBaseUrl}/${name}`,
    };
  };
  const launchAsset = entry(android.bundle, null, true);
  const assets = (android.assets ?? []).map((a) => entry(a.path, a.ext, false));
  const created = new Date(createdAt ?? Date.now());
  if (Number.isNaN(created.getTime())) throw new Error(`invalid createdAt ${createdAt}`);
  // The update id follows from the content, so exporting the same release twice gives the same update.
  const digest = sha256hex(Buffer.from(asciiJson({ runtimeVersion, launch: launchAsset.hash, assets: assets.map((a) => a.hash), expoClient, homesty })));
  const id = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-8${digest.slice(13, 16)}-${((parseInt(digest[16], 16) & 3) | 8).toString(16)}${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
  const manifest = {
    id,
    createdAt: created.toISOString(),
    runtimeVersion,
    launchAsset,
    assets,
    metadata: {},
    extra: { expoClient, homesty: homesty ?? {} },
  };
  return { id, createdAt: manifest.createdAt, runtimeVersion, manifest: asciiJson(manifest), files };
}

/** The `expo-signature` header value: an RFC 8941 dictionary with sig, keyid and alg. */
export function signManifest(manifestText, privateKeyPem) {
  const sig = rsaSign('sha256', Buffer.from(manifestText, 'utf8'), createPrivateKey(privateKeyPem)).toString('base64');
  return `sig="${sig}", keyid="${KEY_ID}", alg="${ALGORITHM}"`;
}

/**
 * Minimal RFC 8941 dictionary parser for the `expo-signature` header (string, token and boolean
 * members, parameters ignored). The phone uses expo-structured-headers' Parser; the Java check in
 * this folder runs that very parser, this one keeps the Node checks free of Java.
 */
export function parseSignatureHeader(value) {
  const out = {};
  let i = 0;
  const s = String(value);
  const ws = () => {
    while (s[i] === ' ' || s[i] === '\t') i++;
  };
  while (i < s.length) {
    ws();
    const m = /^[a-z*][a-z0-9_\-.*]*/.exec(s.slice(i));
    if (!m) throw new Error(`bad dictionary key at ${i}`);
    const key = m[0];
    i += key.length;
    let item = true;
    if (s[i] === '=') {
      i++;
      if (s[i] === '"') {
        i++;
        let str = '';
        for (;;) {
          if (i >= s.length) throw new Error('unterminated string');
          const c = s[i++];
          if (c === '\\') {
            const n = s[i++];
            if (n !== '"' && n !== '\\') throw new Error('bad escape');
            str += n;
          } else if (c === '"') break;
          else if (c < ' ' || c > '~') throw new Error('bad character in string');
          else str += c;
        }
        item = str;
      } else if (s[i] === '?') {
        item = s[i + 1] === '1';
        i += 2;
      } else {
        const t = /^[A-Za-z*][!#$%&'*+\-.^_`|~0-9A-Za-z:/]*/.exec(s.slice(i));
        if (!t) throw new Error(`unsupported item at ${i}`);
        item = { token: t[0] };
        i += t[0].length;
      }
    }
    while (s[i] === ';') {
      // parameters: skip
      i++;
      const p = /^[a-z*][a-z0-9_\-.*]*(=("([^"\\]|\\.)*"|[^;,\s]+))?/.exec(s.slice(i));
      if (!p) throw new Error('bad parameter');
      i += p[0].length;
    }
    out[key] = item;
    ws();
    if (i >= s.length) break;
    if (s[i] !== ',') throw new Error(`expected comma at ${i}`);
    i++;
    ws();
    if (i >= s.length) throw new Error('trailing comma');
  }
  return out;
}

/**
 * Checks the certificate the way the phone does (CertificateChain.kt with only the embedded
 * certificate): valid now, self-signed, Key Usage digital signature, Extended Key Usage code signing.
 */
export function checkCertificate(certificatePem, now = new Date()) {
  const x509 = new X509Certificate(certificatePem);
  const problems = [];
  if (now < new Date(x509.validFrom) || now > new Date(x509.validTo)) problems.push(`not valid now (${x509.validFrom} – ${x509.validTo})`);
  if (x509.subject !== x509.issuer || !x509.verify(x509.publicKey)) problems.push('not self-signed');
  const cert = forge.pki.certificateFromPem(certificatePem);
  if (!cert.getExtension('keyUsage')?.digitalSignature) problems.push('no Key Usage "digital signature"');
  if (!(x509.extKeyUsage ?? x509.keyUsage ?? []).includes(CODE_SIGNING_EKU)) problems.push('no Extended Key Usage "code signing"');
  if (x509.publicKey.asymmetricKeyType !== 'rsa') problems.push('not an RSA key');
  return problems;
}

/**
 * Everything the phone checks before it uses an update, plus what we require on top:
 *  - the certificate (checkCertificate),
 *  - the signature header: keyid must be ours, SHA256withRSA over the manifest bytes,
 *  - the manifest: id is a UUID, createdAt parses, the runtime version is the one asked for,
 *    file names stay inside the updates folder, and every file has a SHA-256 (the phone skips the
 *    check for a file without one, so we never publish such a file),
 *  - each file, when `readAsset(url)` gives its bytes: SHA-256 (base64url) equals the manifest's.
 * Returns a list of problems; empty means the phone would accept the update.
 */
export async function verifyUpdate({ manifestText, signatureHeader, certificatePem, runtimeVersion, readAsset, now }) {
  const problems = checkCertificate(certificatePem, now).map((p) => `certificate: ${p}`);
  if (!signatureHeader) return [...problems, 'no expo-signature header'];
  let info;
  try {
    info = parseSignatureHeader(signatureHeader);
  } catch (e) {
    return [...problems, `expo-signature is not a structured header: ${e.message}`];
  }
  if (typeof info.sig !== 'string') problems.push('expo-signature has no sig');
  if ((typeof info.keyid === 'string' ? info.keyid : 'root') !== KEY_ID) problems.push(`keyid ${info.keyid} is not ${KEY_ID}`);
  if (typeof info.sig === 'string') {
    const ok = rsaVerify('sha256', Buffer.from(manifestText, 'utf8'), new X509Certificate(certificatePem).publicKey, Buffer.from(info.sig, 'base64'));
    if (!ok) problems.push('signature does not match the manifest');
  }
  let m;
  try {
    m = JSON.parse(manifestText);
  } catch {
    return [...problems, 'manifest is not JSON'];
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(m.id ?? '')) problems.push('id is not a UUID');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(m.createdAt ?? '')) problems.push('createdAt is not yyyy-MM-ddTHH:mm:ss.SSSZ');
  if (runtimeVersion !== undefined && m.runtimeVersion !== runtimeVersion) problems.push(`runtimeVersion ${m.runtimeVersion} is not ${runtimeVersion}`);
  if (m.extra?.expoClient?.extra?.store === 'play') problems.push('built for the Google Play build');
  const files = [m.launchAsset, ...(Array.isArray(m.assets) ? m.assets : [])];
  if (!m.launchAsset) problems.push('no launchAsset');
  for (const [n, a] of files.entries()) {
    if (!a) continue;
    const label = n === 0 ? 'launchAsset' : `asset ${a.key}`;
    if (typeof a.key !== 'string' || typeof a.url !== 'string') {
      problems.push(`${label}: no key or url`);
      continue;
    }
    const filename = `${a.key}${n === 0 ? (a.fileExtension ?? '') : a.fileExtension}`;
    if (!filename || filename === '.' || filename === '..' || /[/\\\0]/.test(filename)) problems.push(`${label}: unsafe file name ${filename}`);
    if (!/^https:\/\//.test(a.url)) problems.push(`${label}: url is not https`);
    if (typeof a.hash !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(a.hash)) {
      problems.push(`${label}: no SHA-256`);
      continue;
    }
    if (readAsset) {
      let bytes;
      try {
        bytes = await readAsset(a.url);
      } catch (e) {
        problems.push(`${label}: cannot be fetched (${e.message})`);
        continue;
      }
      if (sha256Base64url(bytes) !== a.hash) problems.push(`${label}: SHA-256 differs from the manifest`);
    }
  }
  return problems;
}

/** Reads the parts of a multipart/mixed body (as the phone's OkHttp MultipartReader does). */
export function parseMultipart(body, contentType) {
  const boundary = /boundary=("?)([^";]+)\1/i.exec(contentType ?? '')?.[2];
  if (!boundary) throw new Error(`no boundary in content-type ${contentType}`);
  const parts = {};
  const chunks = String(body).split(`--${boundary}`);
  for (const chunk of chunks.slice(1)) {
    if (chunk.startsWith('--')) break;
    const text = chunk.replace(/^\r\n/, '').replace(/\r\n$/, '');
    const split = text.indexOf('\r\n\r\n');
    if (split < 0) throw new Error('part without header');
    const headers = {};
    for (const line of text.slice(0, split).split('\r\n')) {
      const c = line.indexOf(':');
      headers[line.slice(0, c).trim().toLowerCase()] = line.slice(c + 1).trim();
    }
    const name = /name="([^"]+)"/.exec(headers['content-disposition'] ?? '')?.[1];
    if (name) parts[name] = { headers, body: text.slice(split + 4) };
  }
  return parts;
}
