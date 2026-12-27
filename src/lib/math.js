export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));

export const lerp = (from, to, amount) => from + (to - from) * amount;

/** Where `value` sits between two edges, clamped to 0..1. */
export const ramp = (from, to, value) => clamp((value - from) / (to - from));

/** Like `ramp`, with soft ends. */
export const smooth = (from, to, value) => {
  const f = ramp(from, to, value);
  return f * f * (3 - 2 * f);
};

export const easeIn = (f, power = 2) => f ** power;
export const easeOut = (f, power = 2) => 1 - (1 - f) ** power;

/** Rises to 1 at `peak` and falls back to 0, for pulses and hops. */
export const hop = (f) => 4 * f * (1 - f);

/** Moves towards a target at a speed that does not depend on the frame rate. */
export const damp = (current, target, rate, dt) => lerp(target, current, Math.exp(-rate * dt));

/** Small seeded generator (mulberry32), so every visit builds the same scene. */
export function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Damped spring that overshoots its target, for things that pop up. */
export class Spring {
  constructor({ stiffness = 130, damping = 11, value = 0 } = {}) {
    this.stiffness = stiffness;
    this.damping = damping;
    this.value = value;
    this.velocity = 0;
  }

  step(target, dt) {
    const steps = Math.max(1, Math.ceil(dt / 0.008));
    const h = dt / steps;
    for (let i = 0; i < steps; i += 1) {
      const pull = (target - this.value) * this.stiffness - this.velocity * this.damping;
      this.velocity += pull * h;
      this.value += this.velocity * h;
    }
    return this.value;
  }
}

/**
 * Monotone cubic interpolation (Fritsch–Carlson) over rows of numbers.
 * Speed is continuous, and the curve never overshoots a key, so the camera cannot swing through a wall.
 */
export function curve(times, rows) {
  const count = times.length;
  const width = rows[0].length;
  const slopes = rows.map(() => new Float64Array(width));

  for (let c = 0; c < width; c += 1) {
    const secant = [];
    for (let i = 0; i < count - 1; i += 1) {
      secant.push((rows[i + 1][c] - rows[i][c]) / (times[i + 1] - times[i]));
    }
    for (let i = 1; i < count - 1; i += 1) {
      const before = secant[i - 1];
      const after = secant[i];
      if (before * after <= 0) continue;
      const h0 = times[i] - times[i - 1];
      const h1 = times[i + 1] - times[i];
      const w0 = 2 * h1 + h0;
      const w1 = h1 + 2 * h0;
      slopes[i][c] = (w0 + w1) / (w0 / before + w1 / after);
    }
  }

  const out = new Float64Array(width);
  return (time) => {
    const t = clamp(time, times[0], times[count - 1]);
    let low = 0;
    let high = count - 2;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (times[middle] <= t) low = middle;
      else high = middle - 1;
    }
    const h = times[low + 1] - times[low];
    const s = (t - times[low]) / h;
    const s2 = s * s;
    const s3 = s2 * s;
    for (let c = 0; c < width; c += 1) {
      out[c] =
        (2 * s3 - 3 * s2 + 1) * rows[low][c] +
        (s3 - 2 * s2 + s) * h * slopes[low][c] +
        (3 * s2 - 2 * s3) * rows[low + 1][c] +
        (s3 - s2) * h * slopes[low + 1][c];
    }
    return out;
  };
}
