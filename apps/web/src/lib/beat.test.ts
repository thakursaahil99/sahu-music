import { describe, expect, it } from 'vitest';
import { detectBeat, ENV_RATE } from './beat';

/** An onset envelope with a kick on every beat (and a weaker snare on 2 and 4) plus a little noise. */
function beats(bpm: number, first: number, seconds = 60): Float32Array {
  const o = new Float32Array(seconds * ENV_RATE);
  let seed = 7;
  for (let i = 0; i < o.length; i++) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    o[i] = ((seed >>> 8) / 16777216) * 0.15;
  }
  const beat = 60 / bpm;
  for (let n = 0, t = first; t < seconds; n++, t += beat) {
    const i = Math.round(t * ENV_RATE);
    o[i] += n % 2 ? 0.6 : 1;
    if (i + 1 < o.length) o[i + 1] += 0.3;
  }
  return o;
}

describe('detectBeat', () => {
  for (const bpm of [90, 100, 118, 128, 140, 160]) {
    it(`finds ${bpm} BPM and where the beats fall`, () => {
      const first = 0.21;
      const r = detectBeat(beats(bpm, first))!;
      expect(r).not.toBeNull();
      expect(Math.abs(r.bpm - bpm)).toBeLessThan(1);
      const beat = 60 / bpm;
      // the grid lines up with the real beats (within 20 ms, allowing a whole-beat shift)
      const off = Math.abs(((r.firstBeat - first) % beat + beat) % beat);
      expect(Math.min(off, beat - off)).toBeLessThan(0.02);
    });
  }

  it('gives up on too little audio', () => {
    expect(detectBeat(new Float32Array(ENV_RATE * 3))).toBeNull();
  });
});
