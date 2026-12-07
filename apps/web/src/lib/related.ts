import { useEffect, useState } from 'react';
import { similarTracks } from '@sahu/api';
import type { Track } from '@sahu/models';
import { music } from './music';

/**
 * "More like this" for the song playing: songs in the same language (and by the same singer
 * first) from the rows built with the site (/catalogue.json, original songs from YouTube) plus
 * more songs by the same singer from the free sources. No YouTube quota is spent here.
 */

let catalogue: Promise<Track[]> | null = null;

/** Every song the site was built with (loaded once per visit). */
export function builtSongs(): Promise<Track[]> {
  catalogue ??= fetch('/catalogue.json', { cache: 'force-cache' })
    .then((r) => (r.ok ? r.json() : null))
    .then((c: { hits?: Track[]; chart?: Track[]; rows?: Record<string, Track[]> } | null) => {
      if (!c) return [];
      return [...(c.hits ?? []), ...(c.chart ?? []), ...Object.values(c.rows ?? {}).flat()].filter((t) => music.isTrackPlayable(t));
    })
    .catch(() => {
      catalogue = null; // try again next time
      return [];
    });
  return catalogue;
}

/**
 * The site's own songs for instant search (no network once loaded). Loads when `on` turns true,
 * e.g. when the search page opens or the search box gets focus.
 */
export function useBuiltSongs(on = true): Track[] {
  const [songs, setSongs] = useState<Track[]>([]);
  useEffect(() => {
    if (!on) return;
    let alive = true;
    void builtSongs().then((list) => alive && setSongs(list));
    return () => {
      alive = false;
    };
  }, [on]);
  return songs;
}

const cache = new Map<string, Track[]>();

/** Up to `limit` songs like `track`, best first, leaving out the songs already in `queue`. */
export async function relatedTo(track: Track, queue: Track[], limit = 30): Promise<Track[]> {
  if (track.live) return [];
  const key = `${track.provider}:${track.providerTrackId}`;
  let pool = cache.get(key);
  if (!pool) {
    const artist = track.artist && !/^(unknown|various)/i.test(track.artist) ? track.artist : '';
    const [built, bySinger] = await Promise.all([
      builtSongs(),
      // free sources only (no userSearch): YouTube is never asked from here
      artist ? music.searchTracks(artist, { limit: 30 }, { exclude: ['archive', 'radio'] }).catch(() => [] as Track[]) : Promise.resolve([] as Track[]),
    ]);
    pool = [...built, ...bySinger];
    cache.set(key, pool);
    if (cache.size > 30) cache.delete(cache.keys().next().value as string);
  }
  return similarTracks(track, pool, limit, queue);
}
