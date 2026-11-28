// The browser demo (page /<lang>/demo) is the app built for the browser, kept in public/demo-app
// and committed, so the website build itself needs nothing from the app's toolchain.
//
//   npm run build:demo -w @homey/web      build it again (do this whenever the app or the ledger changes)
//   node scripts/build-demo.mjs --check   fail when the committed demo was built from other sources (CI runs this)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(web, '..', '..');
const mobile = join(root, 'apps', 'mobile');
const built = join(mobile, 'dist-demo');
const target = join(web, 'public', 'demo-app');
const stamp = join(target, 'SOURCE.txt');

/** Everything the demo is made from: the app, the ledger, and the exact versions of what they use. */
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
  return hash.digest('hex');
}

const now = fingerprint();
if (process.argv.includes('--check')) {
  const was = existsSync(stamp) ? readFileSync(stamp, 'utf8').trim() : '(no demo)';
  if (was !== now) {
    console.error('build-demo: the demo in apps/web/public/demo-app was built from older sources.\nRun `npm run build:demo -w @homey/web` and commit the result.');
    process.exit(1);
  }
  console.log('build-demo: the committed demo matches the app sources');
  process.exit(0);
}

const expo = join(root, 'node_modules', 'expo', 'bin', 'cli');
if (!existsSync(expo)) {
  console.error('build-demo: Expo is not installed here. Run `npm install` in the repository root first.');
  process.exit(1);
}
// --clear: the app's name and addresses are compiled in, and a cached bundle would keep old ones.
execFileSync(process.execPath, [expo, 'export', '--platform', 'web', '--output-dir', 'dist-demo', '--clear'], {
  cwd: mobile,
  stdio: 'inherit',
  // The demo lives under /demo-app and has no Cloud behind it: everything stays in the visitor's browser.
  env: { ...process.env, CI: '1', EXPO_PUBLIC_BASE_URL: '/demo-app', EXPO_PUBLIC_SITE_URL: '', EXPO_PUBLIC_SUPABASE_URL: '', EXPO_PUBLIC_SUPABASE_ANON_KEY: '', EXPO_PUBLIC_LICENCE_PUBLIC_KEY: '' },
});
if (!existsSync(join(built, 'index.html'))) {
  console.error('build-demo: the export produced no index.html');
  process.exit(1);
}
rmSync(target, { recursive: true, force: true });
cpSync(built, target, { recursive: true });
rmSync(built, { recursive: true, force: true });
writeFileSync(stamp, `${now}\n`);
console.log('build-demo: demo written to public/demo-app');
