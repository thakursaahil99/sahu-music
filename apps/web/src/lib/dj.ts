import { AudiusProvider } from '@sahu/api';
import type { Track } from '@sahu/models';
import { env } from './config';
import { loadApi as loadYouTubeApi, type YTPlayer } from './engines';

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
 * DJ MODE AUDIO: two decks mixed in the browser with the Web Audio API.
 *
 *   deck A: <audio> → low shelf → mid peak → high shelf → channel fader → crossfader A ┐
 *                                                                                     ├→ master → speakers
 *   deck B: <audio> → low shelf → mid peak → high shelf → channel fader → crossfader B ┘
 *
 * Each deck also has an analyser (level meter). Only sources that allow other sites to read their
 * audio (CORS) can go through Web Audio: Audius does (Access-Control-Allow-Origin: *).
 * Other songs still play on a deck, outside Web Audio, with volume / crossfader / seek but no EQ:
 *   YouTube songs → YtDeck (YouTube's official IFrame player, shown on the deck)
 *   other full songs (Jamendo, Archive…) → PlainDeck (an ordinary <audio> element)
 * Audio is streamed, never stored.
 */

let ctx: AudioContext | null = null;
let master: GainNode | null = null;

/** The shared audio context, created on the first tap (browsers only allow sound after one). */
export function audioContext(): AudioContext {
  if (!ctx) {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = new Ctx({ latencyHint: 'interactive' });
    master = ctx.createGain();
    master.gain.value = masterLevel;
    master.connect(ctx.destination);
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

/** Equal-power crossfader: position 0 = only A, 1 = only B, 0.5 = both at full. */
export function crossfadeGains(pos: number): [number, number] {
  const p = Math.max(0, Math.min(1, pos));
  const a = Math.min(1, Math.cos((p * Math.PI) / 2) * Math.SQRT2);
  const b = Math.min(1, Math.sin((p * Math.PI) / 2) * Math.SQRT2);
  return [a, b];
}

export type EqBand = 'low' | 'mid' | 'high';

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
  track: Track | null = null;
  cue = 0;
  /** The other addresses of this song still to try when one fails. */
  private fallbacks: string[] = [];
  private tried = 0;
  /** Called when every address of the song failed. */
  onFail: (() => void) | null = null;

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
    this.source.connect(this.spectrum);
    this.source.connect(low).connect(mid).connect(high).connect(this.fader).connect(this.xfade).connect(master!);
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
    this.el.preservesPitch = keyLock;
    this.el.playbackRate = Math.max(0.5, Math.min(1.5, rate));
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
  return Math.max(0, Math.min(1, fader * xfade * masterLevel));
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
  setRate(rate: number, keyLock: boolean): void {
    this.el.preservesPitch = keyLock;
    this.el.playbackRate = Math.max(0.5, Math.min(1.5, rate));
  }
  setEq(): void {}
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
  return { perSec: PER_SEC, low, mid, high, real: true };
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
