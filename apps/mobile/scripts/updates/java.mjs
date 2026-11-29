// Runs ClientCheck.java: the phone's signature check (expo-updates' Kotlin, translated) with the
// phone's own structured-header parser (expo-structured-headers, Java, compiled from node_modules).
// The four Android classes that parser imports are replaced by stand-ins of a few lines each.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const STUBS = {
  'android/util/Base64.java': `package android.util;
public final class Base64 {
  public static final int DEFAULT = 0;
  public static byte[] decode(String s, int flags) { return java.util.Base64.getMimeDecoder().decode(s); }
  public static String encodeToString(byte[] b, int flags) { return java.util.Base64.getEncoder().encodeToString(b); }
}`,
  'android/os/Build.java': `package android.os;
public final class Build { public static final class VERSION_CODES { public static final int N = 24; } }`,
  'androidx/annotation/RequiresApi.java': `package androidx.annotation;
public @interface RequiresApi { int api() default 1; }`,
  'androidx/core/util/Supplier.java': `package androidx.core.util;
public interface Supplier<T> { T get(); }`,
};

export const javaAvailable = () => spawnSync('javac', ['-version'], { stdio: 'ignore' }).status === 0;

let compiled = null;
function compile() {
  if (compiled) return compiled;
  const out = mkdtempSync(join(tmpdir(), 'homesty-client-check-'));
  const src = join(out, 'src');
  for (const [file, text] of Object.entries(STUBS)) {
    mkdirSync(dirname(join(src, file)), { recursive: true });
    writeFileSync(join(src, file), text);
  }
  const headers = join(dirname(require.resolve('expo-structured-headers/package.json')), 'android/src/main/java/expo/modules/structuredheaders');
  if (!existsSync(headers)) throw new Error(`expo-structured-headers sources not found at ${headers}`);
  const sources = [...Object.keys(STUBS).map((f) => join(src, f)), ...readdirSync(headers).filter((f) => f.endsWith('.java')).map((f) => join(headers, f)), join(here, 'ClientCheck.java')];
  execFileSync('javac', ['-nowarn', '-d', join(out, 'classes'), ...sources], { stdio: ['ignore', 'ignore', 'inherit'] });
  compiled = join(out, 'classes');
  return compiled;
}

/** { valid, output }: the phone's verdict on this manifest text, signature header and certificate. */
export function clientCheck({ manifestText, signatureHeader, certificatePem, keyId = 'main' }) {
  const classes = compile();
  const dir = mkdtempSync(join(tmpdir(), 'homesty-client-input-'));
  writeFileSync(join(dir, 'cert.pem'), certificatePem);
  writeFileSync(join(dir, 'manifest.txt'), manifestText);
  const r = spawnSync('java', ['-cp', classes, 'ClientCheck', join(dir, 'cert.pem'), join(dir, 'manifest.txt'), signatureHeader, keyId], { encoding: 'utf8' });
  // stderr only carries the JVM's own notices unless the check itself failed to run
  const output = (r.stdout.trim() || r.stderr.trim());
  return { valid: r.status === 0 && /^VALID$/m.test(r.stdout), output };
}
