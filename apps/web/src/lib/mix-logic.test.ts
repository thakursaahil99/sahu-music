import { describe, expect, it } from 'vitest';
import type { Track } from '@sahu/models';
import { draftMixes, mergeMixes, type Saved, type Taste } from './mix-logic';

const track = (id: string, over: Partial<Track> = {}): Track => ({
  provider: 'youtube',
  providerTrackId: id,
  title: `Song ${id}`,
  artist: 'Singer',
  artwork: null,
  streamUrl: '',
  duration: 200,
  video: true,
  rights: { status: 'approved', streamingPermitted: true, commercialUse: 'unconfirmed', advertising: 'unconfirmed', license: null, basis: 'test' },
  ...over,
});

const taste = (tracks: Track[], n = 1): Taste => ({
  songs: Object.fromEntries(tracks.map((t, i) => [`${t.provider}:${t.providerTrackId}`, { track: t, n, last: 1000 + i }])),
  plays: tracks.length * n,
});

const hary = (i: number, over: Partial<Track> = {}) => track(`h${i}`, { title: `Dil ${i} haryanvi`, artist: `Haryanvi Singer ${i}`, ...over });

describe('mixes from listening', () => {
  it('make nothing until three songs were played', () => {
    expect(draftMixes(taste([hary(1), hary(2)]), [])).toEqual([]);
  });

  it('make a language mix and a Top Songs mix, with the songs played first and new ones woven in', () => {
    const played = [1, 2, 3, 4, 5].map((i) => hary(i));
    const pool = [10, 11, 12, 13].map((i) => hary(i, { playCount: 1000 - i }));
    const mixes = draftMixes(taste(played), pool);
    const ids = mixes.map((m) => m.id);
    expect(ids).toContain('top');
    expect(ids).toContain('lang-haryanvi');
    const lang = mixes.find((m) => m.id === 'lang-haryanvi')!;
    expect(lang.title).toBe('Haryanvi Mix');
    expect(lang.played).toBe(5);
    // one familiar song, then two new ones
    expect(lang.tracks[0].providerTrackId.startsWith('h')).toBe(true);
    expect(lang.tracks.length).toBe(9);
    expect(new Set(lang.tracks.map((t) => t.providerTrackId)).size).toBe(lang.tracks.length);
  });

  it('give a label or channel no singer mix', () => {
    const played = [1, 2, 3].map((i) => track(`l${i}`, { title: `Gaana ${i}`, artist: i === 1 ? 'T-Series' : i === 2 ? 'Tips Official' : 'Saregama Music' }));
    expect(draftMixes(taste(played, 3), []).filter((m) => m.kind === 'artist')).toEqual([]);
  });

  it('make a singer mix for a singer played twice, and an era mix from the song year', () => {
    const played = [1, 2, 3].map((i) => track(`a${i}`, { title: `Tum ${i}`, artist: 'Kumar Sanu', year: 1995 }));
    const ids = draftMixes(taste(played), []).map((m) => m.id);
    expect(ids).toContain('artist-kumar-sanu');
    expect(ids).toContain('era-1990');
  });
});

describe('saved mixes keep growing', () => {
  const draft = (ids: string[], id = 'lang-hindi') => ({ id, title: 'Hindi Mix', subtitle: '', kind: 'language' as const, played: 3, tracks: ids.map((i) => track(i)) });
  const saved = (ids: string[], hidden: string[] = [], id = 'lang-hindi'): Saved => ({
    mixes: [{ ...draft(ids, id), createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }],
    hidden,
  });

  it('put new songs in front and keep the older ones', () => {
    const [m] = mergeMixes([draft(['n1', 'n2'])], saved(['o1', 'o2']));
    expect(m.tracks.map((t) => t.providerTrackId)).toEqual(['n1', 'n2', 'o1', 'o2']);
    expect(m.createdAt).toBe('2026-01-01T00:00:00.000Z');
  });

  it('never list a song twice', () => {
    const [m] = mergeMixes([draft(['a', 'b'])], saved(['b', 'c']));
    expect(m.tracks.map((t) => t.providerTrackId)).toEqual(['a', 'b', 'c']);
  });

  it('keep a mix whose history was cleared, but not one the listener removed', () => {
    expect(mergeMixes([], saved(['o1'])).map((m) => m.id)).toEqual(['lang-hindi']);
    expect(mergeMixes([draft(['n1'])], saved(['o1'], ['lang-hindi']))).toEqual([]);
  });
});
