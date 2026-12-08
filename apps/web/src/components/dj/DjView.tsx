'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { trackKey, type Track } from '@sahu/models';
import { formatDuration, sanitizeQuery } from '@sahu/shared';
import { Artwork } from '@/components/Artwork';
import { Icon } from '@/components/icons';
import {
  crossfadeGains,
  Deck,
  deckKindFor,
  djPlayable,
  FX_KINDS,
  PlainDeck,
  setMasterVolume,
  sketchWaveform,
  waveformOf,
  YtDeck,
  type DeckKind,
  type DjDeck,
  type EqBand,
  type FxKind,
  type Waveform,
  type XfadeCurve,
} from '@/lib/dj';
import { PADS, playPad, setSamplerVolume, type PadId } from '@/lib/dj-sampler';
import { detectBeat } from '@/lib/beat';
import { useDebounced } from '@/lib/hooks';
import { music } from '@/lib/music';
import { usePlayer } from '@/lib/player';
import { CUE_COLORS, OverviewWave, ScrollingWave, type Marks } from './DjWaveCanvas';

type Side = 'A' | 'B';
const SIDES: Side[] = ['A', 'B'];
const ACCENT: Record<Side, string> = { A: '#ff2d2d', B: '#ffffff' };
const other = (s: Side): Side => (s === 'A' ? 'B' : 'A');
const HOT_CUES = 8;
const LOOP_BEATS = [1, 2, 4, 8, 16];
const JUMPS = [1, 4, 8, 16, 32];
const PITCH_RANGES = [8, 16, 50] as const;
type PitchRange = (typeof PITCH_RANGES)[number];

interface Loop {
  start: number;
  end: number;
  /** length in beats (0 = set by hand with IN / OUT) */
  beats: number;
}

interface DeckUi {
  track: Track | null;
  wave: Waveform | null;
  waveReal: boolean;
  pitch: number; // percent, −range..+range
  pitchRange: PitchRange;
  keyLock: boolean;
  eq: Record<EqBand, number>;
  volume: number;
  /** −1 low-pass … 0 off … +1 high-pass */
  filter: number;
  fx: FxKind;
  /** 0 = effect off */
  fxAmount: number;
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
}
const emptyDeck = (): DeckUi => ({
  track: null,
  wave: null,
  waveReal: false,
  pitch: 0,
  pitchRange: 8,
  keyLock: true,
  eq: { low: 0, mid: 0, high: 0 },
  volume: 0.85,
  filter: 0,
  fx: 'echo',
  fxAmount: 0,
  hotCues: Array(HOT_CUES).fill(null),
  loop: null,
  loopIn: null,
  tap: null,
  liveBeat: null,
  waveFailed: false,
  bpmScale: 1,
});

/** The deck's beat grid at normal speed: from the whole song's audio, else tapped by hand, else measured live. */
function gridOf(u: DeckUi): { bpm: number; first: number; source: 'audio' | 'tap' | 'live' } | null {
  if (u.waveReal && u.wave?.bpm) return { bpm: u.wave.bpm * u.bpmScale, first: u.wave.firstBeat ?? 0, source: 'audio' };
  if (u.tap) return { ...u.tap, source: 'tap' };
  if (u.liveBeat) return { bpm: u.liveBeat.bpm * u.bpmScale, first: u.liveBeat.first, source: 'live' };
  return null;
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

export function DjView() {
  const player = usePlayer();
  /** The deck each side plays right now; `pool` keeps every kind made so far for reuse. */
  const decks = useRef<Partial<Record<Side, DjDeck>>>({});
  const pool = useRef<Record<Side, Partial<Record<DeckKind, DjDeck>>>>({ A: {}, B: {} });
  const [ui, setUi] = useState<Record<Side, DeckUi>>({ A: emptyDeck(), B: emptyDeck() });
  const [live, setLive] = useState<Record<Side, Live>>({ A: noLive, B: noLive });
  const [xfade, setXfade] = useState(0.5);
  const [curve, setCurve] = useState<XfadeCurve>('smooth');
  const [masterVol, setMasterVol] = useState(0.9);
  const [autoMix, setAutoMix] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const uiRef = useRef(ui);
  uiRef.current = ui;
  /** The last waveform column measured live on each deck. */
  const measured = useRef<Record<Side, number>>({ A: -1, B: -1 });
  const lastLoopJump = useRef<Record<Side, number>>({ A: 0, B: 0 });
  const taps = useRef<Record<Side, number[]>>({ A: [], B: [] });
  const liveEnv = useRef<Record<Side, LiveEnv>>({ A: newEnv(), B: newEnv() });
  const xfadeRef = useRef(xfade);
  xfadeRef.current = xfade;
  const curveRef = useRef(curve);
  curveRef.current = curve;
  const masterRef = useRef(masterVol);
  masterRef.current = masterVol;

  /** Sends every setting of one side to its deck. */
  const applyAll = useCallback((side: Side, d: DjDeck) => {
    const u = uiRef.current[side];
    d.setVolume(u.volume);
    d.setRate(rateOf(u, d.kind), u.keyLock);
    (Object.keys(u.eq) as EqBand[]).forEach((b) => d.setEq(b, u.eq[b]));
    d.setFilter(u.filter);
    d.setFx(u.fx, u.fxAmount, beatLen(u) / rateOf(u, d.kind));
    const [ga, gb] = crossfadeGains(xfadeRef.current, curveRef.current);
    d.setCrossfade(side === 'A' ? ga : gb);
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
    decks.current.A?.setCrossfade(ga);
    decks.current.B?.setCrossfade(gb);
  }, [xfade, curve]);
  useEffect(() => {
    if (decks.current.A || decks.current.B) setMasterVolume(masterVol);
  }, [masterVol]);

  // loops (checked on every frame, so they stay tight), positions, levels, the live waveform scan
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const frame = (t: number) => {
      raf = requestAnimationFrame(frame);
      for (const side of SIDES) {
        const d = decks.current[side];
        const loop = uiRef.current[side].loop;
        if (!d || !loop || !d.playing) continue;
        const pos = d.position;
        // YouTube answers a jump a moment later: do not jump twice for the same pass
        if (pos >= loop.end && t - lastLoopJump.current[side] > (d.kind === 'youtube' ? 400 : 60)) {
          lastLoopJump.current[side] = t;
          d.seek(loop.start + Math.min(0.05, pos - loop.end));
        }
      }
      // live tempo: the bass and loudness of what plays, every frame, until the tempo is known well
      for (const side of SIDES) {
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
      for (const side of SIDES) {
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
      setLive({ A: read('A'), B: read('B') });
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  // leaving DJ mode stops the decks
  useEffect(
    () => () => {
      for (const side of SIDES)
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

  const load = useCallback(
    (side: Side, track: Track) => {
      // a new song starts clean: no cues, loops or tempo from the last one
      patch(side, { pitch: 0, hotCues: Array(HOT_CUES).fill(null), loop: null, loopIn: null, tap: null, bpmScale: 1 });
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
          if (dd) applyAll(side, dd); // the echo follows the tempo just found
        }
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [deck, applyAll],
  );

  const togglePlay = async (side: Side) => {
    const d = decks.current[side];
    if (!d?.track) return;
    if (d.playing) d.pause();
    else {
      if (player.isPlaying) player.toggle(); // the normal player stops while you DJ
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

  /** Beat loop: starts on the nearest beat; the same button again leaves the loop. */
  const beatLoop = (side: Side, beats: number) => {
    const d = decks.current[side];
    const u = uiRef.current[side];
    if (!d?.track) return;
    if (u.loop && u.loop.beats === beats) return patch(side, { loop: null });
    const g = gridOf(u);
    const len = beatLen(u);
    let start = d.position;
    if (g) {
      // snap to the grid, never ahead of the playhead (the loop would not start until it got there)
      const n = Math.floor((start - g.first) / len + 0.0001);
      start = Math.max(0, g.first + n * len);
    }
    patch(side, { loop: { start, end: start + beats * len, beats } });
  };
  const resizeLoop = (side: Side, k: number) => {
    const l = uiRef.current[side].loop;
    if (!l) return;
    const len = Math.max(0.05, (l.end - l.start) * k);
    patch(side, { loop: { start: l.start, end: l.start + len, beats: l.beats ? l.beats * k : 0 } });
  };
  const loopIn = (side: Side) => {
    const d = decks.current[side];
    if (d?.track) patch(side, { loopIn: d.position, loop: null });
  };
  const loopOut = (side: Side) => {
    const d = decks.current[side];
    const u = uiRef.current[side];
    if (!d?.track) return;
    if (u.loop) return patch(side, { loop: null }); // OUT on a running loop = exit
    if (u.loopIn == null || d.position <= u.loopIn + 0.05) return setNotice(`Deck ${side}: press IN first, then OUT a little later.`);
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
    const bpm = (60000 / avg) / rateOf(u, d.kind); // what you hear runs at the deck's speed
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

  /** SYNC: this deck takes the other deck's tempo and lines its beats up with the other's. */
  const sync = (side: Side, quiet = false): boolean => {
    const d = decks.current[side];
    const o = decks.current[other(side)];
    const u = uiRef.current[side];
    const ou = uiRef.current[other(side)];
    const g = gridOf(u);
    const og = gridOf(ou);
    if (!d?.track || !o?.track) return (quiet || setNotice('Sync: load a song on both decks.'), false);
    if (d.kind === 'youtube') return (quiet || setNotice(`Sync: YouTube’s player cannot change speed. Sync deck ${other(side)} to deck ${side} instead.`), false);
    if (!g || !og) return (quiet || setNotice(`Sync needs the tempo of both songs. Tap TAP along with the beat on deck ${!g ? side : other(side)} (4 taps or more).`), false);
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
      const myPh = (((d.position - g.first) / myLen) % 1 + 1) % 1;
      const oPh = (((o.position - og.first) / oLen) % 1 + 1) % 1;
      let diff = oPh - myPh;
      if (diff > 0.5) diff -= 1;
      if (diff < -0.5) diff += 1;
      if (Math.abs(diff) > 0.01) d.seek(d.position + diff * myLen);
    }
    return true;
  };

  /** Pitch bend: hold to push (+) or hold back (−) the deck by 4 % to line up beats by ear. */
  const nudge = (side: Side, k: number) => {
    const d = decks.current[side];
    const u = uiRef.current[side];
    if (d && d.kind !== 'youtube') d.setRate(rateOf(u, d.kind) * (1 + k), u.keyLock);
  };

  /** AUTO MIX: sync the other deck, start it from its cue point and crossfade to it over 8 seconds. */
  const runAutoMix = async () => {
    const a = decks.current.A;
    const b = decks.current.B;
    const from: Side | null = a?.playing && !b?.playing ? 'A' : b?.playing && !a?.playing ? 'B' : null;
    if (!from) return setNotice('Auto mix: play one deck and load a song on the other.');
    const to: Side = other(from);
    const next = decks.current[to];
    if (!next?.track) return setNotice(`Auto mix: load a song on deck ${to} first.`);
    setAutoMix(true);
    next.seek(next.cue);
    sync(to, true); // tempo match when both tempos are known
    next.play().catch(() => undefined); // may switch to a mirror server and carry on by itself
    // crossfade once the next song is really playing (a slow audio server can take a few seconds)
    const waitStart = performance.now();
    while (!next.playing && performance.now() - waitStart < 15_000) await new Promise((r) => setTimeout(r, 200));
    if (!next.playing) {
      setAutoMix(false);
      return setNotice(`Auto mix: deck ${to} could not start. Try another song.`);
    }
    sync(to, true); // and now the beats, too
    const start = xfadeRef.current;
    const end = to === 'B' ? 1 : 0;
    const t0 = performance.now();
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / 8000);
      setXfade(start + (end - start) * k);
      if (k < 1) requestAnimationFrame(step);
      else {
        decks.current[from]?.pause();
        setAutoMix(false);
      }
    };
    requestAnimationFrame(step);
  };

  // keyboard: deck A on the left of the keyboard, deck B on the right, sampler on the bottom row
  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keys.current = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement | null;
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    if (el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && (el as HTMLInputElement).type !== 'range') || el.isContentEditable)) return;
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

  const deckProps = (side: Side) => ({
    side,
    ui: ui[side],
    live: live[side],
    onPlay: () => void togglePlay(side),
    onCue: () => cue(side),
    onSeek: (t: number) => decks.current[side]?.seek(t),
    onChange: (p: Partial<DeckUi>) => applyDeck(side, p),
    onHotCue: (i: number, clear: boolean) => hotCue(side, i, clear),
    onLoop: (beats: number) => beatLoop(side, beats),
    onLoopSize: (k: number) => resizeLoop(side, k),
    onLoopIn: () => loopIn(side),
    onLoopOut: () => loopOut(side),
    onJump: (beats: number) => beatJump(side, beats),
    onTap: () => tap(side),
    onScaleBpm: (k: number) => scaleBpm(side, k),
    onSync: () => sync(side),
    onNudge: (k: number) => nudge(side, k),
    onBrake: () => decks.current[side]?.brake(),
  });

  return (
    <div className="mx-auto max-w-[1500px]">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.3em] text-pulse">SAHU MUSIC</p>
          <h1 className="font-display text-3xl font-extrabold text-white md:text-4xl">DJ Mode</h1>
          <p className="mt-1 max-w-2xl text-sm text-white/55">
            Two decks with BPM, sync, hot cues, loops, filter and effects, a mixer with EQ and crossfader, and a sampler. Load songs from the list below onto deck A and B.
          </p>
        </div>
        <button type="button" onClick={() => void runAutoMix()} disabled={autoMix} className="btn-pulse !px-5">
          <Icon name="shuffle" size={16} /> {autoMix ? 'Mixing…' : 'Auto mix (8 s)'}
        </button>
      </div>

      {notice && (
        <p className="mb-4 flex items-start justify-between gap-3 rounded-xl bg-pulse/10 px-4 py-2.5 text-sm text-white ring-1 ring-pulse/40" role="status">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="shrink-0 text-white/60 hover:text-white" aria-label="Close message">
            ✕
          </button>
        </p>
      )}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_15rem_minmax(0,1fr)]">
        <DeckPanel {...deckProps('A')} />
        <Mixer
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
          kinds={{ A: ui.A.track ? deckKindFor(ui.A.track) : 'audio', B: ui.B.track ? deckKindFor(ui.B.track) : 'audio' }}
        />
        <DeckPanel {...deckProps('B')} />
      </div>

      <Sampler />
      <Shortcuts />
      <Library onLoad={load} loaded={[ui.A.track, ui.B.track]} />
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
      if (p.fx !== undefined || p.fxAmount !== undefined || p.pitch !== undefined) d.setFx(next.fx, next.fxAmount, beatLen(next) / rateOf(next, d.kind));
    }
    patch(side, { ...p, pitch: next.pitch });
  }
}

interface DeckPanelProps {
  side: Side;
  ui: DeckUi;
  live: Live;
  onPlay: () => void;
  onCue: () => void;
  onSeek: (t: number) => void;
  onChange: (p: Partial<DeckUi>) => void;
  onHotCue: (i: number, clear: boolean) => void;
  onLoop: (beats: number) => void;
  onLoopSize: (k: number) => void;
  onLoopIn: () => void;
  onLoopOut: () => void;
  onJump: (beats: number) => void;
  onTap: () => void;
  onScaleBpm: (k: number) => void;
  onSync: () => void;
  onNudge: (k: number) => void;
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
  const [delMode, setDelMode] = useState(false);
  const [jump, setJump] = useState(4);
  const marks: Marks = { beat: grid, loop: ui.loop, hotCues: ui.hotCues };
  // a record spins at 33⅓ rpm: 200 degrees per second of music
  const angle = (live.pos * 200) % 360;
  const scratch = useRef<{ a: number; pos: number } | null>(null);
  const platter = useRef<HTMLDivElement>(null);
  const angleAt = (x: number, y: number) => {
    const r = platter.current!.getBoundingClientRect();
    return (Math.atan2(y - (r.top + r.height / 2), x - (r.left + r.width / 2)) * 180) / Math.PI;
  };
  const noWebAudio = kind !== 'audio';
  return (
    <section className="min-w-0 rounded-3xl bg-gradient-to-b from-white/[0.06] to-white/[0.02] p-4 ring-1 ring-white/10" aria-label={`Deck ${side}`}>
      <div className="flex items-center gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl font-display text-lg font-extrabold text-ink" style={{ background: ACCENT[side] }}>
          {side}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold text-white">{t ? t.title : 'Empty deck'}</p>
          <p className="truncate text-xs text-white/55">{t ? t.artist : 'Load a song from the list below'}</p>
        </div>
        <div className="text-right font-mono text-xs tabular-nums">
          <p className="text-white">{formatDuration(live.pos)}</p>
          <p className="text-pulse">-{formatDuration(Math.max(0, dur - live.pos))}</p>
        </div>
      </div>

      {/* tempo: BPM (at the current pitch), TAP, ×2 / ÷2, SYNC */}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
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
        <span className="ml-auto text-[10px] font-semibold uppercase tracking-wider text-white/35">{kind === 'youtube' ? 'YouTube' : kind === 'plain' ? 'Audio' : 'Full mixer'}</span>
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
                ? 'Waveform and beat grid from the song’s audio'
                : ui.waveFailed
                  ? 'The audio is too slow to read in advance · the played part and the tempo are measured live'
                  : 'Reading the song’s audio… the played part is measured live'
          : ' '}
      </p>

      <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4">
        {/* YouTube songs play in YouTube's own player, shown here in place of the record (it has to stay visible) */}
        <div className={kind === 'youtube' ? 'aspect-video w-full overflow-hidden rounded-2xl bg-black ring-1 ring-white/10' : 'hidden'}>
          <div id={`dj-yt-${side}`} className="h-full w-full [&>iframe]:h-full [&>iframe]:w-full" />
        </div>
        {/* the platter: a spinning record; drag it round to scratch / jog through the song */}
        <div
          hidden={kind === 'youtube'}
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
            scratch.current = { a: angleAt(e.clientX, e.clientY), pos: live.pos };
          }}
          onPointerMove={(e) => {
            const s = scratch.current;
            if (!s) return;
            let d = angleAt(e.clientX, e.clientY) - s.a;
            if (d > 180) d -= 360;
            if (d < -180) d += 360;
            s.a += d;
            s.pos = Math.max(0, s.pos + d / 200);
            onSeek(s.pos);
          }}
          onPointerUp={() => (scratch.current = null)}
          className="relative mx-auto aspect-square w-full max-w-[13rem] cursor-grab touch-none select-none rounded-full shadow-[0_20px_50px_-20px_rgba(0,0,0,0.9)] active:cursor-grabbing"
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
          <button type="button" onClick={() => onChange({ keyLock: !ui.keyLock })} disabled={kind === 'youtube'} className={`rounded-md px-2 py-0.5 text-[10px] font-bold disabled:opacity-30 ${ui.keyLock ? 'bg-pulse text-white' : 'bg-white/10 text-white/60'}`} aria-pressed={ui.keyLock}>
            KEY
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

      {/* loops and beat jump */}
      <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
        <div>
          <span className="text-[10px] font-bold uppercase tracking-widest text-white/50">Loop {ui.loop ? `· ${ui.loop.beats ? `${ui.loop.beats} beat${ui.loop.beats === 1 ? '' : 's'}` : `${(ui.loop.end - ui.loop.start).toFixed(2)} s`}` : ''}</span>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {LOOP_BEATS.map((b) => (
              <button key={b} type="button" disabled={!t} onClick={() => props.onLoop(b)} className={`${smallBtn} min-w-[2.1rem] ${ui.loop?.beats === b ? onBtn : ''}`} aria-pressed={ui.loop?.beats === b} aria-label={`Deck ${side} ${b} beat loop`}>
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
            <button type="button" disabled={!t} onClick={props.onLoopOut} className={`${smallBtn} ${ui.loop ? onBtn : ''}`}>
              {ui.loop ? 'EXIT' : 'OUT'}
            </button>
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

      {/* filter and effects */}
      {noWebAudio ? (
        <p className="mt-4 rounded-2xl bg-black/30 px-3 py-3 text-center text-[11px] leading-relaxed text-white/50 ring-1 ring-white/[0.06]">
          {kind === 'youtube'
            ? 'YouTube song: volume, crossfader, hot cues, loops, beat jump and TAP work. EQ, filter, effects and pitch need the raw audio, which YouTube does not share.'
            : 'This source does not share its raw audio: pitch, hot cues, loops and sync work; EQ, filter and effects do not.'}
        </p>
      ) : (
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
            <span className="text-[10px] font-bold uppercase tracking-widest text-white/50">Effect</span>
            <div className="mt-1 flex flex-wrap gap-1">
              {FX_KINDS.map((k) => (
                <button key={k} type="button" onClick={() => onChange({ fx: k, fxAmount: ui.fx === k && ui.fxAmount > 0 ? ui.fxAmount : Math.max(ui.fxAmount, 0.4) })} className={`${smallBtn} uppercase ${ui.fx === k && ui.fxAmount > 0 ? onBtn : ''}`} aria-pressed={ui.fx === k && ui.fxAmount > 0}>
                  {k}
                </button>
              ))}
              <button type="button" onClick={() => onChange({ fxAmount: 0 })} disabled={ui.fxAmount === 0} className={smallBtn}>
                OFF
              </button>
            </div>
          </div>
          <Knob label="Amount" value={ui.fxAmount} min={0} max={1} step={0.02} rest={0} onChange={(v) => onChange({ fxAmount: v })} display={ui.fxAmount === 0 ? 'OFF' : `${Math.round(ui.fxAmount * 100)}%`} aria={`Deck ${side} effect amount`} />
        </div>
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
  xfade,
  setXfade,
  curve,
  setCurve,
  master,
  setMaster,
  ui,
  live,
  kinds,
  onVolume,
  onEq,
}: {
  xfade: number;
  setXfade: (v: number) => void;
  curve: XfadeCurve;
  setCurve: (c: XfadeCurve) => void;
  master: number;
  setMaster: (v: number) => void;
  ui: Record<Side, DeckUi>;
  live: Record<Side, Live>;
  kinds: Record<Side, DeckKind>;
  onVolume: (side: Side, v: number) => void;
  onEq: (side: Side, eq: Record<EqBand, number>) => void;
}) {
  return (
    <section className="flex flex-col items-center rounded-3xl bg-gradient-to-b from-white/[0.06] to-white/[0.02] p-4 ring-1 ring-white/10" aria-label="Mixer">
      <p className="text-[11px] font-bold uppercase tracking-[0.3em] text-white/50">Mixer</p>

      {/* 3-band EQ per channel, the way a club mixer has it */}
      <div className="mt-3 grid w-full grid-cols-2 gap-x-2 gap-y-2">
        {SIDES.map((side) => (
          <div key={side} className="flex flex-col items-center gap-1.5">
            {(['high', 'mid', 'low'] as EqBand[]).map((b) => (
              <EqKnob key={b} band={b} side={side} value={ui[side].eq[b]} disabled={kinds[side] !== 'audio'} onChange={(v) => onEq(side, { ...ui[side].eq, [b]: v })} />
            ))}
          </div>
        ))}
      </div>

      <div className="mt-4 flex items-end justify-center gap-4">
        {SIDES.map((side) => (
          <div key={side} className="flex flex-col items-center gap-2">
            <div className="flex items-end gap-2">
              {side === 'B' && <Meter level={live.B.level} />}
              <input type="range" min={0} max={1} step={0.01} value={ui[side].volume} onChange={(e) => onVolume(side, Number(e.target.value))} aria-label={`Deck ${side} volume`} className="dj-vfader h-36" />
              {side === 'A' && <Meter level={live.A.level} />}
            </div>
            <span className="font-display text-sm font-extrabold" style={{ color: ACCENT[side] }}>
              {side}
            </span>
          </div>
        ))}
      </div>

      <div className="mt-5 w-full">
        <div className="flex items-center justify-between text-[10px] font-bold text-white/50">
          <span>A</span>
          <button type="button" onClick={() => setCurve(curve === 'smooth' ? 'cut' : 'smooth')} className="rounded bg-white/10 px-1.5 py-0.5 text-[9px] tracking-widest text-white/70" title="Smooth: blend. Cut: both full until the edges (for scratching).">
            CURVE: {curve.toUpperCase()}
          </button>
          <span>B</span>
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
function Sampler() {
  const [vol, setVol] = useState(0.8);
  const [hit, setHit] = useState<PadId | null>(null);
  const fire = (id: PadId) => {
    playPad(id);
    setHit(id);
    setTimeout(() => setHit((h) => (h === id ? null : h)), 160);
  };
  return (
    <section className="mt-4 rounded-3xl bg-gradient-to-b from-white/[0.06] to-white/[0.02] p-4 ring-1 ring-white/10" aria-label="Sampler">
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
        </ul>
      </div>
    </details>
  );
}

function SourceTag({ track }: { track: Track }) {
  const kind = deckKindFor(track);
  const [label, cls] = kind === 'youtube' ? ['YouTube', 'bg-pulse/20 text-pulse'] : kind === 'audio' ? ['Mixer', 'bg-white/15 text-white/80'] : ['Audio', 'bg-white/[0.07] text-white/55'];
  return <span className={`mr-1.5 rounded px-1.5 py-px text-[9px] font-extrabold uppercase tracking-wider ${cls}`}>{label}</span>;
}

/** Songs to put on the decks: built rows first, then whatever you search. */
function Library({ onLoad, loaded }: { onLoad: (side: Side, t: Track) => void; loaded: (Track | null)[] }) {
  const [text, setText] = useState('');
  const q = sanitizeQuery(useDebounced(text, 300));
  const [built, setBuilt] = useState<Track[]>([]);
  const [found, setFound] = useState<Track[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch('/catalogue.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((c: { hits?: Track[]; rows?: Record<string, Track[]> } | null) => {
        if (!c) return;
        const seen = new Set<string>();
        const all = [...(c.hits ?? []), ...Object.values(c.rows ?? {}).flat()].filter((t) => djPlayable(t) && music.isTrackPlayable(t) && !seen.has(trackKey(t)) && !!seen.add(trackKey(t)));
        // every source takes turns, so full-mixer songs show up next to the YouTube ones
        const byKind: Record<DeckKind, Track[]> = { audio: [], youtube: [], plain: [] };
        for (const t of all) byKind[deckKindFor(t)].push(t);
        const mixed: Track[] = [];
        for (let i = 0; mixed.length < all.length; i++) for (const k of ['audio', 'youtube', 'plain'] as DeckKind[]) if (byKind[k][i]) mixed.push(byKind[k][i]);
        setBuilt(mixed);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (q.length < 2) {
      setFound(null);
      return;
    }
    let alive = true;
    setBusy(true);
    music
      .searchTracks(q, { limit: 40 }, { exclude: ['radio'] })
      .then((list) => alive && setFound(list.filter((t) => djPlayable(t) && music.isTrackPlayable(t))))
      .catch(() => alive && setFound([]))
      .finally(() => alive && setBusy(false));
    return () => {
      alive = false;
    };
  }, [q]);

  const [only, setOnly] = useState<DeckKind | 'all'>('all');
  const list = (found ?? built).filter((t) => only === 'all' || deckKindFor(t) === only).slice(0, 150);
  const counts = useMemo(() => {
    const c: Record<DeckKind | 'all', number> = { all: 0, audio: 0, youtube: 0, plain: 0 };
    for (const t of found ?? built) (c.all++, c[deckKindFor(t)]++);
    return c;
  }, [found, built]);
  const onDeck = useMemo(() => new Set(loaded.filter(Boolean).map((t) => trackKey(t!))), [loaded]);
  return (
    <section className="mt-6 rounded-3xl bg-white/[0.03] p-4 ring-1 ring-white/10" aria-label="Songs for the decks">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-xl font-bold text-white">Songs</h2>
        <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search songs to mix…" aria-label="Search songs to mix" maxLength={80} className="input max-w-sm" />
      </div>
      <p className="mt-1 text-xs text-white/40">
        Any full song can go on either deck, and both decks can play at the same time. Songs marked MIXER get everything (EQ, filter, effects, auto BPM, real waveform); YouTube songs play in YouTube’s player on the deck with volume, crossfader, hot cues and loops.
      </p>
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Show songs from">
        {(
          [
            ['all', 'All'],
            ['audio', 'Full mixer'],
            ['youtube', 'YouTube'],
            ['plain', 'Other'],
          ] as [DeckKind | 'all', string][]
        )
          .filter(([k]) => k === 'all' || counts[k] > 0)
          .map(([k, label]) => (
            <button key={k} type="button" onClick={() => setOnly(k)} className={`chip ${only === k ? '!bg-pulse !text-white' : ''}`} aria-pressed={only === k}>
              {label} <span className="ml-1 opacity-60">{counts[k]}</span>
            </button>
          ))}
      </div>
      <ul className="mt-3 divide-y divide-white/[0.06]">
        {busy && <li className="py-6 text-center text-sm text-white/50">Searching…</li>}
        {!busy && list.length === 0 && <li className="py-6 text-center text-sm text-white/50">{found ? 'No songs found that can be mixed.' : 'Loading songs…'}</li>}
        {!busy &&
          list.map((t) => (
            <li key={trackKey(t)} className="flex items-center gap-3 py-2">
              <Artwork src={t.artwork} mirrors={t.artworkMirrors} alt="" size="sm" rounded="rounded-lg" className="h-11 w-11 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className={`truncate text-sm font-semibold ${onDeck.has(trackKey(t)) ? 'text-pulse' : 'text-white'}`}>{t.title}</p>
                <p className="truncate text-xs text-white/50">
                  <SourceTag track={t} />
                  {t.artist}
                  {t.duration ? ` · ${formatDuration(t.duration)}` : ''}
                </p>
              </div>
              {SIDES.map((side) => (
                <button key={side} type="button" onClick={() => onLoad(side, t)} className="h-9 w-12 shrink-0 rounded-xl bg-white/[0.07] text-xs font-extrabold text-white ring-1 ring-white/15 transition hover:bg-pulse hover:ring-pulse active:scale-95" aria-label={`Load ${t.title} on deck ${side}`}>
                  {side} ⇢
                </button>
              ))}
            </li>
          ))}
      </ul>
    </section>
  );
}
