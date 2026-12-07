'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { trackKey, type Track } from '@sahu/models';
import { formatDuration, sanitizeQuery } from '@sahu/shared';
import { Artwork } from '@/components/Artwork';
import { Icon } from '@/components/icons';
import { crossfadeGains, Deck, deckKindFor, djPlayable, PlainDeck, setMasterVolume, sketchWaveform, waveformOf, YtDeck, type DeckKind, type DjDeck, type EqBand, type Waveform } from '@/lib/dj';
import { useDebounced } from '@/lib/hooks';
import { music } from '@/lib/music';
import { usePlayer } from '@/lib/player';
import { OverviewWave, ScrollingWave } from './DjWaveCanvas';

type Side = 'A' | 'B';
const SIDES: Side[] = ['A', 'B'];
const ACCENT: Record<Side, string> = { A: '#ff2d2d', B: '#ffffff' };

interface DeckUi {
  track: Track | null;
  wave: Waveform | null;
  waveReal: boolean;
  pitch: number; // percent, -8..+8
  keyLock: boolean;
  eq: Record<EqBand, number>;
  volume: number;
}
const emptyDeck = (): DeckUi => ({ track: null, wave: null, waveReal: false, pitch: 0, keyLock: true, eq: { low: 0, mid: 0, high: 0 }, volume: 0.85 });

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
  const [masterVol, setMasterVol] = useState(0.9);
  const [autoMix, setAutoMix] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const uiRef = useRef(ui);
  uiRef.current = ui;
  /** The last waveform column measured live on each deck. */
  const measured = useRef<Record<Side, number>>({ A: -1, B: -1 });

  /**
   * The deck that plays this kind of song on one side, made on the first tap (browsers only start
   * sound after a user action) and set to the side's faders. Becomes the side's active deck.
   */
  const deck = useCallback((side: Side, kind: DeckKind): DjDeck => {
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
    const u = uiRef.current[side];
    d.setVolume(u.volume);
    d.setRate(1 + u.pitch / 100, u.keyLock);
    (Object.keys(u.eq) as EqBand[]).forEach((b) => d!.setEq(b, u.eq[b]));
    const [ga, gb] = crossfadeGains(xfadeRef.current);
    d.setCrossfade(side === 'A' ? ga : gb);
    const was = decks.current[side];
    if (was && was !== d) was.pause();
    decks.current[side] = d;
    return d;
  }, []);
  const xfadeRef = useRef(xfade);
  xfadeRef.current = xfade;
  const masterRef = useRef(masterVol);
  masterRef.current = masterVol;

  // the decks follow the crossfader and the master volume
  useEffect(() => {
    const [ga, gb] = crossfadeGains(xfade);
    decks.current.A?.setCrossfade(ga);
    decks.current.B?.setCrossfade(gb);
  }, [xfade]);
  useEffect(() => {
    if (decks.current.A || decks.current.B) setMasterVolume(masterVol);
  }, [masterVol]);

  // positions, levels and the spinning platters, every frame
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const frame = (t: number) => {
      raf = requestAnimationFrame(frame);
      if (t - last < 33) return; // ~30 fps is plenty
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

  const patch = (side: Side, p: Partial<DeckUi>) => setUi((s) => ({ ...s, [side]: { ...s[side], ...p } }));

  const load = useCallback(
    (side: Side, track: Track) => {
      const d = deck(side, deckKindFor(track));
      d.pause();
      d.load(track);
      const sketch = sketchWaveform(track, track.duration);
      measured.current[side] = -1;
      patch(side, { track, wave: sketch, waveReal: false });
      setNotice(null);
      waveformOf(track).then((w) => {
        if (w && uiRef.current[side].track && trackKey(uiRef.current[side].track!) === trackKey(track)) patch(side, { wave: w, waveReal: true });
      });
    },
    [deck],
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

  /** AUTO MIX: start the other deck from its cue point and crossfade to it over 8 seconds. */
  const runAutoMix = async () => {
    const a = decks.current.A;
    const b = decks.current.B;
    const from: Side | null = a?.playing && !b?.playing ? 'A' : b?.playing && !a?.playing ? 'B' : null;
    if (!from) return setNotice('Auto mix: play one deck and load a song on the other.');
    const to: Side = from === 'A' ? 'B' : 'A';
    const next = decks.current[to];
    if (!next?.track) return setNotice(`Auto mix: load a song on deck ${to} first.`);
    setAutoMix(true);
    next.seek(next.cue);
    next.play().catch(() => undefined); // may switch to a mirror server and carry on by itself
    // crossfade once the next song is really playing (a slow audio server can take a few seconds)
    const waitStart = performance.now();
    while (!next.playing && performance.now() - waitStart < 15_000) await new Promise((r) => setTimeout(r, 200));
    if (!next.playing) {
      setAutoMix(false);
      return setNotice(`Auto mix: deck ${to} could not start. Try another song.`);
    }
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

  return (
    <div className="mx-auto max-w-[1400px]">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.3em] text-pulse">SAHU MUSIC</p>
          <h1 className="font-display text-3xl font-extrabold text-white md:text-4xl">DJ Mode</h1>
          <p className="mt-1 max-w-2xl text-sm text-white/55">Two decks, a crossfader, EQ and pitch. Load songs from the list below onto deck A and B and mix them.</p>
        </div>
        <button type="button" onClick={() => void runAutoMix()} disabled={autoMix} className="btn-pulse !px-5">
          <Icon name="shuffle" size={16} /> {autoMix ? 'Mixing…' : 'Auto mix (8 s)'}
        </button>
      </div>

      {notice && (
        <p className="mb-4 rounded-xl bg-pulse/10 px-4 py-2.5 text-sm text-white ring-1 ring-pulse/40" role="status">
          {notice}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_15rem_minmax(0,1fr)]">
        <DeckPanel side="A" ui={ui.A} live={live.A} onPlay={() => void togglePlay('A')} onCue={() => cue('A')} onSeek={(t) => decks.current.A?.seek(t)} onChange={(p) => applyDeck('A', p)} />
        <Mixer
          xfade={xfade}
          setXfade={setXfade}
          master={masterVol}
          setMaster={setMasterVol}
          ui={ui}
          live={live}
          onVolume={(side, v) => applyDeck(side, { volume: v })}
        />
        <DeckPanel side="B" ui={ui.B} live={live.B} onPlay={() => void togglePlay('B')} onCue={() => cue('B')} onSeek={(t) => decks.current.B?.seek(t)} onChange={(p) => applyDeck('B', p)} />
      </div>

      <Library onLoad={load} loaded={[ui.A.track, ui.B.track]} />
    </div>
  );

  function applyDeck(side: Side, p: Partial<DeckUi>) {
    // an empty side only keeps the setting; the deck picks it up when a song is loaded
    const d = decks.current[side];
    const next = { ...uiRef.current[side], ...p };
    if (d) {
      if (p.volume !== undefined) d.setVolume(p.volume);
      if (p.pitch !== undefined || p.keyLock !== undefined) d.setRate(1 + next.pitch / 100, next.keyLock);
      if (p.eq) (Object.keys(p.eq) as EqBand[]).forEach((b) => d.setEq(b, p.eq![b]));
    }
    uiRef.current = { ...uiRef.current, [side]: next };
    patch(side, p);
  }
}

function DeckPanel({
  side,
  ui,
  live,
  onPlay,
  onCue,
  onSeek,
  onChange,
}: {
  side: Side;
  ui: DeckUi;
  live: Live;
  onPlay: () => void;
  onCue: () => void;
  onSeek: (t: number) => void;
  onChange: (p: Partial<DeckUi>) => void;
}) {
  const t = ui.track;
  const kind: DeckKind = t ? deckKindFor(t) : 'audio';
  const dur = live.dur || t?.duration || 0;
  // a record spins at 33⅓ rpm: 200 degrees per second of music
  const angle = (live.pos * 200) % 360;
  const scratch = useRef<{ a: number; pos: number } | null>(null);
  const platter = useRef<HTMLDivElement>(null);
  const angleAt = (x: number, y: number) => {
    const r = platter.current!.getBoundingClientRect();
    return (Math.atan2(y - (r.top + r.height / 2), x - (r.left + r.width / 2)) * 180) / Math.PI;
  };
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

      <div className="mt-3 h-20 overflow-hidden rounded-xl bg-black/70 ring-1 ring-white/10">
        <ScrollingWave wave={ui.wave} position={live.pos} color={ACCENT[side] === '#ffffff' ? '#ff2d2d' : ACCENT[side]} />
      </div>
      <div className="mt-2 h-8 overflow-hidden rounded-lg bg-black/60 ring-1 ring-white/10">
        <OverviewWave wave={ui.wave} position={live.pos} duration={dur} cue={live.cue} onSeek={onSeek} label={`Deck ${side} position`} />
      </div>
      <p className="mt-1 text-right text-[10px] text-white/35">{t
          ? kind === 'youtube'
            ? 'YouTube song · waveform is a sketch · tap it to jump'
            : kind === 'plain'
              ? 'This source does not share its audio · waveform is a sketch'
              : ui.waveReal
                ? 'Waveform from the song’s audio'
                : 'Played part measured live from the audio · the rest is a sketch'
          :' '}</p>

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
          className="relative mx-auto aspect-square w-full max-w-[15rem] cursor-grab touch-none select-none rounded-full shadow-[0_20px_50px_-20px_rgba(0,0,0,0.9)] active:cursor-grabbing"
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

        {/* pitch fader */}
        <div className="flex h-full flex-col items-center justify-center gap-1">
          <span className="text-[10px] font-bold uppercase tracking-widest text-white/50">Pitch</span>
          <input
            type="range"
            min={-8}
            max={8}
            step={0.1}
            value={ui.pitch}
            onChange={(e) => onChange({ pitch: Number(e.target.value) })}
            onDoubleClick={() => onChange({ pitch: 0 })}
            disabled={kind === 'youtube'}
            title={kind === 'youtube' ? 'YouTube’s player cannot change pitch' : undefined}
            aria-label={`Deck ${side} pitch`}
            className="dj-vfader h-36 disabled:opacity-30"
          />
          <span className="font-mono text-xs tabular-nums text-white">{ui.pitch > 0 ? '+' : ''}{ui.pitch.toFixed(1)}%</span>
          <button type="button" onClick={() => onChange({ keyLock: !ui.keyLock })} className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${ui.keyLock ? 'bg-pulse text-white' : 'bg-white/10 text-white/60'}`} aria-pressed={ui.keyLock}>
            KEY
          </button>
        </div>
      </div>

      <div className="mt-4 flex items-center gap-3">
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
      </div>

      {kind === 'audio' ? (
        <div className="mt-4 grid grid-cols-3 gap-2">
          {(['high', 'mid', 'low'] as EqBand[]).map((b) => (
            <EqKnob key={b} band={b} value={ui.eq[b]} onChange={(v) => onChange({ eq: { ...ui.eq, [b]: v } })} side={side} />
          ))}
        </div>
      ) : (
        <p className="mt-4 rounded-2xl bg-black/30 px-3 py-3 text-center text-[11px] leading-relaxed text-white/50 ring-1 ring-white/[0.06]">
          {kind === 'youtube'
            ? 'YouTube song: volume, crossfader, cue and seek work. EQ and pitch need the raw audio, which YouTube does not share.'
            : 'This source does not share its raw audio: volume, crossfader, pitch, cue and seek work, EQ does not.'}
        </p>
      )}
    </section>
  );
}

function EqKnob({ band, value, onChange, side }: { band: EqBand; value: number; onChange: (v: number) => void; side: Side }) {
  const killed = value <= -26;
  // -26..+6 dB maps to a knob turn of -135..+135 degrees
  const turn = ((value + 26) / 32) * 270 - 135;
  return (
    <div className="flex flex-col items-center gap-1 rounded-2xl bg-black/30 p-2 ring-1 ring-white/[0.06]">
      <span className="text-[10px] font-bold uppercase tracking-widest text-white/50">{band}</span>
      <div className="relative h-12 w-12">
        <div className="absolute inset-0 rounded-full bg-gradient-to-b from-[#2a2a2a] to-[#111] ring-1 ring-white/15" style={{ transform: `rotate(${turn}deg)` }}>
          <div className="absolute left-1/2 top-1 h-3.5 w-[3px] -translate-x-1/2 rounded-full bg-pulse" />
        </div>
        <input
          type="range"
          min={-26}
          max={6}
          step={1}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          onDoubleClick={() => onChange(0)}
          aria-label={`Deck ${side} ${band} EQ`}
          className="absolute inset-0 h-full w-full cursor-ns-resize opacity-0"
        />
      </div>
      <button type="button" onClick={() => onChange(killed ? 0 : -26)} className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${killed ? 'bg-pulse text-white' : 'bg-white/10 text-white/60'}`} aria-pressed={killed}>
        {killed ? 'KILLED' : `${value > 0 ? '+' : ''}${value} dB`}
      </button>
    </div>
  );
}

function Meter({ level }: { level: number }) {
  const segs = 14;
  const lit = Math.round(level * segs);
  return (
    <div className="flex h-40 w-3 flex-col-reverse gap-[2px]" aria-hidden="true">
      {Array.from({ length: segs }, (_, i) => (
        <span key={i} className="flex-1 rounded-[2px]" style={{ background: i < lit ? (i >= segs - 2 ? '#ff2d2d' : i >= segs - 5 ? '#ffd166' : '#ffffff') : 'rgba(255,255,255,0.08)' }} />
      ))}
    </div>
  );
}

function Mixer({
  xfade,
  setXfade,
  master,
  setMaster,
  ui,
  live,
  onVolume,
}: {
  xfade: number;
  setXfade: (v: number) => void;
  master: number;
  setMaster: (v: number) => void;
  ui: Record<Side, DeckUi>;
  live: Record<Side, Live>;
  onVolume: (side: Side, v: number) => void;
}) {
  return (
    <section className="flex flex-col items-center rounded-3xl bg-gradient-to-b from-white/[0.06] to-white/[0.02] p-4 ring-1 ring-white/10" aria-label="Mixer">
      <p className="text-[11px] font-bold uppercase tracking-[0.3em] text-white/50">Mixer</p>
      <div className="mt-4 flex items-end justify-center gap-4">
        {SIDES.map((side) => (
          <div key={side} className="flex flex-col items-center gap-2">
            <div className="flex items-end gap-2">
              {side === 'B' && <Meter level={live.B.level} />}
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={ui[side].volume}
                onChange={(e) => onVolume(side, Number(e.target.value))}
                aria-label={`Deck ${side} volume`}
                className="dj-vfader h-40"
              />
              {side === 'A' && <Meter level={live.A.level} />}
            </div>
            <span className="font-display text-sm font-extrabold" style={{ color: ACCENT[side] }}>
              {side}
            </span>
          </div>
        ))}
      </div>

      <div className="mt-6 w-full">
        <div className="flex justify-between text-[10px] font-bold text-white/50">
          <span>A</span>
          <span>CROSSFADER</span>
          <span>B</span>
        </div>
        <input type="range" min={0} max={1} step={0.01} value={xfade} onChange={(e) => setXfade(Number(e.target.value))} onDoubleClick={() => setXfade(0.5)} aria-label="Crossfader" className="dj-xfader mt-1 w-full" />
      </div>

      <div className="mt-6 w-full">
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
        setBuilt(all.slice(0, 120));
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

  const list = found ?? built;
  const onDeck = useMemo(() => new Set(loaded.filter(Boolean).map((t) => trackKey(t!))), [loaded]);
  return (
    <section className="mt-6 rounded-3xl bg-white/[0.03] p-4 ring-1 ring-white/10" aria-label="Songs for the decks">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-xl font-bold text-white">Songs</h2>
        <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search songs to mix…" aria-label="Search songs to mix" maxLength={80} className="input max-w-sm" />
      </div>
      <p className="mt-1 text-xs text-white/40">
        Any full song can go on either deck, and both decks can play at the same time. Songs marked MIXER get the full mixer (EQ, real waveform); YouTube songs play in YouTube’s player on the deck with volume, crossfader and seek.
      </p>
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
