import { random } from './math.js';

/** Line states, in the order of their colours in the scene. */
export const INVALID = 0;
export const SHARED = 1;
export const EXCLUSIVE = 2;
export const MODIFIED = 3;

/**
 * Two private caches on one snooping bus: MESI states and tree pseudo-LRU replacement.
 * It drives the towers in the cache room, so what they show can really happen.
 */
export class CachePair {
  constructor({ sets, ways, seed = 1 }) {
    this.sets = sets;
    this.ways = ways;
    this.next = random(seed);
    this.state = new Uint8Array(2 * sets * ways);
    this.tag = new Int16Array(2 * sets * ways).fill(-1);
    this.tree = new Uint8Array(2 * sets);
  }

  slot(core, set, way) {
    return (core * this.sets + set) * this.ways + way;
  }

  /** The way that holds a line, or -1. */
  find(core, set, tag) {
    for (let way = 0; way < this.ways; way += 1) {
      const slot = this.slot(core, set, way);
      if (this.tag[slot] === tag && this.state[slot] !== INVALID) return way;
    }
    return -1;
  }

  /** Point the three tree bits of a set away from the way that was just used. */
  touch(core, set, way) {
    const index = core * this.sets + set;
    const upper = way >> 1;
    let bits = this.tree[index];
    bits = upper ? bits & ~1 : bits | 1;
    bits = way & 1 ? bits & ~(2 << upper) : bits | (2 << upper);
    this.tree[index] = bits;
  }

  /** An empty way if there is one, otherwise the one the tree points at. */
  victim(core, set) {
    for (let way = 0; way < this.ways; way += 1) {
      if (this.state[this.slot(core, set, way)] === INVALID) return way;
    }
    const bits = this.tree[core * this.sets + set];
    const upper = bits & 1;
    return upper * 2 + ((bits >> (1 + upper)) & 1);
  }

  /** One read or write. `theirs` is the way the other cache holds the line in, or -1. */
  access({ core, set, tag, write }) {
    const other = 1 - core;
    const found = this.find(core, set, tag);
    const theirs = this.find(other, set, tag);
    const hit = found >= 0;
    const way = hit ? found : this.victim(core, set);
    const slot = this.slot(core, set, way);
    const before = hit ? this.state[slot] : INVALID;
    const onBus = !hit || (write && before === SHARED);

    this.tag[slot] = tag;
    if (write) this.state[slot] = MODIFIED;
    else if (!hit) this.state[slot] = theirs >= 0 ? SHARED : EXCLUSIVE;
    if (onBus && theirs >= 0) this.state[this.slot(other, set, theirs)] = write ? INVALID : SHARED;
    this.touch(core, set, way);
    return { core, other, set, tag, write, hit, onBus, way, theirs, slot };
  }

  /** Random traffic: `lines` tags compete for the ways of each set. */
  randomAccess({ lines = 6, writes = 0.35, low = 0, high = this.sets } = {}) {
    return this.access({
      core: this.next() < 0.5 ? 0 : 1,
      set: low + Math.floor(this.next() * (high - low)),
      tag: Math.floor(this.next() * lines),
      write: this.next() < writes,
    });
  }

  /** Keep going until a line is on the bus that both caches know: that is where coherence is earned. */
  randomSnoop(options) {
    for (;;) {
      const event = this.randomAccess(options);
      if (event.onBus && event.theirs >= 0) return event;
    }
  }
}
