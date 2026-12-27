/** The film is cut to its music, and whatever repeats on screen repeats on this beat. */
export const BPM = 126;
/** Seconds. */
export const BEAT = 60 / BPM;
/** Samples of sound per second: what most phones and computers use themselves, so nothing has to be converted. */
export const RATE = 48000;

/**
 * Some rooms run a programme that repeats. This is the beat of the room on which it starts in the film.
 * Where something needs half a beat to get to its place, it starts that much earlier, so that it lands on the beat.
 */
export const DOWNBEAT = { riscv: 3.5, npu: 1, cache: 2, fifo: 3.6, crypto: 2 };
