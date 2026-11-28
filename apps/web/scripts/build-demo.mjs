// Builds the app for the browser and puts it in public/demo-app, where the website shows it as the
// demo (page /<lang>/demo). Runs before every site build ("prebuild"), so the demo is always the
// same code as the app. HOMEY_DEMO=skip keeps a demo that is already there (handy while working on the site).
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const mobile = join(web, '..', 'mobile');
const built = join(mobile, 'dist-demo');
const target = join(web, 'public', 'demo-app');

if (process.env.HOMEY_DEMO === 'skip' && existsSync(join(target, 'index.html'))) {
  console.log('build-demo: keeping the demo that is already in public/demo-app');
  process.exit(0);
}

execFileSync('npx', ['expo', 'export', '--platform', 'web', '--output-dir', 'dist-demo'], {
  cwd: mobile,
  stdio: 'inherit',
  // The demo lives under /demo-app and has no Cloud behind it: everything stays in the visitor's browser.
  env: { ...process.env, CI: '1', EXPO_PUBLIC_BASE_URL: '/demo-app', EXPO_PUBLIC_SUPABASE_URL: '', EXPO_PUBLIC_SUPABASE_ANON_KEY: '' },
});
if (!existsSync(join(built, 'index.html'))) {
  console.error('build-demo: the export produced no index.html');
  process.exit(1);
}
rmSync(target, { recursive: true, force: true });
cpSync(built, target, { recursive: true });
rmSync(built, { recursive: true, force: true });
console.log('build-demo: demo written to public/demo-app');
