import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { random } from '../src/lib/math.js';
import { asconRound, avalanche, keccakRound, randomLane } from '../src/lib/sponge.js';

/** SHA3-256 built on top of the round function that the scene uses. */
function sha3(message) {
  const rate = 136;
  const padded = Buffer.alloc((Math.floor(message.length / rate) + 1) * rate);
  message.copy(padded);
  padded[message.length] ^= 0x06;
  padded[padded.length - 1] ^= 0x80;

  let state = Array(25).fill(0n);
  for (let block = 0; block < padded.length; block += rate) {
    for (let i = 0; i < rate / 8; i += 1) state[i] ^= padded.readBigUInt64LE(block + i * 8);
    for (let round = 0; round < 24; round += 1) state = keccakRound(state, round);
  }
  const digest = Buffer.alloc(32);
  for (let i = 0; i < 4; i += 1) digest.writeBigUInt64LE(state[i], i * 8);
  return digest.toString('hex');
}

test('the Keccak rounds produce real SHA3-256 digests', () => {
  for (const length of [0, 3, 135, 136, 500]) {
    const message = Buffer.alloc(length, 'umar');
    assert.equal(sha3(message), createHash('sha3-256').update(message).digest('hex'));
  }
});

test('the Ascon rounds produce the published Ascon-Hash256 of the empty message', () => {
  const permute = (words) => Array.from({ length: 12 }).reduce((state, _, round) => asconRound(state, round), words);
  let state = permute([0x0000080100cc0002n, 0n, 0n, 0n, 0n]);
  state[0] ^= 1n;
  state = permute(state);
  const digest = Buffer.alloc(32);
  for (let i = 0; i < 4; i += 1) {
    digest.writeBigUInt64LE(state[0], i * 8);
    state = permute(state);
  }
  assert.equal(digest.toString('hex'), '0b3be5850f2f6b98caf29f8fdea89b64a1fa70aa249b8f839bd53baa304d92b2');
});

test('one flipped bit spreads to about half of the state', () => {
  const next = random(4);
  for (const [round, lanes, rounds] of [
    [keccakRound, 25, 6],
    [asconRound, 5, 6],
  ]) {
    const start = Array.from({ length: lanes }, () => randomLane(next));
    const steps = avalanche(round, start, { lane: 1, bit: 20, rounds });
    assert.equal(steps[0].count, 1);
    const share = steps.at(-1).count / (lanes * 64);
    assert.ok(share > 0.4 && share < 0.6, `${share} of the bits differ`);
  }
});
