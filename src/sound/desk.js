import { BEAT, RATE } from '../lib/tempo.js';
import { Filter } from './voices.js';

/** Seconds a section may ring on after its end, on top of the next one. */
export const TAIL = 2.5;
/** The loudest a section gets. The rest is for what still rings from the one before. */
export const CEILING = 0.86;

/** `pump` is how far a track makes room for the kick drum. `hall` and `echo` are what it sends to the two effects. */
const TRACKS = {
  kick: { level: 0.66, pump: 0, hall: 0, echo: 0 },
  drums: { level: 1.05, pump: 0, hall: 0.1, echo: 0 },
  bass: { level: 1, pump: 0.7, hall: 0, echo: 0 },
  pads: { level: 1.8, pump: 0.6, hall: 0.3, echo: 0 },
  keys: { level: 1.6, pump: 0.3, hall: 0.2, echo: 0.24 },
  noises: { level: 0.75, pump: 0.15, hall: 0.34, echo: 0.05 },
};

const pair = (length) => ({ left: new Float32Array(length), right: new Float32Array(length) });
const both = (pairOfChannels) => [pairOfChannels.left, pairOfChannels.right];

/** A large room: eight delays that feed each other. */
function hall(input, out, seconds = 1.8) {
  const lengths = [1423, 1637, 1931, 2203, 2539, 2857, 3203, 3571];
  const keep = lengths.map((length) => 10 ** ((-3 * length) / RATE / seconds));
  const lines = new Float32Array(8 * 4096);
  const dull = new Float64Array(8);
  const [inLeft, inRight] = both(input);
  const [outLeft, outRight] = both(out);
  let rumbleLeft = 0;
  let rumbleRight = 0;
  for (let i = 0; i < outLeft.length; i += 1) {
    let sum = 0;
    for (let k = 0; k < 8; k += 1) {
      const heard = lines[(k << 12) | ((i - lengths[k]) & 4095)] * keep[k];
      dull[k] += (heard - dull[k]) * 0.55;
      sum += dull[k];
    }
    outLeft[i] += (dull[0] - dull[2] + dull[4] - dull[6]) * 0.5;
    outRight[i] += (dull[1] - dull[3] + dull[5] - dull[7]) * 0.5;
    // Bass would only make the room muddy.
    rumbleLeft += (inLeft[i] - rumbleLeft) * 0.035;
    rumbleRight += (inRight[i] - rumbleRight) * 0.035;
    const left = inLeft[i] - rumbleLeft - sum * 0.25;
    const right = inRight[i] - rumbleRight - sum * 0.25;
    for (let k = 0; k < 8; k += 1) lines[(k << 12) | (i & 4095)] = dull[k] + (k & 1 ? right : left);
  }
}

/** An echo that jumps from side to side, three sixteenths apart. */
function echo(input, out) {
  const [inLeft, inRight] = both(input);
  const [outLeft, outRight] = both(out);
  const length = Math.round(BEAT * 0.75 * RATE);
  const first = new Float32Array(length);
  const second = new Float32Array(length);
  let left = 0;
  let right = 0;
  for (let i = 0; i < outLeft.length; i += 1) {
    const at = i % length;
    left += (first[at] - left) * 0.4;
    right += (second[at] - right) * 0.4;
    outLeft[i] += left;
    outRight[i] += right;
    first[at] = (inLeft[i] + inRight[i]) * 0.5 + right * 0.42;
    second[at] = left * 0.8;
  }
}

/** Keeps the loudest moments under the ceiling. It looks ahead, so it never comes too late. */
function limit(sound, ahead = 128) {
  const [left, right] = both(sound);
  let gain = 1;
  for (let i = 0; i < left.length; i += 1) {
    const peak = i + ahead < left.length ? Math.max(Math.abs(left[i + ahead]), Math.abs(right[i + ahead])) : 0;
    const want = peak > CEILING ? CEILING / peak : 1;
    gain += (want - gain) * (want < gain ? 0.09 : 0.0002);
    left[i] = Math.max(-CEILING, Math.min(CEILING, left[i] * gain));
    right[i] = Math.max(-CEILING, Math.min(CEILING, right[i] * gain));
  }
}

/** The mixing desk for one section of the film. */
export class Desk {
  constructor(seconds) {
    this.count = Math.round((seconds + TAIL) * RATE);
    this.tracks = Object.fromEntries(Object.keys(TRACKS).map((name) => [name, pair(this.count)]));
    this.kicks = [];
  }

  /** The other tracks make room at this moment. */
  duck(seconds) {
    this.kicks.push(Math.round(seconds * RATE));
  }

  /** How open the tracks are at every sample: 0 on a kick, 1 a little later. */
  opening() {
    const open = new Float32Array(this.count).fill(1);
    const length = Math.round(RATE * BEAT * 0.62);
    this.kicks
      .sort((a, b) => a - b)
      .forEach((kick) => {
        for (let i = 0; i < length && kick + i < this.count; i += 1) {
          const t = i / length;
          open[kick + i] = t * t * (3 - 2 * t);
        }
      });
    return open;
  }

  /** Mixes all tracks down to two channels. */
  mix() {
    const { count, tracks } = this;
    const [out, toHall, toEcho, echoed] = Array.from({ length: 4 }, () => pair(count));
    const open = this.opening();
    Object.entries(TRACKS).forEach(([name, { level, pump, hall: far, echo: again }]) => {
      ['left', 'right'].forEach((side) => {
        const from = tracks[name][side];
        const [direct, room, repeat] = [out[side], toHall[side], toEcho[side]];
        for (let i = 0; i < count; i += 1) {
          const value = from[i] * level * (1 - pump * (1 - open[i]));
          direct[i] += value;
          room[i] += value * far;
          repeat[i] += value * again;
        }
      });
    });
    echo(toEcho, echoed);
    ['left', 'right'].forEach((side) => {
      const [direct, room, repeat] = [out[side], toHall[side], echoed[side]];
      for (let i = 0; i < count; i += 1) {
        const value = repeat[i] * (0.5 + 0.5 * open[i]);
        direct[i] += value;
        room[i] += value * 0.25;
      }
    });
    hall(toHall, out);
    both(out).forEach((channel) => {
      const floor = new Filter(36);
      for (let i = 0; i < count; i += 1) {
        floor.run(channel[i]);
        channel[i] = Math.tanh(floor.high * 1.1);
      }
      // The last bit of the tail fades to nothing.
      const fade = Math.round(RATE * 0.8);
      for (let i = 0; i < fade; i += 1) channel[count - 1 - i] *= i / fade;
    });
    limit(out);
    return out;
  }
}
