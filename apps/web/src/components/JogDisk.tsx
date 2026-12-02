'use client';

import { useEffect, useRef, useState } from 'react';
import { formatDuration } from '@sahu/shared';
import { usePlayer, useProgress } from '@/lib/player';
import { Artwork } from './Artwork';

/**
 * A small DJ record under the timer: it spins while the song plays; turn it with a finger or the
 * mouse to scratch forward or back through the song (one full turn = 8 seconds). The arrow keys
 * move 5 seconds. "−10 s" / "+10 s" buttons sit beside it in the full player.
 */
const SECONDS_PER_TURN = 8;
/** A record turns at 33⅓ rpm: 200 degrees per second of music. */
const DEG_PER_SECOND = 200;

export function JogDisk({ size = 'lg' }: { size?: 'lg' | 'sm' }) {
  const { current, isPlaying, seek } = usePlayer();
  const { position, duration } = useProgress();
  // the player briefly reports no length while it seeks; keep the last one so the record never
  // disappears under the finger in the middle of a turn
  const lastTotal = useRef(0);
  const reported = duration || current?.duration || 0;
  if (reported > 0) lastTotal.current = reported;
  const total = reported || lastTotal.current;
  const disk = useRef<HTMLDivElement>(null);
  const drag = useRef<{ angle: number; pos: number; lastSeek: number } | null>(null);
  const [scrub, setScrub] = useState<number | null>(null);
  const [, frame] = useState(0);

  // between the player's time updates the record keeps turning by the clock
  const anchor = useRef({ pos: position, at: 0 });
  useEffect(() => {
    anchor.current = { pos: position, at: performance.now() };
  }, [position, current]);
  useEffect(() => {
    if (!isPlaying || scrub !== null || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let raf = 0;
    const tick = () => {
      frame((n) => (n + 1) % 1_000_000);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, scrub]);

  if (!current || current.live || (!total && scrub === null)) return null;

  const shown = scrub ?? (isPlaying ? anchor.current.pos + (performance.now() - anchor.current.at) / 1000 : position);
  const angle = ((shown * DEG_PER_SECOND) % 360 + 360) % 360;
  const clamp = (t: number) => Math.max(0, Math.min(total - 1, t));
  const angleAt = (x: number, y: number) => {
    const r = disk.current!.getBoundingClientRect();
    return (Math.atan2(y - (r.top + r.height / 2), x - (r.left + r.width / 2)) * 180) / Math.PI;
  };
  const jump = (d: number) => seek(clamp(position + d));
  const big = size === 'lg';
  const px = big ? 92 : 38;

  const record = (
    <div
      ref={disk}
      role="slider"
      tabIndex={0}
      aria-label="Scratch disk: turn to move through the song"
      aria-valuemin={0}
      aria-valuemax={Math.round(total)}
      aria-valuenow={Math.round(shown)}
      aria-valuetext={`${formatDuration(shown)} of ${formatDuration(total)}`}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') (e.preventDefault(), jump(5));
        if (e.key === 'ArrowLeft') (e.preventDefault(), jump(-5));
      }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { angle: angleAt(e.clientX, e.clientY), pos: position, lastSeek: 0 };
        setScrub(position);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        // d.angle is the finger's last angle (-180..180); the turn is the short way round from it
        const now = angleAt(e.clientX, e.clientY);
        let delta = now - d.angle;
        if (delta > 180) delta -= 360;
        if (delta < -180) delta += 360;
        d.angle = now;
        d.pos = clamp(d.pos + (delta / 360) * SECONDS_PER_TURN);
        setScrub(d.pos);
        // you hear where you are while turning (at most ~6 jumps a second)
        const t = performance.now();
        if (t - d.lastSeek > 160) {
          d.lastSeek = t;
          seek(d.pos);
        }
      }}
      onPointerUp={() => {
        if (drag.current) seek(drag.current.pos);
        drag.current = null;
        setScrub(null);
      }}
      onPointerCancel={() => {
        drag.current = null;
        setScrub(null);
      }}
      className="relative shrink-0 cursor-grab touch-none select-none rounded-full shadow-[0_10px_30px_-12px_rgba(0,0,0,0.9)] outline-none ring-1 ring-white/15 focus-visible:ring-2 focus-visible:ring-pulse active:cursor-grabbing"
      style={{ width: px, height: px, background: 'repeating-radial-gradient(circle at 50% 50%, #0b0b0b 0 1.5px, #1a1a1a 1.5px 3px)' }}
    >
      <div className="absolute inset-0 rounded-full" style={{ transform: `rotate(${angle}deg)` }}>
        <span className="absolute left-1/2 top-[5%] h-[14%] w-[2px] -translate-x-1/2 rounded-full bg-pulse" />
        <div className="absolute inset-[28%] overflow-hidden rounded-full ring-1 ring-black">
          <Artwork src={current.artwork} mirrors={current.artworkMirrors} alt="" size="sm" rounded="rounded-full" className="h-full w-full" />
        </div>
        <span className="absolute left-1/2 top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/80" />
      </div>
      {scrub !== null && (
        <span className="pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 rounded-md bg-pulse px-1.5 py-0.5 font-mono text-[11px] font-bold text-white shadow">
          {formatDuration(scrub)}
        </span>
      )}
    </div>
  );

  if (!big) return record;
  return (
    <div className="flex items-center justify-center gap-5">
      <button type="button" onClick={() => jump(-10)} className="flex h-10 w-14 items-center justify-center rounded-full bg-white/[0.07] text-xs font-bold text-white ring-1 ring-white/15 transition hover:bg-white/15 active:scale-95" aria-label="Back 10 seconds">
        « 10s
      </button>
      {record}
      <button type="button" onClick={() => jump(10)} className="flex h-10 w-14 items-center justify-center rounded-full bg-white/[0.07] text-xs font-bold text-white ring-1 ring-white/15 transition hover:bg-white/15 active:scale-95" aria-label="Forward 10 seconds">
        10s »
      </button>
    </div>
  );
}
