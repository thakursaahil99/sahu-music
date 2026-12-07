'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useLibrary } from '@/lib/library';
import { hideMix, useMixes, type Mix } from '@/lib/mixes';
import { usePlayer } from '@/lib/player';
import { Artwork } from './Artwork';
import { Icon } from './icons';
import { TrackList } from './tracks';
import { EmptyState, ListSkeleton, Row, Section } from './ui';

const KIND_LABEL: Record<Mix['kind'], string> = { top: 'Top', language: 'Language', artist: 'Singer', era: 'Era' };

/** A mix's cover: the first four covers as a mosaic, with the mix's name on top. */
export function MixCover({ mix, big = false, className = '' }: { mix: Mix; big?: boolean; className?: string }) {
  const covers = [...new Set(mix.tracks.map((t) => t.artwork).filter((a): a is string => !!a))].slice(0, 4);
  return (
    <div className={`art-zoom relative aspect-square overflow-hidden rounded-2xl bg-coal-light ring-1 ring-white/[0.08] ${className}`} role="img" aria-label={mix.title}>
      <div className="grid h-full w-full grid-cols-2 grid-rows-2">
        {[0, 1, 2, 3].map((i) =>
          covers[i] ? <Artwork key={covers[i]} src={covers[i]} alt="" size="sm" rounded="rounded-none" /> : <div key={i} className="bg-gradient-to-br from-coal-light to-ink" />,
        )}
      </div>
      <span className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/90 via-black/25 to-black/10" aria-hidden="true" />
      <span className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-start gap-1 p-3">
        <span className="rounded bg-pulse px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-[0.18em] text-white">{KIND_LABEL[mix.kind]} mix</span>
        <span className={`line-clamp-2 break-words font-display font-extrabold leading-tight text-white ${big ? 'text-2xl' : 'text-[15px]'}`}>{mix.title}</span>
      </span>
    </div>
  );
}

export function MixCard({ mix, grid = false }: { mix: Mix; grid?: boolean }) {
  const { playQueue } = usePlayer();
  return (
    <div className={`card-lift group relative snap-start ${grid ? 'w-full' : 'w-[9.25rem] shrink-0 xs:w-40 md:w-44 lg:w-48'}`}>
      <div className="relative">
        <Link href={`/mix?id=${encodeURIComponent(mix.id)}`} aria-label={`Open ${mix.title}`} className="block">
          <MixCover mix={mix} />
        </Link>
        <button
          type="button"
          onClick={() => playQueue(mix.tracks, 0)}
          aria-label={`Play ${mix.title}`}
          className="absolute bottom-[3.4rem] right-2 flex h-10 w-10 items-center justify-center rounded-full bg-pulse text-white shadow-glow transition duration-300 hover:scale-105 [@media(hover:hover)]:translate-y-1.5 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:translate-y-0 [@media(hover:hover)]:group-hover:opacity-100 group-focus-within:opacity-100"
        >
          <Icon name="play" size={18} />
        </button>
      </div>
      <Link href={`/mix?id=${encodeURIComponent(mix.id)}`} className="mt-2.5 block">
        <p className="truncate text-xs text-white/55">{mix.subtitle}</p>
        <p className="truncate text-xs text-white/40">{mix.tracks.length} songs</p>
      </Link>
    </div>
  );
}

/** Home: the "Made for you" row. Before anything has been played it says how mixes start. */
export function MixesSection() {
  const { history } = useLibrary();
  const { mixes, ready } = useMixes(history);
  if (!ready) return null;
  return (
    <Section title="Made for you" subtitle="Mixes that build themselves from the songs you play" href={mixes.length > 0 ? '/mixes' : undefined}>
      {mixes.length === 0 ? (
        <EmptyState title="Your mixes start here" text="Play a few songs. SAHU MUSIC makes Hindi, Haryanvi, Pahadi and singer mixes from what you listen to, and they keep growing." />
      ) : (
        <Row>
          {mixes.map((m) => (
            <MixCard key={m.id} mix={m} />
          ))}
        </Row>
      )}
    </Section>
  );
}

/** Library > Playlists: the same mixes as a grid, above the listener's own playlists. */
export function MixesGrid() {
  const { history } = useLibrary();
  const { mixes } = useMixes(history);
  if (mixes.length === 0) return null;
  return (
    <section className="mb-8" aria-label="Made for you">
      <h2 className="mb-3 text-lg font-bold text-white">Made for you</h2>
      <div className="stagger grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {mixes.map((m) => (
          <MixCard key={m.id} mix={m} grid />
        ))}
      </div>
    </section>
  );
}

/** The "Made for you" page: every mix, big, with how they are made. */
export function MixesPage() {
  const { history } = useLibrary();
  const { mixes, ready } = useMixes(history);
  if (!ready) return <ListSkeleton />;
  return (
    <>
      <header className="mb-8">
        <p className="text-xs font-bold uppercase tracking-[0.3em] text-pulse">Made for you</p>
        <h1 className="mt-1 text-3xl font-extrabold text-white md:text-5xl">Your mixes</h1>
        <p className="mt-2 max-w-xl text-sm text-muted">
          Like a YouTube Mix: they build themselves from the songs you play, by language, singer and era, and keep growing as you listen. They live on this device.
        </p>
      </header>
      {mixes.length === 0 ? (
        <EmptyState title="Your mixes start here" text="Play a few songs. SAHU MUSIC makes Hindi, Haryanvi, Pahadi and singer mixes from what you listen to.">
          <Link href="/" className="btn-pulse">Find songs</Link>
        </EmptyState>
      ) : (
        <div className="stagger grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {mixes.map((m) => (
            <MixCard key={m.id} mix={m} grid />
          ))}
        </div>
      )}
    </>
  );
}

/** One mix: its songs, with Play, Shuffle and Remove. */
export function MixView() {
  const router = useRouter();
  const id = useSearchParams().get('id') ?? '';
  const { history } = useLibrary();
  const { mixes, ready } = useMixes(history);
  const { playQueue } = usePlayer();
  const [confirm, setConfirm] = useState(false);
  const mix = mixes.find((m) => m.id === id);

  if (!ready) return <ListSkeleton />;
  if (!mix) {
    return (
      <EmptyState title="Mix not found" text="It may have been removed. Mixes are made on this device from the songs you play.">
        <Link href="/" className="btn-pulse">Go home</Link>
      </EmptyState>
    );
  }
  const updated = new Date(mix.updatedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

  return (
    <>
      <header className="mb-8 flex flex-col items-center gap-6 text-center md:flex-row md:items-end md:text-left">
        <MixCover mix={mix} big className="h-44 w-44 shrink-0 shadow-glow md:h-52 md:w-52" />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold uppercase tracking-[0.3em] text-pulse">Made for you</p>
          <h1 className="mt-1 break-words text-3xl font-extrabold text-white md:text-5xl">{mix.title}</h1>
          <p className="mt-2 text-sm text-muted">
            {mix.subtitle} · {mix.tracks.length} songs · updated {updated}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-3 md:justify-start">
            <button type="button" className="btn-pulse" disabled={mix.tracks.length === 0} onClick={() => playQueue(mix.tracks, 0)}>
              <Icon name="play" size={18} /> Play
            </button>
            <button type="button" className="btn-outline" disabled={mix.tracks.length < 2} onClick={() => playQueue(mix.tracks, Math.floor(Math.random() * mix.tracks.length))}>
              <Icon name="shuffle" size={18} /> Shuffle
            </button>
            {confirm ? (
              <>
                <button type="button" className="btn-outline !border-red-500 !text-red-400" onClick={() => { hideMix(mix.id); router.push('/'); }}>
                  Remove for good
                </button>
                <button type="button" className="btn-outline" onClick={() => setConfirm(false)}>Keep</button>
              </>
            ) : (
              <button type="button" className="btn-outline" onClick={() => setConfirm(true)}>
                <Icon name="trash" size={16} /> Remove
              </button>
            )}
          </div>
        </div>
      </header>
      <TrackList tracks={mix.tracks} />
    </>
  );
}
