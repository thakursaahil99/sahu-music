'use client';

import { useState } from 'react';

/** Credit line shown at the top of every page. */
export const BUILT_BY = 'Sahil Thakur';

/** The creator's photo (public/creator.jpg, made by "npm run creator-photo -- PHOTO"); initials if it cannot load. */
export function CreatorPhoto({ size = 24, className = '', alt = BUILT_BY }: { size?: number; className?: string; alt?: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <span
        className={`flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-white via-pulse-soft to-pulse font-extrabold text-ink ${className}`}
        style={{ width: size, height: size, fontSize: Math.max(7, size * 0.4) }}
        role="img"
        aria-label={alt}
      >
        ST
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src="/creator.jpg" alt={alt} width={size} height={size} onError={() => setFailed(true)} className={`shrink-0 rounded-full object-cover ${className}`} style={{ width: size, height: size }} />
  );
}

/** SAHU MUSIC mark: the creator's photo in a red ring. Same picture as /public/logo.svg and the app icons. */
export function LogoMark({ size = 36, className = '' }: { size?: number; className?: string }) {
  return (
    <span className={`inline-flex shrink-0 rounded-full bg-gradient-to-br from-white to-pulse p-[2px] shadow-[0_0_18px_-4px_rgba(255,45,45,0.8)] ${className}`} style={{ width: size, height: size }}>
      <CreatorPhoto size={size - 4} alt="SAHU MUSIC logo" className="ring-2 ring-ink" />
    </span>
  );
}

/** Wordmark. `compact` = phone header: one line for the name, one short line for the credit. */
export function Logo({ compact = false, byline = false }: { compact?: boolean; byline?: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <LogoMark size={compact ? 46 : 54} />
      <span className="min-w-0 leading-none">
        <span className="block whitespace-nowrap font-display text-[17px] font-extrabold tracking-[0.06em] text-white">
          SAHU <span className="text-pulse-gradient">MUSIC</span>
        </span>
        {byline ? (
          <span className="mt-1 block whitespace-nowrap text-[10px] font-semibold text-white/55">
            by <span className="text-pulse">{BUILT_BY}</span>
          </span>
        ) : (
          !compact && <span className="mt-1 block whitespace-nowrap text-[11px] font-medium text-muted">Har Gaana, Ek Jagah.</span>
        )}
      </span>
    </span>
  );
}

/** "Built by …" pill for the desktop top bar. */
export function BuiltByBadge({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex shrink-0 items-center gap-2 rounded-full bg-white/[0.05] py-1 pl-1 pr-3.5 text-xs font-semibold text-white/75 ring-1 ring-white/10 ${className}`}>
      <CreatorPhoto size={28} />
      <span>
        Built by <span className="font-bold text-pulse">{BUILT_BY}</span>
      </span>
    </span>
  );
}
