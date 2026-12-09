import type { Artist, Collection, PageOpts, ProviderId, Track } from '@sahu/models';
import { ArchiveProvider } from './archive';
import { AudiusProvider } from './audius';
import { DemoProvider } from './demo';
import { ItunesProvider } from './itunes';
import { JamendoProvider } from './jamendo';
import type { MusicProvider, TrendingOpts } from './provider';
import { RadioProvider } from './radio';
import { hindiFirst, normalizeText, rankSearch, scoreSearch } from './rank';
import { isAllowedLanguage } from './language';
import { isOriginalSong } from './originals';
import { languageOf, type SongLanguage } from './similar';
import { filterPlayable, unavailableReason } from './rights';
import { YoutubeProvider } from './youtube';

export type CategoryStrategyInput =
  | { kind: 'genre'; genre: string }
  /** `years` keeps only tracks released in that inclusive range (tracks without a known year are dropped). */
  | { kind: 'search'; queries: string[]; years?: readonly [number, number]; youtube?: string[]; lang?: SongLanguage; artist?: string }
  | { kind: 'trending' }
  /** Live radio stations tagged with any of these tags. */
  | { kind: 'radio'; tags: string[] }
  /** The YouTube music chart for the region (original film songs, official player). */
  | { kind: 'youtube-chart' };

export interface SearchOpts {
  /** The listener typed this search: providers with a daily quota (YouTube) take part too. */
  userSearch?: boolean;
  /** Leave these providers out (e.g. slow ones for background rows). */
  exclude?: ProviderId[];
  /**
   * Called with the ranked results so far each time a provider answers before the last one,
   * so the fast providers' songs are on screen without waiting for the slow ones.
   */
  onPartial?: (tracks: Track[]) => void;
  /**
   * Abort when a newer search replaces this one (the listener kept typing). Slow providers are
   * then asked only after a short pause, so half-typed words do not use up their request limits.
   */
  signal?: AbortSignal;
}

interface FanOutOpts<T> {
  pick?: (p: MusicProvider) => boolean;
  onPartial?: (items: T[]) => void;
  signal?: AbortSignal;
}

/** How long a cancellable search waits before asking a slow provider (one with `answerWithinMs`). */
/** How long the typing must pause before a search that costs YouTube quota is sent. */
const QUOTA_SEARCH_DELAY_MS = 900;
const SLOW_PROVIDER_DELAY_MS = 450;
/** How many already-seen tracks are kept for instant search matches. */
const SEEN_MAX = 800;

/** Per-query fetch size for year-filtered categories (most results fall outside the era). */
const ERA_FETCH = 50;

export interface MusicServiceConfig {
  audiusAppName?: string;
  jamendoClientId?: string;
  /**
   * Apple Music 30-SECOND PREVIEW CLIPS (mainstream/Bollywood catalogue). OFF by default:
   * SAHU MUSIC plays complete songs only. When off, the preview provider is not queried and
   * any preview-only track (e.g. one saved earlier) is refused with a clear message.
   */
  itunesPreviews?: boolean;
  /** iTunes storefront, default `IN`. */
  itunesCountry?: string;
  /** YouTube Data API key: enables original film songs in YouTube's official player. */
  youtubeApiKey?: string;
  /** YouTube region for search and the chart, default `IN`. */
  youtubeRegion?: string;
  /** Live radio from the Radio Browser directory. Default on. */
  radio?: boolean;
  /** Openly licensed audio from the Internet Archive. Default on. */
  archive?: boolean;
  forceDemo?: boolean;
  /** Nobody is waiting (building the site): long timeouts and more retries instead of quick answers. */
  patient?: boolean;
  /**
   * Fill categories that name YouTube searches from YouTube (each costs 100 quota units). On for the
   * site build, which shares the rows with every visitor; off in browsers.
   */
  youtubeRows?: boolean;
  /**
   * Keeps the build's YouTube searches between deploys (see db/migrations/003). Each search costs
   * quota that visitors' searches share, so an answer younger than YOUTUBE_CACHE_MS is reused.
   */
  youtubeCache?: YoutubeCache;
  /** Extra providers (modular architecture – plug in more authorised sources here). */
  extraProviders?: MusicProvider[];
}

export interface YoutubeCache {
  get(key: string): Promise<{ tracks: Track[]; at: number } | null>;
  set(key: string, tracks: Track[]): Promise<void>;
}

/** How long a build reuses a cached YouTube search. */
const YOUTUBE_CACHE_MS = 20 * 60 * 60_000;

export interface ProviderStatus {
  id: ProviderId;
  name: string;
  homepage: string;
  configured: boolean;
  configHint?: string;
}

/**
 * Aggregates every configured provider behind one API, applies rights
 * verification to every track, and falls back to demo mode when no live
 * provider can be reached.
 */
export class MusicService {
  private readonly providers: MusicProvider[];
  private readonly demo = new DemoProvider();
  private blocklist: ReadonlySet<string> = new Set();
  private disabled: ReadonlySet<string> = new Set();
  private demoMode: boolean;
  private listeners = new Set<(demo: boolean) => void>();

  /** True only when the operator explicitly opted in to 30-second preview clips. */
  readonly previewsAllowed: boolean;

  constructor(private readonly cfg: MusicServiceConfig = {}) {
    this.previewsAllowed = cfg.itunesPreviews === true;
    this.providers = [
      new AudiusProvider({ appName: cfg.audiusAppName, ...(cfg.patient ? { timeoutMs: 20_000, retries: 3 } : {}) }),
      new JamendoProvider(cfg.jamendoClientId),
      new ItunesProvider({ enabled: cfg.itunesPreviews === true, country: cfg.itunesCountry }),
      new YoutubeProvider({ apiKey: cfg.youtubeApiKey, region: cfg.youtubeRegion }),
      new RadioProvider(cfg.radio !== false),
      new ArchiveProvider(cfg.archive !== false),
      ...(cfg.extraProviders ?? []),
    ];
    this.demoMode = !!cfg.forceDemo;
  }

  /** Admin-blocked tracks (`provider:id` keys from the `music_rights` table). */
  setBlocklist(keys: Iterable<string>): void {
    this.blocklist = new Set(keys);
  }
  /** Providers switched off by an admin in `music_providers`. */
  setDisabledProviders(ids: Iterable<string>): void {
    this.disabled = new Set(ids);
  }

  isDemoMode(): boolean {
    return this.demoMode;
  }
  onDemoModeChange(fn: (demo: boolean) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private setDemo(v: boolean): void {
    if (this.demoMode === v) return;
    this.demoMode = v;
    this.listeners.forEach((l) => l(v));
  }

  status(): ProviderStatus[] {
    return this.providers.map((p) => ({
      id: p.id,
      name: p.name,
      homepage: p.homepage,
      configured: p.isConfigured() && !this.disabled.has(p.id),
      configHint: p.isConfigured() ? undefined : p.configHint,
    }));
  }

  private active(): MusicProvider[] {
    return this.providers.filter((p) => p.isConfigured() && !this.disabled.has(p.id));
  }

  /** True when a provider is configured and not switched off by an admin. */
  isActive(id: ProviderId): boolean {
    return this.active().some((p) => p.id === id);
  }

  private provider(id: string): MusicProvider | null {
    if (id === 'demo') return this.demo;
    return this.active().find((p) => p.id === id) ?? null;
  }

  /** Query all active providers; interleave results; demo fallback if every provider failed. */
  private async fanOut<T>(fn: (p: MusicProvider) => Promise<T[]>, opts: FanOutOpts<T> = {}): Promise<T[]> {
    const { pick = () => true, onPartial, signal } = opts;
    const active = this.cfg.forceDemo ? [] : this.active().filter(pick);
    if (active.length === 0) {
      this.setDemo(true);
      return fn(this.demo);
    }
    const answers: (T[] | undefined)[] = active.map(() => undefined);
    let waiting = active.length;
    // Supplementary sources (radio, Internet Archive) declare an answer budget; the others are main sources.
    let mainAnswered = active.every((p) => !!p.answerWithinMs);
    const ask = async (p: MusicProvider, i: number): Promise<T[]> => {
      const supplementary = !!p.answerWithinMs;
      const paused = !!signal && supplementary;
      const work = paused ? sleep(SLOW_PROVIDER_DELAY_MS).then(() => (signal?.aborted ? [] : fn(p))) : fn(p);
      try {
        const list = await withinBudget(work, p.answerWithinMs && p.answerWithinMs + (paused ? SLOW_PROVIDER_DELAY_MS : 0));
        answers[i] = list;
        return list;
      } finally {
        waiting -= 1;
        if (!supplementary) mainAnswered = true;
        // Early results go out as soon as the first main source has answered (one slow or stuck
        // source never holds the songs back, and a lone radio station never comes first), and
        // again each time another source adds something.
        const added = !supplementary || (answers[i]?.length ?? 0) > 0;
        if (onPartial && waiting > 0 && mainAnswered && added && !signal?.aborted) {
          const lists = answers.filter((l): l is T[] => !!l);
          if (lists.some((l) => l.length > 0)) onPartial(interleave(lists));
        }
      }
    };
    const settled = await Promise.allSettled(active.map(ask));
    const ok = settled.filter((s): s is PromiseFulfilledResult<T[]> => s.status === 'fulfilled').map((s) => s.value);
    // Some sources answer [] without asking anyone (radio has no chart). So: demo mode when
    // nothing came back at all and at least one source actually failed.
    const failed = settled.some((s) => s.status === 'rejected');
    if (ok.length === 0 || (failed && ok.every((l) => l.length === 0))) {
      this.setDemo(true);
      return fn(this.demo);
    }
    this.setDemo(false);
    return interleave(ok);
  }

  /** Final gate used by players right before audio starts (covers saved/library tracks too). */
  isTrackPlayable(track: Track): boolean {
    return this.unavailableReason(track) === null;
  }

  /** Listener-facing reason a track cannot be played in full, or null when it can. */
  unavailableReason(track: Track): string | null {
    return unavailableReason(track, this.blocklist, { allowPreviews: this.previewsAllowed });
  }

  /** Playable, original songs in the languages SAHU MUSIC carries (see language.ts, originals.ts). */
  private playable(tracks: Track[]): Track[] {
    const ok = filterPlayable(tracks, this.blocklist, { allowPreviews: this.previewsAllowed }).filter((t) => isAllowedLanguage(t) && isOriginalSong(t));
    this.remember(ok);
    return ok;
  }

  /** Tracks this session has already been shown (rows, earlier searches), newest last. */
  private readonly seen = new Map<string, Track>();
  private remember(tracks: Track[]): void {
    for (const t of tracks) {
      const key = `${t.provider}:${t.providerTrackId}`;
      this.seen.delete(key);
      this.seen.set(key, t);
    }
    while (this.seen.size > SEEN_MAX) this.seen.delete(this.seen.keys().next().value as string);
  }

  /**
   * Instant answers while a search is on its way: tracks already seen in this session (plus
   * `extra`, e.g. the listener's history and favourites) whose title or artist contains every
   * word typed. No network request.
   */
  quickMatches(query: string, limit = 6, extra: Track[] = []): Track[] {
    if (normalizeText(query).length < 2) return [];
    const pool = new Map<string, Track>();
    for (const t of [...extra, ...[...this.seen.values()].reverse()]) {
      const key = `${t.provider}:${t.providerTrackId}`;
      if (!pool.has(key) && this.isTrackPlayable(t)) pool.set(key, t);
    }
    return [...pool.values()]
      .map((t) => ({ t, s: scoreSearch(query, t) }))
      .filter((x) => x.s.matched === 1)
      .sort((a, b) => b.s.score - a.s.score)
      .slice(0, limit)
      .map((x) => x.t);
  }

  /** Best title match first, Hindi/Indian music ahead of the rest (see rank.ts). */
  async searchTracks(query: string, page?: PageOpts, opts: SearchOpts = {}): Promise<Track[]> {
    // typed searches skip the Archive (slow, rarely the song you mean) and radio (stations, not songs)
    const exclude = opts.exclude ?? (opts.userSearch ? (['archive', 'radio'] as ProviderId[]) : undefined);
    const pick = (p: MusicProvider) => (opts.userSearch || !p.onDemandSearch) && !exclude?.includes(p.id);
    const rank = (found: Track[]) => rankSearch(query, this.playable(found));
    const { onPartial, signal } = opts;
    // A search with a daily quota (YouTube: 100 units, about 100 searches a day for the whole site)
    // waits until the typing has paused and is asked only for 3+ letters: "ar", "arij", "arijit s"
    // no longer each cost a search. A newer keystroke aborts the wait. The free sources answer at once.
    const quotaSearch = (p: MusicProvider): Promise<Track[]> => {
      if (normalizeText(query).length < 3) return Promise.resolve([]);
      if (!signal || (page?.offset ?? 0) > 0) return p.searchTracks(query, page);
      return sleep(QUOTA_SEARCH_DELAY_MS).then(() => (signal.aborted ? [] : p.searchTracks(query, page)));
    };
    return rank(
      await this.fanOut((p) => (p.onDemandSearch ? quotaSearch(p) : p.searchTracks(query, page)), {
        pick,
        signal,
        onPartial: onPartial && ((found) => onPartial(rank(found))),
      }),
    );
  }

  /** Live radio stations for the given tags (e.g. bollywood, 90s, bhajan). */
  async getRadio(tags: string[], page: PageOpts = {}): Promise<Track[]> {
    const radio = this.provider('radio') as RadioProvider | null;
    return radio ? this.playable(await radio.getStations(tags, page)) : [];
  }

  /** YouTube's music chart for the region: the current original film songs. [] when YouTube is not set up. */
  async getYoutubeChart(page: PageOpts = {}): Promise<Track[]> {
    const yt = this.provider('youtube');
    return yt ? this.playable(await yt.getTrending(page)) : [];
  }
  searchArtists(query: string, page?: PageOpts): Promise<Artist[]> {
    return this.fanOut((p) => p.searchArtists(query, page));
  }
  searchCollections(query: string, page?: PageOpts): Promise<Collection[]> {
    return this.fanOut((p) => p.searchCollections(query, page));
  }
  async getTrending(opts?: TrendingOpts): Promise<Track[]> {
    return this.playable(await this.fanOut((p) => p.getTrending(opts)));
  }
  /**
   * "Hindi hits": the most played full-length Hindi/Indian tracks across several Hindi searches.
   * Used for the home page so Hindi music leads instead of the global chart.
   */
  async getHindiHits(limit = 20): Promise<Track[]> {
    if (this.cfg.youtubeRows && this.provider('youtube')) {
      // the real songs: the most-viewed new Hindi songs on YouTube, then the chart
      const yt = await this.youtubeSearch(['new hindi songs', 'latest bollywood songs']);
      if (yt.length >= 8) return yt.sort((a, b) => (b.playCount ?? 0) - (a.playCount ?? 0)).slice(0, limit);
    }
    const lists = await Promise.all(
      // the Archive is slow and has no play counts, radio has no songs: both stay out of this row
      // only the most-played ordering is asked for: the row is sorted by plays anyway (half the requests)
      ['hindi', 'bollywood', 'hindi song', 'arijit singh'].map((q) =>
        this.searchTracks(q, { limit: 50, sort: 'popular' }, { exclude: ['archive', 'radio'] }).catch(() => [] as Track[]),
      ),
    );
    const seen = new Set<string>();
    const pool = interleave(lists).filter((t) => t.duration >= 90 && t.duration <= 600 && !seen.has(t.providerTrackId) && !!seen.add(t.providerTrackId));
    return hindiFirst(pool.sort((a, b) => (b.playCount ?? 0) - (a.playCount ?? 0))).slice(0, limit);
  }
  getTrendingCollections(page?: PageOpts): Promise<Collection[]> {
    return this.fanOut((p) => p.getTrendingCollections(page));
  }
  async getGenres(): Promise<string[]> {
    const all = await this.fanOut((p) => p.getGenres());
    return [...new Set(all)];
  }

  /** Fill a SAHU MUSIC category from live provider data only. */
  async getCategoryTracks(strategy: CategoryStrategyInput, page: PageOpts = {}): Promise<Track[]> {
    if (strategy.kind === 'trending') return this.getTrending(page);
    if (strategy.kind === 'radio') return this.getRadio(strategy.tags, page);
    if (strategy.kind === 'youtube-chart') return this.getYoutubeChart(page);
    if (strategy.kind === 'genre') return this.getTrending({ ...page, genre: strategy.genre, time: 'month' });
    const years = strategy.years;
    if (strategy.youtube?.length && this.cfg.youtubeRows && this.provider('youtube') && !(page.offset ?? 0)) {
      // original songs from YouTube first (most viewed first), then the free sources
      const fits = langFilter(strategy.lang);
      const [yt, rest] = await Promise.all([
        this.youtubeSearch(strategy.youtube, strategy.lang === 'english' ? 'en' : 'hi'),
        Promise.all(strategy.queries.map((q) => this.searchTracks(q, page).catch(() => [] as Track[]))).then(interleave),
      ]);
      const seen = new Set(yt.map((t) => t.title.toLowerCase()));
      const ranked = yt.filter(fits).sort((a, b) => (b.playCount ?? 0) - (a.playCount ?? 0));
      return [...(strategy.artist ? singerFirst(ranked, strategy.artist) : ranked), ...this.playable(rest).filter((t) => fits(t) && !seen.has(t.title.toLowerCase()))];
    }
    if (!years) {
      const lists = await Promise.all(strategy.queries.map((q) => this.searchTracks(q, page).catch(() => [] as Track[])));
      return this.playable(interleave(lists)).filter(langFilter(strategy.lang));
    }
    // Era category: page through bigger provider pages, keep only the requested years.
    const size = page.limit ?? 20;
    const eraPage = { limit: ERA_FETCH, offset: Math.floor((page.offset ?? 0) / size) * ERA_FETCH };
    const lists = await Promise.all(
      strategy.queries.map((q) =>
        this.searchTracks(q, eraPage).then(
          (ts) => ts.filter((t) => t.year !== undefined && t.year >= years[0] && t.year <= years[1]),
          () => [] as Track[],
        ),
      ),
    );
    return this.playable(interleave(lists));
  }

  /** YouTube songs for these searches (build time only: each search costs 100 quota units). */
  private async youtubeSearch(queries: string[], relevanceLanguage = 'hi'): Promise<Track[]> {
    const yt = this.provider('youtube') as YoutubeProvider | null;
    if (!yt) return [];
    const lists = await Promise.all(queries.map((q) => this.cachedYoutubeSearch(yt, q, relevanceLanguage)));
    const seen = new Set<string>();
    return this.playable(interleave(lists)).filter((t) => !seen.has(t.providerTrackId) && !!seen.add(t.providerTrackId));
  }

  /** One YouTube search, reusing the build cache; an old answer is better than none when YouTube refuses. */
  private async cachedYoutubeSearch(yt: YoutubeProvider, query: string, lang: string): Promise<Track[]> {
    const cache = this.cfg.youtubeCache;
    const key = `${lang}:${query}`;
    const hit = cache ? await cache.get(key).catch(() => null) : null;
    if (hit && hit.tracks.length && Date.now() - hit.at < YOUTUBE_CACHE_MS) return hit.tracks;
    const fresh = await yt.searchTracks(query, { limit: 50 }, lang).catch(() => [] as Track[]);
    if (fresh.length) {
      await cache?.set(key, fresh).catch(() => undefined);
      return fresh;
    }
    return hit?.tracks ?? [];
  }

  async getTrack(provider: string, id: string): Promise<Track | null> {
    const t = await this.provider(provider)?.getTrack(id);
    return t && this.playable([t]).length ? t : null;
  }
  async getArtist(provider: string, id: string): Promise<Artist | null> {
    return (await this.provider(provider)?.getArtist(id)) ?? null;
  }
  async getArtistTracks(provider: string, id: string, page?: PageOpts): Promise<Track[]> {
    return this.playable((await this.provider(provider)?.getArtistTracks(id, page)) ?? []);
  }
  async getArtistAlbums(provider: string, id: string, page?: PageOpts): Promise<Collection[]> {
    return (await this.provider(provider)?.getArtistAlbums(id, page)) ?? [];
  }
  async getCollection(provider: string, id: string): Promise<Collection | null> {
    const c = await this.provider(provider)?.getCollection(id);
    if (!c) return null;
    c.tracks = this.playable(c.tracks ?? []);
    return c;
  }
}

/**
 * Keeps a category in its language. YouTube results come from a search in that language and stay
 * (English rows still check each song); songs from the free sources must clearly be in the language.
 */
/** A singer's own songs (their name in the title or the channel) first, the rest after. */
export function singerFirst(tracks: Track[], artist: string): Track[] {
  const words = artist.toLowerCase().split(/s+/).filter((w) => w.length > 2 && w !== 'the');
  const theirs = (t: Track) => {
    const text = `${t.title} ${t.artist}`.toLowerCase();
    return words.length > 0 && words.every((w) => text.includes(w));
  };
  return [...tracks.filter(theirs), ...tracks.filter((t) => !theirs(t))];
}

function langFilter(lang?: SongLanguage): (t: Track) => boolean {
  if (!lang) return () => true;
  if (lang === 'english') return (t) => languageOf(t) === 'english';
  return (t) => !!t.video || languageOf(t) === lang;
}

/** Resolve with [] when a slow provider misses its budget (its request continues and fills the cache). */
function withinBudget<T>(work: Promise<T[]>, ms?: number): Promise<T[]> {
  if (!ms) return work;
  return new Promise<T[]>((resolve, reject) => {
    const timer = setTimeout(() => resolve([]), ms);
    work.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function interleave<T>(lists: T[][]): T[] {
  if (lists.length === 1) return lists[0];
  const out: T[] = [];
  const max = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < max; i++) for (const l of lists) if (i < l.length) out.push(l[i]);
  return out;
}

export function createMusicService(cfg: MusicServiceConfig = {}): MusicService {
  return new MusicService(cfg);
}
