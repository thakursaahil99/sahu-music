'use client';

import { Icon } from './icons';

/**
 * The look of "a song is playing": a heartbeat.
 *  - EcgLine: a heart-monitor line. While a song plays a pulse of light runs along it; paused, it goes flat.
 *  - PulseHeart: a small heart that beats (lub-dub) while playing.
 * Both use the colour of the song that is playing (see useSongColor), and stay still for people who
 * ask for reduced motion (globals.css).
 */
export function EcgLine({ playing, height = 32, className = '' }: { playing: boolean; height?: number; className?: string }) {
  return (
    <div
      className={`ecg ${playing ? 'on' : 'flat'} ${className}`}
      style={{ ['--ecg-h' as string]: `${height}px` }}
      role="img"
      aria-label={playing ? 'Heartbeat: playing' : 'Heartbeat: paused'}
    >
      <i />
    </div>
  );
}

export function PulseHeart({ size = 16, playing = true, className = '' }: { size?: number; playing?: boolean; className?: string }) {
  return <Icon name="heartFill" size={size} className={`text-dyn ${playing ? 'animate-beat' : ''} ${className}`} aria-label={playing ? 'Now playing' : 'Paused'} role="img" />;
}

/** Cover art that beats while it plays, with rings spreading out like a pulse. */
export function BeatFrame({ playing, children, className = '' }: { playing: boolean; children: React.ReactNode; className?: string }) {
  return (
    <div className={`relative ${className}`}>
      {playing && (
        <span className="pointer-events-none absolute inset-0 rounded-[28px]" aria-hidden="true">
          <span className="beat-ring" />
          <span className="beat-ring" />
        </span>
      )}
      <div className={playing ? 'animate-beat' : 'scale-[0.96] transition-transform duration-500'}>{children}</div>
    </div>
  );
}
