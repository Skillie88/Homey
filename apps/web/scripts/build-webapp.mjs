// The app built for the browser, kept in public/app and committed, so the website build itself needs
// nothing from the app's toolchain. The same build serves two uses:
//   /app?example=1   the demo (example guesthouse, nothing leaves the browser)
//   /app?account=1   the visitor's own guesthouse after signing in on the website
//
//   npm run build:app -w @homey/web        build it again (do this whenever the app or the ledger changes)
//   node scripts/build-webapp.mjs --check  fail when the committed build was made from other sources (CI runs this)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(web, '..', '..');
const mobile = join(root, 'apps', 'mobile');
const built = join(mobile, 'dist-webapp');
const target = join(web, 'public', 'app');
const stamp = join(target, 'SOURCE.txt');

/**
 * The account service the browser app talks to. All public values (every phone and browser sees them).
 * The licence key is the one the website hands out at /api/licence/public-key; the live check compares them.
 */
const CLOUD = {
  EXPO_PUBLIC_SUPABASE_URL: process.env.EXPO_PUBLIC_SUPABASE_URL ?? 'https://iegmrtehbnppelbuomsy.supabase.co',
  EXPO_PUBLIC_SUPABASE_ANON_KEY: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? 'sb_publishable_hc2SiuXUFF41SMWzu2W_mg_b5nsSj4r',
  EXPO_PUBLIC_LICENCE_PUBLIC_KEY: process.env.EXPO_PUBLIC_LICENCE_PUBLIC_KEY ?? '629c791543434e68b819613ed119434d524d818cf412454d0f5acc9e6de8f502',
};

/** Everything the build is made from: the app, the ledger, the exact versions of what they use, and the values above. */
const INPUTS = ['apps/mobile/src', 'apps/mobile/assets', 'apps/mobile/app.config.ts', 'apps/mobile/package.json', 'packages/core/src', 'packages/core/package.json', 'package-lock.json'];

function files(path) {
  if (statSync(path).isFile()) return [path];
  return readdirSync(path, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap((e) => files(join(path, e.name)));
}
function fingerprint() {
  const hash = createHash('sha256');
  for (const input of INPUTS) {
    for (const file of files(join(root, input))) {
      hash.update(relative(root, file).split('\\').join('/'));
      hash.update('\0');
      hash.update(readFileSync(file));
      hash.update('\0');
    }
  }
  hash.update(JSON.stringify(CLOUD));
  return hash.digest('hex');
}

const now = fingerprint();
if (process.argv.includes('--check')) {
  const was = existsSync(stamp) ? readFileSync(stamp, 'utf8').trim() : '(no demo)';
  if (was !== now) {
    console.error('build-webapp: the app in apps/web/public/app was built from older sources.\nRun `npm run build:app -w @homey/web` and commit the result.');
    process.exit(1);
  }
  console.log('build-webapp: the committed browser app matches the app sources');
  process.exit(0);
}

const expo = join(root, 'node_modules', 'expo', 'bin', 'cli');
if (!existsSync(expo)) {
  console.error('build-webapp: Expo is not installed here. Run `npm install` in the repository root first.');
  process.exit(1);
}
// --clear: the app's name and addresses are compiled in, and a cached bundle would keep old ones.
execFileSync(process.execPath, [expo, 'export', '--platform', 'web', '--output-dir', 'dist-webapp', '--clear'], {
  cwd: mobile,
  stdio: 'inherit',
  // Served under /app by the website itself, so the site's own address is asked for updates, rates and licences.
  env: { ...process.env, CI: '1', EXPO_PUBLIC_BASE_URL: '/app', EXPO_PUBLIC_SITE_URL: '', ...CLOUD },
});
if (!existsSync(join(built, 'index.html'))) {
  console.error('build-webapp: the export produced no index.html');
  process.exit(1);
}
rmSync(target, { recursive: true, force: true });
cpSync(built, target, { recursive: true });
rmSync(built, { recursive: true, force: true });
writeFileSync(stamp, `${now}\n`);
writeFileSync(join(target, 'LICENCE_KEY.txt'), `${CLOUD.EXPO_PUBLIC_LICENCE_PUBLIC_KEY}\n`);
console.log('build-webapp: written to public/app');
