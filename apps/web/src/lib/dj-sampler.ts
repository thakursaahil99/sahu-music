'use client';

import { audioContext, masterInput } from './dj';

/**
 * DJ sampler: eight classic one-shot sounds, synthesised in the browser with Web Audio (no sound
 * files to download). They play through the master, on top of whatever the decks play.
 */

export type PadId = 'horn' | 'siren' | 'laser' | 'boom' | 'kick' | 'clap' | 'hat' | 'rewind';
export const PADS: { id: PadId; label: string; key: string }[] = [
  { id: 'horn', label: 'Air horn', key: 'Z' },
  { id: 'siren', label: 'Siren', key: 'X' },
  { id: 'laser', label: 'Laser', key: 'C' },
  { id: 'boom', label: 'Boom', key: 'V' },
  { id: 'kick', label: 'Kick', key: 'B' },
  { id: 'clap', label: 'Clap', key: 'N' },
  { id: 'hat', label: 'Hi-hat', key: 'M' },
  { id: 'rewind', label: 'Rewind', key: ',' },
];

let out: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;

function bus(ac: AudioContext): GainNode {
  if (!out) {
    out = ac.createGain();
    out.gain.value = 0.8;
    out.connect(masterInput());
  }
  return out;
}

export function setSamplerVolume(v: number): void {
  bus(audioContext()).gain.value = Math.max(0, Math.min(1.2, v));
}

function noise(ac: AudioContext): AudioBufferSourceNode {
  if (!noiseBuf || noiseBuf.sampleRate !== ac.sampleRate) {
    noiseBuf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const s = ac.createBufferSource();
  s.buffer = noiseBuf;
  return s;
}

/** A gain with an attack / hold / release envelope starting at `t`. */
function env(ac: AudioContext, t: number, peak: number, attack: number, hold: number, release: number): GainNode {
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + attack);
  g.gain.setValueAtTime(peak, t + attack + hold);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + hold + release);
  return g;
}

function osc(ac: AudioContext, type: OscillatorType, freq: number, t: number, dur: number, to: AudioNode): OscillatorNode {
  const o = ac.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  o.connect(to);
  o.start(t);
  o.stop(t + dur + 0.05);
  return o;
}

const sounds: Record<PadId, (ac: AudioContext, t: number, dest: AudioNode) => void> = {
  // three blasts (short, short, long) of detuned brass through a horn-shaped band-pass
  horn(ac, t, dest) {
    const bp = ac.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1100;
    bp.Q.value = 0.8;
    const shaper = ac.createWaveShaper();
    const curve = new Float32Array(256);
    for (let i = 0; i < 256; i++) curve[i] = Math.tanh(((i / 128) - 1) * 3);
    shaper.curve = curve;
    bp.connect(shaper).connect(dest);
    [
      [0, 0.12],
      [0.18, 0.12],
      [0.36, 0.55],
    ].forEach(([at, len]) => {
      const g = env(ac, t + at, 0.32, 0.01, len, 0.08);
      g.connect(bp);
      for (const f of [466, 470, 932, 698]) osc(ac, 'sawtooth', f, t + at, len + 0.1, g);
    });
  },
  // a two-tone wail up and down
  siren(ac, t, dest) {
    const lp = ac.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 3000;
    const g = env(ac, t, 0.22, 0.05, 1.9, 0.3);
    g.connect(lp).connect(dest);
    const o = osc(ac, 'square', 650, t, 2.3, g);
    for (let k = 0; k < 4; k++) {
      o.frequency.linearRampToValueAtTime(1250, t + k * 0.55 + 0.27);
      o.frequency.linearRampToValueAtTime(650, t + k * 0.55 + 0.55);
    }
  },
  // three falling zaps
  laser(ac, t, dest) {
    for (let k = 0; k < 3; k++) {
      const at = t + k * 0.14;
      const g = env(ac, at, 0.28, 0.002, 0.05, 0.1);
      g.connect(dest);
      const o = osc(ac, 'sawtooth', 2400, at, 0.18, g);
      o.frequency.exponentialRampToValueAtTime(110, at + 0.16);
    }
  },
  // a deep sub drop with a noise wash
  boom(ac, t, dest) {
    const g = env(ac, t, 0.9, 0.005, 0.25, 1.6);
    g.connect(dest);
    const o = osc(ac, 'sine', 95, t, 2, g);
    o.frequency.exponentialRampToValueAtTime(32, t + 1.4);
    const n = noise(ac);
    const lp = ac.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(4000, t);
    lp.frequency.exponentialRampToValueAtTime(120, t + 1.2);
    const ng = env(ac, t, 0.25, 0.005, 0.05, 1.1);
    n.connect(lp).connect(ng).connect(dest);
    n.start(t);
    n.stop(t + 1.3);
  },
  kick(ac, t, dest) {
    const g = env(ac, t, 1, 0.002, 0.02, 0.35);
    g.connect(dest);
    const o = osc(ac, 'sine', 160, t, 0.45, g);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
  },
  // three quick slaps and a short room tail
  clap(ac, t, dest) {
    const bp = ac.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1400;
    bp.Q.value = 0.9;
    bp.connect(dest);
    [0, 0.012, 0.024].forEach((at, k) => {
      const n = noise(ac);
      const g = env(ac, t + at, 0.7, 0.001, 0.004, k === 2 ? 0.18 : 0.02);
      n.connect(g).connect(bp);
      n.start(t + at);
      n.stop(t + at + 0.25);
    });
  },
  hat(ac, t, dest) {
    const n = noise(ac);
    const hp = ac.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 7500;
    const g = env(ac, t, 0.35, 0.001, 0.01, 0.06);
    n.connect(hp).connect(g).connect(dest);
    n.start(t);
    n.stop(t + 0.12);
  },
  // a tape spun backwards: a pitch sweep down with scratchy noise
  rewind(ac, t, dest) {
    const g = env(ac, t, 0.3, 0.02, 0.5, 0.25);
    const lp = ac.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2500;
    g.connect(lp).connect(dest);
    const o = osc(ac, 'sawtooth', 900, t, 0.8, g);
    o.frequency.exponentialRampToValueAtTime(60, t + 0.75);
    const lfo = ac.createOscillator();
    lfo.frequency.setValueAtTime(18, t);
    lfo.frequency.linearRampToValueAtTime(4, t + 0.75);
    const lg = ac.createGain();
    lg.gain.value = 180;
    lfo.connect(lg).connect(o.frequency);
    lfo.start(t);
    lfo.stop(t + 0.85);
    const n = noise(ac);
    const bp = ac.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(3000, t);
    bp.frequency.exponentialRampToValueAtTime(300, t + 0.75);
    const ng = env(ac, t, 0.18, 0.02, 0.5, 0.2);
    n.connect(bp).connect(ng).connect(dest);
    n.start(t);
    n.stop(t + 0.8);
  },
};

export function playPad(id: PadId): void {
  const ac = audioContext();
  sounds[id](ac, ac.currentTime + 0.005, bus(ac));
}
