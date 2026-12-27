/** Seconds a visitor needs for a text: time to find it, then about 280 words a minute. It is in sight a little longer. */
export function readingTime(text) {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return words === 0 ? 0 : Math.min(8.5, 1 + words * 0.21);
}

/**
 * How fast the film runs when it plays by itself.
 * It never stands still: it moves at one speed from scene to scene and eases into a slow drift while cards can be read.
 *
 * stops    stretches of film time in which something can be read: { from, to, seconds }
 * travel   seconds per unit of film time where there is nothing to read
 */
export class Pace {
  constructor(stops, travel = 1.25) {
    this.stops = stops.filter(({ from, to, seconds }) => to > from && seconds > 0);
    this.travel = travel;
  }

  /** Seconds per unit of film time at a moment. Every stop adds a smooth hill whose area is its reading time. */
  at(time) {
    return this.stops.reduce((sum, { from, to, seconds }) => {
      if (time <= from || time >= to) return sum;
      const share = (time - from) / (to - from);
      return sum + (seconds * (1 - Math.cos(share * Math.PI * 2))) / (to - from);
    }, this.travel);
  }

  /** The moment that is reached `seconds` after `time`. */
  advance(time, seconds) {
    const steps = Math.max(1, Math.ceil(seconds / 0.02));
    let reached = time;
    for (let i = 0; i < steps; i += 1) reached += seconds / steps / this.at(reached);
    return reached;
  }

  /** Running time of a stretch of the film, in seconds. */
  duration(from, to) {
    const reading = this.stops.reduce((sum, stop) => {
      const share = (time) => {
        const f = Math.min(1, Math.max(0, (time - stop.from) / (stop.to - stop.from)));
        return f - Math.sin(f * Math.PI * 2) / (Math.PI * 2);
      };
      return sum + stop.seconds * (share(to) - share(from));
    }, 0);
    return reading + (to - from) * this.travel;
  }
}
