/** Adds up what a first visit downloads, and fails when the site gets too heavy. */
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const LIMIT_KB = 440;
/** Pictures that only the text version shows. The film never asks for them. */
const TEXT_ONLY = /^portrait-/;
const COMPRESSED = new Set(['.html', '.js', '.css', '.json', '.svg']);

const dist = fileURLToPath(new URL('../dist', import.meta.url));
const assets = readdirSync(join(dist, 'assets'))
  .filter((name) => !TEXT_ONLY.test(name))
  .map((name) => join('assets', name));

const files = ['index.html', ...assets].map((name) => {
  const bytes = readFileSync(join(dist, name));
  const sent = COMPRESSED.has(extname(name)) ? gzipSync(bytes).length : bytes.length;
  return { name, kb: sent / 1000 };
});
files.sort((a, b) => b.kb - a.kb);

const total = files.reduce((sum, { kb }) => sum + kb, 0);
files.forEach(({ name, kb }) => console.log(`${kb.toFixed(1).padStart(7)} KB  ${name}`));
console.log(`${total.toFixed(1).padStart(7)} KB  in total, limit ${LIMIT_KB} KB`);

if (total > LIMIT_KB) {
  console.error(`The site is ${(total - LIMIT_KB).toFixed(1)} KB over its limit.`);
  process.exit(1);
}
