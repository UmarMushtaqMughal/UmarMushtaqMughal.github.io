import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BEAT, RATE } from '../src/lib/tempo.js';
import { CEILING, TAIL } from '../src/sound/desk.js';
import { playSection } from '../src/sound/score.js';

const BARS = [2, 4, 5, 5, 4, 4, 4, 4, 5, 5];
const ROOMS = ['start', 'education', 'skills', 'riscv', 'npu', 'cache', 'fifo', 'crypto', 'acm', 'contact'];
const sections = BARS.map((bars) => ({ bars, landings: [[7, -1], [13, 1]].filter(([beat]) => beat < bars * 4) }));
const sounds = sections.map(playSection);
const loudness = (channel, from, to) => {
  const part = channel.subarray(Math.round(from * RATE), Math.round(to * RATE));
  return Math.sqrt(part.reduce((sum, value) => sum + value * value, 0) / part.length);
};

test('every room has music that fills its bars and rings on a little', () => {
  sounds.forEach(({ left, right }, i) => {
    const seconds = BARS[i] * 4 * BEAT;
    assert.equal(left.length, Math.round((seconds + TAIL) * RATE), ROOMS[i]);
    assert.equal(right.length, left.length, ROOMS[i]);
    for (let bar = 0; bar < BARS[i]; bar += 1) {
      const level = loudness(left, bar * 4 * BEAT, (bar + 1) * 4 * BEAT);
      assert.ok(level > 0.03 && level < 0.4, `${ROOMS[i]}, bar ${bar}: ${level}`);
    }
  });
});

test('nothing is ever too loud, and every room ends in silence', () => {
  sounds.forEach(({ left, right }, i) => {
    [left, right].forEach((channel) => {
      assert.ok(channel.every((value) => Math.abs(value) <= CEILING + 1e-6), ROOMS[i]);
      assert.ok(Math.abs(channel.at(-1)) < 1e-3, ROOMS[i]);
    });
  });
});

test('the rooms are about equally loud', () => {
  const levels = sounds.slice(1).map(({ left }, i) => 20 * Math.log10(loudness(left, 0, BARS[i + 1] * 4 * BEAT)));
  assert.ok(Math.max(...levels) - Math.min(...levels) < 4, levels.map((level) => level.toFixed(1)).join(' '));
});

test('the same room always sounds the same', () => {
  const again = playSection(sections[7], 7);
  assert.deepEqual(again.left, sounds[7].left);
});
