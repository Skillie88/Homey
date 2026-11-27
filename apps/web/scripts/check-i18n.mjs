// Every language must have exactly the same keys and the same {{placeholders}} as English.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'i18n');
const load = (lang) => JSON.parse(readFileSync(join(dir, `${lang}.json`), 'utf8'));

function flatten(node, prefix = '', out = {}) {
  if (typeof node === 'string') out[prefix] = node;
  else if (Array.isArray(node)) node.forEach((v, i) => flatten(v, `${prefix}[${i}]`, out));
  else for (const [k, v] of Object.entries(node)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
  return out;
}
const placeholders = (s) => [...s.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort().join(',');

const en = flatten(load('en'));
let problems = 0;
for (const lang of ['si', 'ta']) {
  const other = flatten(load(lang));
  for (const key of Object.keys(en)) {
    if (!(key in other)) (problems++, console.error(`${lang}: missing ${key}`));
    else if (placeholders(en[key]) !== placeholders(other[key])) (problems++, console.error(`${lang}: placeholders differ in ${key}`));
    else if (!other[key].trim()) (problems++, console.error(`${lang}: empty ${key}`));
  }
  for (const key of Object.keys(other)) if (!(key in en)) (problems++, console.error(`${lang}: extra ${key}`));
}
if (problems) process.exit(1);
console.log(`i18n ok: ${Object.keys(en).length} strings × 3 languages`);
