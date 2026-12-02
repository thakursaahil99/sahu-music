'use client';

import Link from 'next/link';
import { useState } from 'react';
import { trackKey, type Track } from '@sahu/models';
import { getCategory } from '@sahu/shared';
import { useAsync } from '@/lib/hooks';
import { music } from '@/lib/music';
import { usePlayer } from '@/lib/player';
import { EcgLine } from './Heartbeat';
import { Icon } from './icons';

/** The three live-radio categories, as the bands of one radio set. */
const BANDS = [
  { slug: 'bollywood-radio', label: 'Bollywood', freq: '98.3' },
  { slug: 'retro-radio', label: 'Retro', freq: '93.5' },
  { slug: 'bhakti-radio', label: 'Bhakti', freq: '104.8' },
] as const;
const STATIONS = 5;
const keep = (rows: unknown[]) => rows.length > 0 && !music.isDemoMode();

/**
 * SAHU FM: live radio as a radio set (design 16). A screen with the station that is on air, a
 * dial of stations with a needle, band buttons and two knobs to tune. The heartbeat line only
 * runs while one of these stations is playing.
 */
export function RadioDeck({ initial }: { initial?: { at: number; data: Track[] } | null }) {
  const [band, setBand] = useState(0);
  const b = BANDS[band];
  const cat = getCategory(b.slug);
  const { data, loading, error, reload } = useAsync(() => (cat ? music.getCategoryTracks(cat.strategy, { limit: 12 }) : Promise.resolve([] as Track[])), [b.slug], {
    key: `home:${b.slug}`,
    keep,
    initial: band === 0 ? initial : null,
    refreshDelayMs: 2500,
  });
  const { current, isPlaying, isLoading, playQueue, toggle } = usePlayer();
  const stations = (data ?? []).slice(0, STATIONS);
  const playingIdx = stations.findIndex((t) => !!current && trackKey(t) === trackKey(current));
  const [picked, setPicked] = useState(0);
  const sel = playingIdx >= 0 ? playingIdx : Math.min(picked, Math.max(0, stations.length - 1));
  const tuned = stations[sel];
  const onAir = playingIdx >= 0 && isPlaying;
  const tuning = playingIdx >= 0 && isLoading;

  const tune = (i: number) => {
    const t = stations[i];
    if (!t) return;
    setPicked(i);
    if (current && trackKey(current) === trackKey(t)) toggle();
    else playQueue(stations, i);
  };
  const step = (d: number) => stations.length && tune((sel + d + stations.length) % stations.length);
  const needle = stations.length ? (sel + 0.5) / stations.length : 0.1;

  if (!loading && !error && stations.length === 0 && band === 0) return null; // no live radio reachable → no radio

  return (
    <section className="mb-9 md:mb-11" aria-label="SAHU FM live radio">
      <div className="mb-3.5 flex items-end justify-between gap-4">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2.5 text-[1.3rem] font-bold leading-tight text-white md:text-[1.7rem]">
            <Icon name="mic" size={22} className="text-pulse" /> SAHU FM
          </h2>
          <p className="mt-0.5 truncate text-[13px] text-white/50 md:text-sm">Live radio, 24 hours. Pick a band and tune in.</p>
        </div>
        <Link href={`/genre/${b.slug}`} className="inline-flex shrink-0 items-center gap-0.5 rounded-full px-2 py-1 text-[13px] font-bold text-white/55 transition hover:text-white">
          All stations <Icon name="chevronRight" size={15} />
        </Link>
      </div>

      <div className="radio-box">
        <div className="radio-speaker hidden md:block" aria-hidden="true" />

        <div className="flex min-w-0 flex-col gap-4">
          {/* the display */}
          <div className="radio-screen" aria-live="polite">
            <div className="flex items-center justify-between gap-3">
              <span className="truncate text-[11px] font-bold uppercase tracking-[0.22em] text-pulse tabular-nums">
                FM {b.freq} · {b.label}
              </span>
              <span className={`onair ${onAir ? 'on' : ''}`}>{tuning ? 'Tuning' : 'On air'}</span>
            </div>
            <p className="mt-1.5 truncate font-display text-2xl font-bold text-white md:text-3xl">
              {tuned ? tuned.title : loading ? 'Tuning…' : error ? 'No signal' : 'No station'}
            </p>
            <p className="truncate text-sm text-white/55">{onAir ? `Live now · ${tuned?.artist ?? ''}` : tuned ? `${tuned.artist} · press play to tune in` : ' '}</p>
            <div className="mt-3 h-[34px]">
              {onAir ? <EcgLine playing height={34} /> : <div className="radio-static" aria-hidden="true" />}
            </div>
          </div>

          {/* the dial: one mark per station, the needle on the one that is tuned */}
          <div className="radio-dial">
            <div className="radio-scale" aria-hidden="true">
              {['88', '92', '96', '100', '104', '108'].map((n) => (
                <span key={n}>{n}</span>
              ))}
            </div>
            <div className="flex gap-1 pt-2" role="radiogroup" aria-label="Stations">
              {loading && stations.length === 0
                ? Array.from({ length: STATIONS }, (_, i) => <span key={i} className="skeleton h-7 flex-1 rounded-md" aria-hidden="true" />)
                : stations.map((t, i) => (
                    <button key={trackKey(t)} type="button" role="radio" aria-checked={i === sel} onClick={() => tune(i)} className={`radio-st ${i === sel ? 'on' : ''}`} title={t.title}>
                      {t.title}
                    </button>
                  ))}
            </div>
            {stations.length > 0 && <i className="radio-needle" style={{ left: `calc(14px + (100% - 28px) * ${needle})` }} aria-hidden="true" />}
          </div>
          {error && (
            <p className="text-sm text-white/60">
              The stations did not answer.{' '}
              <button type="button" onClick={reload} className="font-semibold text-pulse hover:underline">
                Try again
              </button>
            </p>
          )}

          {/* bands and knobs */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Band">
              {BANDS.map((x, i) => (
                <button key={x.slug} type="button" aria-pressed={i === band} onClick={() => { setBand(i); setPicked(0); }} className={`radio-band ${i === band ? 'on' : ''}`}>
                  {x.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => step(-1)} disabled={!stations.length} className="radio-knob" aria-label="Previous station">
                <Icon name="prev" size={16} />
              </button>
              <button
                type="button"
                onClick={() => (playingIdx >= 0 ? toggle() : tune(sel))}
                disabled={!stations.length}
                className="btn-pulse !h-14 !w-14 !rounded-full !p-0"
                aria-label={onAir ? 'Pause radio' : 'Play radio'}
              >
                {tuning ? <span className="h-6 w-6 animate-spin rounded-full border-2 border-white/30 border-t-white" /> : <Icon name={onAir ? 'pause' : 'play'} size={24} />}
              </button>
              <button type="button" onClick={() => step(1)} disabled={!stations.length} className="radio-knob k2" aria-label="Next station">
                <Icon name="next" size={16} />
              </button>
            </div>
          </div>
        </div>

        <div className="radio-speaker hidden md:block" aria-hidden="true" />
      </div>
    </section>
  );
}
