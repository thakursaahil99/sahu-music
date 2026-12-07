import { languageOf, type SongLanguage } from '@sahu/api';
import { trackKey, type Track } from '@sahu/models';

/** The pure part of "Made for you": taste in, mixes out (no storage, no React). See mixes.ts. */

const MAX_MIX = 60; // songs kept in one mix
const MAX_MIXES = 12;

export interface Played {
  track: Track;
  n: number;
  last: number;
}
export interface Taste {
  songs: Record<string, Played>;
  plays: number;
}

export type MixKind = 'top' | 'language' | 'artist' | 'era';

export interface Mix {
  id: string;
  title: string;
  subtitle: string;
  kind: MixKind;
  createdAt: string;
  updatedAt: string;
  tracks: Track[];
  /** How many songs in the mix the listener has played. */
  played: number;
}

export interface Saved {
  mixes: Mix[];
  hidden: string[];
}

export type Draft = Omit<Mix, 'createdAt' | 'updatedAt'>;

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const slug = (s: string) => norm(s).replace(/ /g, '-').slice(0, 40);
/** YouTube lists the uploader as the artist: a label or channel is not a singer, so it gets no singer mix. */
const LABEL = /\b(t[ -]?series|tips|saregama|zee music|sony music|yrf|think music|lahari|venus|aditya music|music company|records?|entertainment|films?|studios?|official|vevo|digital|series|dmf|music india|music label|bhakti|channel|tv)\b/i;
const unknownArtist = (a: string) => !a || /^(unknown|various|artist)/i.test(a.trim()) || LABEL.test(a);
const decadeLabel = (d: number) => (d < 2000 ? `${d % 100}s` : `${d}s`);

/** Songs on a list, once each (by id and by name). */
function unique(tracks: Track[]): Track[] {
  const keys = new Set<string>();
  const names = new Set<string>();
  const out: Track[] = [];
  for (const t of tracks) {
    const k = trackKey(t);
    const n = norm(t.title);
    if (keys.has(k) || names.has(n)) continue;
    keys.add(k);
    names.add(n);
    out.push(t);
  }
  return out;
}

/** The listener's songs and new ones, one familiar song then two new ones, like a radio mix. */
function weave(mine: Track[], fresh: Track[]): Track[] {
  const out: Track[] = [];
  let i = 0;
  let j = 0;
  while (i < mine.length || j < fresh.length) {
    if (i < mine.length) out.push(mine[i++]);
    for (let k = 0; k < 2 && j < fresh.length; k++) out.push(fresh[j++]);
  }
  return out;
}

export function draftMixes(taste: Taste, pool: Track[]): Draft[] {
  const played = Object.values(taste.songs).sort((a, b) => b.n - a.n || b.last - a.last);
  if (played.length < 3) return [];
  const playedKeys = new Set(played.map((p) => trackKey(p.track)));
  const fresh = (match: (t: Track) => boolean, room: number) =>
    unique(pool.filter((t) => !playedKeys.has(trackKey(t)) && match(t)))
      .sort((a, b) => (b.playCount ?? 0) - (a.playCount ?? 0))
      .slice(0, Math.max(0, room));
  const make = (id: string, title: string, subtitle: string, kind: MixKind, mine: Played[], match: (t: Track) => boolean): Draft => {
    const own = mine.slice(0, 14).map((p) => p.track);
    return { id, title, subtitle, kind, played: mine.length, tracks: weave(own, fresh(match, 40 - own.length)) };
  };
  const out: Draft[] = [];

  if (played.length >= 5) {
    out.push({
      id: 'top',
      title: 'Your Top Songs',
      subtitle: 'The songs you play most',
      kind: 'top',
      played: Math.min(played.length, 30),
      tracks: played.slice(0, 30).map((p) => p.track),
    });
  }

  // one mix per language you play
  const byLang = new Map<SongLanguage, Played[]>();
  for (const p of played) {
    const l = languageOf(p.track);
    byLang.set(l, [...(byLang.get(l) ?? []), p]);
  }
  [...byLang.entries()]
    .filter(([, list]) => list.length >= 3)
    .sort((a, b) => b[1].reduce((s, p) => s + p.n, 0) - a[1].reduce((s, p) => s + p.n, 0))
    .slice(0, 3)
    .forEach(([lang, list]) => out.push(make(`lang-${lang}`, `${cap(lang)} Mix`, `Because you play ${cap(lang)} songs`, 'language', list, (t) => languageOf(t) === lang)));

  // singers you keep coming back to
  const byArtist = new Map<string, { name: string; list: Played[] }>();
  for (const p of played) {
    if (unknownArtist(p.track.artist)) continue;
    const k = norm(p.track.artist);
    const e = byArtist.get(k) ?? { name: p.track.artist, list: [] };
    e.list.push(p);
    byArtist.set(k, e);
  }
  [...byArtist.entries()]
    .filter(([, e]) => e.list.length >= 2 || e.list.reduce((s, p) => s + p.n, 0) >= 3)
    .sort((a, b) => b[1].list.reduce((s, p) => s + p.n, 0) - a[1].list.reduce((s, p) => s + p.n, 0))
    .slice(0, 3)
    .forEach(([k, e]) => out.push(make(`artist-${slug(e.name)}`, `${e.name} Mix`, `More of what you play by ${e.name}`, 'artist', e.list, (t) => norm(t.artist) === k)));

  // eras (needs the song's year)
  const byEra = new Map<number, Played[]>();
  for (const p of played) {
    const y = p.track.year;
    if (!y || y < 1930) continue;
    const d = Math.floor(y / 10) * 10;
    byEra.set(d, [...(byEra.get(d) ?? []), p]);
  }
  [...byEra.entries()]
    .filter(([, list]) => list.length >= 3)
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 2)
    .forEach(([d, list]) => out.push(make(`era-${d}`, `${decadeLabel(d)} Mix`, `Songs from the ${decadeLabel(d)}`, 'era', list, (t) => !!t.year && Math.floor(t.year / 10) * 10 === d)));

  return out;
}

/** New drafts into the saved mixes: new songs go in front, older ones stay, so a mix only grows. */
export function mergeMixes(drafts: Draft[], saved: Saved): Mix[] {
  const now = new Date().toISOString();
  const hidden = new Set(saved.hidden);
  const built: Mix[] = drafts
    .filter((d) => !hidden.has(d.id))
    .map((d) => {
      const old = saved.mixes.find((m) => m.id === d.id);
      return { ...d, tracks: unique([...d.tracks, ...(old?.tracks ?? [])]).slice(0, MAX_MIX), createdAt: old?.createdAt ?? now, updatedAt: now };
    });
  // mixes made earlier stay even when the history behind them was cleared
  const kept = saved.mixes.filter((m) => !hidden.has(m.id) && !built.some((b) => b.id === m.id));
  return [...built, ...kept].slice(0, MAX_MIXES);
}

