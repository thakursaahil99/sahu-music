'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { trackKey, type Track } from '@sahu/models';
import { formatDuration } from '@sahu/shared';
import { Artwork } from '@/components/Artwork';
import { Icon } from '@/components/icons';
import {
  crossfadeGains,
  Deck,
  deckKindFor,
  FX_KINDS,
  FX_LABELS,
  noFx,
  PlainDeck,
  setMasterVolume,
  sketchWaveform,
  waveformOf,
  YtDeck,
  type DeckKind,
  type DjDeck,
  type EqBand,
  type FxAmounts,
  type FxKind,
  type Waveform,
  type XfadeCurve,
} from '@/lib/dj';
import { PADS, playPad, setSamplerVolume, type PadId } from '@/lib/dj-sampler';
import { detectBeat } from '@/lib/beat';
import { camelot, keyName, keysMatch, semitonesTo, shiftKey } from '@/lib/key';
import { usePlayer } from '@/lib/player';
import { CUE_COLORS, OverviewWave, ScrollingWave, type Marks } from './DjWaveCanvas';
import { DjLibrary, type Side } from './DjLibrary';
import { DjBooth } from './DjBooth';
import { DjMidi, type MidiAction } from './DjMidi';

const ALL: Side[] = ['A', 'B', 'C', 'D'];
const ACCENT: Record<Side, string> = { A: '#ff2d2d', B: '#ffffff', C: '#ffd166', D: '#06d6a0' };
/** A and C sit on the crossfader's left, B and D on its right. */
const isLeft = (s: Side) => s === 'A' || s === 'C';
const pairOf = (s: Side): Side => ({ A: 'B', B: 'A', C: 'D', D: 'C' }) [s] as Side;
const HOT_CUES = 8;
const LOOP_BEATS = [1, 2, 4, 8, 16];
const ROLLS: [number, string][] = [
  [0.125, '⅛'],
  [0.25, '¼'],
  [0.5, '½'],
  [1, '1'],
];
const JUMPS = [1, 4, 8, 16, 32];
const PITCH_RANGES = [8, 16, 50] as const;
type PitchRange = (typeof PITCH_RANGES)[number];
const MIX_LENGTHS = [4, 8, 16, 32];

interface Loop {
  start: number;
  end: number;
  /** length in beats (0 = set by hand with IN / OUT) */
  beats: number;
  /** a loop roll: lasts while the pad is held, then the song carries on where it would have been */
  roll?: boolean;
}

interface DeckUi {
  track: Track | null;
  wave: Waveform | null;
  waveReal: boolean;
  pitch: number; // percent, −range..+range
  pitchRange: PitchRange;
  keyLock: boolean;
  /** key shift in semitones (tempo stays) */
  keyShift: number;
  eq: Record<EqBand, number>;
  volume: number;
  /** −1 low-pass … 0 off … +1 high-pass */
  filter: number;
  /** each effect's level (kept while it is off) */
  fx: FxAmounts;
  fxOn: Record<FxKind, boolean>;
  /** the effect the Amount knob turns */
  fxFocus: FxKind;
  hotCues: (number | null)[];
  loop: Loop | null;
  loopIn: number | null;
  /** tempo tapped by hand (at normal speed) and where its beats fall */
  tap: { bpm: number; first: number } | null;
  /** tempo measured from the sound while the deck plays (when the song could not be analysed up front) */
  liveBeat: { bpm: number; first: number } | null;
  /** the song could not be downloaded for analysis (slow or blocked): the tempo is measured live instead */
  waveFailed: boolean;
  /** ×2 / ÷2 correction of the detected tempo */
  bpmScale: number;
  /** slip: after a loop or scratch the song carries on where it would have been */
  slip: boolean;
  /** vinyl: touching the record scratches it (off: the wheel bends the tempo, like a CD player) */
  vinyl: boolean;
  /** heard in the headphones */
  pfl: boolean;
}
const fxOff = (): Record<FxKind, boolean> => ({ echo: false, pingpong: false, reverb: false, flanger: false, phaser: false, crush: false, gate: false });
const emptyDeck = (): DeckUi => ({
  track: null,
  wave: null,
  waveReal: false,
  pitch: 0,
  pitchRange: 8,
  keyLock: true,
  keyShift: 0,
  eq: { low: 0, mid: 0, high: 0 },
  volume: 0.85,
  filter: 0,
  fx: { ...noFx(), echo: 0.5, pingpong: 0.5, reverb: 0.5, flanger: 0.6, phaser: 0.7, crush: 0.6, gate: 0.85 },
  fxOn: fxOff(),
  fxFocus: 'echo',
  hotCues: Array(HOT_CUES).fill(null),
  loop: null,
  loopIn: null,
  tap: null,
  liveBeat: null,
  waveFailed: false,
  bpmScale: 1,
  slip: false,
  vinyl: true,
  pfl: false,
});
const amountsOf = (u: DeckUi): FxAmounts => {
  const a = noFx();
  for (const k of FX_KINDS) a[k] = u.fxOn[k] ? u.fx[k] : 0;
  return a;
};

/** The deck's beat grid at normal speed: from the whole song's audio, else tapped by hand, else measured live. */
function gridOf(u: DeckUi): { bpm: number; first: number; source: 'audio' | 'tap' | 'live' } | null {
  if (u.waveReal && u.wave?.bpm) return { bpm: u.wave.bpm * u.bpmScale, first: u.wave.firstBeat ?? 0, source: 'audio' };
  if (u.tap) return { ...u.tap, source: 'tap' };
  if (u.liveBeat) return { bpm: u.liveBeat.bpm * u.bpmScale, first: u.liveBeat.first, source: 'live' };
  return null;
}

/** The key you hear: the song's key, moved by the key shift and (without key lock) by the pitch fader. */
function heardKey(u: DeckUi, kind: DeckKind) {
  const k = u.waveReal ? u.wave?.key : undefined;
  if (!k || kind !== 'audio') return null;
  const byPitch = u.keyLock ? 0 : 12 * Math.log2(1 + u.pitch / 100);
  return shiftKey(k, u.keyShift + byPitch);
}

/** Live tempo detection: an onset envelope filled in as the song plays (bins of song time). */
const LIVE_RATE = 50;
interface LiveEnv {
  onset: Float32Array;
  lo: number;
  hi: number;
  lastBin: number;
  prevE: number;
  lastTry: number;
  tries: number;
  /** how convincing the tempo shown is (confidence × √seconds of music it was measured on) */
  score: number;
}
const newEnv = (): LiveEnv => ({ onset: new Float32Array(LIVE_RATE * 60 * 20), lo: -1, hi: -1, lastBin: -1, prevE: 0, lastTry: 0, tries: 0, score: 0 });
const rateOf = (u: DeckUi, kind: DeckKind) => (kind === 'youtube' ? 1 : 1 + u.pitch / 100);
/** Seconds per beat in song time (120 BPM when the tempo is not known). */
const beatLen = (u: DeckUi) => 60 / (gridOf(u)?.bpm || 120);

/** Live values read from the decks on every animation frame. */
interface Live {
  pos: number;
  dur: number;
  playing: boolean;
  level: number;
  cue: number;
}
const noLive: Live = { pos: 0, dur: 0, playing: false, level: 0, cue: 0 };
type Tab = 'songs' | Side | 'mixer' | 'pads' | 'more';

/** Height of the app's sticky top bar (the DJ console sticks just under it). */
function useStickyTop(): number {
  const [h, setH] = useState(0);
  useEffect(() => {
    const measure = () => {
      const bar = [...document.querySelectorAll<HTMLElement>('#main > header')].find((e) => e.offsetHeight > 0);
      setH(bar?.offsetHeight ?? 0);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);
  return h;
}

const perSide = <T,>(make: () => T): Record<Side, T> => ({ A: make(), B: make(), C: make(), D: make() });

export function DjView() {
  const player = usePlayer();
  /** The deck each side plays right now; `pool` keeps every kind made so far for reuse. */
  const decks = useRef<Partial<Record<Side, DjDeck>>>({});
  const pool = useRef<Record<Side, Partial<Record<DeckKind, DjDeck>>>>(perSide(() => ({})));
  const [ui, setUi] = useState<Record<Side, DeckUi>>(perSide(emptyDeck));
  const [live, setLive] = useState<Record<Side, Live>>(perSide(() => noLive));
  const [four, setFour] = useState(false);
  /** phones show one part at a time under the deck console */
  const [tab, setTab] = useState<Tab>('songs');
  const mob = (t: Tab) => (tab === t ? '' : 'max-md:hidden');
  const stickTop = useStickyTop();
  const sides: Side[] = four ? ALL : ['A', 'B'];
  const sidesRef = useRef(sides);
  sidesRef.current = sides;
  const [xfade, setXfade] = useState(0.5);
  const [curve, setCurve] = useState<XfadeCurve>('smooth');
  const [masterVol, setMasterVol] = useState(0.9);
  const [mixing, setMixing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** auto mix: the songs still to play, and whether the decks mix them by themselves */
  const [queue, setQueue] = useState<Track[]>([]);
  const queueRef = useRef(queue);
  queueRef.current = queue;
  const [autoOn, setAutoOn] = useState(false);
  const autoRef = useRef(autoOn);
  autoRef.current = autoOn;
  const [mixLen, setMixLen] = useState(8);
  const mixLenRef = useRef(mixLen);
  mixLenRef.current = mixLen;
  const uiRef = useRef(ui);
  uiRef.current = ui;
  /** The last waveform column measured live on each deck. */
  const measured = useRef<Record<Side, number>>(perSide(() => -1));
  const lastLoopJump = useRef<Record<Side, number>>(perSide(() => 0));
  const taps = useRef<Record<Side, number[]>>(perSide(() => []));
  const liveEnv = useRef<Record<Side, LiveEnv>>(perSide(newEnv));
  /** slip: where the song would be now if the loop / scratch had not happened */
  const shadow = useRef<Partial<Record<Side, { pos: number; t: number; rate: number }>>>({});
  const xfadeRef = useRef(xfade);
  xfadeRef.current = xfade;
  const curveRef = useRef(curve);
  curveRef.current = curve;
  const masterRef = useRef(masterVol);
  masterRef.current = masterVol;

  /** Seconds (as heard) until this deck's next beat. */
  const nextBeat = (u: DeckUi, d: DjDeck) => {
    const g = gridOf(u);
    if (!g) return 0;
    const len = 60 / g.bpm;
    const ph = ((((d.position - g.first) / len) % 1) + 1) % 1;
    return ((1 - ph) * len) / rateOf(u, d.kind);
  };

  /** Sends every setting of one side to its deck. */
  const applyAll = useCallback((side: Side, d: DjDeck) => {
    const u = uiRef.current[side];
    d.setVolume(u.volume);
    d.setRate(rateOf(u, d.kind), u.keyLock);
    (Object.keys(u.eq) as EqBand[]).forEach((b) => d.setEq(b, u.eq[b]));
    d.setFilter(u.filter);
    d.setFx(amountsOf(u), beatLen(u) / rateOf(u, d.kind), nextBeat(u, d));
    d.setKey(u.keyShift);
    d.setPfl(u.pfl);
    const [ga, gb] = crossfadeGains(xfadeRef.current, curveRef.current);
    d.setCrossfade(isLeft(side) ? ga : gb);
  }, []);

  /**
   * The deck that plays this kind of song on one side, made on the first tap (browsers only start
   * sound after a user action) and set to the side's faders. Becomes the side's active deck.
   */
  const deck = useCallback(
    (side: Side, kind: DeckKind): DjDeck => {
      let d = pool.current[side][kind];
      if (!d) {
        d = kind === 'audio' ? new Deck() : kind === 'youtube' ? new YtDeck(`dj-yt-${side}`) : new PlainDeck();
        d.onFail = () =>
          setNotice(
            kind === 'youtube'
              ? `Deck ${side}: YouTube would not play this video here (the owner may block other sites). Try another one.`
              : `Deck ${side}: this song could not be loaded. Try another one.`,
          );
        pool.current[side][kind] = d;
        setMasterVolume(masterRef.current);
      }
      applyAll(side, d);
      const was = decks.current[side];
      if (was && was !== d) was.pause();
      decks.current[side] = d;
      return d;
    },
    [applyAll],
  );

  // the decks follow the crossfader (and its curve) and the master volume
  useEffect(() => {
    const [ga, gb] = crossfadeGains(xfade, curve);
    for (const s of ALL) decks.current[s]?.setCrossfade(isLeft(s) ? ga : gb);
  }, [xfade, curve]);
  useEffect(() => {
    if (Object.keys(decks.current).length) setMasterVolume(masterVol);
  }, [masterVol]);

  // four decks off: C and D stop and empty
  useEffect(() => {
    if (four) return;
    setTab((t) => (t === 'C' || t === 'D' ? 'A' : t));
    for (const s of ['C', 'D'] as Side[]) {
      for (const [k, d] of Object.entries(pool.current[s])) {
        d?.pause();
        if (d instanceof YtDeck) {
          d.destroy();
          delete pool.current[s][k as DeckKind];
        }
      }
      delete decks.current[s];
      if (uiRef.current[s].track) patch(s, emptyDeck());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [four]);

  // loops (checked on every frame, so they stay tight), positions, levels, the live waveform scan
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const frame = (t: number) => {
      raf = requestAnimationFrame(frame);
      const visible = sidesRef.current;
      for (const side of visible) {
        const d = decks.current[side];
        const loop = uiRef.current[side].loop;
        if (!d || !loop || !d.playing) continue;
        const pos = d.position;
        // YouTube answers a jump a moment later: do not jump twice for the same pass
        const guard = d.kind === 'youtube' ? 400 : Math.min(60, (loop.end - loop.start) * 600);
        if (pos >= loop.end && t - lastLoopJump.current[side] > guard) {
          lastLoopJump.current[side] = t;
          d.seek(loop.start + Math.min(0.05, pos - loop.end));
        }
      }
      // live tempo: the bass and loudness of what plays, every frame, until the tempo is known well
      for (const side of visible) {
        const d = decks.current[side];
        const u = uiRef.current[side];
        const env = liveEnv.current[side];
        if (!(d instanceof Deck) || !d.playing || (u.waveReal && u.wave?.bpm) || env.tries >= 6) continue;
        const bin = Math.floor(d.position * LIVE_RATE);
        if (bin === env.lastBin || bin < 0 || bin >= env.onset.length) continue;
        const e = Math.log(1 + 1000 * d.energy());
        const jumped = env.lastBin < 0 || bin < env.lastBin || bin - env.lastBin > 6; // a seek or a loop
        env.onset[bin] = jumped ? 0 : Math.max(0, e - env.prevE);
        env.prevE = e;
        env.lastBin = bin;
        if (env.lo < 0 || bin < env.lo) env.lo = bin;
        if (bin > env.hi) env.hi = bin;
        // first try after 12 s of music, then every 6 s with more of the song (the guess gets better)
        if (env.hi - env.lo > LIVE_RATE * 12 && t - env.lastTry > 6000) {
          env.lastTry = t;
          env.tries++;
          const found = detectBeat(env.onset.subarray(env.lo, env.hi + 1), LIVE_RATE);
          // a new reading replaces the shown one only when it is more convincing (no jumping tempo)
          const score = found ? found.confidence * Math.sqrt((env.hi - env.lo) / LIVE_RATE) : 0;
          if (found && score > env.score) {
            env.score = score;
            patch(side, { liveBeat: { bpm: found.bpm, first: found.firstBeat + env.lo / LIVE_RATE } });
          }
        }
      }
      if (t - last < 33) return; // the screen at ~30 fps is plenty
      last = t;
      // VirtualDJ-style live scan: what plays is measured and drawn into the waveform
      for (const side of visible) {
        const d = decks.current[side];
        const u = uiRef.current[side];
        if (!d || d.kind !== 'audio' || !d.playing || !u.wave || u.waveReal) continue;
        const i = Math.floor(d.position * u.wave.perSec);
        const prev = measured.current[side];
        const from = prev >= 0 && i > prev && i - prev < 20 ? prev + 1 : i;
        const b = d.bands();
        for (let k = from; k <= i && k < u.wave.low.length; k++) {
          u.wave.low[k] = b.low;
          u.wave.mid[k] = b.mid;
          u.wave.high[k] = b.high;
        }
        measured.current[side] = i;
      }
      const read = (side: Side): Live => {
        const d = decks.current[side];
        return d ? { pos: d.position, dur: d.duration, playing: d.playing, level: d.playing ? d.level() : 0, cue: d.cue } : noLive;
      };
      setLive(perSideFrom(read));
    };
    const perSideFrom = (f: (s: Side) => Live): Record<Side, Live> => ({ A: f('A'), B: f('B'), C: f('C'), D: f('D') });
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  // leaving DJ mode stops the decks
  useEffect(
    () => () => {
      for (const side of ALL)
        for (const d of Object.values(pool.current[side])) {
          d?.pause();
          if (d instanceof YtDeck) d.destroy();
        }
    },
    [],
  );

  const patch = (side: Side, p: Partial<DeckUi>) => {
    uiRef.current = { ...uiRef.current, [side]: { ...uiRef.current[side], ...p } };
    setUi((s) => ({ ...s, [side]: { ...s[side], ...p } }));
  };

  /** Auto mix bookkeeping: which A/B deck holds a queued song that has not played yet. */
  const fresh = useRef<Record<Side, boolean>>(perSide(() => false));

  const load = useCallback(
    (side: Side, track: Track) => {
      // a new song starts clean: no cues, loops, tempo or key shift from the last one
      patch(side, { pitch: 0, keyShift: 0, hotCues: Array(HOT_CUES).fill(null), loop: null, loopIn: null, tap: null, bpmScale: 1 });
      delete shadow.current[side];
      fresh.current[side] = false;
      const d = deck(side, deckKindFor(track));
      d.pause();
      d.load(track);
      const sketch = sketchWaveform(track, track.duration);
      measured.current[side] = -1;
      taps.current[side] = [];
      liveEnv.current[side] = newEnv();
      patch(side, { track, wave: sketch, waveReal: false, liveBeat: null, waveFailed: false });
      setNotice(null);
      waveformOf(track).then((w) => {
        const still = uiRef.current[side].track && trackKey(uiRef.current[side].track!) === trackKey(track);
        if (!w && still && deckKindFor(track) === 'audio') patch(side, { waveFailed: true });
        if (w && still) {
          patch(side, { wave: w, waveReal: true });
          const dd = decks.current[side];
          if (dd) applyAll(side, dd); // the echo and the gate follow the tempo just found
        }
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [deck, applyAll],
  );

  const togglePlay = async (side: Side) => {
    const d = decks.current[side];
    if (!d?.track) return;
    if (d.playing) {
      d.pause();
      if (autoRef.current && (side === 'A' || side === 'B')) {
        setAutoOn(false); // pausing by hand stops the auto mix (it would start the next song)
        setNotice('Auto mix paused. Press AUTO MIX ON to carry on with the queue.');
      }
    } else {
      if (player.isPlaying) player.toggle(); // the normal player stops while you DJ
      fresh.current[side] = false;
      try {
        await d.play();
      } catch (e) {
        // AbortError: the deck switched to another server for the same song; it carries on by itself
        if ((e as Error)?.name === 'NotAllowedError') setNotice(`Deck ${side}: the browser did not allow playback. Tap play again.`);
      }
    }
  };

  /** CUE: paused → set the cue point here; playing → jump back to the cue point and stop. */
  const cue = (side: Side) => {
    const d = decks.current[side];
    if (!d?.track) return;
    if (d.playing) {
      d.pause();
      d.seek(d.cue);
    } else d.cue = d.position;
  };

  /* ---------- slip ---------- */
  const slipStart = (side: Side, force = false) => {
    const d = decks.current[side];
    const u = uiRef.current[side];
    if (!d?.playing || shadow.current[side] || (!u.slip && !force)) return;
    shadow.current[side] = { pos: d.position, t: performance.now(), rate: rateOf(u, d.kind) };
  };
  const slipEnd = (side: Side) => {
    const s = shadow.current[side];
    if (!s) return;
    delete shadow.current[side];
    const d = decks.current[side];
    if (d?.playing) d.seek(s.pos + ((performance.now() - s.t) / 1000) * s.rate);
  };
  const endLoop = (side: Side) => {
    patch(side, { loop: null });
    slipEnd(side);
  };

  /** Hot cue pad: empty → remember this spot; set → jump to it (and make it the cue point when paused). */
  const hotCue = (side: Side, i: number, clear = false) => {
    const d = decks.current[side];
    if (!d?.track) return;
    const cues = [...uiRef.current[side].hotCues];
    if (clear) cues[i] = null;
    else if (cues[i] == null) cues[i] = d.position;
    else {
      d.seek(cues[i]!);
      if (!d.playing) d.cue = cues[i]!;
      return;
    }
    patch(side, { hotCues: cues });
  };

  /** Where a loop of `beats` beats starting "here" begins: on the grid, never ahead of the playhead. */
  const loopStartAt = (u: DeckUi, pos: number, beats: number) => {
    const g = gridOf(u);
    if (!g) return pos;
    const unit = beatLen(u) * Math.min(1, beats);
    const n = Math.floor((pos - g.first) / unit + 0.0001);
    return Math.max(0, g.first + n * unit);
  };

  /** Beat loop: starts on the nearest beat; the same button again leaves the loop. */
  const beatLoop = (side: Side, beats: number) => {
    const d = decks.current[side];
    const u = uiRef.current[side];
    if (!d?.track) return;
    if (u.loop && u.loop.beats === beats && !u.loop.roll) return endLoop(side);
    const start = loopStartAt(u, d.position, beats);
    slipStart(side);
    patch(side, { loop: { start, end: start + beats * beatLen(u), beats } });
  };
  /** Loop roll: a short loop while the pad is held; let go and the song is where it would have been. */
  const roll = (side: Side, beats: number | null) => {
    const d = decks.current[side];
    const u = uiRef.current[side];
    if (!d?.track) return;
    if (beats == null) {
      if (u.loop?.roll) endLoop(side);
      return;
    }
    if (!d.playing) return;
    slipStart(side, true);
    const start = loopStartAt(u, d.position, beats);
    patch(side, { loop: { start, end: start + beats * beatLen(u), beats, roll: true } });
  };
  const resizeLoop = (side: Side, k: number) => {
    const l = uiRef.current[side].loop;
    if (!l) return;
    const len = Math.max(0.05, (l.end - l.start) * k);
    patch(side, { loop: { ...l, end: l.start + len, beats: l.beats ? l.beats * k : 0 } });
  };
  const loopIn = (side: Side) => {
    const d = decks.current[side];
    if (d?.track) {
      if (uiRef.current[side].loop) endLoop(side);
      patch(side, { loopIn: d.position });
    }
  };
  const loopOut = (side: Side) => {
    const d = decks.current[side];
    const u = uiRef.current[side];
    if (!d?.track) return;
    if (u.loop) return endLoop(side); // OUT on a running loop = exit
    if (u.loopIn == null || d.position <= u.loopIn + 0.05) return setNotice(`Deck ${side}: press IN first, then OUT a little later.`);
    slipStart(side);
    patch(side, { loop: { start: u.loopIn, end: d.position, beats: 0 } });
    d.seek(u.loopIn);
  };

  const beatJump = (side: Side, beats: number) => {
    const d = decks.current[side];
    if (!d?.track) return;
    const u = uiRef.current[side];
    const by = beats * beatLen(u);
    d.seek(Math.max(0, d.position + by));
    // a loop moves with the jump
    if (u.loop) patch(side, { loop: { ...u.loop, start: u.loop.start + by, end: u.loop.end + by } });
  };

  /** TAP: tap along with the beat; four taps or more set the tempo. */
  const tap = (side: Side) => {
    const d = decks.current[side];
    if (!d?.track) return;
    const now = performance.now();
    const list = taps.current[side];
    if (list.length && now - list[list.length - 1] > 2000) list.length = 0;
    list.push(now);
    if (list.length > 8) list.shift();
    if (list.length < 4) return;
    const avg = (list[list.length - 1] - list[0]) / (list.length - 1);
    const u = uiRef.current[side];
    const bpm = 60000 / avg / rateOf(u, d.kind); // what you hear runs at the deck's speed
    const len = 60 / bpm;
    patch(side, { tap: { bpm: Math.round(bpm * 10) / 10, first: ((d.position % len) + len) % len }, bpmScale: 1 });
  };
  const scaleBpm = (side: Side, k: number) => {
    const u = uiRef.current[side];
    const g = gridOf(u);
    if (!g) return;
    if (g.source === 'tap') patch(side, { tap: { ...u.tap!, bpm: u.tap!.bpm * k } });
    else patch(side, { bpmScale: u.bpmScale * k });
  };

  /** The deck to sync to: another deck that plays (its partner across the crossfader first), else one with a song. */
  const partnerOf = (side: Side): Side => {
    const cands = sidesRef.current.filter((s) => s !== side && decks.current[s]?.track);
    const playing = cands.filter((s) => decks.current[s]!.playing);
    const pick = playing.length ? playing : cands;
    return pick.includes(pairOf(side)) ? pairOf(side) : (pick[0] ?? pairOf(side));
  };

  /** SYNC: this deck takes the other deck's tempo and lines its beats up with the other's. */
  const sync = (side: Side, quiet = false, to?: Side): boolean => {
    const os = to ?? partnerOf(side);
    const d = decks.current[side];
    const o = decks.current[os];
    const u = uiRef.current[side];
    const ou = uiRef.current[os];
    const g = gridOf(u);
    const og = gridOf(ou);
    if (!d?.track || !o?.track) return (quiet || setNotice('Sync: load a song on two decks.'), false);
    if (d.kind === 'youtube') return (quiet || setNotice(`Sync: YouTube’s player cannot change speed. Sync deck ${os} to deck ${side} instead.`), false);
    if (!g || !og) return (quiet || setNotice(`Sync needs the tempo of both songs. Tap TAP along with the beat on deck ${!g ? side : os} (4 taps or more).`), false);
    // the other deck's tempo, or half / double of it when that is closer (a 70 BPM song mixes with a 140 one)
    const heard = og.bpm * rateOf(ou, o.kind);
    const goal = [heard, heard / 2, heard * 2].reduce((a, b) => (Math.abs(b - g.bpm) < Math.abs(a - g.bpm) ? b : a));
    const target = goal / g.bpm;
    let pitch = Math.round((target - 1) * 1000) / 10;
    if (Math.abs(pitch) > 50) return (quiet || setNotice('Sync: the tempos are too far apart (more than 50 %).'), false);
    const range = PITCH_RANGES.find((r) => Math.abs(pitch) <= r) ?? 50;
    pitch = Math.max(-range, Math.min(range, pitch));
    applyDeck(side, { pitch, pitchRange: Math.max(range, u.pitchRange) as PitchRange });
    // beat phase: shift this deck so its beats land with the other deck's
    if (o.playing) {
      const myLen = 60 / g.bpm;
      const oLen = (60 / og.bpm) * (heard / goal); // a beat of the matched tempo, in the other song's time
      const myPh = ((((d.position - g.first) / myLen) % 1) + 1) % 1;
      const oPh = ((((o.position - og.first) / oLen) % 1) + 1) % 1;
      let diff = oPh - myPh;
      if (diff > 0.5) diff -= 1;
      if (diff < -0.5) diff += 1;
      if (Math.abs(diff) > 0.01) d.seek(d.position + diff * myLen);
    }
    return true;
  };

  /** KEY SYNC: shift this deck's key onto the other deck's (or its relative), so the two do not clash. */
  const keySync = (side: Side) => {
    const os = partnerOf(side);
    const d = decks.current[side];
    const o = decks.current[os];
    const mine = d ? heardKey(uiRef.current[side], d.kind) : null;
    const theirs = o ? heardKey(uiRef.current[os], o.kind) : null;
    if (!mine || !theirs) return setNotice('Key sync needs the key of both songs (Full mixer songs, once their audio has been read).');
    const by = semitonesTo(mine, theirs);
    applyDeck(side, { keyShift: Math.max(-6, Math.min(6, uiRef.current[side].keyShift + by)) });
  };

  /** Pitch bend: hold to push (+) or hold back (−) the deck by a few % to line up beats by ear. */
  const nudge = (side: Side, k: number) => {
    const d = decks.current[side];
    const u = uiRef.current[side];
    if (d && d.kind !== 'youtube') d.setRate(rateOf(u, d.kind) * (1 + k), u.keyLock);
  };

  /** Hands on the record. `v` = speed (seconds of music per second), `back` = seconds pulled back; null = let go. */
  const scratch = (side: Side, v: number | null, back = 0) => {
    const d = decks.current[side];
    if (!d?.track || d.kind === 'youtube') return;
    if (v === null) {
      d.scratch(null);
      slipEnd(side);
      return;
    }
    slipStart(side);
    if (back > 0) d.seek(Math.max(0, d.position - back));
    d.scratch(v);
  };

  /** Mix from the playing A/B deck into the other one: sync, start it and crossfade over `seconds`. */
  const runAutoMix = async (seconds = mixLenRef.current): Promise<boolean> => {
    const a = decks.current.A;
    const b = decks.current.B;
    const from: Side | null = a?.playing && !b?.playing ? 'A' : b?.playing && !a?.playing ? 'B' : null;
    if (!from) return (setNotice('Mix: play one of deck A / B and load a song on the other.'), false);
    const to: Side = from === 'A' ? 'B' : 'A';
    const next = decks.current[to];
    if (!next?.track) return (setNotice(`Mix: load a song on deck ${to} first.`), false);
    setMixing(true);
    fresh.current[to] = false;
    next.seek(next.cue);
    sync(to, true, from); // tempo match when both tempos are known
    next.play().catch(() => undefined); // may switch to a mirror server and carry on by itself
    // crossfade once the next song is really playing (a slow audio server can take a few seconds)
    const waitStart = performance.now();
    while (!next.playing && performance.now() - waitStart < 15_000) await new Promise((r) => setTimeout(r, 200));
    if (!next.playing) {
      setMixing(false);
      setNotice(`Mix: deck ${to} could not start. Try another song.`);
      return false;
    }
    sync(to, true, from); // and now the beats, too
    const start = xfadeRef.current;
    const end = to === 'B' ? 1 : 0;
    const t0 = performance.now();
    await new Promise<void>((done) => {
      const step = () => {
        const k = Math.min(1, (performance.now() - t0) / (seconds * 1000));
        setXfade(start + (end - start) * k);
        if (k < 1) requestAnimationFrame(step);
        else done();
      };
      requestAnimationFrame(step);
    });
    decks.current[from]?.pause();
    setMixing(false);
    return true;
  };

  // AUTO MIX: plays the queue on decks A and B, one song into the next, by itself
  const busy = useRef({ mixing: false, startedAt: 0 });
  const tick = useRef<() => void>(() => undefined);
  tick.current = () => {
    if (!autoRef.current || busy.current.mixing) return;
    const take = (): Track | null => {
      const [t, ...rest] = queueRef.current;
      if (!t) return null;
      queueRef.current = rest;
      setQueue(rest);
      return t;
    };
    const a = decks.current.A;
    const b = decks.current.B;
    const now = performance.now();
    const playing: Side | null = a?.playing ? 'A' : b?.playing ? 'B' : null;
    if (!playing) {
      if (now - busy.current.startedAt < 15_000) return; // the first song is still starting
      const side: Side = fresh.current.B && !fresh.current.A ? 'B' : 'A';
      if (!fresh.current[side]) {
        const t = take();
        if (!t) {
          setAutoOn(false);
          setNotice('Auto mix: the queue is done. Add more songs from a playlist.');
          return;
        }
        load(side, t);
      }
      fresh.current[side] = false;
      busy.current.startedAt = now;
      setXfade(side === 'A' ? 0 : 1);
      if (player.isPlaying) player.toggle();
      decks.current[side]?.play().catch(() => undefined);
      return;
    }
    busy.current.startedAt = 0;
    const next: Side = playing === 'A' ? 'B' : 'A';
    if (!fresh.current[next] && !decks.current[next]?.playing) {
      const t = take();
      if (t) {
        load(next, t);
        fresh.current[next] = true;
      }
    }
    const d = decks.current[playing]!;
    const left = d.duration - d.position;
    if (fresh.current[next] && d.duration > 0 && d.position > 5 && left <= mixLenRef.current + 1.5) {
      busy.current.mixing = true;
      void runAutoMix().finally(() => (busy.current.mixing = false));
    }
  };
  useEffect(() => {
    const id = setInterval(() => tick.current(), 400);
    return () => clearInterval(id);
  }, []);

  const addToQueue = (tracks: Track[], start: boolean) => {
    if (start) {
      queueRef.current = tracks;
      setQueue(tracks);
      fresh.current.A = fresh.current.B = false;
      busy.current.startedAt = 0;
      setAutoOn(true);
      setNotice(`Auto mix: ${tracks.length} songs queued. Decks A and B take turns, mixing ${mixLenRef.current} s into each next song.`);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      const next = [...queueRef.current, ...tracks];
      queueRef.current = next;
      setQueue(next);
      setNotice(tracks.length === 1 ? `Added “${tracks[0].title}” to the auto mix queue.` : `Added ${tracks.length} songs to the auto mix queue.`);
    }
  };

  // keyboard: deck A on the left of the keyboard, deck B on the right, sampler on the bottom row
  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keys.current = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement | null;
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    if (el && (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || (el.tagName === 'INPUT' && (el as HTMLInputElement).type !== 'range') || el.isContentEditable)) return;
    const k = e.key.toLowerCase();
    const map: Record<string, () => void> = {
      q: () => void togglePlay('A'),
      w: () => cue('A'),
      e: () => sync('A'),
      a: () => beatLoop('A', 4),
      p: () => void togglePlay('B'),
      o: () => cue('B'),
      i: () => sync('B'),
      l: () => beatLoop('B', 4),
      '1': () => hotCue('A', 0),
      '2': () => hotCue('A', 1),
      '3': () => hotCue('A', 2),
      '4': () => hotCue('A', 3),
      '7': () => hotCue('B', 0),
      '8': () => hotCue('B', 1),
      '9': () => hotCue('B', 2),
      '0': () => hotCue('B', 3),
      arrowleft: () => setXfade((x) => Math.max(0, Math.round((x - 0.1) * 10) / 10)),
      arrowright: () => setXfade((x) => Math.min(1, Math.round((x + 0.1) * 10) / 10)),
    };
    for (const pad of PADS) map[pad.key.toLowerCase()] = () => playPad(pad.id);
    const fn = map[k];
    if (!fn) return;
    // arrows on a focused slider move that slider instead
    if ((k === 'arrowleft' || k === 'arrowright') && el?.tagName === 'INPUT') return;
    e.preventDefault();
    fn();
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);

  // what a DJ controller can be taught to do
  const midiActions: MidiAction[] = [
    ...sides.flatMap((s): MidiAction[] => {
      const u = ui[s];
      const eqv = (v: number) => Math.round(v < 0.5 ? -26 + (v / 0.5) * 26 : ((v - 0.5) / 0.5) * 6);
      return [
        { id: `${s}.play`, label: 'Play / pause', group: `Deck ${s}`, kind: 'button', run: () => void togglePlay(s) },
        { id: `${s}.cue`, label: 'Cue', group: `Deck ${s}`, kind: 'button', run: () => cue(s) },
        { id: `${s}.sync`, label: 'Sync', group: `Deck ${s}`, kind: 'button', run: () => sync(s) },
        { id: `${s}.loop`, label: '4-beat loop', group: `Deck ${s}`, kind: 'button', run: () => beatLoop(s, 4) },
        ...[0, 1, 2, 3].map((i): MidiAction => ({ id: `${s}.hot${i}`, label: `Hot cue ${i + 1}`, group: `Deck ${s}`, kind: 'button', run: () => hotCue(s, i) })),
        { id: `${s}.vol`, label: 'Volume', group: `Deck ${s}`, kind: 'knob', run: (v) => applyDeck(s, { volume: v }) },
        { id: `${s}.pitch`, label: 'Pitch', group: `Deck ${s}`, kind: 'knob', run: (v) => applyDeck(s, { pitch: Math.round((v * 2 - 1) * u.pitchRange * 10) / 10 }) },
        { id: `${s}.filter`, label: 'Filter', group: `Deck ${s}`, kind: 'knob', run: (v) => applyDeck(s, { filter: Math.abs(v * 2 - 1) < 0.04 ? 0 : v * 2 - 1 }) },
        { id: `${s}.high`, label: 'EQ high', group: `Deck ${s}`, kind: 'knob', run: (v) => applyDeck(s, { eq: { ...uiRef.current[s].eq, high: eqv(v) } }) },
        { id: `${s}.mid`, label: 'EQ mid', group: `Deck ${s}`, kind: 'knob', run: (v) => applyDeck(s, { eq: { ...uiRef.current[s].eq, mid: eqv(v) } }) },
        { id: `${s}.low`, label: 'EQ low', group: `Deck ${s}`, kind: 'knob', run: (v) => applyDeck(s, { eq: { ...uiRef.current[s].eq, low: eqv(v) } }) },
      ];
    }),
    { id: 'xfade', label: 'Crossfader', group: 'Mixer', kind: 'knob', run: (v) => setXfade(v) },
    { id: 'master', label: 'Master volume', group: 'Mixer', kind: 'knob', run: (v) => setMasterVol(v * 1.2) },
    { id: 'mixnow', label: 'Mix now', group: 'Mixer', kind: 'button', run: () => void runAutoMix() },
    ...PADS.map((p): MidiAction => ({ id: `pad.${p.id}`, label: p.label, group: 'Sampler', kind: 'button', run: () => playPad(p.id) })),
  ];

  const deckProps = (side: Side) => ({
    side,
    mobileHidden: tab !== side,
    ui: ui[side],
    live: live[side],
    partnerKey: (() => {
      const os = partnerOf(side);
      const o = ui[os];
      return o.track ? heardKey(o, deckKindFor(o.track)) : null;
    })(),
    onPlay: () => void togglePlay(side),
    onCue: () => cue(side),
    onSeek: (t: number) => decks.current[side]?.seek(t),
    onChange: (p: Partial<DeckUi>) => applyDeck(side, p),
    onHotCue: (i: number, clear: boolean) => hotCue(side, i, clear),
    onLoop: (beats: number) => beatLoop(side, beats),
    onRoll: (beats: number | null) => roll(side, beats),
    onLoopSize: (k: number) => resizeLoop(side, k),
    onLoopIn: () => loopIn(side),
    onLoopOut: () => loopOut(side),
    onJump: (beats: number) => beatJump(side, beats),
    onTap: () => tap(side),
    onScaleBpm: (k: number) => scaleBpm(side, k),
    onSync: () => sync(side),
    onKeySync: () => keySync(side),
    onNudge: (k: number) => nudge(side, k),
    onScratch: (v: number | null, back?: number) => scratch(side, v, back),
    onBrake: () => decks.current[side]?.brake(),
  });

  return (
    <div className="mx-auto max-w-[1500px]">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 md:mb-5 md:items-end md:gap-3">
        <div>
          <p className="hidden text-[11px] font-bold uppercase tracking-[0.3em] text-pulse md:block">SAHU MUSIC</p>
          <h1 className="font-display text-2xl font-extrabold text-white md:text-4xl">DJ Mode</h1>
          <p className="mt-1 hidden max-w-2xl text-sm text-white/55 md:block">
            Two or four decks with BPM, key, sync, hot cues, loops and rolls, scratch, slip, filter and seven effects; a mixer with EQ, crossfader and headphone cue; sampler, mic, mix recording, DJ controllers, and auto mix from playlists.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setFour(!four)} className={`chip ${four ? '!bg-pulse !text-white' : ''}`} aria-pressed={four}>
            {four ? '4 decks' : '2 decks'}
          </button>
          <button type="button" onClick={() => void runAutoMix()} disabled={mixing} className="btn-pulse !px-4 max-md:!py-2 max-md:text-sm md:!px-5">
            <Icon name="shuffle" size={16} /> {mixing ? 'Mixing…' : `Mix now (${mixLen} s)`}
          </button>
        </div>
      </div>

      {notice && (
        <p className="mb-4 flex items-start justify-between gap-3 rounded-xl bg-pulse/10 px-4 py-2.5 text-sm text-white ring-1 ring-pulse/40" role="status">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="shrink-0 text-white/60 hover:text-white" aria-label="Close message">
            ✕
          </button>
        </p>
      )}

      {/* phones: both decks and the crossfader always in view, the rest in tabs */}
      <div className="sticky z-10 -mx-1 mb-3 rounded-2xl bg-[#0b0b0b]/95 p-2 ring-1 ring-white/10 backdrop-blur md:hidden" style={{ top: stickTop }}>
        <div className="grid grid-cols-2 gap-2">
          {sides.map((s) => (
            <MiniDeck
              key={s}
              side={s}
              ui={ui[s]}
              live={live[s]}
              active={tab === s}
              onOpen={() => setTab(s)}
              onPlay={() => void togglePlay(s)}
              onCue={() => cue(s)}
              onSync={() => sync(s)}
              onSeek={(t) => decks.current[s]?.seek(t)}
            />
          ))}
        </div>
        <div className="mt-2 flex items-center gap-2 px-1">
          <span className="font-display text-xs font-extrabold" style={{ color: ACCENT.A }}>
            {four ? 'AC' : 'A'}
          </span>
          <input type="range" min={0} max={1} step={0.01} value={xfade} onChange={(e) => setXfade(Number(e.target.value))} onDoubleClick={() => setXfade(0.5)} aria-label="Crossfader (console)" className="dj-xfader min-w-0 flex-1" />
          <span className="font-display text-xs font-extrabold text-white">{four ? 'BD' : 'B'}</span>
        </div>
        <div className="no-scrollbar mt-1 flex gap-1.5 overflow-x-auto" role="tablist" aria-label="DJ sections">
          {(
            [
              ['songs', 'Songs'],
              ...sides.map((s) => [s, `Deck ${s}`]),
              ['mixer', 'Mixer'],
              ['pads', 'Sampler'],
              ['more', 'Rec · Mic · MIDI'],
            ] as [Tab, string][]
          ).map(([t, label]) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-bold ring-1 transition ${tab === t ? 'bg-pulse text-white ring-pulse' : 'bg-white/[0.06] text-white/75 ring-white/10'}`}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <AutoMixBar
        className={autoOn || tab === 'songs' ? '' : 'max-md:hidden'}
        on={autoOn}
        mixing={mixing}
        queue={queue}
        mixLen={mixLen}
        onToggle={() => {
          if (!autoOn && !queue.length && !fresh.current.A && !fresh.current.B) return setNotice('Auto mix: open a playlist below and press “Auto mix this playlist”, or add songs with +.');
          busy.current.startedAt = 0;
          setAutoOn(!autoOn);
        }}
        onLen={setMixLen}
        onRemove={(i) => {
          const next = queue.filter((_, k) => k !== i);
          queueRef.current = next;
          setQueue(next);
        }}
        onClear={() => {
          queueRef.current = [];
          setQueue([]);
        }}
      />

      {/* phones: one part at a time (tabs above); tablets: both decks side by side, the mixer below them;
          desktops: deck · mixer · deck */}
      <div className={`grid gap-4 md:grid-cols-2 ${four ? 'xl:grid-cols-[minmax(0,1fr)_19rem_minmax(0,1fr)]' : 'xl:grid-cols-[minmax(0,1fr)_15rem_minmax(0,1fr)]'}`}>
        <DeckPanel {...deckProps('A')} />
        <Mixer
          className={`${mob('mixer')} md:order-last md:col-span-2 xl:order-none xl:col-span-1`}
          sides={sides}
          xfade={xfade}
          setXfade={setXfade}
          curve={curve}
          setCurve={setCurve}
          master={masterVol}
          setMaster={setMasterVol}
          ui={ui}
          live={live}
          onVolume={(side, v) => applyDeck(side, { volume: v })}
          onEq={(side, eq) => applyDeck(side, { eq })}
          onPfl={(side) => applyDeck(side, { pfl: !ui[side].pfl })}
        />
        <DeckPanel {...deckProps('B')} />
      </div>
      {four && (
        <div className="grid gap-4 md:mt-4 md:grid-cols-2">
          <DeckPanel {...deckProps('C')} />
          <DeckPanel {...deckProps('D')} />
        </div>
      )}

      <Sampler className={mob('pads')} />
      <div className={mob('more')}>
        <DjBooth onNotice={setNotice} />
        <DjMidi actions={midiActions} onNotice={setNotice} />
        <Shortcuts />
      </div>
      <div className={mob('songs')}>
        <DjLibrary sides={sides} onLoad={load} onQueue={addToQueue} loaded={sides.map((s) => ui[s].track)} />
      </div>
    </div>
  );

  function applyDeck(side: Side, p: Partial<DeckUi>) {
    // an empty side only keeps the setting; the deck picks it up when a song is loaded
    const d = decks.current[side];
    const next = { ...uiRef.current[side], ...p };
    if (p.pitchRange !== undefined && p.pitch === undefined) next.pitch = Math.max(-p.pitchRange, Math.min(p.pitchRange, next.pitch));
    if (d) {
      if (p.volume !== undefined) d.setVolume(p.volume);
      if (p.pitch !== undefined || p.keyLock !== undefined || p.pitchRange !== undefined) d.setRate(rateOf(next, d.kind), next.keyLock);
      if (p.eq) (Object.keys(p.eq) as EqBand[]).forEach((b) => d.setEq(b, p.eq![b]));
      if (p.filter !== undefined) d.setFilter(p.filter);
      if (p.fx !== undefined || p.fxOn !== undefined || p.pitch !== undefined) d.setFx(amountsOf(next), beatLen(next) / rateOf(next, d.kind), nextBeat(next, d));
      if (p.keyShift !== undefined) d.setKey(next.keyShift);
      if (p.pfl !== undefined) d.setPfl(next.pfl);
    }
    patch(side, { ...p, pitch: next.pitch });
  }
}

/** Phones: one deck in a small card (title, time, tempo, key, overview, CUE / PLAY / SYNC); tap the title for all of it. */
function MiniDeck({ side, ui, live, active, onOpen, onPlay, onCue, onSync, onSeek }: { side: Side; ui: DeckUi; live: Live; active: boolean; onOpen: () => void; onPlay: () => void; onCue: () => void; onSync: () => void; onSeek: (t: number) => void }) {
  const t = ui.track;
  const kind: DeckKind = t ? deckKindFor(t) : 'audio';
  const dur = live.dur || t?.duration || 0;
  const grid = gridOf(ui);
  const key = heardKey(ui, kind);
  const b = 'flex h-9 items-center justify-center rounded-xl text-[11px] font-extrabold tracking-wider ring-1 transition active:scale-95 disabled:opacity-35';
  return (
    <div className={`min-w-0 rounded-xl bg-white/[0.05] p-2 ring-1 ${active ? 'ring-white/50' : 'ring-white/10'}`}>
      <button type="button" onClick={onOpen} className="flex w-full min-w-0 items-center gap-1.5 text-left" aria-label={`Open deck ${side}`}>
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md font-display text-xs font-extrabold text-ink" style={{ background: ACCENT[side] }}>
          {side}
        </span>
        <span className="min-w-0 flex-1 truncate text-[11px] font-bold text-white">{t ? t.title : 'Empty · pick a song'}</span>
      </button>
      <div className="mt-1 flex items-center justify-between gap-1 font-mono text-[10px] tabular-nums">
        <span className="text-pulse">-{formatDuration(Math.max(0, dur - live.pos))}</span>
        <span className="text-white/85">{grid ? (grid.bpm * rateOf(ui, kind)).toFixed(1) : '---'}</span>
        <span className="text-white/55">{key ? camelot(key) : kind === 'youtube' && t ? 'YT' : '--'}</span>
      </div>
      <div className="mt-1 h-6 overflow-hidden rounded-md bg-black/60">
        <OverviewWave wave={ui.wave} position={live.pos} duration={dur} cue={live.cue} onSeek={onSeek} label={`Deck ${side} position (console)`} marks={{ beat: null, loop: ui.loop, hotCues: ui.hotCues }} />
      </div>
      <div className="mt-1.5 grid grid-cols-[1fr_1.3fr_1fr] gap-1">
        <button type="button" onClick={onCue} disabled={!t} className={`${b} bg-white/[0.07] text-[#ffd166] ring-white/15`}>
          CUE
        </button>
        <button type="button" onClick={onPlay} disabled={!t} className={`${b} ${live.playing ? 'bg-pulse text-white ring-pulse' : 'bg-white/[0.07] text-white ring-white/15'}`} aria-label={live.playing ? `Pause deck ${side} (console)` : `Play deck ${side} (console)`}>
          <Icon name={live.playing ? 'pause' : 'play'} size={16} />
        </button>
        <button type="button" onClick={onSync} disabled={!t} className={`${b} bg-white/[0.07] text-[#06d6a0] ring-white/15`}>
          SYNC
        </button>
      </div>
    </div>
  );
}

/** The auto mix queue: on / off, how long each mix takes, and the songs still to come. */
function AutoMixBar({ className = '', on, mixing, queue, mixLen, onToggle, onLen, onRemove, onClear }: { className?: string; on: boolean; mixing: boolean; queue: Track[]; mixLen: number; onToggle: () => void; onLen: (n: number) => void; onRemove: (i: number) => void; onClear: () => void }) {
  return (
    <section className={`mb-4 rounded-2xl bg-white/[0.03] p-3 ring-1 ring-white/10 ${className}`} aria-label="Auto mix">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={onToggle} className={`rounded-xl px-4 py-2 text-xs font-extrabold tracking-widest ring-1 transition active:scale-95 ${on ? 'bg-pulse text-white ring-pulse' : 'bg-white/[0.07] text-white ring-white/15'}`} aria-pressed={on}>
          AUTO MIX {on ? 'ON' : 'OFF'}
        </button>
        {on && <span className="text-xs text-white/60">{mixing ? 'Mixing into the next song…' : queue.length ? `${queue.length} song${queue.length === 1 ? '' : 's'} to go` : 'Last song'}</span>}
        <span className="ml-auto text-[10px] font-bold uppercase tracking-widest text-white/45">Mix length</span>
        {MIX_LENGTHS.map((n) => (
          <button key={n} type="button" onClick={() => onLen(n)} className={`rounded-lg px-2 py-1 text-[11px] font-extrabold ring-1 ${mixLen === n ? 'bg-pulse text-white ring-pulse' : 'bg-white/[0.07] text-white/70 ring-white/15'}`} aria-pressed={mixLen === n}>
            {n}s
          </button>
        ))}
      </div>
      {queue.length > 0 && (
        <div className="mt-2 flex items-center gap-2 overflow-x-auto pb-1">
          <span className="shrink-0 text-[10px] font-bold uppercase tracking-widest text-white/45">Up next</span>
          {queue.slice(0, 12).map((t, i) => (
            <span key={`${trackKey(t)}-${i}`} className="flex max-w-[14rem] shrink-0 items-center gap-1.5 rounded-full bg-white/[0.06] py-1 pl-1 pr-2 text-[11px] text-white/80 ring-1 ring-white/10">
              <Artwork src={t.artwork} mirrors={t.artworkMirrors} alt="" size="sm" rounded="rounded-full" className="h-6 w-6 shrink-0" />
              <span className="truncate">{t.title}</span>
              <button type="button" onClick={() => onRemove(i)} className="text-white/40 hover:text-white" aria-label={`Remove ${t.title} from the queue`}>
                ✕
              </button>
            </span>
          ))}
          {queue.length > 12 && <span className="shrink-0 text-[11px] text-white/45">+{queue.length - 12} more</span>}
          <button type="button" onClick={onClear} className="ml-1 shrink-0 text-[11px] font-bold text-white/45 underline hover:text-white">
            Clear
          </button>
        </div>
      )}
    </section>
  );
}

interface DeckPanelProps {
  side: Side;
  /** phones: another tab is open (the panel collapses; a YouTube video stays on screen in a small floating box) */
  mobileHidden: boolean;
  ui: DeckUi;
  live: Live;
  partnerKey: { pc: number; minor: boolean } | null;
  onPlay: () => void;
  onCue: () => void;
  onSeek: (t: number) => void;
  onChange: (p: Partial<DeckUi>) => void;
  onHotCue: (i: number, clear: boolean) => void;
  onLoop: (beats: number) => void;
  onRoll: (beats: number | null) => void;
  onLoopSize: (k: number) => void;
  onLoopIn: () => void;
  onLoopOut: () => void;
  onJump: (beats: number) => void;
  onTap: () => void;
  onScaleBpm: (k: number) => void;
  onSync: () => void;
  onKeySync: () => void;
  onNudge: (k: number) => void;
  onScratch: (v: number | null, back?: number) => void;
  onBrake: () => void;
}

const smallBtn = 'rounded-lg bg-white/[0.07] px-2 py-1.5 text-[11px] font-extrabold tracking-wide text-white ring-1 ring-white/15 transition hover:bg-white/15 active:scale-95 disabled:opacity-35';
const onBtn = '!bg-pulse !text-white !ring-pulse';

function DeckPanel(props: DeckPanelProps) {
  const { side, ui, live, onPlay, onCue, onSeek, onChange } = props;
  const t = ui.track;
  const kind: DeckKind = t ? deckKindFor(t) : 'audio';
  const dur = live.dur || t?.duration || 0;
  const grid = gridOf(ui);
  const rate = rateOf(ui, kind);
  const key = heardKey(ui, kind);
  const keyOk = key && props.partnerKey ? keysMatch(key, props.partnerKey) : null;
  const [delMode, setDelMode] = useState(false);
  const [jump, setJump] = useState(4);
  const marks: Marks = { beat: grid, loop: ui.loop, hotCues: ui.hotCues };
  // a record spins at 33⅓ rpm: 200 degrees per second of music
  const angle = (live.pos * 200) % 360;
  /** the hand on the record: angle, time, song position, and how it is used (scratch, bend or search) */
  const hand = useRef<{ a: number; t: number; pos: number; mode: 'scratch' | 'bend' | 'search'; still: number } | null>(null);
  const platter = useRef<HTMLDivElement>(null);
  const angleAt = (x: number, y: number) => {
    const r = platter.current!.getBoundingClientRect();
    return (Math.atan2(y - (r.top + r.height / 2), x - (r.left + r.width / 2)) * 180) / Math.PI;
  };
  const letGo = () => {
    const h = hand.current;
    if (!h) return;
    clearTimeout(h.still);
    hand.current = null;
    if (h.mode === 'scratch') props.onScratch(null);
    if (h.mode === 'bend') props.onNudge(0);
  };
  const noWebAudio = kind !== 'audio';
  return (
    <section
      className={`min-w-0 rounded-3xl bg-gradient-to-b from-white/[0.06] to-white/[0.02] p-3 ring-1 ring-white/10 sm:p-4 ${props.mobileHidden ? 'max-md:pointer-events-none max-md:absolute max-md:h-0 max-md:w-0 max-md:overflow-hidden max-md:p-0 max-md:ring-0' : ''}`}
      aria-label={`Deck ${side}`}
    >
      {/* on phones the console card above already shows the title and time */}
      <div className="flex items-center gap-3 max-md:hidden">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl font-display text-lg font-extrabold text-ink" style={{ background: ACCENT[side] }}>
          {side}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold text-white">{t ? t.title : 'Empty deck'}</p>
          <p className="truncate text-xs text-white/55">{t ? t.artist : 'Load a song from a playlist below'}</p>
        </div>
        <div className="text-right font-mono text-xs tabular-nums">
          <p className="text-white">{formatDuration(live.pos)}</p>
          <p className="text-pulse">-{formatDuration(Math.max(0, dur - live.pos))}</p>
        </div>
      </div>

      {/* tempo: BPM (at the current pitch), TAP, ×2 / ÷2, SYNC; key */}
      <div className="flex flex-wrap items-center gap-1.5 md:mt-3">
        <div className="mr-1 min-w-[5.5rem] rounded-lg bg-black/50 px-2.5 py-1 ring-1 ring-white/10" title={grid ? (grid.source === 'audio' ? 'Tempo found in the song’s audio' : grid.source === 'live' ? 'Tempo measured while the song plays' : 'Tempo tapped by hand') : 'Tempo not known yet: play the song, or tap TAP along with the beat'}>
          <p className="font-mono text-lg font-bold leading-tight tabular-nums text-white">{grid ? (grid.bpm * rate).toFixed(1) : '---.-'}</p>
          <p className="text-[9px] font-bold uppercase tracking-widest text-white/40">BPM {grid ? (grid.source === 'tap' ? '· tapped' : grid.source === 'live' ? '· live' : '· auto') : kind === 'audio' && t ? '· play to detect' : ''}</p>
        </div>
        <button type="button" onClick={props.onTap} disabled={!t} className={smallBtn} aria-label={`Deck ${side} tap tempo`}>
          TAP
        </button>
        <button type="button" onClick={() => props.onScaleBpm(0.5)} disabled={!grid} className={smallBtn} aria-label={`Deck ${side} half tempo`}>
          ÷2
        </button>
        <button type="button" onClick={() => props.onScaleBpm(2)} disabled={!grid} className={smallBtn} aria-label={`Deck ${side} double tempo`}>
          ×2
        </button>
        <button type="button" onClick={props.onSync} disabled={!t} className={`${smallBtn} !px-3 text-[#06d6a0]`} aria-label={`Sync deck ${side} to the other deck`}>
          SYNC
        </button>
        <div
          className={`ml-auto min-w-[4.5rem] rounded-lg bg-black/50 px-2.5 py-1 text-right ring-1 ${keyOk === true ? 'ring-[#06d6a0]' : keyOk === false ? 'ring-pulse/60' : 'ring-white/10'}`}
          title={key ? (keyOk === true ? 'Mixes well with the other deck’s key' : keyOk === false ? 'Clashes with the other deck’s key: try KEY SYNC' : 'Key of the song') : kind === 'audio' ? 'The key shows once the song’s audio has been read' : 'Key: Full mixer songs only'}
        >
          <p className="font-mono text-lg font-bold leading-tight text-white">{key ? camelot(key) : '--'}</p>
          <p className="text-[9px] font-bold tracking-widest text-white/40">KEY {key ? keyName(key) : ''}</p>
        </div>
      </div>

      <div className="mt-2 h-20 overflow-hidden rounded-xl bg-black/70 ring-1 ring-white/10">
        <ScrollingWave wave={ui.wave} position={live.pos} color={ACCENT[side] === '#ffffff' ? '#ff2d2d' : ACCENT[side]} marks={marks} />
      </div>
      <div className="mt-2 h-8 overflow-hidden rounded-lg bg-black/60 ring-1 ring-white/10">
        <OverviewWave wave={ui.wave} position={live.pos} duration={dur} cue={live.cue} onSeek={onSeek} label={`Deck ${side} position`} marks={marks} />
      </div>
      <p className="mt-1 text-right text-[10px] text-white/35">
        {t
          ? kind === 'youtube'
            ? 'YouTube song · waveform is a sketch · tap it to jump'
            : kind === 'plain'
              ? 'This source does not share its audio · waveform is a sketch'
              : ui.waveReal
                ? 'Waveform, beat grid and key from the song’s audio'
                : ui.waveFailed
                  ? 'The audio is too slow to read in advance · the played part and the tempo are measured live'
                  : 'Reading the song’s audio… the played part is measured live'
          : ' '}
      </p>

      <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4">
        {/* YouTube songs play in YouTube's own player, shown here in place of the record (it has to stay visible) */}
        <div
          className={
            kind !== 'youtube'
              ? 'hidden'
              : `aspect-video w-full overflow-hidden rounded-2xl bg-black ring-1 ring-white/10 ${props.mobileHidden ? `max-md:pointer-events-auto max-md:fixed max-md:z-40 max-md:w-36 max-md:shadow-2xl max-md:ring-2 ${side === 'A' || side === 'C' ? 'max-md:left-3' : 'max-md:right-3'} ${side === 'C' || side === 'D' ? 'max-md:bottom-[13rem]' : 'max-md:bottom-[8.5rem]'}` : ''}`
          }
          style={props.mobileHidden ? { ['--tw-ring-color' as string]: ACCENT[side] } : undefined}
        >
          <div id={`dj-yt-${side}`} className="h-full w-full [&>iframe]:h-full [&>iframe]:w-full" />
        </div>
        {/* the platter: vinyl on → touch to scratch; off → turn to bend the tempo; paused → turn to search */}
        <div className={kind === 'youtube' ? 'hidden' : 'flex flex-col items-center gap-2'}>
          <div
            ref={platter}
            role="slider"
            aria-label={`Deck ${side} jog wheel`}
            aria-valuemin={0}
            aria-valuemax={Math.round(dur)}
            aria-valuenow={Math.round(live.pos)}
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') onSeek(live.pos + 2);
              if (e.key === 'ArrowLeft') onSeek(live.pos - 2);
            }}
            onPointerDown={(e) => {
              if (!t) return;
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              const mode = !live.playing ? 'search' : ui.vinyl ? 'scratch' : 'bend';
              hand.current = { a: angleAt(e.clientX, e.clientY), t: performance.now(), pos: live.pos, mode, still: 0 };
              if (mode === 'scratch') props.onScratch(0); // the hand stops the record
            }}
            onPointerMove={(e) => {
              const h = hand.current;
              if (!h) return;
              let d = angleAt(e.clientX, e.clientY) - h.a;
              if (d > 180) d -= 360;
              if (d < -180) d += 360;
              const now = performance.now();
              const dt = Math.max(0.008, (now - h.t) / 1000);
              h.a += d;
              h.t = now;
              const secs = d / 200; // seconds of music the hand moved the record
              if (h.mode === 'search') {
                h.pos = Math.max(0, h.pos + secs);
                onSeek(h.pos);
              } else if (h.mode === 'bend') {
                props.onNudge(Math.max(-0.2, Math.min(0.2, (secs / dt) * 0.15)));
              } else {
                props.onScratch(Math.abs(secs / dt), secs < 0 ? -secs * 2 : 0);
                // a hand held still stops the record
                clearTimeout(h.still);
                h.still = window.setTimeout(() => hand.current === h && props.onScratch(0), 70);
              }
            }}
            onPointerUp={letGo}
            onPointerCancel={letGo}
            className="relative mx-auto aspect-square w-full max-w-[10.5rem] cursor-grab sm:max-w-[13rem] touch-none select-none rounded-full shadow-[0_20px_50px_-20px_rgba(0,0,0,0.9)] active:cursor-grabbing"
            style={{ background: 'repeating-radial-gradient(circle at 50% 50%, #0b0b0b 0 2px, #161616 2px 4px)' }}
          >
            <div className="absolute inset-0 rounded-full ring-1 ring-white/10" style={{ transform: `rotate(${angle}deg)` }}>
              <div className="absolute left-1/2 top-[6%] h-[10%] w-[3px] -translate-x-1/2 rounded-full" style={{ background: ACCENT[side] }} />
              <div className="absolute inset-[30%] overflow-hidden rounded-full ring-2 ring-black">
                {t ? <Artwork src={t.artwork} mirrors={t.artworkMirrors} alt="" rounded="rounded-full" className="h-full w-full" /> : <div className="h-full w-full bg-pulse/30" />}
              </div>
              <div className="absolute left-1/2 top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/80" />
            </div>
            {live.playing && <div className="pointer-events-none absolute -inset-1 animate-pulse rounded-full ring-2 ring-pulse/40" />}
          </div>
          <div className="flex gap-1.5">
            <button type="button" onClick={() => onChange({ vinyl: !ui.vinyl })} className={`${smallBtn} ${ui.vinyl ? onBtn : ''}`} aria-pressed={ui.vinyl} title="Vinyl: touch the record to scratch. Off: turning it bends the tempo, like a CD player.">
              VINYL
            </button>
            <button type="button" onClick={() => onChange({ slip: !ui.slip })} className={`${smallBtn} ${ui.slip ? onBtn : ''}`} aria-pressed={ui.slip} title="Slip: after a loop or scratch, the song carries on where it would have been">
              SLIP
            </button>
          </div>
        </div>

        {/* pitch fader with range, key lock and pitch bend */}
        <div className="flex h-full flex-col items-center justify-center gap-1">
          <button
            type="button"
            onClick={() => onChange({ pitchRange: PITCH_RANGES[(PITCH_RANGES.indexOf(ui.pitchRange) + 1) % PITCH_RANGES.length] })}
            disabled={kind === 'youtube'}
            className="rounded-md bg-white/10 px-1.5 py-0.5 text-[10px] font-bold text-white/70 disabled:opacity-30"
            aria-label={`Deck ${side} pitch range ±${ui.pitchRange} percent`}
          >
            ±{ui.pitchRange}%
          </button>
          <input
            type="range"
            min={-ui.pitchRange}
            max={ui.pitchRange}
            step={0.1}
            value={ui.pitch}
            onChange={(e) => onChange({ pitch: Number(e.target.value) })}
            onDoubleClick={() => onChange({ pitch: 0 })}
            disabled={kind === 'youtube'}
            title={kind === 'youtube' ? 'YouTube’s player cannot change pitch' : undefined}
            aria-label={`Deck ${side} pitch`}
            className="dj-vfader h-32 disabled:opacity-30"
          />
          <span className="font-mono text-xs tabular-nums text-white">
            {ui.pitch > 0 ? '+' : ''}
            {ui.pitch.toFixed(1)}%
          </span>
          <div className="flex gap-1">
            {[-0.04, 0.04].map((k) => (
              <button
                key={k}
                type="button"
                disabled={!t || kind === 'youtube'}
                onPointerDown={() => props.onNudge(k)}
                onPointerUp={() => props.onNudge(0)}
                onPointerLeave={() => props.onNudge(0)}
                className="h-6 w-6 rounded-md bg-white/10 text-xs font-bold text-white/80 active:bg-pulse disabled:opacity-30"
                aria-label={`Deck ${side} pitch bend ${k < 0 ? 'down' : 'up'} (hold)`}
              >
                {k < 0 ? '−' : '+'}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => onChange({ keyLock: !ui.keyLock })} disabled={kind === 'youtube'} className={`rounded-md px-2 py-0.5 text-[10px] font-bold disabled:opacity-30 ${ui.keyLock ? 'bg-pulse text-white' : 'bg-white/10 text-white/60'}`} aria-pressed={ui.keyLock} title="Key lock: the voice keeps its pitch when the tempo changes">
            KEY LOCK
          </button>
        </div>
      </div>

      <div className="mt-3 flex items-center gap-2">
        <button type="button" onClick={onCue} disabled={!t} className="h-12 flex-1 rounded-2xl bg-white/[0.07] font-display text-sm font-extrabold tracking-widest text-[#ffd166] ring-1 ring-white/15 transition active:scale-95 disabled:opacity-40">
          CUE
        </button>
        <button
          type="button"
          onClick={onPlay}
          disabled={!t}
          aria-label={live.playing ? `Pause deck ${side}` : `Play deck ${side}`}
          className={`flex h-12 flex-[1.4] items-center justify-center gap-2 rounded-2xl font-display text-sm font-extrabold tracking-widest ring-1 transition active:scale-95 disabled:opacity-40 ${live.playing ? 'bg-pulse text-white ring-pulse' : 'bg-white/[0.07] text-white ring-white/15'}`}
        >
          <Icon name={live.playing ? 'pause' : 'play'} size={18} /> {live.playing ? 'PAUSE' : 'PLAY'}
        </button>
        <button type="button" onClick={props.onBrake} disabled={!live.playing} className="h-12 rounded-2xl bg-white/[0.07] px-3 font-display text-[11px] font-extrabold tracking-widest text-white/80 ring-1 ring-white/15 transition active:scale-95 disabled:opacity-40" title="Stop like a turntable losing power">
          BRAKE
        </button>
      </div>

      {/* hot cues */}
      <div className="mt-4">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-[10px] font-bold uppercase tracking-widest text-white/50">Hot cues</span>
          <button type="button" onClick={() => setDelMode((v) => !v)} className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${delMode ? 'bg-pulse text-white' : 'bg-white/10 text-white/60'}`} aria-pressed={delMode}>
            {delMode ? 'TAP A PAD TO CLEAR' : 'CLEAR'}
          </button>
        </div>
        <div className="grid grid-cols-8 gap-1.5">
          {ui.hotCues.map((c, i) => (
            <button
              key={i}
              type="button"
              disabled={!t}
              onClick={() => {
                props.onHotCue(i, delMode);
                if (delMode) setDelMode(false);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                props.onHotCue(i, true);
              }}
              className="h-10 rounded-lg text-xs font-extrabold ring-1 ring-white/10 transition active:scale-95 disabled:opacity-35"
              style={c != null ? { background: CUE_COLORS[i], color: '#000', boxShadow: `0 0 14px -4px ${CUE_COLORS[i]}` } : { background: 'rgba(255,255,255,0.05)', color: 'rgba(255,255,255,0.5)' }}
              title={c != null ? `Hot cue ${i + 1} at ${formatDuration(c)} (right-click to clear)` : `Set hot cue ${i + 1} here`}
              aria-label={c != null ? `Deck ${side} jump to hot cue ${i + 1}` : `Deck ${side} set hot cue ${i + 1}`}
            >
              {i + 1}
            </button>
          ))}
        </div>
      </div>

      {/* loops, loop rolls and beat jump */}
      <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
        <div>
          <span className="text-[10px] font-bold uppercase tracking-widest text-white/50">
            Loop {ui.loop ? `· ${ui.loop.roll ? 'roll ' : ''}${ui.loop.beats ? `${ui.loop.beats} beat${ui.loop.beats === 1 ? '' : 's'}` : `${(ui.loop.end - ui.loop.start).toFixed(2)} s`}` : ''}
          </span>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {LOOP_BEATS.map((b) => (
              <button key={b} type="button" disabled={!t} onClick={() => props.onLoop(b)} className={`${smallBtn} min-w-[2.1rem] ${ui.loop?.beats === b && !ui.loop.roll ? onBtn : ''}`} aria-pressed={ui.loop?.beats === b && !ui.loop.roll} aria-label={`Deck ${side} ${b} beat loop`}>
                {b}
              </button>
            ))}
            <button type="button" disabled={!ui.loop} onClick={() => props.onLoopSize(0.5)} className={smallBtn} aria-label={`Deck ${side} halve loop`}>
              ½
            </button>
            <button type="button" disabled={!ui.loop} onClick={() => props.onLoopSize(2)} className={smallBtn} aria-label={`Deck ${side} double loop`}>
              ×2
            </button>
            <button type="button" disabled={!t} onClick={props.onLoopIn} className={`${smallBtn} ${ui.loopIn != null && !ui.loop ? '!text-[#ffd166]' : ''}`}>
              IN
            </button>
            <button type="button" disabled={!t} onClick={props.onLoopOut} className={`${smallBtn} ${ui.loop && !ui.loop.roll ? onBtn : ''}`}>
              {ui.loop ? 'EXIT' : 'OUT'}
            </button>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            <span className="mr-1 text-[10px] font-bold uppercase tracking-widest text-white/40" title="Hold a pad: a short loop; let go and the song is where it would have been">
              Roll
            </span>
            {ROLLS.map(([b, label]) => (
              <button
                key={b}
                type="button"
                disabled={!t || kind === 'youtube'}
                onPointerDown={(e) => {
                  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                  props.onRoll(b);
                }}
                onPointerUp={() => props.onRoll(null)}
                onPointerCancel={() => props.onRoll(null)}
                className={`${smallBtn} min-w-[2.1rem] touch-none ${ui.loop?.roll && ui.loop.beats === b ? onBtn : ''}`}
                aria-label={`Deck ${side} loop roll ${label} beat (hold)`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div>
          <span className="text-[10px] font-bold uppercase tracking-widest text-white/50">Beat jump</span>
          <div className="mt-1.5 flex gap-1">
            <button type="button" disabled={!t} onClick={() => props.onJump(-jump)} className={smallBtn} aria-label={`Deck ${side} jump back ${jump} beats`}>
              ◀
            </button>
            <button type="button" onClick={() => setJump(JUMPS[(JUMPS.indexOf(jump) + 1) % JUMPS.length])} className={`${smallBtn} min-w-[2.6rem]`} aria-label={`Beat jump size ${jump} beats`}>
              {jump}
            </button>
            <button type="button" disabled={!t} onClick={() => props.onJump(jump)} className={smallBtn} aria-label={`Deck ${side} jump forward ${jump} beats`}>
              ▶
            </button>
          </div>
        </div>
      </div>

      {/* filter, effects and key shift */}
      {noWebAudio ? (
        <p className="mt-4 rounded-2xl bg-black/30 px-3 py-3 text-center text-[11px] leading-relaxed text-white/50 ring-1 ring-white/[0.06]">
          {kind === 'youtube'
            ? 'YouTube song: volume, crossfader, hot cues, loops, beat jump and TAP work. EQ, filter, effects, key, scratch and pitch need the raw audio, which YouTube does not share.'
            : 'This source does not share its raw audio: pitch, scratch, hot cues, loops and sync work; EQ, filter, effects and key do not.'}
        </p>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-2xl bg-black/30 p-2.5 ring-1 ring-white/[0.06]">
            <Knob
              label="Filter"
              value={ui.filter}
              min={-1}
              max={1}
              step={0.02}
              rest={0}
              onChange={(v) => onChange({ filter: Math.abs(v) < 0.04 ? 0 : v })}
              display={ui.filter === 0 ? 'OFF' : `${ui.filter < 0 ? 'LOW' : 'HIGH'} ${Math.round(Math.abs(ui.filter) * 100)}`}
              aria={`Deck ${side} filter`}
            />
            <div className="min-w-0">
              <span className="text-[10px] font-bold uppercase tracking-widest text-white/50" title="Tap an effect to switch it on (several can run at once); the knob sets the one with the white outline; tap it again to switch it off">Effects</span>
              <div className="mt-1 flex flex-wrap gap-1">
                {FX_KINDS.map((k) => (
                  <button
                    key={k}
                    type="button"
                    // off → on; on (not in focus) → focus it; on and in focus → off
                    onClick={() => onChange({ fxOn: { ...ui.fxOn, [k]: !(ui.fxOn[k] && ui.fxFocus === k) }, fxFocus: k })}
                    className={`${smallBtn} uppercase ${ui.fxOn[k] ? onBtn : ''} ${ui.fxFocus === k ? 'outline outline-2 outline-offset-1 outline-white/60' : ''}`}
                    aria-pressed={ui.fxOn[k]}
                    title={k === 'gate' ? 'Gate: chops the sound on the 8th notes, in time' : undefined}
                  >
                    {FX_LABELS[k]}
                  </button>
                ))}
                <button type="button" onClick={() => onChange({ fxOn: fxOff() })} disabled={!FX_KINDS.some((k) => ui.fxOn[k])} className={smallBtn}>
                  ALL OFF
                </button>
              </div>
            </div>
            <Knob
              label={FX_LABELS[ui.fxFocus]}
              value={ui.fx[ui.fxFocus]}
              min={0}
              max={1}
              step={0.02}
              rest={0.5}
              onChange={(v) => onChange({ fx: { ...ui.fx, [ui.fxFocus]: v } })}
              display={`${Math.round(ui.fx[ui.fxFocus] * 100)}%${ui.fxOn[ui.fxFocus] ? '' : ' off'}`}
              aria={`Deck ${side} ${FX_LABELS[ui.fxFocus]} amount`}
            />
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-2xl bg-black/30 px-2.5 py-2 ring-1 ring-white/[0.06]">
            <span className="mr-1 text-[10px] font-bold uppercase tracking-widest text-white/50">Key shift</span>
            <button type="button" disabled={!t} onClick={() => onChange({ keyShift: Math.max(-6, ui.keyShift - 1) })} className={smallBtn} aria-label={`Deck ${side} key down a semitone`}>
              ♭
            </button>
            <span className="min-w-[2.2rem] text-center font-mono text-xs tabular-nums text-white">
              {ui.keyShift > 0 ? '+' : ''}
              {ui.keyShift}
            </span>
            <button type="button" disabled={!t} onClick={() => onChange({ keyShift: Math.min(6, ui.keyShift + 1) })} className={smallBtn} aria-label={`Deck ${side} key up a semitone`}>
              ♯
            </button>
            <button type="button" disabled={!ui.keyShift} onClick={() => onChange({ keyShift: 0 })} className={smallBtn}>
              RESET
            </button>
            <button type="button" disabled={!key} onClick={props.onKeySync} className={`${smallBtn} text-[#06d6a0]`} title="Shift this song’s key to match the other deck">
              KEY SYNC
            </button>
          </div>
        </>
      )}
    </section>
  );
}

/** A turning knob (a hidden range input does the work, so keyboard and screen readers can use it). */
function Knob({ label, value, min, max, step, rest, onChange, display, aria }: { label: string; value: number; min: number; max: number; step: number; rest: number; onChange: (v: number) => void; display: string; aria: string }) {
  const turn = ((value - min) / (max - min)) * 270 - 135;
  return (
    <div className="flex flex-col items-center gap-1">
      <span className="text-[10px] font-bold uppercase tracking-widest text-white/50">{label}</span>
      <div className="relative h-11 w-11">
        <div className="absolute inset-0 rounded-full bg-gradient-to-b from-[#2a2a2a] to-[#111] ring-1 ring-white/15" style={{ transform: `rotate(${turn}deg)` }}>
          <div className="absolute left-1/2 top-1 h-3 w-[3px] -translate-x-1/2 rounded-full bg-pulse" />
        </div>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          onDoubleClick={() => onChange(rest)}
          aria-label={aria}
          className="absolute inset-0 h-full w-full cursor-ns-resize opacity-0"
        />
      </div>
      <span className="font-mono text-[10px] tabular-nums text-white/70">{display}</span>
    </div>
  );
}

function EqKnob({ band, value, onChange, side, disabled }: { band: EqBand; value: number; onChange: (v: number) => void; side: Side; disabled: boolean }) {
  const killed = value <= -26;
  return (
    <div className={`flex flex-col items-center gap-0.5 ${disabled ? 'pointer-events-none opacity-30' : ''}`}>
      <Knob label={band} value={value} min={-26} max={6} step={1} rest={0} onChange={onChange} display={killed ? 'KILL' : `${value > 0 ? '+' : ''}${value} dB`} aria={`Deck ${side} ${band} EQ`} />
      <button type="button" onClick={() => onChange(killed ? 0 : -26)} className={`rounded px-1.5 text-[9px] font-bold ${killed ? 'bg-pulse text-white' : 'bg-white/10 text-white/50'}`} aria-pressed={killed} aria-label={`Deck ${side} ${band} kill`}>
        KILL
      </button>
    </div>
  );
}

function Meter({ level }: { level: number }) {
  const segs = 14;
  const lit = Math.round(level * segs);
  return (
    <div className="flex h-36 w-3 flex-col-reverse gap-[2px]" aria-hidden="true">
      {Array.from({ length: segs }, (_, i) => (
        <span key={i} className="flex-1 rounded-[2px]" style={{ background: i < lit ? (i >= segs - 2 ? '#ff2d2d' : i >= segs - 5 ? '#ffd166' : '#ffffff') : 'rgba(255,255,255,0.08)' }} />
      ))}
    </div>
  );
}

function Mixer({
  className = '',
  sides,
  xfade,
  setXfade,
  curve,
  setCurve,
  master,
  setMaster,
  ui,
  live,
  onVolume,
  onEq,
  onPfl,
}: {
  className?: string;
  sides: Side[];
  xfade: number;
  setXfade: (v: number) => void;
  curve: XfadeCurve;
  setCurve: (c: XfadeCurve) => void;
  master: number;
  setMaster: (v: number) => void;
  ui: Record<Side, DeckUi>;
  live: Record<Side, Live>;
  onVolume: (side: Side, v: number) => void;
  onEq: (side: Side, eq: Record<EqBand, number>) => void;
  onPfl: (side: Side) => void;
}) {
  // channel order on the mixer: C A | B D (left of the crossfader, then right)
  const order = sides.length === 4 ? (['C', 'A', 'B', 'D'] as Side[]) : sides;
  const kindOf = (s: Side): DeckKind => (ui[s].track ? deckKindFor(ui[s].track!) : 'audio');
  return (
    <section className={`flex flex-col items-center rounded-3xl bg-gradient-to-b from-white/[0.06] to-white/[0.02] p-4 ring-1 ring-white/10 ${className}`} aria-label="Mixer">
      <p className="text-[11px] font-bold uppercase tracking-[0.3em] text-white/50">Mixer</p>

      {/* 3-band EQ per channel, the way a club mixer has it */}
      <div className="mt-3 grid w-full gap-x-1 gap-y-2 max-md:!grid-cols-1" style={{ gridTemplateColumns: `repeat(${order.length}, minmax(0, 1fr))` }}>
        {order.map((side) => (
          <div key={side} className="flex flex-col items-center gap-1.5 max-md:flex-row max-md:justify-center max-md:gap-5">
            <span className="font-display text-sm font-extrabold md:hidden" style={{ color: ACCENT[side] }}>
              {side}
            </span>
            {(['high', 'mid', 'low'] as EqBand[]).map((b) => (
              <EqKnob key={b} band={b} side={side} value={ui[side].eq[b]} disabled={kindOf(side) !== 'audio'} onChange={(v) => onEq(side, { ...ui[side].eq, [b]: v })} />
            ))}
          </div>
        ))}
      </div>

      <div className="mt-4 grid w-full items-end justify-items-center gap-1" style={{ gridTemplateColumns: `repeat(${order.length}, minmax(0, 1fr))` }}>
        {order.map((side) => (
          <div key={side} className="flex flex-col items-center gap-2">
            <div className="flex items-end gap-1">
              {!isLeft(side) && <Meter level={live[side].level} />}
              <input type="range" min={0} max={1} step={0.01} value={ui[side].volume} onChange={(e) => onVolume(side, Number(e.target.value))} aria-label={`Deck ${side} volume`} className="dj-vfader h-36" />
              {isLeft(side) && <Meter level={live[side].level} />}
            </div>
            <span className="font-display text-sm font-extrabold" style={{ color: ACCENT[side] }}>
              {side}
            </span>
            <button
              type="button"
              onClick={() => onPfl(side)}
              disabled={kindOf(side) !== 'audio'}
              className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold disabled:opacity-30 ${ui[side].pfl ? 'bg-[#ffd166] text-black' : 'bg-white/10 text-white/60'}`}
              aria-pressed={ui[side].pfl}
              aria-label={`Deck ${side} headphone cue`}
              title="Hear this deck in the headphones (choose them under Headphones)"
            >
              🎧
            </button>
          </div>
        ))}
      </div>

      <div className="mt-5 w-full">
        <div className="flex items-center justify-between text-[10px] font-bold text-white/50">
          <span>{sides.length === 4 ? 'A C' : 'A'}</span>
          <button type="button" onClick={() => setCurve(curve === 'smooth' ? 'cut' : 'smooth')} className="rounded bg-white/10 px-1.5 py-0.5 text-[9px] tracking-widest text-white/70" title="Smooth: blend. Cut: both full until the edges (for scratching).">
            CURVE: {curve.toUpperCase()}
          </button>
          <span>{sides.length === 4 ? 'B D' : 'B'}</span>
        </div>
        <input type="range" min={0} max={1} step={0.01} value={xfade} onChange={(e) => setXfade(Number(e.target.value))} onDoubleClick={() => setXfade(0.5)} aria-label="Crossfader" className="dj-xfader mt-1 w-full" />
      </div>

      <div className="mt-5 w-full">
        <div className="flex justify-between text-[10px] font-bold text-white/50">
          <span>MASTER</span>
          <span>{Math.round(master * 100)}%</span>
        </div>
        <input type="range" min={0} max={1.2} step={0.01} value={master} onChange={(e) => setMaster(Number(e.target.value))} aria-label="Master volume" className="dj-xfader mt-1 w-full" />
      </div>
      <p className="mt-auto pt-4 text-center text-[10px] leading-relaxed text-white/35">Double-tap a fader or knob to reset it.</p>
    </section>
  );
}

/** Eight one-shot sounds over the mix. */
function Sampler({ className = '' }: { className?: string }) {
  const [vol, setVol] = useState(0.8);
  const [hit, setHit] = useState<PadId | null>(null);
  const fire = (id: PadId) => {
    playPad(id);
    setHit(id);
    setTimeout(() => setHit((h) => (h === id ? null : h)), 160);
  };
  return (
    <section className={`mt-4 rounded-3xl bg-gradient-to-b from-white/[0.06] to-white/[0.02] p-4 ring-1 ring-white/10 max-md:mt-0 ${className}`} aria-label="Sampler">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-lg font-bold text-white">Sampler</h2>
        <label className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-white/50">
          Volume
          <input
            type="range"
            min={0}
            max={1.2}
            step={0.01}
            value={vol}
            onChange={(e) => {
              setVol(Number(e.target.value));
              setSamplerVolume(Number(e.target.value));
            }}
            className="dj-xfader w-32"
            aria-label="Sampler volume"
          />
        </label>
      </div>
      <div className="mt-3 grid grid-cols-4 gap-2 md:grid-cols-8">
        {PADS.map((p, i) => (
          <button
            key={p.id}
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              fire(p.id);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fire(p.id);
              }
            }}
            className={`flex h-16 flex-col items-center justify-center rounded-2xl text-xs font-extrabold text-white ring-1 ring-white/10 transition ${hit === p.id ? 'scale-95' : ''}`}
            style={{ background: hit === p.id ? CUE_COLORS[i] : 'rgba(255,255,255,0.06)', color: hit === p.id ? '#000' : undefined, borderColor: CUE_COLORS[i], boxShadow: `inset 0 -3px 0 ${CUE_COLORS[i]}` }}
            aria-label={`Sampler: ${p.label}`}
          >
            {p.label}
            <span className="mt-0.5 font-mono text-[9px] font-bold opacity-50">{p.key}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

function Shortcuts() {
  const rows: [string, string, string][] = [
    ['Play / pause', 'Q', 'P'],
    ['Cue', 'W', 'O'],
    ['Sync', 'E', 'I'],
    ['4-beat loop', 'A', 'L'],
    ['Hot cues 1–4', '1 2 3 4', '7 8 9 0'],
  ];
  return (
    <details className="mt-4 rounded-2xl bg-white/[0.03] px-4 py-3 ring-1 ring-white/10">
      <summary className="cursor-pointer text-sm font-bold text-white/70">Keyboard shortcuts</summary>
      <div className="mt-3 grid gap-x-8 gap-y-1 text-xs text-white/60 sm:grid-cols-2">
        <table className="w-full">
          <thead>
            <tr className="text-left text-[10px] uppercase tracking-widest text-white/40">
              <th className="py-1 font-bold"> </th>
              <th className="py-1 font-bold">Deck A</th>
              <th className="py-1 font-bold">Deck B</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([what, a, b]) => (
              <tr key={what}>
                <td className="py-0.5">{what}</td>
                <td className="py-0.5 font-mono text-white">{a}</td>
                <td className="py-0.5 font-mono text-white">{b}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <ul className="space-y-1">
          <li>
            Crossfader: <span className="font-mono text-white">← →</span>
          </li>
          <li>
            Sampler pads: <span className="font-mono text-white">{PADS.map((p) => p.key).join(' ')}</span>
          </li>
          <li>Hot cue pads: tap to set, tap again to jump, right-click (or CLEAR) to remove.</li>
          <li>Record: with VINYL on, hold the record and move it to scratch. Loop roll pads work while held.</li>
          <li>Decks C and D, and everything else, can be put on a DJ controller (MIDI).</li>
        </ul>
      </div>
    </details>
  );
}
