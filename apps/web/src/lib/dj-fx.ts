/**
 * Building blocks for the DJ effects, made only of standard Web Audio nodes (no worklets, nothing
 * to download): a key shifter, a phaser, a ping-pong echo and a bit crusher curve.
 */

export interface PitchShifter {
  input: GainNode;
  output: GainNode;
  /** Shift the key by whole or part semitones (−12…+12) without changing the tempo. */
  setSemitones(s: number): void;
}

const SHIFT_DELAY = 0.1;
const SHIFT_FADE = 0.05;
const SHIFT_BUFFER = 0.1;

/** A rise and fall used to cross-fade the two delay lines (equal power). */
function fadeBuffer(ac: BaseAudioContext): AudioBuffer {
  const sr = ac.sampleRate;
  const len = Math.round(SHIFT_BUFFER * sr);
  const fl = SHIFT_FADE * sr;
  const b = ac.createBuffer(1, len, sr);
  const p = b.getChannelData(0);
  for (let i = 0; i < len; i++) p[i] = i < fl ? Math.sqrt(i / fl) : Math.sqrt(Math.max(0, 1 - (i - fl) / fl));
  return b;
}

/** A sawtooth 0→1 (shifting down) or 1→0 (shifting up), one buffer long. */
function rampBuffer(ac: BaseAudioContext, up: boolean): AudioBuffer {
  const sr = ac.sampleRate;
  const len = Math.round(SHIFT_BUFFER * sr);
  const b = ac.createBuffer(1, len, sr);
  const p = b.getChannelData(0);
  for (let i = 0; i < len; i++) p[i] = up ? (len - i) / len : i / len;
  return b;
}

/**
 * Key shift without a tempo change: two delay lines whose delay time sweeps steadily (which
 * raises or lowers the pitch), cross-faded so the jumps back are not heard. A delay that shrinks
 * at r seconds per second plays the sound 1 + r times faster for that moment.
 */
export function createPitchShifter(ac: BaseAudioContext): PitchShifter {
  const input = ac.createGain();
  const output = ac.createGain();
  const loop = (buf: AudioBuffer) => {
    const s = ac.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    return s;
  };
  const down = rampBuffer(ac, false);
  const up = rampBuffer(ac, true);
  const fade = fadeBuffer(ac);
  const ramps = [loop(down), loop(down), loop(up), loop(up)];
  const sel = ramps.map(() => ac.createGain());
  const mod = [ac.createGain(), ac.createGain()];
  ramps.forEach((r, i) => r.connect(sel[i]));
  sel[0].connect(mod[0]);
  sel[2].connect(mod[0]);
  sel[1].connect(mod[1]);
  sel[3].connect(mod[1]);
  const delays = [ac.createDelay(1), ac.createDelay(1)];
  const fades = [loop(fade), loop(fade)];
  const mix = [ac.createGain(), ac.createGain()];
  for (let i = 0; i < 2; i++) {
    mod[i].gain.value = 0;
    mod[i].connect(delays[i].delayTime);
    mix[i].gain.value = 0;
    fades[i].connect(mix[i].gain);
    input.connect(delays[i]).connect(mix[i]).connect(output);
  }
  const t = ac.currentTime + 0.05;
  const t2 = t + SHIFT_BUFFER - SHIFT_FADE;
  ramps[0].start(t);
  ramps[2].start(t);
  fades[0].start(t);
  ramps[1].start(t2);
  ramps[3].start(t2);
  fades[1].start(t2);
  const setSemitones = (s: number) => {
    const mult = Math.pow(2, s / 12) - 1;
    const upward = mult > 0;
    sel[0].gain.value = sel[1].gain.value = upward ? 0 : 1;
    sel[2].gain.value = sel[3].gain.value = upward ? 1 : 0;
    mod[0].gain.value = mod[1].gain.value = SHIFT_DELAY * Math.abs(mult);
  };
  setSemitones(0);
  return { input, output, setSemitones };
}

/** Phaser: four all-pass stages swept slowly by an LFO; mixed with the dry sound it makes moving notches. */
export function createPhaser(ac: BaseAudioContext): { input: AudioNode; output: AudioNode } {
  const input = ac.createGain();
  const lfo = ac.createOscillator();
  lfo.frequency.value = 0.35;
  const depth = ac.createGain();
  depth.gain.value = 650;
  lfo.connect(depth);
  let node: AudioNode = input;
  for (let i = 0; i < 4; i++) {
    const ap = ac.createBiquadFilter();
    ap.type = 'allpass';
    ap.frequency.value = 900 + i * 250;
    ap.Q.value = 0.7;
    depth.connect(ap.frequency);
    node.connect(ap);
    node = ap;
  }
  lfo.start();
  return { input, output: node };
}

/** Ping-pong echo: repeats bounce between the left and the right speaker. */
export function createPingPong(ac: BaseAudioContext): { input: AudioNode; output: AudioNode; setTime(s: number): void } {
  const input = ac.createGain();
  const output = ac.createGain();
  const left = ac.createDelay(2.5);
  const right = ac.createDelay(2.5);
  const fbA = ac.createGain();
  const fbB = ac.createGain();
  fbA.gain.value = fbB.gain.value = 0.5;
  const panL = ac.createStereoPanner();
  panL.pan.value = -1;
  const panR = ac.createStereoPanner();
  panR.pan.value = 1;
  input.connect(left);
  left.connect(panL).connect(output);
  left.connect(fbA).connect(right);
  right.connect(panR).connect(output);
  right.connect(fbB).connect(left);
  return {
    input,
    output,
    setTime(s: number) {
      const now = ac.currentTime;
      const d = Math.min(2.4, Math.max(0.05, s));
      left.delayTime.setTargetAtTime(d, now, 0.05);
      right.delayTime.setTargetAtTime(d, now, 0.05);
    },
  };
}

/** Bit crusher: a staircase curve that squeezes the sound into a few loudness steps (lo-fi, gritty). */
export function crushCurve(bits = 4): Float32Array<ArrayBuffer> {
  const n = 4096;
  const steps = Math.pow(2, bits) / 2;
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.round(x * steps) / steps;
  }
  return c;
}
