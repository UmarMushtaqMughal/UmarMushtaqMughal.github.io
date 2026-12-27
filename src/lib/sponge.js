/**
 * The two permutations inside the crypto engine, on 64-bit lanes: Keccak-f[1600] (FIPS 202)
 * and the Ascon permutation (NIST SP 800-232). Used to show how one flipped bit spreads.
 */
const MASK = (1n << 64n) - 1n;
const left = (value, by) => (by ? ((value << BigInt(by)) | (value >> BigInt(64 - by))) & MASK : value);
const right = (value, by) => left(value, 64 - by);

const KECCAK_CONSTANTS = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n, 0x000000000000808bn,
  0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n, 0x000000000000008an, 0x0000000000000088n,
  0x0000000080008009n, 0x000000008000000an, 0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n,
  0x8000000000008003n, 0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];

/** Rotation of each lane, indexed as x + 5y. */
const KECCAK_OFFSETS = [
  0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14,
];

export function keccakRound(lanes, round) {
  const parity = [0, 1, 2, 3, 4].map((x) => lanes[x] ^ lanes[x + 5] ^ lanes[x + 10] ^ lanes[x + 15] ^ lanes[x + 20]);
  const mixed = lanes.map((lane, i) => lane ^ parity[((i % 5) + 4) % 5] ^ left(parity[((i % 5) + 1) % 5], 1));
  const moved = new Array(25);
  for (let y = 0; y < 5; y += 1) {
    for (let x = 0; x < 5; x += 1) {
      moved[y + 5 * ((2 * x + 3 * y) % 5)] = left(mixed[x + 5 * y], KECCAK_OFFSETS[x + 5 * y]);
    }
  }
  const out = moved.map((lane, i) => {
    const row = i - (i % 5);
    return lane ^ (~moved[row + ((i + 1) % 5)] & MASK & moved[row + ((i + 2) % 5)]);
  });
  out[0] ^= KECCAK_CONSTANTS[round];
  return out;
}

/** The two rotations in the linear layer of each of the five words. */
export const ASCON_ROTATIONS = [
  [19, 28],
  [61, 39],
  [1, 6],
  [10, 17],
  [7, 41],
];

/** `round` counts from 0 in the 12-round version. */
export function asconRound(words, round) {
  let [a, b, c, d, e] = words;
  c ^= BigInt(((0xf - round) << 4) | round);
  a ^= e;
  e ^= d;
  c ^= b;
  const [p, q, r, s, t] = [a, b, c, d, e].map((word, i, all) => word ^ (~all[(i + 1) % 5] & MASK & all[(i + 2) % 5]));
  const boxed = [p ^ t, q ^ p, ~r & MASK, s ^ r, t];
  return boxed.map((word, i) => word ^ right(word, ASCON_ROTATIONS[i][0]) ^ right(word, ASCON_ROTATIONS[i][1]));
}

/** A lane filled with random bits. */
export function randomLane(next) {
  const half = () => BigInt(Math.floor(next() * 4294967296));
  return (half() << 32n) | half();
}

/**
 * Run a permutation on two states that differ in a single bit. Returns, for every round,
 * which bits differ (one byte per bit, lane by lane) and how many there are.
 */
export function avalanche(round, state, { lane, bit, rounds }) {
  let one = state;
  let two = state.map((value, i) => (i === lane ? value ^ (1n << BigInt(bit)) : value));
  const steps = [];
  for (let r = 0; r <= rounds; r += 1) {
    if (r > 0) {
      one = round(one, r - 1);
      two = round(two, r - 1);
    }
    const flips = new Uint8Array(state.length * 64);
    let count = 0;
    one.forEach((value, i) => {
      let difference = value ^ two[i];
      for (let z = 0; z < 64; z += 1) {
        if (difference & 1n) {
          flips[i * 64 + z] = 1;
          count += 1;
        }
        difference >>= 1n;
      }
    });
    steps.push({ flips, count });
  }
  return steps;
}
