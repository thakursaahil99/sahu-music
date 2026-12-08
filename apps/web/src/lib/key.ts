/**
 * Musical key of a song, from its audio: how strong each of the 12 notes is over the whole song
 * (a "chroma" profile), compared with the Krumhansl–Kessler profiles of the 24 major and minor keys.
 */

export interface MusicalKey {
  /** 0 = C … 11 = B */
  pc: number;
  minor: boolean;
  /** how much better the best key fits than the second best (0…1) */
  confidence: number;
}

const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

const mod12 = (n: number) => ((Math.round(n) % 12) + 12) % 12;

/** "Am", "F#", … */
export function keyName(k: { pc: number; minor: boolean }): string {
  return NAMES[mod12(k.pc)] + (k.minor ? 'm' : '');
}

/** Camelot wheel code DJs mix by ("8A" = A minor, "8B" = C major): neighbours on the wheel mix well. */
export function camelot(k: { pc: number; minor: boolean }): string {
  const major = k.minor ? mod12(k.pc + 3) : mod12(k.pc); // a minor key sits with its relative major
  return `${((major * 7) % 12 + 7) % 12 + 1}${k.minor ? 'A' : 'B'}`;
}

/** The key heard after shifting by `semitones`. */
export function shiftKey(k: { pc: number; minor: boolean }, semitones: number): { pc: number; minor: boolean } {
  return { pc: mod12(k.pc + semitones), minor: k.minor };
}

/** True when two keys mix without clashing: same, one step round the wheel, or the relative major / minor. */
export function keysMatch(a: { pc: number; minor: boolean }, b: { pc: number; minor: boolean }): boolean {
  const ca = camelot(a);
  const cb = camelot(b);
  const na = parseInt(ca, 10);
  const nb = parseInt(cb, 10);
  if (ca === cb) return true;
  if (a.minor !== b.minor) return na === nb;
  const d = Math.abs(na - nb);
  return d === 1 || d === 11;
}

/** Semitones (−5…+6) that bring key `a` onto key `b` (or onto b's relative, whichever is closer). */
export function semitonesTo(a: { pc: number; minor: boolean }, b: { pc: number; minor: boolean }): number {
  const rel = (k: { pc: number; minor: boolean }) => (k.minor ? mod12(k.pc + 3) : mod12(k.pc));
  let d = mod12(rel(b) - rel(a));
  if (d > 6) d -= 12;
  return d;
}

/** In-place radix-2 FFT (re/im of length 2^k). */
function fft(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

function correlate(x: number[], y: number[]): number {
  const mx = x.reduce((a, b) => a + b, 0) / 12;
  const my = y.reduce((a, b) => a + b, 0) / 12;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < 12; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
}

/**
 * The key of a song from mono samples at `rate` Hz (the DJ page decodes at 8 kHz).
 * Looks at up to 400 frames spread over the middle 80 % of the song. Null when there is too little.
 */
export function detectKey(samples: Float32Array, rate: number): MusicalKey | null {
  const N = 4096;
  if (samples.length < N * 4) return null;
  const from = Math.floor(samples.length * 0.1);
  const to = Math.floor(samples.length * 0.9) - N;
  const frames = Math.min(400, Math.max(1, Math.floor((to - from) / (N / 2))));
  const hop = (to - from) / frames;
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
  // which note each FFT bin belongs to (70 Hz … 2 kHz: bass notes up to the melody)
  const binPc = new Int8Array(N / 2).fill(-1);
  for (let b = 1; b < N / 2; b++) {
    const f = (b * rate) / N;
    if (f < 70 || f > 2000) continue;
    binPc[b] = mod12(69 + 12 * Math.log2(f / 440));
  }
  const chroma = new Array<number>(12).fill(0);
  const re = new Float32Array(N);
  const im = new Float32Array(N);
  const frame = new Array<number>(12);
  for (let f = 0; f < frames; f++) {
    const at = Math.floor(from + f * hop);
    for (let i = 0; i < N; i++) {
      re[i] = samples[at + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    frame.fill(0);
    for (let b = 1; b < N / 2; b++) {
      const pc = binPc[b];
      if (pc >= 0) frame[pc] += Math.sqrt(re[b] * re[b] + im[b] * im[b]);
    }
    const sum = frame.reduce((a, v) => a + v, 0);
    if (sum > 1e-6) for (let i = 0; i < 12; i++) chroma[i] += frame[i] / sum; // every frame counts the same
  }
  if (chroma.every((v) => v === 0)) return null;
  const scores: { pc: number; minor: boolean; r: number }[] = [];
  for (let pc = 0; pc < 12; pc++) {
    const rot = (p: number[]) => Array.from({ length: 12 }, (_, i) => p[mod12(i - pc)]);
    scores.push({ pc, minor: false, r: correlate(chroma, rot(MAJOR)) });
    scores.push({ pc, minor: true, r: correlate(chroma, rot(MINOR)) });
  }
  scores.sort((a, b) => b.r - a.r);
  const [best, second] = scores;
  return { pc: best.pc, minor: best.minor, confidence: Math.max(0, Math.min(1, (best.r - second.r) * 4)) };
}
