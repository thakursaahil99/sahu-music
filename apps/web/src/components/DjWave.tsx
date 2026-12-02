'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { trackKey } from '@sahu/models';
import { formatDuration } from '@sahu/shared';
import { usePlayer, useProgress } from '@/lib/player';

/**
 * A DJ-deck waveform, in the style of VirtualDJ:
 *  - the "deck": the song scrolls past a fixed playhead in the middle, bass in red, voices in pink,
 *    highs in white, with the beat grid behind it (every 4th line is a bar);
 *  - the overview under it: the whole song at a glance, playhead on top; drag or tap to seek.
 * The picture is generated from the song's name (tempo, beats, loud and quiet parts), the same every
 * time for the same song. It is a visual, not a measurement of the audio: the browser does not let a
 * page read the sound of a stream from another site.
 */

const RED = '#ff2d2d';
const PINK = '#ff9a9a';
const WHITE = '#ffffff';
/** Seconds of the song shown in the deck. */
const WINDOW_S = 9;

function hash(seed: number, k: number): number {
  let h = (seed ^ Math.imul(k | 0, 374761393)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 3266489917) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
/** Smooth noise: hash values at whole numbers, eased in between. */
function smooth(seed: number, x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return hash(seed, i) * (1 - u) + hash(seed, i + 1) * u;
}
const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));

function seedOf(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619) >>> 0;
  return h;
}

export interface Song {
  seed: number;
  bpm: number;
  total: number;
}

export function makeSong(key: string, total: number): Song {
  const seed = seedOf(key);
  return { seed, bpm: 84 + Math.floor(hash(seed, 9001) * 56), total };
}

export interface Bands {
  low: number;
  mid: number;
  high: number;
}

/** How loud each band is at second `t` of the song (0–1). */
export function bandsAt(song: Song, t: number): Bands {
  const { seed, bpm, total } = song;
  const beat = (t * bpm) / 60;
  const phase = beat - Math.floor(beat);
  const bar = Math.floor(beat / 4);
  const phrase = Math.floor(bar / 8);
  // the song's shape: quiet start, louder hooks, now and then a breakdown, a fade-out
  let energy = 0.6 + 0.4 * hash(seed, 100 + phrase);
  if (hash(seed, 200 + phrase) < 0.22) energy *= 0.5;
  const intro = t < 6 ? 0.35 + (0.65 * t) / 6 : 1;
  const outro = total > 0 ? clamp((total - t) / 8, 0.2, 1) : 1;
  energy *= intro * outro;
  const kick = Math.exp(-phase * 5.5) * (beat % 4 < 1 ? 1 : 0.8);
  const low = clamp((0.2 + 0.8 * kick) * energy * (0.8 + 0.2 * smooth(seed, t * 0.5)));
  const mid = clamp((0.22 + 0.62 * smooth(seed + 1, t * 2.3)) * (0.55 + 0.45 * energy) * (0.78 + 0.22 * Math.sin(phase * Math.PI)));
  const off = (beat + 0.5) % 1;
  const high = clamp((0.1 + 0.62 * Math.exp(-off * 9)) * (0.45 + 0.55 * smooth(seed + 2, t * 6)) * energy);
  return { low, mid, high };
}

function drawBand(ctx: CanvasRenderingContext2D, x: number, w: number, cy: number, amp: number, color: string) {
  const half = Math.max(1, amp * cy);
  ctx.fillStyle = color;
  ctx.fillRect(x, cy - half, w, half * 2);
}

/** One column of the waveform: bass behind, voices and highs in front. */
function column(ctx: CanvasRenderingContext2D, x: number, w: number, cy: number, b: Bands) {
  drawBand(ctx, x, w, cy, b.low * 0.95, RED);
  drawBand(ctx, x, w, cy, b.mid * 0.62, PINK);
  drawBand(ctx, x, w, cy, b.high * 0.34, WHITE);
}

function paintDeck(ctx: CanvasRenderingContext2D, w: number, h: number, song: Song, pos: number) {
  ctx.clearRect(0, 0, w, h);
  const pps = w / WINDOW_S;
  const cy = h / 2;
  const t0 = pos - WINDOW_S / 2;
  // beat grid
  const firstBeat = Math.ceil((t0 * song.bpm) / 60);
  for (let b = firstBeat; ((b * 60) / song.bpm) < pos + WINDOW_S / 2; b++) {
    const x = Math.round(w / 2 + ((b * 60) / song.bpm - pos) * pps);
    const bar = b % 4 === 0;
    ctx.fillStyle = bar ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.1)';
    ctx.fillRect(x, bar ? 0 : h * 0.18, 1, bar ? h : h * 0.64);
  }
  // waveform: what has played is dimmer than what is coming
  const bw = 2;
  for (let x = 0; x < w; x += bw + 1) {
    const t = t0 + ((x + bw / 2) / w) * WINDOW_S;
    if (t < 0 || (song.total > 0 && t > song.total)) continue;
    ctx.globalAlpha = t < pos ? 0.4 : 1;
    column(ctx, x, bw, cy, bandsAt(song, t));
  }
  ctx.globalAlpha = 1;
  // playhead
  ctx.fillStyle = WHITE;
  ctx.fillRect(Math.round(w / 2) - 1, 0, 2, h);
  ctx.fillStyle = RED;
  ctx.beginPath();
  ctx.moveTo(w / 2 - 6, 0);
  ctx.lineTo(w / 2 + 6, 0);
  ctx.lineTo(w / 2, 7);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(w / 2 - 6, h);
  ctx.lineTo(w / 2 + 6, h);
  ctx.lineTo(w / 2, h - 7);
  ctx.closePath();
  ctx.fill();
}

function paintOverview(ctx: CanvasRenderingContext2D, w: number, h: number, song: Song, pos: number) {
  ctx.clearRect(0, 0, w, h);
  const total = song.total > 0 ? song.total : 240;
  const cy = h / 2;
  const bw = 2;
  const playedX = (pos / total) * w;
  for (let x = 0; x < w; x += bw + 1) {
    const t = ((x + bw / 2) / w) * total;
    ctx.globalAlpha = x < playedX ? 1 : 0.32;
    column(ctx, x, bw, cy, bandsAt(song, t));
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = WHITE;
  ctx.fillRect(Math.min(w - 2, Math.max(0, Math.round(playedX) - 1)), 0, 2, h);
}

function Canvas({ draw, className }: { draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawRef = useRef(draw);
  drawRef.current = draw;
  const size = useRef({ w: 0, h: 0 });
  // the parent calls repaint() through this handle
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const r = el.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.round(r.width));
      const h = Math.max(1, Math.round(r.height));
      el.width = Math.round(w * dpr);
      el.height = Math.round(h * dpr);
      size.current = { w, h };
      const ctx = el.getContext('2d');
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawRef.current(ctx, w, h);
      }
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const el = ref.current;
    const ctx = el?.getContext('2d');
    if (el && ctx && size.current.w) drawRef.current(ctx, size.current.w, size.current.h);
  });
  return <canvas ref={ref} className={className} aria-hidden="true" />;
}

export function DjWave({ variant = 'deck' }: { variant?: 'deck' | 'bar' }) {
  const { seek, current, isPlaying } = usePlayer();
  const { position, duration } = useProgress();
  const [drag, setDrag] = useState<number | null>(null);
  const [, frame] = useState(0);
  const total = duration || current?.duration || 0;
  const song = useMemo(() => makeSong(current ? trackKey(current) : 'sahu', total), [current, total]);

  // The player reports the time a few times a second: in between, the picture moves by the clock.
  const anchor = useRef({ pos: position, at: performance.now() });
  useEffect(() => {
    anchor.current = { pos: position, at: performance.now() };
  }, [position, current]);
  useEffect(() => {
    if (!isPlaying || drag !== null || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let raf = 0;
    const tick = () => {
      frame((n) => (n + 1) % 1_000_000);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, drag]);

  const now = drag ?? (isPlaying ? anchor.current.pos + (performance.now() - anchor.current.at) / 1000 : position);
  const pos = total > 0 ? Math.min(total, Math.max(0, now)) : Math.max(0, now);
  const commit = () => {
    if (drag !== null) seek(drag);
    setDrag(null);
  };
  const value = Math.min(drag ?? position, total || position);

  const overview = (
    <div className={`wave-wrap relative min-w-0 flex-1 ${variant === 'bar' ? 'h-7' : 'h-9'} overflow-hidden rounded-lg bg-black/50 ring-1 ring-white/10`}>
      <Canvas className="block h-full w-full" draw={(ctx, w, h) => paintOverview(ctx, w, h, song, pos)} />
      <input
        type="range"
        min={0}
        max={total || 0}
        step={1}
        value={value}
        disabled={!total}
        aria-label="Seek"
        aria-valuetext={`${formatDuration(value)} of ${formatDuration(total)}`}
        onChange={(e) => setDrag(Number(e.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onTouchEnd={commit}
        className="wave-input"
      />
    </div>
  );

  if (variant === 'bar') {
    return (
      <div className="flex w-full items-center gap-3">
        <span className="w-10 shrink-0 text-right text-[11px] font-medium tabular-nums text-white/60">{formatDuration(drag ?? position)}</span>
        {overview}
        <span className="w-10 shrink-0 text-[11px] font-medium tabular-nums text-white/60">{formatDuration(total)}</span>
      </div>
    );
  }
  return (
    <div className="w-full" role="group" aria-label="Song waveform">
      <div className="h-24 overflow-hidden rounded-xl bg-black/60 ring-1 ring-white/10">
        <Canvas className="block h-full w-full" draw={(ctx, w, h) => paintDeck(ctx, w, h, song, pos)} />
      </div>
      <div className="mt-2 flex items-center gap-3">
        <span className="w-10 shrink-0 text-right text-[11px] font-medium tabular-nums text-white/70">{formatDuration(drag ?? position)}</span>
        {overview}
        <span className="w-10 shrink-0 text-[11px] font-medium tabular-nums text-white/70">{formatDuration(total)}</span>
      </div>
      <p className="mt-1 text-center text-[10px] tracking-wide text-white/35">Visual waveform for this song</p>
    </div>
  );
}
