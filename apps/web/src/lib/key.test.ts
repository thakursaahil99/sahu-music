import { describe, expect, it } from 'vitest';
import { camelot, detectKey, keyName, keysMatch, semitonesTo } from './key';

const RATE = 8000;

/** A few seconds of chords: the I–IV–V–I of a key (with a bass note), as sine tones. */
function song(rootPc: number, minor: boolean, seconds = 24): Float32Array {
  const out = new Float32Array(seconds * RATE);
  const third = minor ? 3 : 4;
  const chords = [0, 5, 7, 0].map((deg) => [deg, deg + third + (deg === 7 && minor ? 1 : 0), deg + 7]);
  const per = out.length / chords.length;
  chords.forEach((notes, c) => {
    const freqs = notes.map((n) => 261.63 * Math.pow(2, (rootPc + n) / 12));
    freqs.push(65.41 * Math.pow(2, (rootPc + notes[0]) / 12)); // bass
    for (let i = Math.floor(c * per); i < Math.floor((c + 1) * per); i++) {
      const t = i / RATE;
      let v = 0;
      for (const f of freqs) v += Math.sin(2 * Math.PI * f * t) * 0.2;
      out[i] = v;
    }
  });
  return out;
}

describe('detectKey', () => {
  for (const [pc, minor] of [
    [0, false],
    [7, false],
    [9, true],
    [4, true],
    [2, false],
  ] as [number, boolean][]) {
    it(`finds ${keyName({ pc, minor })}`, () => {
      const k = detectKey(song(pc, minor), RATE)!;
      expect(k).not.toBeNull();
      expect(keyName(k)).toBe(keyName({ pc, minor }));
    });
  }

  it('gives up on too little audio', () => {
    expect(detectKey(new Float32Array(1000), RATE)).toBeNull();
  });
});

describe('Camelot wheel', () => {
  it('names keys the way DJs do', () => {
    expect(camelot({ pc: 0, minor: false })).toBe('8B');
    expect(camelot({ pc: 9, minor: true })).toBe('8A');
    expect(camelot({ pc: 7, minor: false })).toBe('9B');
    expect(camelot({ pc: 11, minor: false })).toBe('1B');
    expect(camelot({ pc: 5, minor: false })).toBe('7B');
    expect(camelot({ pc: 2, minor: true })).toBe('7A');
  });
  it('knows which keys mix', () => {
    expect(keysMatch({ pc: 0, minor: false }, { pc: 7, minor: false })).toBe(true); // 8B–9B
    expect(keysMatch({ pc: 0, minor: false }, { pc: 9, minor: true })).toBe(true); // 8B–8A
    expect(keysMatch({ pc: 0, minor: false }, { pc: 6, minor: false })).toBe(false);
    expect(semitonesTo({ pc: 2, minor: false }, { pc: 0, minor: false })).toBe(-2);
    expect(semitonesTo({ pc: 9, minor: true }, { pc: 2, minor: false })).toBe(2);
  });
});
