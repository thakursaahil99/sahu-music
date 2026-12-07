'use client';

import { useEffect, useRef, useState } from 'react';
import { trackKey, type HistoryEntry, type Track } from '@sahu/models';
import { draftMixes, mergeMixes, type Mix, type Saved, type Taste } from './mix-logic';
import { readLocal, writeLocal } from './hooks';
import { builtSongs } from './related';

export type { Mix, MixKind } from './mix-logic';

/**
 * "Made for you": playlists (mixes) that build themselves from what the listener plays, the way
 * YouTube makes a Mix. Everything stays on this device.
 *
 *  - Taste: every song played is counted (plays, last played). It outlives the 100-song history.
 *  - Mixes: one per language you play, per singer you keep coming back to, per era, plus "Your Top
 *    Songs". Each mixes songs you played with new songs of the same kind from the songs the site
 *    was built with (no YouTube quota is spent).
 *  - A mix is saved. Each time it is rebuilt, new songs are added in front and older ones stay, so
 *    the playlists keep growing as the listening history does.
 */

const TASTE_KEY = 'sahu.taste.v1';
const MIXES_KEY = 'sahu.mixes.v1';
const CHANGED = 'sahu:mixes-changed';
const MAX_SONGS = 300; // songs remembered in the taste

const loadTaste = (): Taste => {
  const t = readLocal<Taste>(TASTE_KEY, { songs: {}, plays: 0 });
  return { songs: t.songs ?? {}, plays: t.plays ?? 0 };
};
const loadSaved = (): Saved => {
  const s = readLocal<Saved>(MIXES_KEY, { mixes: [], hidden: [] });
  return { mixes: s.mixes ?? [], hidden: s.hidden ?? [] };
};
const notify = () => {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHANGED));
};

/** Count one play. Radio, previews and demo songs say nothing about taste, so they are skipped. */
export function recordPlay(t: Track): void {
  if (t.live || t.preview || t.provider === 'demo') return;
  const taste = loadTaste();
  const key = trackKey(t);
  const cur = taste.songs[key];
  taste.songs[key] = { track: t, n: (cur?.n ?? 0) + 1, last: Date.now() };
  taste.plays += 1;
  const keys = Object.keys(taste.songs);
  if (keys.length > MAX_SONGS) {
    // forget the least played, oldest songs first
    keys
      .sort((a, b) => taste.songs[a].n - taste.songs[b].n || taste.songs[a].last - taste.songs[b].last)
      .slice(0, keys.length - MAX_SONGS)
      .forEach((k) => delete taste.songs[k]);
  }
  writeLocal(TASTE_KEY, taste);
  notify();
}

/** Remove a mix for good (it is not made again). */
export function hideMix(id: string): void {
  const s = loadSaved();
  writeLocal(MIXES_KEY, { mixes: s.mixes.filter((m) => m.id !== id), hidden: [...new Set([...s.hidden, id])] });
  notify();
}

/** The listener's mixes. `history` is the signed-in account's (or this device's) listening history. */
export function useMixes(history: HistoryEntry[]): { mixes: Mix[]; ready: boolean } {
  const [mixes, setMixes] = useState<Mix[]>([]);
  const [ready, setReady] = useState(false);
  const [tick, setTick] = useState(0);
  const first = useRef(true);

  // saved mixes show at once; a play or a delete anywhere in the app rebuilds them
  useEffect(() => {
    setMixes(loadSaved().mixes);
    setReady(true);
    const on = () => setTick((n) => n + 1);
    window.addEventListener(CHANGED, on);
    return () => window.removeEventListener(CHANGED, on);
  }, []);

  useEffect(() => {
    let alive = true;
    const timer = setTimeout(async () => {
      const taste = loadTaste();
      let changed = false;
      for (const h of history) {
        const k = trackKey(h.track);
        if (!taste.songs[k] && !h.track.live && !h.track.preview && h.track.provider !== 'demo') {
          taste.songs[k] = { track: h.track, n: 1, last: Date.parse(h.playedAt) || 0 };
          changed = true;
        }
      }
      if (changed) writeLocal(TASTE_KEY, taste);
      // fewer than three songs played: no mix can be made, so the big song list is not downloaded
      if (Object.keys(taste.songs).length < 3) return;
      const pool = await builtSongs();
      if (!alive) return;
      const saved = loadSaved();
      const next = mergeMixes(draftMixes(taste, pool), saved);
      writeLocal(MIXES_KEY, { mixes: next, hidden: saved.hidden });
      setMixes(next);
    }, first.current ? 3500 : 700); // on page load: after the page and its first taps, not during them
    first.current = false;
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [history, tick]);

  return { mixes, ready };
}
