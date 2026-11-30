/**
 * Supabase edge functions run on Deno, which needs explicit file extensions on imports. This script
 * copies the pure modules the functions share with the app (the booking-import validator and its
 * dependencies) into supabase/functions/_shared/core/, rewriting only the import specifiers.
 *
 *   npm run gen:functions -w @homey/core
 *
 * test/pg-schema.test.ts fails when the committed copies differ from the sources.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const SHARED_DIR = resolve(here, '../../../supabase/functions/_shared/core');
export const SHARED_MODULES = ['importer', 'dates', 'money', 'errors'];

export function generateShared(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of SHARED_MODULES) {
    const source = readFileSync(resolve(here, `../src/${name}.ts`), 'utf8');
    const rewritten = source.replace(/(from\s+')(\.\/[\w-]+)(')/g, (_m, a: string, spec: string, c: string) => {
      const dep = spec.slice(2);
      if (!SHARED_MODULES.includes(dep)) throw new Error(`${name}.ts imports ./${dep}, which is not in SHARED_MODULES`);
      return `${a}${spec}.ts${c}`;
    });
    out[`${name}.ts`] = `// GENERATED COPY of packages/core/src/${name}.ts. Do not edit.\n// Regenerate: npm run gen:functions -w @homey/core\n\n${rewritten}`;
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  mkdirSync(SHARED_DIR, { recursive: true });
  for (const [file, content] of Object.entries(generateShared())) writeFileSync(resolve(SHARED_DIR, file), content);
  console.log(`wrote ${SHARED_DIR}`);
}
