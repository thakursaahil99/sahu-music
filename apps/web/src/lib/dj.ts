import { AudiusProvider } from '@sahu/api';
import type { Track } from '@sahu/models';
import { env } from './config';
import { detectBeat, ENV_RATE } from './beat';
import { loadApi as loadYouTubeApi, type YTPlayer } from './engines';
import { createPhaser, createPingPong, createPitchShifter, crushCurve, type PitchShifter } from './dj-fx';
import { detectKey, type MusicalKey } from './key';

const audius = new AudiusProvider({ appName: env.audiusAppName });
const sourceCache = new Map<string, Promise<string[]>>();

/**
 * Where a song's audio can be fetched, best first: the usual Audius /stream address, then the
 * content node and its mirrors (when one node is down, Audius' /stream address fails with 503).
 */
export function audioSources(track: Track): Promise<string[]> {
  if (track.provider !== 'audius') return Promise.resolve([track.streamUrl]);
  let job = sourceCache.get(track.providerTrackId);
  if (!job) {
    job = audius.streamSources(track.providerTrackId).then(
      (list) => [track.streamUrl, ...list],
      () => [track.streamUrl],
    );
    sourceCache.set(track.providerTrackId, job);
  }
  return job;
}

/**
 * DJ MODE AUDIO: up to four decks mixed in the browser with the Web Audio API.
 *
 *   each deck: <audio> → key shift → 3-band EQ → filter → effects → gate → channel fader → crossfader ┐
 *                                                                                                     ├→ music bus → master → speakers
 *   sampler and mic go straight to the master; the music bus ducks under the mic (talkover)          ┘
 *   the master can be recorded; decks with their headphone cue on also feed a second output.
 *
 * Only sources that allow other sites to read their audio (CORS) can go through Web Audio: Audius
 * does (Access-Control-Allow-Origin: *). Other songs still play on a deck, outside Web Audio, with
 * volume / crossfader / seek but no EQ:
 *   YouTube songs → YtDeck (YouTube's official IFrame player, shown on the deck)
 *   other full songs (Jamendo, Archive…) → PlainDeck (an ordinary <audio> element)
 * Audio is streamed, never stored.
 */

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
/** Every deck plays into the music bus (so the mic's talkover can turn the music down); the bus feeds the master. */
let musicBus: GainNode | null = null;

/** The shared audio context, created on the first tap (browsers only allow sound after one). */
export function audioContext(): AudioContext {
  if (!ctx) {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = new Ctx({ latencyHint: 'interactive' });
    master = ctx.createGain();
    master.gain.value = masterLevel;
    master.connect(ctx.destination);
    musicBus = ctx.createGain();
    musicBus.gain.value = duck;
    musicBus.connect(master);
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

export function setMasterVolume(v: number): void {
  masterLevel = Math.max(0, Math.min(1.2, v));
  for (const d of outsideDecks) d.applyVolume();
  if (!ctx) return; // no Web Audio deck yet: it picks the level up when it is made
  master!.gain.value = masterLevel;
}

/** Where the sampler pads play: straight into the master (so the master volume applies). */
export function masterInput(): AudioNode {
  audioContext();
  return master!;
}

export type XfadeCurve = 'smooth' | 'cut';

/**
 * Crossfader: position 0 = only A, 1 = only B.
 *  smooth: equal power, both at full in the middle (blends)
 *  cut:    both at full almost all the way, the far deck drops out in the last few % (scratch DJs)
 */
export function crossfadeGains(pos: number, curve: XfadeCurve = 'smooth'): [number, number] {
  const p = Math.max(0, Math.min(1, pos));
  if (curve === 'cut') {
    const edge = 0.06;
    return [Math.min(1, (1 - p) / edge), Math.min(1, p / edge)];
  }
  const a = Math.min(1, Math.cos((p * Math.PI) / 2) * Math.SQRT2);
  const b = Math.min(1, Math.sin((p * Math.PI) / 2) * Math.SQRT2);
  return [a, b];
}

export type EqBand = 'low' | 'mid' | 'high';
export type FxKind = 'echo' | 'pingpong' | 'reverb' | 'flanger' | 'phaser' | 'crush' | 'gate';
export const FX_KINDS: FxKind[] = ['echo', 'pingpong', 'reverb', 'flanger', 'phaser', 'crush', 'gate'];
export const FX_LABELS: Record<FxKind, string> = { echo: 'Echo', pingpong: 'Ping-pong', reverb: 'Reverb', flanger: 'Flanger', phaser: 'Phaser', crush: 'Crush', gate: 'Gate' };
export type FxAmounts = Record<FxKind, number>;
export const noFx = (): FxAmounts => ({ echo: 0, pingpong: 0, reverb: 0, flanger: 0, phaser: 0, crush: 0, gate: 0 });

/* ---------- the booth: talkover, mic, recording, headphones ---------- */

/** Music level while the mic talks over it (1 = no ducking). */
let duck = 1;

export function setTalkover(on: boolean): void {
  duck = on ? 0.3 : 1;
  for (const d of outsideDecks) d.applyVolume();
  if (musicBus) musicBus.gain.setTargetAtTime(duck, musicBus.context.currentTime, 0.08);
}

let mic: { stream: MediaStream; gain: GainNode; meter: AnalyserNode; buf: Float32Array<ArrayBuffer> } | null = null;

/** Switch the microphone on (the browser asks the listener first). It plays through the master. */
export async function micOn(volume: number): Promise<void> {
  if (mic) return;
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const ac = audioContext();
  const src = ac.createMediaStreamSource(stream);
  const gain = ac.createGain();
  gain.gain.value = volume;
  const meter = ac.createAnalyser();
  meter.fftSize = 512;
  src.connect(gain).connect(master!);
  gain.connect(meter);
  mic = { stream, gain, meter, buf: new Float32Array(512) };
}
export function micOff(): void {
  if (!mic) return;
  mic.stream.getTracks().forEach((t) => t.stop());
  mic.gain.disconnect();
  mic = null;
}
export function setMicVolume(v: number): void {
  if (mic) mic.gain.gain.value = Math.max(0, Math.min(1.5, v));
}
export function micLevel(): number {
  if (!mic) return 0;
  mic.meter.getFloatTimeDomainData(mic.buf);
  let s = 0;
  for (const x of mic.buf) s += x * x;
  return Math.min(1, Math.sqrt(s / mic.buf.length) * 3);
}

let recorder: { rec: MediaRecorder; chunks: Blob[]; dest: MediaStreamAudioDestinationNode; type: string } | null = null;

/** True when this browser can record the mix. */
export function canRecord(): boolean {
  return typeof window !== 'undefined' && 'MediaRecorder' in window;
}

/** Start recording what the master plays (Web Audio decks, sampler, mic). */
export function startRecording(): void {
  if (recorder) return;
  const ac = audioContext();
  const dest = ac.createMediaStreamDestination();
  master!.connect(dest);
  const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported(t)) ?? '';
  const rec = new MediaRecorder(dest.stream, type ? { mimeType: type, audioBitsPerSecond: 192_000 } : undefined);
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.start(1000);
  recorder = { rec, chunks, dest, type: rec.mimeType || type || 'audio/webm' };
}
/** Stop recording; the finished mix as a file (null when nothing was recorded). */
export function stopRecording(): Promise<Blob | null> {
  const r = recorder;
  recorder = null;
  if (!r) return Promise.resolve(null);
  return new Promise((resolve) => {
    r.rec.onstop = () => {
      master?.disconnect(r.dest);
      resolve(r.chunks.length ? new Blob(r.chunks, { type: r.type }) : null);
    };
    r.rec.stop();
  });
}

/**
 * Headphones (pre-listen / PFL): decks with their CUE button on play into a separate output, sent
 * to an audio device the DJ picks (their headphones), so the next song can be heard before the crowd does.
 */
let cue: { bus: GainNode; deckIn: GainNode; masterIn: GainNode; el: HTMLAudioElement } | null = null;
let cueDevice = '';

export function canPickOutput(): boolean {
  return typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
}

/** The headphone bus (made on first use). */
export function cueInput(): GainNode {
  if (!cue) {
    const ac = audioContext();
    const bus = ac.createGain();
    const deckIn = ac.createGain();
    const masterIn = ac.createGain();
    masterIn.gain.value = 0;
    deckIn.connect(bus);
    masterIn.connect(bus);
    master!.connect(masterIn);
    const dest = ac.createMediaStreamDestination();
    bus.connect(dest);
    const el = new Audio();
    el.srcObject = dest.stream;
    el.muted = !cueDevice;
    cue = { bus, deckIn, masterIn, el };
  }
  return cue.deckIn;
}

/** Send the headphone mix to this output device ('' = off). */
export async function setCueOutput(deviceId: string): Promise<void> {
  cueDevice = deviceId;
  cueInput();
  const el = cue!.el as HTMLAudioElement & { setSinkId(id: string): Promise<void> };
  if (deviceId) {
    await el.setSinkId(deviceId);
    el.muted = false;
    await el.play().catch(() => undefined);
  } else {
    el.muted = true;
    el.pause();
  }
}
/** Headphone mix: 0 = only the cued decks, 1 = only the master. */
export function setCueMix(v: number): void {
  cueInput();
  cue!.deckIn.gain.value = 1 - v;
  cue!.masterIn.gain.value = v;
}
export function setCueVolume(v: number): void {
  cueInput();
  cue!.bus.gain.value = Math.max(0, Math.min(1.2, v));
}
/** The audio outputs of this computer (names show once the browser has been allowed the mic once). */
export async function audioOutputs(): Promise<{ id: string; label: string }[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const all = await navigator.mediaDevices.enumerateDevices();
  return all.filter((d) => d.kind === 'audiooutput' && d.deviceId !== 'default' && d.deviceId !== 'communications').map((d, i) => ({ id: d.deviceId, label: d.label || `Output ${i + 1}` }));
}

/**
 * Scratching a plain <audio>: the record's speed follows the hand (tape-like pitch), held still it
 * barely moves, let go and it returns to the deck's speed. `v` = seconds of music per second, null = let go.
 */
function scratchElement(el: HTMLAudioElement, v: number | null, rate: number, keyLock: boolean): void {
  if (v === null) {
    el.playbackRate = rate;
    el.preservesPitch = keyLock;
    el.muted = false;
    return;
  }
  el.preservesPitch = false;
  const s = Math.abs(v);
  el.muted = s < 0.08;
  el.playbackRate = Math.max(0.0625, Math.min(4, s));
}

/** Slows a playing <audio> down to a stop like a turntable losing power, then pauses it. */
function brakeElement(el: HTMLAudioElement, keyLock: boolean, done: () => void, ms = 1100): void {
  const start = el.playbackRate;
  el.preservesPitch = false;
  const t0 = performance.now();
  const step = () => {
    const k = (performance.now() - t0) / ms;
    if (k >= 1 || el.paused) {
      done();
      el.playbackRate = start;
      el.preservesPitch = keyLock;
      return;
    }
    el.playbackRate = Math.max(0.0625, start * (1 - k) * (1 - k * 0.3));
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** A short hall made of decaying noise, shared by every deck's reverb. */
let impulse: AudioBuffer | null = null;
function reverbImpulse(ac: AudioContext): AudioBuffer {
  if (impulse && impulse.sampleRate === ac.sampleRate) return impulse;
  const len = Math.floor(ac.sampleRate * 2.6);
  impulse = ac.createBuffer(2, len, ac.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = impulse.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
  }
  return impulse;
}

/** True when the page may read this song's audio (CORS): full EQ, meters and a real waveform. */
export function djMixable(t: Track): boolean {
  return t.provider === 'audius' && !t.video && !t.live && !t.preview && !!t.streamUrl;
}

/** True when a deck can play this song at all: any full song (YouTube, Audius, Jamendo, Archive…), not radio or 30-second previews. */
export function djPlayable(t: Track): boolean {
  if (t.live || t.preview || t.provider === 'demo') return false;
  if (t.video) return !!t.providerTrackId;
  return !!t.streamUrl;
}

/** Which kind of deck plays a song: Web Audio (full mixer), YouTube's player, or a plain audio element. */
export type DeckKind = 'audio' | 'youtube' | 'plain';
export function deckKindFor(t: Track): DeckKind {
  return t.video ? 'youtube' : djMixable(t) ? 'audio' : 'plain';
}

/** What DJ mode needs from a deck, whatever plays the song. */
export interface DjDeck {
  readonly kind: DeckKind;
  track: Track | null;
  cue: number;
  onFail: (() => void) | null;
  load(track: Track): void;
  play(): Promise<void>;
  pause(): void;
  readonly playing: boolean;
  readonly position: number;
  readonly duration: number;
  seek(t: number): void;
  setRate(rate: number, keyLock: boolean): void;
  setEq(band: EqBand, db: number): void;
  setVolume(v: number): void;
  setCrossfade(g: number): void;
  /** Filter knob: −1 = low-pass (muffled), 0 = off, +1 = high-pass (thin). Web Audio decks only. */
  setFilter(v: number): void;
  /**
   * Effects, each 0 (off) … 1; `beat` = seconds per beat as heard (echoes and the gate follow the
   * tempo), `nextBeat` = seconds until the next beat (the gate opens on the beat). Web Audio decks only.
   */
  setFx(amounts: FxAmounts, beat: number, nextBeat: number): void;
  /** Key shift in semitones, the tempo stays. Web Audio decks only. */
  setKey(semitones: number): void;
  /** Hand on the record: `v` = speed in seconds of music per second, null = let go. */
  scratch(v: number | null): void;
  /** Send this deck to the headphones (pre-listen). Web Audio decks only. */
  setPfl(on: boolean): void;
  /** Turntable stop. YouTube just pauses. */
  brake(): void;
  bands(): { low: number; mid: number; high: number };
  level(): number;
}

/* Decks outside Web Audio (YouTube, plain audio) set their own volume: fader × crossfader × master. */
let masterLevel = 0.9;
const outsideDecks = new Set<{ applyVolume(): void }>();

export class Deck implements DjDeck {
  readonly kind = 'audio' as const;
  readonly el: HTMLAudioElement;
  private readonly source: MediaElementAudioSourceNode;
  private readonly eq: Record<EqBand, BiquadFilterNode>;
  private readonly fader: GainNode;
  private readonly xfade: GainNode;
  private readonly analyser: AnalyserNode;
  private readonly meterBuf: Float32Array<ArrayBuffer>;
  private readonly spectrum: AnalyserNode;
  private readonly specBuf: Uint8Array<ArrayBuffer>;
  private readonly lp: BiquadFilterNode;
  private readonly hp: BiquadFilterNode;
  private readonly echo: DelayNode;
  private readonly pingpong: ReturnType<typeof createPingPong>;
  private readonly wet: Record<Exclude<FxKind, 'gate'>, GainNode>;
  /** the dry sound (turned down while the crusher is on, so the grit is heard) */
  private readonly dry: GainNode;
  /** the trance gate: chops everything (dry and effects) on the 8th notes */
  private readonly gate: GainNode;
  private readonly gateDepth: GainNode;
  private gateOsc: OscillatorNode | null = null;
  private gateKey = '';
  private readonly shifter: PitchShifter;
  private readonly unshifted: GainNode;
  private readonly shifted: GainNode;
  private readonly pfl: GainNode;
  private keyLock = true;
  private rate = 1;
  track: Track | null = null;
  cue = 0;
  /** The other addresses of this song still to try when one fails. */
  private fallbacks: string[] = [];
  private tried = 0;
  /** Called when every address of the song failed. */
  onFail: (() => void) | null = null;

  /*
   * <audio> → [key shift] → low / mid / high EQ → filter (low-pass, high-pass) → dry ──────────┐
   *                                                    └→ echo, ping-pong, reverb, flanger,     ├→ gate → fader → crossfader → music bus
   *                                                       phaser, crusher (each with its level) ┘
   *                                                    └→ headphones (when the deck's CUE is on)
   */
  constructor() {
    const ac = audioContext();
    this.el = new Audio();
    this.el.crossOrigin = 'anonymous'; // required to route a stream from another site through Web Audio
    this.el.preload = 'auto';
    this.source = ac.createMediaElementSource(this.el);
    const low = ac.createBiquadFilter();
    low.type = 'lowshelf';
    low.frequency.value = 250;
    const mid = ac.createBiquadFilter();
    mid.type = 'peaking';
    mid.frequency.value = 1000;
    mid.Q.value = 0.8;
    const high = ac.createBiquadFilter();
    high.type = 'highshelf';
    high.frequency.value = 4000;
    this.eq = { low, mid, high };
    this.fader = ac.createGain();
    this.xfade = ac.createGain();
    this.analyser = ac.createAnalyser();
    this.analyser.fftSize = 1024;
    this.meterBuf = new Float32Array(this.analyser.fftSize);
    this.spectrum = ac.createAnalyser();
    this.spectrum.fftSize = 1024;
    this.spectrum.smoothingTimeConstant = 0.3;
    this.specBuf = new Uint8Array(this.spectrum.frequencyBinCount);
    // key shift: the sound goes round the shifter only while a shift is set
    this.shifter = createPitchShifter(ac);
    this.unshifted = ac.createGain();
    this.shifted = ac.createGain();
    this.shifted.gain.value = 0;
    // filter knob: a low-pass and a high-pass in a row, both wide open at 0
    this.lp = ac.createBiquadFilter();
    this.lp.type = 'lowpass';
    this.lp.frequency.value = 22000;
    this.lp.Q.value = 0.9;
    this.hp = ac.createBiquadFilter();
    this.hp.type = 'highpass';
    this.hp.frequency.value = 10;
    this.hp.Q.value = 0.9;
    // effects run beside the dry sound and are added back in before the gate
    this.echo = ac.createDelay(2.5);
    this.echo.delayTime.value = 0.375;
    const echoFb = ac.createGain();
    echoFb.gain.value = 0.45;
    this.echo.connect(echoFb).connect(this.echo);
    this.pingpong = createPingPong(ac);
    const reverb = ac.createConvolver();
    reverb.buffer = reverbImpulse(ac);
    const flanger = ac.createDelay(0.05);
    flanger.delayTime.value = 0.005;
    const flFb = ac.createGain();
    flFb.gain.value = 0.55;
    flanger.connect(flFb).connect(flanger);
    const lfo = ac.createOscillator();
    lfo.frequency.value = 0.25;
    const depth = ac.createGain();
    depth.gain.value = 0.0035;
    lfo.connect(depth).connect(flanger.delayTime);
    lfo.start();
    const phaser = createPhaser(ac);
    const crusher = ac.createWaveShaper();
    crusher.curve = crushCurve(4);
    const crushIn = ac.createGain();
    crushIn.gain.value = 1.6;
    crushIn.connect(crusher);
    this.wet = { echo: ac.createGain(), pingpong: ac.createGain(), reverb: ac.createGain(), flanger: ac.createGain(), phaser: ac.createGain(), crush: ac.createGain() };
    for (const g of Object.values(this.wet)) g.gain.value = 0;
    this.dry = ac.createGain();
    this.gate = ac.createGain();
    this.gateDepth = ac.createGain();
    this.gateDepth.gain.value = 0;
    this.gateDepth.connect(this.gate.gain);
    this.pfl = ac.createGain();
    this.pfl.gain.value = 0;

    this.source.connect(this.spectrum);
    this.source.connect(this.unshifted).connect(low);
    this.source.connect(this.shifter.input);
    this.shifter.output.connect(this.shifted).connect(low);
    low.connect(mid).connect(high).connect(this.lp).connect(this.hp).connect(this.dry).connect(this.gate);
    this.gate.connect(this.fader).connect(this.xfade).connect(musicBus!);
    this.hp.connect(this.echo).connect(this.wet.echo).connect(this.gate);
    this.hp.connect(this.pingpong.input);
    this.pingpong.output.connect(this.wet.pingpong).connect(this.gate);
    this.hp.connect(reverb).connect(this.wet.reverb).connect(this.gate);
    this.hp.connect(flanger).connect(this.wet.flanger).connect(this.gate);
    this.hp.connect(phaser.input);
    phaser.output.connect(this.wet.phaser).connect(this.gate);
    this.hp.connect(crushIn);
    crusher.connect(this.wet.crush).connect(this.gate);
    this.gate.connect(this.pfl).connect(cueInput());
    this.xfade.connect(this.analyser);
    this.el.addEventListener('error', () => void this.tryNext());
  }

  private async tryNext(): Promise<void> {
    const track = this.track;
    if (!track || !this.el.getAttribute('src')) return;
    if (this.tried === 0) this.fallbacks = (await audioSources(track)).slice(1);
    if (track !== this.track) return;
    const next = this.fallbacks[this.tried++];
    if (!next) {
      this.onFail?.();
      return;
    }
    const at = this.el.currentTime || 0;
    const wasPlaying = this.wantPlay;
    this.el.src = next;
    this.el.load();
    if (at > 0) this.el.addEventListener('loadedmetadata', () => (this.el.currentTime = at), { once: true });
    if (wasPlaying) void this.el.play().catch(() => undefined);
  }
  /** The listener pressed play (so a reload onto a mirror keeps playing). */
  private wantPlay = false;

  load(track: Track): void {
    this.track = track;
    this.cue = 0;
    this.tried = 0;
    this.fallbacks = [];
    this.wantPlay = false;
    this.el.src = track.streamUrl;
    this.el.load();
  }
  async play(): Promise<void> {
    audioContext();
    this.wantPlay = true;
    await this.el.play();
  }
  pause(): void {
    this.wantPlay = false;
    this.el.pause();
  }
  get playing(): boolean {
    return !this.el.paused && !this.el.ended;
  }
  get position(): number {
    return this.el.currentTime || 0;
  }
  get duration(): number {
    return Number.isFinite(this.el.duration) ? this.el.duration : this.track?.duration || 0;
  }
  seek(t: number): void {
    const d = this.duration;
    this.el.currentTime = Math.max(0, d ? Math.min(d - 0.05, t) : t);
  }
  /** Pitch / tempo: 1 = normal. With key lock the voice keeps its pitch. */
  setRate(rate: number, keyLock: boolean): void {
    this.keyLock = keyLock;
    this.rate = Math.max(0.5, Math.min(1.5, rate));
    this.el.preservesPitch = keyLock;
    this.el.playbackRate = this.rate;
  }
  setFilter(v: number): void {
    const x = Math.max(-1, Math.min(1, v));
    const now = this.lp.context.currentTime;
    // exponential sweeps sound even to the ear: 22 kHz → 180 Hz, 10 Hz → 6 kHz
    this.lp.frequency.setTargetAtTime(x < 0 ? 22000 * Math.pow(180 / 22000, -x) : 22000, now, 0.02);
    this.hp.frequency.setTargetAtTime(x > 0 ? 10 * Math.pow(6000 / 10, x) : 10, now, 0.02);
  }
  setFx(amounts: FxAmounts, beat: number, nextBeat: number): void {
    const ac = this.lp.context;
    const now = ac.currentTime;
    const a = (k: FxKind) => Math.max(0, Math.min(1, amounts[k] || 0));
    const level: Record<Exclude<FxKind, 'gate'>, number> = { echo: 0.9, pingpong: 0.9, reverb: 1.4, flanger: 0.9, phaser: 1, crush: 0.9 };
    for (const k of Object.keys(this.wet) as Exclude<FxKind, 'gate'>[]) this.wet[k].gain.setTargetAtTime(a(k) * level[k], now, 0.03);
    this.dry.gain.setTargetAtTime(1 - 0.85 * a('crush'), now, 0.03);
    const len = Math.min(2.4, Math.max(0.05, beat));
    // a dotted eighth: the classic DJ echo; ping-pong bounces on the 8th notes
    this.echo.delayTime.setTargetAtTime(Math.min(2.4, len * 0.75), now, 0.05);
    this.pingpong.setTime(len * 0.5);
    // gate: a square wave on the 8th notes, started on the next beat so it chops in time
    const g = a('gate');
    const key = g > 0 ? `${len.toFixed(4)}` : '';
    if (key !== this.gateKey) {
      this.gateKey = key;
      this.gateOsc?.stop();
      this.gateOsc?.disconnect();
      this.gateOsc = null;
      if (g > 0) {
        const osc = (ac as AudioContext).createOscillator();
        osc.type = 'square';
        osc.frequency.value = 2 / len;
        osc.connect(this.gateDepth);
        osc.start(now + Math.max(0, Math.min(len, nextBeat)));
        this.gateOsc = osc;
      }
    }
    this.gate.gain.setTargetAtTime(1 - g / 2, now, 0.01);
    this.gateDepth.gain.setTargetAtTime(g / 2, now, 0.01);
  }
  setKey(semitones: number): void {
    const s = Math.max(-12, Math.min(12, semitones));
    this.shifter.setSemitones(s);
    const now = this.lp.context.currentTime;
    this.shifted.gain.setTargetAtTime(s ? 1 : 0, now, 0.02);
    this.unshifted.gain.setTargetAtTime(s ? 0 : 1, now, 0.02);
  }
  scratch(v: number | null): void {
    scratchElement(this.el, v, this.rate, this.keyLock);
  }
  setPfl(on: boolean): void {
    this.pfl.gain.value = on ? 1 : 0;
  }
  brake(): void {
    if (!this.playing) return;
    brakeElement(this.el, this.keyLock, () => this.pause());
  }
  /** −26 dB on a band "kills" it. */
  setEq(band: EqBand, db: number): void {
    this.eq[band].gain.value = Math.max(-26, Math.min(6, db));
  }
  setVolume(v: number): void {
    this.fader.gain.value = Math.max(0, Math.min(1, v));
  }
  setCrossfade(g: number): void {
    this.xfade.gain.value = g;
  }
  /** How loud the song itself is right now in the bass (<250 Hz), mids and highs (>4 kHz), 0–1 each. */
  bands(): { low: number; mid: number; high: number } {
    this.spectrum.getByteFrequencyData(this.specBuf);
    const hz = this.spectrum.context.sampleRate / this.spectrum.fftSize;
    let l = 0, m = 0, h = 0, nl = 0, nm = 0, nh = 0;
    for (let i = 1; i < this.specBuf.length; i++) {
      const f = i * hz;
      const v = this.specBuf[i] / 255;
      if (f < 250) (l += v), nl++;
      else if (f < 4000) (m += v), nm++;
      else if (f < 16000) (h += v), nh++;
    }
    const curve = (x: number) => Math.min(1, Math.pow(x, 1.6) * 1.9);
    return { low: curve(l / Math.max(1, nl)), mid: curve(m / Math.max(1, nm)), high: curve(h / Math.max(1, nh)) };
  }

  private readonly rawBuf = new Float32Array(1024);
  /** Loudness of the song itself right now (before EQ and faders), bass counted double: for live tempo detection. */
  energy(): number {
    this.spectrum.getFloatTimeDomainData(this.rawBuf);
    let sum = 0;
    for (let i = 0; i < this.rawBuf.length; i++) sum += this.rawBuf[i] * this.rawBuf[i];
    const low = this.bands().low;
    return sum / this.rawBuf.length + 0.05 * low * low;
  }

  /** Loudness after the deck's fader and EQ, 0–1, for the level meter. */
  level(): number {
    this.analyser.getFloatTimeDomainData(this.meterBuf);
    let sum = 0;
    for (let i = 0; i < this.meterBuf.length; i++) sum += this.meterBuf[i] * this.meterBuf[i];
    return Math.min(1, Math.sqrt(sum / this.meterBuf.length) * 2.4);
  }
}

const quiet = { low: 0, mid: 0, high: 0 };

/** Volume for a deck outside Web Audio: the browser / YouTube cap it at 100 %. */
function outsideVolume(fader: number, xfade: number): number {
  return Math.max(0, Math.min(1, fader * xfade * masterLevel * duck));
}

/**
 * A deck for songs whose audio the page may not read (Jamendo, Archive…): an ordinary <audio>
 * element. Pitch and key lock work; EQ cannot (it needs the raw audio).
 */
export class PlainDeck implements DjDeck {
  readonly kind = 'plain' as const;
  readonly el = new Audio();
  track: Track | null = null;
  cue = 0;
  onFail: (() => void) | null = null;
  private fader = 0.85;
  private xf = 1;

  constructor() {
    this.el.preload = 'auto';
    this.el.addEventListener('error', () => this.el.getAttribute('src') && this.onFail?.());
    outsideDecks.add(this);
  }
  applyVolume(): void {
    this.el.volume = outsideVolume(this.fader, this.xf);
  }
  load(track: Track): void {
    this.track = track;
    this.cue = 0;
    this.el.src = track.streamUrl;
    this.el.load();
  }
  async play(): Promise<void> {
    this.applyVolume();
    await this.el.play();
  }
  pause(): void {
    this.el.pause();
  }
  get playing(): boolean {
    return !this.el.paused && !this.el.ended;
  }
  get position(): number {
    return this.el.currentTime || 0;
  }
  get duration(): number {
    return Number.isFinite(this.el.duration) ? this.el.duration : this.track?.duration || 0;
  }
  seek(t: number): void {
    const d = this.duration;
    this.el.currentTime = Math.max(0, d ? Math.min(d - 0.05, t) : t);
  }
  private keyLock = true;
  private rate = 1;
  setRate(rate: number, keyLock: boolean): void {
    this.keyLock = keyLock;
    this.rate = Math.max(0.5, Math.min(1.5, rate));
    this.el.preservesPitch = keyLock;
    this.el.playbackRate = this.rate;
  }
  setEq(): void {}
  setFilter(): void {}
  setFx(): void {}
  setKey(): void {}
  setPfl(): void {}
  scratch(v: number | null): void {
    scratchElement(this.el, v, this.rate, this.keyLock);
  }
  brake(): void {
    if (this.playing) brakeElement(this.el, this.keyLock, () => this.pause());
  }
  setVolume(v: number): void {
    this.fader = Math.max(0, Math.min(1, v));
    this.applyVolume();
  }
  setCrossfade(g: number): void {
    this.xf = g;
    this.applyVolume();
  }
  bands() {
    return quiet;
  }
  /** The audio cannot be measured: the meter shows the level the faders send out. */
  level(): number {
    return this.playing ? outsideVolume(this.fader, this.xf) * 0.8 : 0;
  }
}

const YT_PLAYING = 1;
const YT_BUFFERING = 3;

/**
 * A deck for YouTube songs: YouTube's official IFrame player, shown on the deck (YouTube's rules
 * require the player to stay visible). Volume, crossfader, seek and cue work through the player;
 * EQ, pitch and a real waveform do not (YouTube's audio cannot be read or changed by the page).
 */
export class YtDeck implements DjDeck {
  readonly kind = 'youtube' as const;
  track: Track | null = null;
  cue = 0;
  onFail: (() => void) | null = null;
  private player: YTPlayer | null = null;
  private job: Promise<YTPlayer> | null = null;
  private state = -1;
  private fader = 0.85;
  private xf = 1;
  private loadedId: string | null = null;
  private wantPlay = false;
  private retried = false;

  /** `hostId`: the element on the deck the player is drawn in. */
  constructor(private readonly hostId: string) {
    outsideDecks.add(this);
  }

  private ensure(): Promise<YTPlayer> {
    this.job ??= loadYouTubeApi()
      .then(
        (YT) =>
          new Promise<YTPlayer>((resolve, reject) => {
            const host = document.getElementById(this.hostId);
            if (!host) return reject(new Error('deck video area missing'));
            const mount = document.createElement('div');
            host.replaceChildren(mount);
            const p = new YT.Player(mount, {
              width: '100%',
              height: '100%',
              playerVars: { playsinline: 1, rel: 0, modestbranding: 1, disablekb: 1, origin: window.location.origin },
              events: {
                onReady: () => {
                  this.player = p;
                  this.applyVolume();
                  resolve(p);
                },
                onStateChange: (e: { data: number }) => (this.state = e.data),
                onError: () => {
                  this.state = -1;
                  // one more try with a fresh load of the video (a cued video sometimes refuses to start)
                  const t = this.track;
                  if (t && this.wantPlay && !this.retried) {
                    this.retried = true;
                    this.loadedId = t.providerTrackId;
                    p.loadVideoById(t.providerTrackId);
                    this.state = YT_BUFFERING;
                    return;
                  }
                  this.onFail?.();
                },
              },
            });
          }),
      )
      .catch((e: Error) => {
        this.job = null;
        throw e;
      });
    return this.job;
  }

  /** Start YouTube's player before the first song, so loading one is quick. */
  prepare(): void {
    this.ensure().catch(() => undefined);
  }

  applyVolume(): void {
    if (!this.player) return;
    this.player.unMute?.();
    this.player.setVolume(Math.round(outsideVolume(this.fader, this.xf) * 100));
  }

  load(track: Track): void {
    this.track = track;
    this.cue = 0;
    this.state = -1;
    this.wantPlay = false;
    this.retried = false;
    this.ensure()
      .then((p) => {
        if (this.track !== track) return;
        this.loadedId = track.providerTrackId;
        p.cueVideoById(track.providerTrackId);
      })
      .catch(() => this.onFail?.());
  }
  async play(): Promise<void> {
    const track = this.track;
    this.wantPlay = true;
    const p = await this.ensure();
    if (!track || this.track !== track) return;
    this.applyVolume();
    if (this.loadedId !== track.providerTrackId) {
      this.loadedId = track.providerTrackId;
      p.loadVideoById(track.providerTrackId);
    } else p.playVideo();
    this.state = YT_BUFFERING;
  }
  pause(): void {
    this.wantPlay = false;
    this.player?.pauseVideo();
  }
  /** Counts a song that is still buffering after play as playing, so auto mix does not give up. */
  get playing(): boolean {
    return this.state === YT_PLAYING || this.state === YT_BUFFERING;
  }
  get position(): number {
    return this.player?.getCurrentTime() || 0;
  }
  get duration(): number {
    return this.player?.getDuration() || this.track?.duration || 0;
  }
  seek(t: number): void {
    const d = this.duration;
    this.player?.seekTo(Math.max(0, d ? Math.min(d - 0.5, t) : t), true);
  }
  setRate(): void {}
  setEq(): void {}
  setFilter(): void {}
  setFx(): void {}
  setKey(): void {}
  setPfl(): void {}
  scratch(): void {}
  brake(): void {
    this.pause();
  }
  setVolume(v: number): void {
    this.fader = Math.max(0, Math.min(1, v));
    this.applyVolume();
  }
  setCrossfade(g: number): void {
    this.xf = g;
    this.applyVolume();
  }
  bands() {
    return quiet;
  }
  level(): number {
    return this.state === YT_PLAYING ? outsideVolume(this.fader, this.xf) * 0.8 : 0;
  }
  destroy(): void {
    outsideDecks.delete(this);
    this.player?.destroy();
    this.player = null;
    this.job = null;
  }
}

/** A song's waveform: loudness of the bass, mids and highs, `perSec` columns per second (each 0–1). */
export interface Waveform {
  perSec: number;
  low: Float32Array;
  mid: Float32Array;
  high: Float32Array;
  /** true = measured from the audio, false = drawn from the song's name (the audio could not be read) */
  real: boolean;
  /** Tempo found in the audio (beats per minute at normal speed), when it could be found. */
  bpm?: number;
  /** Time of the first beat, seconds: beats fall at firstBeat + n·60/bpm. */
  firstBeat?: number;
  /** The song's musical key, when it could be heard. */
  key?: MusicalKey;
}


const WAVE_RATE = 8000;
const PER_SEC = 40;
const cache = new Map<string, Promise<Waveform | null>>();

/**
 * The real waveform of a song: the file is downloaded once (the same stream the deck plays),
 * decoded at a low sample rate and split into bass / mid / high with simple filters.
 * Returns null when the audio cannot be read (no CORS, network error, too long).
 */
export function waveformOf(track: Track): Promise<Waveform | null> {
  const key = `${track.provider}:${track.providerTrackId}`;
  let job = cache.get(key);
  if (!job) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 40_000);
    job = (async () => {
      try {
        if (!djMixable(track) || (track.duration && track.duration > 15 * 60)) return null;
        let bytes: ArrayBuffer | null = null;
        for (const url of await audioSources(track)) {
          const res = await fetch(url, { mode: 'cors', signal: ctrl.signal }).catch(() => null);
          if (res?.ok && /audio|octet-stream/.test(res.headers.get('content-type') ?? 'audio')) {
            bytes = await res.arrayBuffer();
            break;
          }
        }
        clearTimeout(timer);
        if (!bytes) return null;
        const seconds = track.duration || 600;
        const off = new OfflineAudioContext(1, Math.ceil(WAVE_RATE * (seconds + 5)), WAVE_RATE);
        const buf = await off.decodeAudioData(bytes);
        return analyse(buf);
      } catch {
        return null;
      }
    })();
    cache.set(key, job);
    if (cache.size > 12) cache.delete(cache.keys().next().value as string);
  }
  return job;
}

function analyse(buf: AudioBuffer): Waveform {
  const sr = buf.sampleRate;
  const n = buf.length;
  const chans = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c));
  const step = Math.max(1, Math.floor(sr / PER_SEC));
  const cols = Math.ceil(n / step);
  const low = new Float32Array(cols);
  const mid = new Float32Array(cols);
  const high = new Float32Array(cols);
  // one-pole filters: below ~200 Hz is bass, above ~2 kHz is highs, the rest is mids
  const aLow = 1 - Math.exp((-2 * Math.PI * 200) / sr);
  const aHigh = 1 - Math.exp((-2 * Math.PI * 2000) / sr);
  let lpLow = 0;
  let lpHigh = 0;
  // onset envelope for the tempo: log energy (bass counted double) per frame, rises only
  const envStep = Math.max(1, Math.floor(sr / ENV_RATE));
  const onset = new Float32Array(Math.ceil(n / envStep));
  let envAcc = 0;
  let envN = 0;
  let envPrev = 0;
  let envI = 0;
  for (let c = 0; c < cols; c++) {
    let sl = 0;
    let sm = 0;
    let sh = 0;
    const end = Math.min(n, (c + 1) * step);
    for (let i = c * step; i < end; i++) {
      let x = 0;
      for (const ch of chans) x += ch[i];
      x /= chans.length;
      lpLow += aLow * (x - lpLow);
      lpHigh += aHigh * (x - lpHigh);
      const b = lpLow;
      const m = lpHigh - lpLow;
      const h = x - lpHigh;
      sl += b * b;
      sm += m * m;
      sh += h * h;
      envAcc += x * x + 2 * b * b;
      if (++envN === envStep) {
        const e = Math.log(1 + 1000 * (envAcc / envStep));
        onset[envI++] = Math.max(0, e - envPrev);
        envPrev = e;
        envAcc = 0;
        envN = 0;
      }
    }
    const k = Math.max(1, end - c * step);
    low[c] = Math.sqrt(sl / k);
    mid[c] = Math.sqrt(sm / k);
    high[c] = Math.sqrt(sh / k);
  }
  const norm = (a: Float32Array) => {
    let max = 0;
    for (const v of a) if (v > max) max = v;
    if (max > 0) for (let i = 0; i < a.length; i++) a[i] = Math.min(1, a[i] / max);
  };
  norm(low);
  norm(mid);
  norm(high);
  const beat = detectBeat(onset.subarray(0, envI), sr / envStep);
  const key = detectKey(chans[0], sr);
  return { perSec: PER_SEC, low, mid, high, real: true, ...(beat ?? {}), ...(key && key.confidence > 0.02 ? { key } : {}) };
}

/** A stand-in waveform drawn from the song's name while the real one loads (or when it cannot be read). */
export function sketchWaveform(track: Track, seconds: number): Waveform {
  let h = 2166136261;
  const key = `${track.provider}:${track.providerTrackId}`;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619) >>> 0;
  const rnd = () => {
    h = (Math.imul(h, 1103515245) + 12345) >>> 0;
    return (h >>> 8) / 16777216;
  };
  const bpm = 84 + Math.floor(rnd() * 56);
  const cols = Math.max(1, Math.ceil((seconds || 240) * PER_SEC));
  const low = new Float32Array(cols);
  const mid = new Float32Array(cols);
  const high = new Float32Array(cols);
  let m = 0.5;
  for (let c = 0; c < cols; c++) {
    const t = c / PER_SEC;
    const beat = (t * bpm) / 60;
    const phase = beat - Math.floor(beat);
    if (c % PER_SEC === 0) m = 0.35 + 0.5 * rnd();
    low[c] = (0.25 + 0.75 * Math.exp(-phase * 5)) * (0.6 + 0.4 * m);
    mid[c] = m * (0.7 + 0.3 * rnd());
    high[c] = (0.15 + 0.5 * Math.exp(-((beat + 0.5) % 1) * 8)) * (0.5 + 0.5 * rnd());
  }
  return { perSec: PER_SEC, low, mid, high, real: false };
}
