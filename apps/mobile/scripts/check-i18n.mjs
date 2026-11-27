// Fails when the three languages of any UI namespace differ in keys or {{placeholders}},
// or when a screen uses a key that does not exist. Run: node scripts/check-i18n.mjs
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'src/i18n');
const langs = ['en', 'si', 'ta'];
const namespaces = [...new Set(readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.split('.')[0]))];
const vars = (s) => [...s.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort().join(',');
let problems = 0;
const fail = (msg) => {
  problems++;
  console.error(msg);
};

const known = new Set();
for (const ns of namespaces) {
  const dict = Object.fromEntries(langs.map((l) => [l, JSON.parse(readFileSync(join(dir, `${ns}.${l}.json`), 'utf8'))]));
  for (const key of Object.keys(dict.en)) {
    known.add(`${ns}.${key}`);
    for (const l of langs) {
      if (!(key in dict[l])) fail(`${ns}.${l}: missing "${key}"`);
      else if (vars(dict[l][key]) !== vars(dict.en[key])) fail(`${ns}.${l}: placeholders differ in "${key}"`);
      else if (!String(dict[l][key]).trim()) fail(`${ns}.${l}: empty "${key}"`);
    }
  }
  for (const l of langs) for (const key of Object.keys(dict[l])) if (!(key in dict.en)) fail(`${ns}.${l}: extra key "${key}"`);
}

// Static keys used in code: t('ns.key')
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [join(d, e.name)] : []));
for (const file of walk(join(root, 'src'))) {
  const src = readFileSync(file, 'utf8');
  for (const m of src.matchAll(/\bt\(\s*'([a-z]+)\.([a-zA-Z0-9_]+)'/g)) {
    if (namespaces.includes(m[1]) && !known.has(`${m[1]}.${m[2]}`)) fail(`${file.replace(root + '/', '')}: unknown key ${m[1]}.${m[2]}`);
  }
}

if (problems) {
  console.error(`\n${problems} i18n problem(s)`);
  process.exit(1);
}
console.log(`i18n ok: ${known.size} keys × ${langs.length} languages in ${namespaces.length} namespaces`);
