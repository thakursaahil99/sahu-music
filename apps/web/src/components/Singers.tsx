'use client';

import Link from 'next/link';
import { useState } from 'react';
import { SINGERS, type Category, type Language } from '@sahu/shared';
import { Artwork } from './Artwork';
import { Row, Section, useCategoryArt, useCategoryArtMap } from './ui';
import { youtubeEnabled } from '@/lib/music';

const TABS: { lang: Language; name: string }[] = [
  { lang: 'hindi', name: 'Hindi' },
  { lang: 'haryanvi', name: 'Haryanvi' },
  { lang: 'pahadi', name: 'Pahadi' },
  { lang: 'english', name: 'English' },
];

/** A singer: round photo (a cover of one of their songs), name, and their page with their songs. */
export function SingerCard({ singer }: { singer: Category }) {
  const art = useCategoryArt(singer);
  return (
    <Link href={`/genre/${singer.slug}`} className="card-lift group w-28 shrink-0 snap-start text-center xs:w-32 md:w-36">
      <Artwork src={art} alt={singer.name} rounded="rounded-full" className="art-zoom shadow-lift ring-2 ring-white/[0.08] transition group-hover:ring-pulse/70" />
      <p className="mt-2.5 truncate text-sm font-semibold text-white">{singer.name}</p>
      <p className="truncate text-xs text-white/50">{singer.local}</p>
    </Link>
  );
}

/**
 * The singers whose songs the site has: their songs come from YouTube when the site is built, and
 * a singer whose songs could not be fetched (YouTube's daily limit) waits for the next build
 * instead of opening an empty page.
 */
export function useSingers(): Category[] {
  const art = useCategoryArtMap();
  return youtubeEnabled ? SINGERS.filter((s) => !!art[s.slug]) : [];
}

/** Singers by language: Hindi · Haryanvi · Pahadi · English. */
export function SingersSection() {
  const singers = useSingers();
  const tabs = TABS.filter((t) => singers.some((s) => s.language === t.lang));
  const [picked, setLang] = useState<Language>('hindi');
  if (tabs.length === 0) return null;
  const lang = tabs.some((t) => t.lang === picked) ? picked : tabs[0].lang;
  const list = singers.filter((s) => s.language === lang);
  return (
    <Section title="Singers" subtitle="Tap a singer for their songs">
      <div className="no-scrollbar -mx-4 mb-3 flex gap-2 overflow-x-auto px-4 md:-mx-6 md:px-6 lg:-mx-8 lg:px-8" role="tablist" aria-label="Singers by language">
        {tabs.map((t) => (
          <button key={t.lang} type="button" role="tab" aria-selected={lang === t.lang} onClick={() => setLang(t.lang)} className={`chip ${lang === t.lang ? 'chip-active' : ''}`}>
            {t.name}
          </button>
        ))}
      </div>
      <Row>
        {list.map((s) => (
          <SingerCard key={s.slug} singer={s} />
        ))}
      </Row>
    </Section>
  );
}

/** Singers whose name matches a search ("arijit", "masoom", "taylor"). */
export function matchingSingers(query: string, singers: Category[]): Category[] {
  const q = query.trim().toLowerCase();
  if (q.length < 3) return [];
  return singers.filter((s) => s.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || s.name.toLowerCase().includes(q) || q.includes(s.name.toLowerCase()));
}
