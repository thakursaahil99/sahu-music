/** Tempo and beat grid of a song, from its loudness (pure maths, no browser APIs). */

export const ENV_RATE = 200; // onset envelope frames per second

/**
 * The tempo and the beat grid from an onset envelope (how sharply the loudness rises, ENV_RATE
 * frames a second): the beat length that best lines the song up with itself (autocorrelation,
 * 70–180 BPM, with the double beat as support), then the offset where the beats land hardest.
 */
export function detectBeat(onset: Float32Array, rate = ENV_RATE): { bpm: number; firstBeat: number; confidence: number } | null {
  // a 100-second stretch from the body of the song (intros are often beatless)
  const len = Math.min(onset.length, rate * 100);
  if (len < rate * 8) return null;
  const from = Math.max(0, Math.min(Math.floor(onset.length * 0.15), onset.length - len));
  const o = onset.subarray(from, from + len);
  let mean = 0;
  for (const v of o) mean += v;
  mean /= o.length;
  const minL = Math.floor((rate * 60) / 180);
  const maxL = Math.ceil((rate * 60) / 70);
  const ac = (L: number) => {
    let s = 0;
    for (let i = 0; i + L < o.length; i++) s += (o[i] - mean) * (o[i + L] - mean);
    return s / (o.length - L);
  };
  const r = new Float64Array(maxL * 2 + 2);
  for (let L = Math.floor(minL / 2); L <= Math.min(maxL * 2 + 1, o.length - 1); L++) r[L] = ac(L);
  let best = -1;
  let bestScore = -Infinity;
  // songs sit mostly around 120 BPM: between two equally good readings (80 or 160) prefer the nearer
  const prior = (L: number) => Math.exp(-0.5 * Math.pow(Math.log2((rate * 60) / L / 120) / 0.6, 2));
  for (let L = minL; L <= maxL; L++) {
    const raw = r[L] + 0.5 * (r[L * 2] ?? 0) + 0.25 * (r[Math.round(L / 2)] ?? 0);
    const score = raw > 0 ? raw * prior(L) : raw;
    if (score > bestScore) (bestScore = score), (best = L);
  }
  if (best < 0 || bestScore <= 0) return null;
  // how strongly the song repeats at that beat length, 0–1 (1 = a metronome)
  const variance = ac(0);
  const confidence = variance > 0 ? Math.max(0, Math.min(1, r[best] / variance)) : 0;
  // parabolic interpolation for a tempo finer than one frame
  const y0 = r[best - 1], y1 = r[best], y2 = r[best + 1];
  const den = y0 - 2 * y1 + y2;
  const lag = best + (den !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / den)) : 0);
  let rough = (rate * 60) / lag;
  // DJs count most songs between 75 and 165 BPM
  while (rough < 75) rough *= 2;
  while (rough > 165) rough /= 2;
  // fine-tune tempo and offset together: the grid whose beats hit the most onsets over the whole stretch
  // (an onset one frame early or late still counts half, so the grid is not thrown by rounding)
  const at = (i: number) => (o[i] ?? 0) + 0.5 * ((o[i - 1] ?? 0) + (o[i + 1] ?? 0));
  let bpm = rough;
  let bestPhase = 0;
  let bestSum = -Infinity;
  for (let cand = rough - 1.5; cand <= rough + 1.5; cand += 0.05) {
    const bf = (rate * 60) / cand;
    for (let p = 0; p < bf; p++) {
      let s = 0;
      for (let x = p; x < o.length; x += bf) s += at(Math.round(x));
      if (s > bestSum) (bestSum = s), (bestPhase = p), (bpm = cand);
    }
  }
  const beatSec = 60 / bpm;
  const firstBeat = (((from + bestPhase) / rate) % beatSec + beatSec) % beatSec;
  return { bpm: Math.round(bpm * 10) / 10, firstBeat, confidence };
}
