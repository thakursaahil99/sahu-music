'use client';

import { useEffect, useMemo, useState } from 'react';
import { trackKey, type Track } from '@sahu/models';
import { formatDuration, sanitizeQuery } from '@sahu/shared';
import { Artwork } from '@/components/Artwork';
import { Icon } from '@/components/icons';
import { deckKindFor, djPlayable, type DeckKind } from '@/lib/dj';
import { useDebounced } from '@/lib/hooks';
import { music } from '@/lib/music';

export type Side = 'A' | 'B' | 'C' | 'D';

type Group = 'club' | 'mood' | 'decade';
interface PlaylistDef {
  id: string;
  title: string;
  sub: string;
  group: Group;
  colors: [string, string];
  /** rows of the site's own song list (catalogue.json): instant */
  rows?: string[];
  /** Audius genres: the most played songs of the month and of all time */
  genres?: string[];
  /** searches (Audius, Jamendo…; never YouTube, to keep its daily quota for the rest of the site) */
  queries?: string[];
}

const GROUPS: { id: Group; title: string }[] = [
  { id: 'club', title: 'Club & DJ' },
  { id: 'mood', title: 'Language & mood' },
  { id: 'decade', title: 'Decades' },
];

const PLAYLISTS: PlaylistDef[] = [
  { id: 'trance', title: 'Trance', sub: 'Long builds, euphoric drops', group: 'club', colors: ['#4c1dff', '#00c2ff'], genres: ['Trance'], queries: ['trance', 'psytrance'] },
  { id: 'beats', title: 'Beats', sub: 'Trap, bass and heavy beats', group: 'club', colors: ['#ff2d2d', '#3a0000'], genres: ['Trap'], queries: ['beats', 'dj beats', 'bass boosted'] },
  { id: 'edm', title: 'EDM', sub: 'Electronic dance music', group: 'club', colors: ['#00e0a4', '#003b5c'], genres: ['Electronic'], queries: ['edm'] },
  { id: 'remix', title: 'Bollywood Remix', sub: 'Hindi songs, DJ style', group: 'club', colors: ['#ff8a00', '#e0005a'], rows: ['party'], queries: ['bollywood remix', 'hindi remix', 'desi remix', 'dj remix hindi'] },
  { id: 'punjabi', title: 'Punjabi & Bhangra', sub: 'Dhol on every beat', group: 'club', colors: ['#ffd400', '#ff4d00'], queries: ['punjabi', 'bhangra', 'punjabi remix'] },
  { id: 'house', title: 'House', sub: 'Four on the floor', group: 'club', colors: ['#ff4fd8', '#5a00b5'], genres: ['House'], queries: ['house music'] },
  { id: 'deephouse', title: 'Deep House', sub: 'Warm, deep and smooth', group: 'club', colors: ['#1b6dff', '#0a1440'], genres: ['Deep House'] },
  { id: 'techno', title: 'Techno', sub: 'Dark and driving', group: 'club', colors: ['#7a7a7a', '#111111'], genres: ['Techno'] },
  { id: 'dubstep', title: 'Dubstep', sub: 'Wobbles and drops', group: 'club', colors: ['#9dff00', '#1d3300'], genres: ['Dubstep'] },
  { id: 'dnb', title: 'Drum & Bass', sub: 'Fast breaks, 170 BPM', group: 'club', colors: ['#ff6b00', '#2a1200'], genres: ['Drum & Bass'] },
  { id: 'hiphop', title: 'Hip-Hop & Rap', sub: 'Bars over beats', group: 'club', colors: ['#ffcc00', '#3d2b00'], genres: ['Hip-Hop/Rap'] },
  { id: 'lofi', title: 'Lo-Fi', sub: 'Chill beats to relax to', group: 'club', colors: ['#c49bff', '#2d1d4a'], genres: ['Lo-Fi'] },
  { id: 'chill', title: 'Chill', sub: 'Downtempo and ambient', group: 'club', colors: ['#5ee7ff', '#0b3540'], genres: ['Downtempo', 'Ambient'] },
  { id: 'pop', title: 'Pop', sub: 'Big hooks', group: 'club', colors: ['#ff5fa2', '#5c0030'], genres: ['Pop'] },
  { id: 'rnb', title: 'R&B, Soul & Funk', sub: 'Groove', group: 'club', colors: ['#d4a373', '#3b2412'], genres: ['R&B/Soul', 'Funk'] },
  { id: 'reggae', title: 'Reggae & Dancehall', sub: 'Island rhythm', group: 'club', colors: ['#2ecc40', '#ffdc00'], genres: ['Reggae', 'Dancehall'] },
  { id: 'latin', title: 'Latin', sub: 'Reggaeton, salsa and more', group: 'club', colors: ['#ff3b3b', '#ffb000'], genres: ['Latin'] },
  { id: 'rock', title: 'Rock', sub: 'Guitars up', group: 'club', colors: ['#b0b0b0', '#2b0f0f'], genres: ['Rock', 'Alternative'] },
  { id: 'metal', title: 'Metal', sub: 'Loud', group: 'club', colors: ['#444444', '#000000'], genres: ['Metal'] },
  { id: 'jazz', title: 'Jazz', sub: 'Swing and smoke', group: 'club', colors: ['#c9a227', '#1e1a0a'], genres: ['Jazz'] },

  { id: 'hits', title: 'Top Hits', sub: 'What everyone plays now', group: 'mood', colors: ['#ff2d2d', '#7a0000'], rows: ['hits', 'chart', 'bollywood-top'] },
  { id: 'hindi', title: 'Hindi', sub: 'Bollywood and more', group: 'mood', colors: ['#ff9933', '#138808'], rows: ['hindi', 'bollywood-top'], queries: ['bollywood', 'hindi song'] },
  { id: 'english', title: 'English', sub: 'International songs', group: 'mood', colors: ['#3c78ff', '#0b1a3d'], rows: ['english'], genres: ['Pop'] },
  { id: 'party', title: 'Party', sub: 'Dance floor fillers', group: 'mood', colors: ['#ff00a8', '#ffb800'], rows: ['party'], queries: ['party', 'party remix'] },
  { id: 'haryanvi', title: 'Haryanvi', sub: 'Desi beats from Haryana', group: 'mood', colors: ['#00b050', '#004020'], rows: ['haryanvi'], queries: ['haryanvi'] },
  { id: 'pahadi', title: 'Pahadi', sub: 'Songs of the hills', group: 'mood', colors: ['#2fb5a3', '#123c52'], rows: ['pahadi'], queries: ['pahadi'] },
  { id: 'romantic', title: 'Romantic', sub: 'Love songs', group: 'mood', colors: ['#ff4d6d', '#590d22'], rows: ['romantic'], queries: ['romantic hindi'] },
  { id: 'sad', title: 'Sad', sub: 'Heartbreak', group: 'mood', colors: ['#5a6ea0', '#151a2e'], rows: ['sad'], queries: ['sad hindi'] },
  { id: 'oldhindi', title: 'Old Hindi', sub: 'Golden classics', group: 'mood', colors: ['#c8a96a', '#3a2c10'], rows: ['old-hindi'] },
  { id: '90s', title: '90s Bollywood', sub: 'The 90s, all of it', group: 'mood', colors: ['#ff7eb3', '#3f1d6b'], rows: ['90s-classics'] },
  { id: 'bhakti', title: 'Bhakti', sub: 'Bhajans and devotional', group: 'mood', colors: ['#ff9933', '#7a2e00'], rows: ['bhajan'], genres: ['Devotional'] },
  { id: 'ghazal', title: 'Ghazal & Qawwali', sub: 'Poetry in song', group: 'mood', colors: ['#7d5ba6', '#1f1430'], rows: ['ghazal-qawwali'], queries: ['qawwali', 'ghazal'] },

  ...(
    [
      ['1930s-1940s', '1930s–40s'],
      ['1950s', '1950s'],
      ['1960s', '1960s'],
      ['1970s', '1970s'],
      ['1980s', '1980s'],
      ['2000s', '2000s'],
      ['2010s', '2010s'],
      ['2020s', '2020s'],
    ] as const
  ).map(
    ([row, title], i): PlaylistDef => ({
      id: row,
      title,
      sub: 'Hindi film songs',
      group: 'decade',
      colors: [`hsl(${20 + i * 38} 80% 52%)`, `hsl(${20 + i * 38} 70% 14%)`],
      rows: [row],
    }),
  ),
];

/* ---------- loading songs (each list once per visit) ---------- */

interface Catalogue {
  hits?: Track[];
  chart?: Track[];
  rows?: Record<string, Track[]>;
}
let catalogueJob: Promise<Catalogue | null> | null = null;
const catalogue = () =>
  (catalogueJob ??= fetch('/catalogue.json')
    .then((r) => (r.ok ? (r.json() as Promise<Catalogue>) : null))
    .catch(() => {
      catalogueJob = null;
      return null;
    }));

const usable = (t: Track) => djPlayable(t) && music.isTrackPlayable(t);

function dedupe(lists: Track[][]): Track[] {
  const seen = new Set<string>();
  const out: Track[] = [];
  for (const t of lists.flat()) {
    const k = trackKey(t);
    if (usable(t) && !seen.has(k)) {
      seen.add(k);
      out.push(t);
    }
  }
  return out;
}

/** Lists taken in turns (first of each, then second of each…), so every source shows up near the top. */
function interleave(lists: Track[][]): Track[] {
  const out: Track[] = [];
  const max = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < max; i++) for (const l of lists) if (l[i]) out.push(l[i]);
  return out;
}

function rowsOf(c: Catalogue | null, p: PlaylistDef): Track[] {
  if (!c || !p.rows) return [];
  return dedupe(p.rows.map((r) => (r === 'hits' ? (c.hits ?? []) : r === 'chart' ? (c.chart ?? []) : (c.rows?.[r] ?? []))));
}

const remote = new Map<string, Promise<Track[]>>();
function remoteOf(p: PlaylistDef): Promise<Track[]> {
  let job = remote.get(p.id);
  if (!job) {
    const jobs: Promise<Track[]>[] = [];
    for (const genre of p.genres ?? [])
      for (const time of ['month', 'allTime'] as const) jobs.push(music.getTrending({ genre, time, limit: 50 }).catch(() => []));
    for (const q of p.queries ?? []) jobs.push(music.searchTracks(q, { limit: 40 }, { exclude: ['radio', 'archive'] }).catch(() => []));
    job = Promise.all(jobs).then((lists) => dedupe([interleave(lists)]));
    remote.set(p.id, job);
    job.then((l) => l.length || remote.delete(p.id)); // nothing came back: try again next time
  }
  return job;
}

/* ---------- the component ---------- */

function SourceTag({ track }: { track: Track }) {
  const kind = deckKindFor(track);
  const [label, cls] = kind === 'youtube' ? ['YouTube', 'bg-pulse/20 text-pulse'] : kind === 'audio' ? ['Mixer', 'bg-white/15 text-white/80'] : ['Audio', 'bg-white/[0.07] text-white/55'];
  return <span className={`mr-1.5 rounded px-1.5 py-px text-[9px] font-extrabold uppercase tracking-wider ${cls}`}>{label}</span>;
}

export function DjLibrary({
  sides,
  onLoad,
  onQueue,
  loaded,
}: {
  sides: Side[];
  onLoad: (side: Side, t: Track) => void;
  /** add songs to the auto mix queue; `start` = replace the queue and start mixing */
  onQueue: (tracks: Track[], start: boolean) => void;
  loaded: (Track | null)[];
}) {
  const [cat, setCat] = useState<Catalogue | null>(null);
  const [open, setOpen] = useState<PlaylistDef | null>(null);
  const [extra, setExtra] = useState<Track[]>([]);
  const [extraBusy, setExtraBusy] = useState(false);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [text, setText] = useState('');
  const q = sanitizeQuery(useDebounced(text, 300));
  const [found, setFound] = useState<Track[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [only, setOnly] = useState<DeckKind | 'all'>('all');

  useEffect(() => {
    void catalogue().then(setCat);
  }, []);

  useEffect(() => {
    if (!open || (!open.genres && !open.queries)) return;
    let alive = true;
    setExtra([]);
    setExtraBusy(true);
    remoteOf(open)
      .then((l) => alive && setExtra(l))
      .finally(() => alive && setExtraBusy(false));
    return () => {
      alive = false;
    };
  }, [open]);

  useEffect(() => {
    if (q.length < 2) {
      setFound(null);
      return;
    }
    let alive = true;
    setBusy(true);
    music
      .searchTracks(q, { limit: 40 }, { exclude: ['radio'] })
      .then((list) => alive && setFound(list.filter(usable)))
      .catch(() => alive && setFound([]))
      .finally(() => alive && setBusy(false));
    return () => {
      alive = false;
    };
  }, [q]);

  const songs = useMemo(() => {
    if (found) return found;
    if (!open) return [];
    return dedupe([interleave([rowsOf(cat, open), extra])]);
  }, [found, open, cat, extra]);
  useEffect(() => {
    if (open && !found && songs.length) setCounts((c) => (c[open.id] === songs.length ? c : { ...c, [open.id]: songs.length }));
  }, [open, found, songs.length]);

  const kindCount = useMemo(() => {
    const c: Record<DeckKind | 'all', number> = { all: 0, audio: 0, youtube: 0, plain: 0 };
    for (const t of songs) (c.all++, c[deckKindFor(t)]++);
    return c;
  }, [songs]);
  const list = songs.filter((t) => only === 'all' || deckKindFor(t) === only);
  const onDeck = useMemo(() => new Set(loaded.filter(Boolean).map((t) => trackKey(t!))), [loaded]);
  const showList = !!found || !!open;
  const shuffle = (l: Track[]) => {
    const a = [...l];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };

  return (
    <section className="rounded-3xl bg-white/[0.03] p-3 ring-1 ring-white/10 sm:p-4 xl:mt-6" aria-label="Songs for the decks">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          {open && !found && (
            <button type="button" onClick={() => setOpen(null)} className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20" aria-label="Back to playlists">
              ‹
            </button>
          )}
          <h2 className="truncate font-display text-xl font-bold text-white">{found ? `Search: ${q}` : open ? open.title : 'Playlists'}</h2>
        </div>
        <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search any song to mix…" aria-label="Search songs to mix" maxLength={80} className="input max-w-sm" />
      </div>

      {!showList && (
        <>
          <p className="mt-1 text-xs text-white/40">Open a playlist and put its songs on a deck, or press AUTO MIX to let the decks mix the whole playlist one song into the next.</p>
          {GROUPS.map((g) => (
            <div key={g.id} className="mt-4">
              <h3 className="mb-2 text-[11px] font-bold uppercase tracking-[0.25em] text-white/50">{g.title}</h3>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
                {PLAYLISTS.filter((p) => p.group === g.id).map((p) => {
                  const fromRows = rowsOf(cat, p).length;
                  const n = counts[p.id] ?? fromRows;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setOnly('all');
                        setOpen(p);
                      }}
                      className="group relative flex h-24 flex-col justify-end overflow-hidden rounded-2xl p-3 text-left ring-1 ring-white/10 transition hover:-translate-y-0.5 hover:ring-white/40"
                      style={{ background: `linear-gradient(135deg, ${p.colors[0]}, ${p.colors[1]})` }}
                      aria-label={`Open playlist ${p.title}`}
                    >
                      <span className="pointer-events-none absolute -right-3 -top-4 font-display text-6xl font-black text-white/10">{p.title.slice(0, 2)}</span>
                      <span className="relative font-display text-base font-extrabold leading-tight text-white drop-shadow">{p.title}</span>
                      <span className="relative truncate text-[10px] font-semibold text-white/75">{n ? `${n} songs · ${p.sub}` : p.sub}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </>
      )}

      {showList && (
        <>
          {open && !found && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" disabled={!songs.length} onClick={() => onQueue(songs, true)} className="btn-pulse !px-4 !py-2 text-sm disabled:opacity-40">
                <Icon name="shuffle" size={15} /> Auto mix this playlist
              </button>
              <button type="button" disabled={!songs.length} onClick={() => onQueue(shuffle(songs), true)} className="chip disabled:opacity-40">
                Shuffle &amp; auto mix
              </button>
              <button type="button" disabled={!songs.length} onClick={() => onQueue(songs, false)} className="chip disabled:opacity-40">
                + Add all to queue
              </button>
              <span className="text-xs text-white/45">{open.sub}</span>
            </div>
          )}
          <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Show songs from">
            {(
              [
                ['all', 'All'],
                ['audio', 'Full mixer'],
                ['youtube', 'YouTube'],
                ['plain', 'Other'],
              ] as [DeckKind | 'all', string][]
            )
              .filter(([k]) => k === 'all' || kindCount[k] > 0)
              .map(([k, label]) => (
                <button key={k} type="button" onClick={() => setOnly(k)} className={`chip ${only === k ? '!bg-pulse !text-white' : ''}`} aria-pressed={only === k}>
                  {label} <span className="ml-1 opacity-60">{kindCount[k]}</span>
                </button>
              ))}
          </div>
          <ul className="mt-3 divide-y divide-white/[0.06]">
            {(busy || (extraBusy && !list.length)) && <li className="py-6 text-center text-sm text-white/50">{busy ? 'Searching…' : 'Loading songs…'}</li>}
            {!busy && !extraBusy && list.length === 0 && <li className="py-6 text-center text-sm text-white/50">No songs found that can be mixed.</li>}
            {!busy &&
              list.slice(0, 200).map((t) => (
                <li key={trackKey(t)} className="flex items-center gap-2.5 py-2">
                  <Artwork src={t.artwork} mirrors={t.artworkMirrors} alt="" size="sm" rounded="rounded-lg" className="h-11 w-11 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className={`truncate text-sm font-semibold ${onDeck.has(trackKey(t)) ? 'text-pulse' : 'text-white'}`}>{t.title}</p>
                    <p className="truncate text-xs text-white/50">
                      <SourceTag track={t} />
                      {t.artist}
                      {t.duration ? ` · ${formatDuration(t.duration)}` : ''}
                    </p>
                  </div>
                  {sides.map((side) => (
                    <button key={side} type="button" onClick={() => onLoad(side, t)} className="h-9 w-10 shrink-0 rounded-xl bg-white/[0.07] text-xs font-extrabold text-white ring-1 ring-white/15 transition hover:bg-pulse hover:ring-pulse active:scale-95" aria-label={`Load ${t.title} on deck ${side}`}>
                      {side}
                    </button>
                  ))}
                  <button type="button" onClick={() => onQueue([t], false)} className="h-9 w-9 shrink-0 rounded-xl bg-white/[0.07] text-base font-bold text-white/80 ring-1 ring-white/15 transition hover:bg-white/20 active:scale-95" aria-label={`Add ${t.title} to the auto mix queue`} title="Add to the auto mix queue">
                    +
                  </button>
                </li>
              ))}
            {extraBusy && list.length > 0 && <li className="py-3 text-center text-xs text-white/40">Loading more songs…</li>}
          </ul>
        </>
      )}
    </section>
  );
}
