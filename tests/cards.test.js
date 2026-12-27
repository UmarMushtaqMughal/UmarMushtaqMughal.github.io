import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DIRECTIONS } from '../src/cards.js';

const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const names = Object.keys(DIRECTIONS).sort();

for (const [attribute, verb] of [
  ['data-from', 'arrive from'],
  ['data-to', 'leave to'],
]) {
  test(`cards ${verb} all ten directions`, () => {
    const used = [...page.matchAll(new RegExp(`${attribute}="([^"]*)"`, 'g'))].map((match) => match[1]);
    assert.deepEqual([...new Set(used)].sort(), names);
  });
}
