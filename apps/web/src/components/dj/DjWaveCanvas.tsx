'use client';

import { useEffect, useRef } from 'react';
import type { Waveform } from '@/lib/dj';

const RED = '#ff2d2d';
const PINK = '#ff9a9a';
const WHITE = '#ffffff';
/** Hot cue colours, pad 1–8 (the same on the pads and on the waveforms). */
export const CUE_COLORS = ['#ff2d2d', '#ff9f1c', '#ffd166', '#06d6a0', '#118ab2', '#8e7dff', '#ff5fa2', '#ffffff'];

export interface Marks {
  /** beat grid: beats at first + n·60/bpm (song time) */
  beat?: { bpm: number; first: number } | null;
  loop?: { start: number; end: number } | null;
  hotCues?: (number | null)[];
}

/** A canvas sized to its box (sharp on high-DPI screens) that is redrawn on every render. */
function useCanvas(draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void) {
  const ref = useRef<HTMLCanvasElement>(null);
  const size = useRef({ w: 0, h: 0 });
  const drawRef = useRef(draw);
  drawRef.current = draw;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const r = el.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      size.current = { w: Math.max(1, Math.round(r.width)), h: Math.max(1, Math.round(r.height)) };
      el.width = Math.round(size.current.w * dpr);
      el.height = Math.round(size.current.h * dpr);
      const ctx = el.getContext('2d');
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawRef.current(ctx, size.current.w, size.current.h);
      }
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (ctx && size.current.w) drawRef.current(ctx, size.current.w, size.current.h);
  });
  return ref;
}

function column(ctx: CanvasRenderingContext2D, x: number, w: number, cy: number, wf: Waveform, i: number) {
  const band = (v: number, scale: number, color: string) => {
    const half = Math.max(0.5, v * scale * cy);
    ctx.fillStyle = color;
    ctx.fillRect(x, cy - half, w, half * 2);
  };
  band(wf.low[i] ?? 0, 0.95, RED);
  band(wf.mid[i] ?? 0, 0.7, PINK);
  band(wf.high[i] ?? 0, 0.42, WHITE);
}

/** The zoomed deck view: the song scrolls past a fixed playhead in the middle. */
export function ScrollingWave({ wave, position, windowS = 8, color = RED, marks }: { wave: Waveform | null; position: number; windowS?: number; color?: string; marks?: Marks }) {
  const ref = useCanvas((ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const cy = h / 2;
    const pps = w / windowS;
    const xOf = (t: number) => Math.round(w / 2 + (t - position) * pps);
    const loop = marks?.loop;
    if (loop) {
      ctx.fillStyle = 'rgba(255,209,102,0.16)';
      ctx.fillRect(xOf(loop.start), 0, Math.max(1, xOf(loop.end) - xOf(loop.start)), h);
    }
    const beat = marks?.beat;
    if (beat && beat.bpm > 0) {
      // the beat grid: a line on every beat, a bright one on every bar (4 beats)
      const p = 60 / beat.bpm;
      const n0 = Math.ceil((position - windowS / 2 - beat.first) / p);
      for (let n = n0; beat.first + n * p < position + windowS / 2; n++) {
        const bar = ((n % 4) + 4) % 4 === 0;
        ctx.fillStyle = bar ? 'rgba(255,255,255,0.32)' : 'rgba(255,255,255,0.1)';
        ctx.fillRect(xOf(beat.first + n * p), bar ? 0 : h * 0.15, bar ? 2 : 1, bar ? h : h * 0.7);
      }
    } else {
      // no tempo known: a tick every second, a bigger one every 4
      const first = Math.ceil(position - windowS / 2);
      for (let s = first; s < position + windowS / 2; s++) {
        ctx.fillStyle = s % 4 === 0 ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.08)';
        ctx.fillRect(xOf(s), s % 4 === 0 ? 0 : h * 0.2, 1, s % 4 === 0 ? h : h * 0.6);
      }
    }
    if (wave) {
      const bw = 2;
      for (let x = 0; x < w; x += bw + 1) {
        const t = position - windowS / 2 + (x / w) * windowS;
        if (t < 0) continue;
        const i = Math.floor(t * wave.perSec);
        if (i >= wave.low.length) break;
        ctx.globalAlpha = t < position ? 0.45 : 1;
        column(ctx, x, bw, cy, wave, i);
      }
      ctx.globalAlpha = 1;
    }
    marks?.hotCues?.forEach((c, i) => {
      if (c == null || Math.abs(c - position) > windowS / 2) return;
      const x = xOf(c);
      ctx.fillStyle = CUE_COLORS[i];
      ctx.fillRect(x - 1, 0, 2, h);
      ctx.fillRect(x, 0, 13, 13);
      ctx.fillStyle = '#000';
      ctx.font = 'bold 10px system-ui, sans-serif';
      ctx.fillText(String(i + 1), x + 3.5, 10.5);
    });
    if (loop) {
      ctx.fillStyle = '#ffd166';
      ctx.fillRect(xOf(loop.start) - 1, 0, 2, h);
      ctx.fillRect(xOf(loop.end) - 1, 0, 2, h);
    }
    ctx.fillStyle = WHITE;
    ctx.fillRect(Math.round(w / 2) - 1, 0, 2, h);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(w / 2 - 6, 0);
    ctx.lineTo(w / 2 + 6, 0);
    ctx.lineTo(w / 2, 7);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(w / 2 - 6, h);
    ctx.lineTo(w / 2 + 6, h);
    ctx.lineTo(w / 2, h - 7);
    ctx.fill();
  });
  return <canvas ref={ref} className="block h-full w-full" aria-hidden="true" />;
}

/** The whole song at a glance, with the playhead and the cue point; tap or drag to jump. */
export function OverviewWave({
  wave,
  position,
  duration,
  cue,
  onSeek,
  label,
  marks,
}: {
  wave: Waveform | null;
  position: number;
  duration: number;
  cue: number;
  onSeek: (t: number) => void;
  label: string;
  marks?: Marks;
}) {
  const ref = useCanvas((ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    if (!wave || !duration) return;
    const cy = h / 2;
    const cols = wave.low.length;
    const played = (position / duration) * w;
    for (let x = 0; x < w; x += 2) {
      const i = Math.floor((x / w) * cols);
      ctx.globalAlpha = x < played ? 1 : 0.35;
      column(ctx, x, 1, cy, wave, i);
    }
    ctx.globalAlpha = 1;
    const xOf = (t: number) => Math.round((t / duration) * w);
    if (marks?.loop) {
      ctx.fillStyle = 'rgba(255,209,102,0.35)';
      ctx.fillRect(xOf(marks.loop.start), 0, Math.max(2, xOf(marks.loop.end) - xOf(marks.loop.start)), h);
    }
    if (cue > 0) {
      ctx.fillStyle = '#ffd166';
      ctx.fillRect(xOf(cue), 0, 2, h);
    }
    marks?.hotCues?.forEach((c, i) => {
      if (c == null) return;
      ctx.fillStyle = CUE_COLORS[i];
      ctx.fillRect(xOf(c), 0, 2, h);
      ctx.fillRect(xOf(c), 0, 5, 5);
    });
    ctx.fillStyle = WHITE;
    ctx.fillRect(Math.min(w - 2, Math.round(played)), 0, 2, h);
  });
  return (
    <div className="relative h-full w-full">
      <canvas ref={ref} className="block h-full w-full" aria-hidden="true" />
      <input
        type="range"
        min={0}
        max={Math.max(1, Math.round(duration))}
        value={Math.round(position)}
        onChange={(e) => onSeek(Number(e.target.value))}
        aria-label={label}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        tabIndex={0}
      />
    </div>
  );
}
