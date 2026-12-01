/** Branding, categories and small utilities shared by web + admin. */

export const BRAND = {
  name: 'SAHU MUSIC',
  tagline: 'Har Gaana, Ek Jagah.',
  colors: {
    black: '#050505',
    charcoal: '#141414',
    charcoalLight: '#1E1E1E',
    gold: '#D7AE55',
    goldSoft: '#E8C97F',
    white: '#FFFFFF',
    muted: '#A3A3A3',
  },
} as const;

/**
 * How a category is filled from providers. Nothing is hard-coded:
 * - `genre`    → provider's own genre taxonomy (e.g. Audius "Devotional")
 * - `search`   → keyword search against the provider's live catalogue
 * - `trending` → the provider's trending chart
 * A category shows an empty state when the providers return nothing.
 */
export type CategoryStrategy =
  | { kind: 'genre'; genre: string }
  /**
   * `years` = inclusive release-year range; only tracks with a known year in range are kept.
   * `youtube` = YouTube searches that fill the category with the original songs when the site is
   * built (most viewed first); `queries` = the free sources that follow them and fill "Load more".
   */
  | { kind: 'search'; queries: string[]; years?: readonly [number, number]; youtube?: string[]; lang?: Language }
  | { kind: 'trending' }
  | { kind: 'radio'; tags: string[] }
  | { kind: 'youtube-chart' };

/** The languages SAHU MUSIC plays (see packages/api/src/language.ts). */
export type Language = 'hindi' | 'haryanvi' | 'pahadi' | 'english';

export interface Category {
  slug: string;
  name: string;
  blurb: string;
  /** two gradient stops for the tile */
  tint: [string, string];
  strategy: CategoryStrategy;
  /** Shown only when this provider is set up (e.g. YouTube needs an API key). */
  needs?: 'youtube';
  /** Where it is listed: one of the four languages, a mood, a decade, live radio, or the charts. */
  group: 'language' | 'mood' | 'era' | 'radio' | 'chart';
  /** The language a song from this category is in (used for "More like this"). */
  language?: Language;
  /** Name in Hindi, shown under the English name. */
  local?: string;
}

/**
 * SAHU MUSIC plays English, Hindi, Pahadi and Haryanvi songs only, and only the original songs
 * (no ringtones, instrumentals, covers, remixes, lo-fi or unplugged versions).
 */
export const CATEGORIES: Category[] = [
  // the four languages
  { slug: 'hindi', name: 'Hindi', local: 'हिंदी', group: 'language', language: 'hindi', blurb: 'New and much-loved Hindi and Bollywood songs', tint: ['#E11D48', '#1A0710'], strategy: { kind: 'search', queries: ['hindi song', 'bollywood'], youtube: ['new hindi songs'], lang: 'hindi' } },
  { slug: 'haryanvi', name: 'Haryanvi', local: 'हरियाणवी', group: 'language', language: 'haryanvi', blurb: 'Haryanvi hits, from Renuka Panwar to Masoom Sharma', tint: ['#16A34A', '#06140B'], strategy: { kind: 'search', queries: ['haryanvi'], youtube: ['haryanvi songs'], lang: 'haryanvi' } },
  { slug: 'pahadi', name: 'Pahadi', local: 'पहाड़ी', group: 'language', language: 'pahadi', blurb: 'Garhwali, Kumaoni and Himachali songs from the hills', tint: ['#0EA5E9', '#04121B'], strategy: { kind: 'search', queries: ['pahadi', 'garhwali', 'himachali'], youtube: ['pahadi songs garhwali', 'himachali nati song'], lang: 'pahadi' } },
  { slug: 'english', name: 'English', local: 'इंग्लिश', group: 'language', language: 'english', blurb: 'The English songs everyone is playing', tint: ['#6366F1', '#0B0B1F'], strategy: { kind: 'search', queries: ['pop', 'english song'], youtube: ['top english songs'], lang: 'english' } },
  // charts
  { slug: 'bollywood-top', name: 'Trending in India', group: 'chart', language: 'hindi', blurb: 'The most played songs in India right now', tint: ['#F43F5E', '#141414'], strategy: { kind: 'youtube-chart' }, needs: 'youtube' },
  // moods (Hindi)
  { slug: 'romantic', name: 'Romantic', local: 'प्यार', group: 'mood', language: 'hindi', blurb: 'Love songs', tint: ['#DB2777', '#1A0612'], strategy: { kind: 'search', queries: ['romantic hindi', 'love song hindi'], youtube: ['romantic hindi songs'], lang: 'hindi' } },
  { slug: 'sad', name: 'Sad', local: 'दर्द', group: 'mood', language: 'hindi', blurb: 'For the quiet hours', tint: ['#475569', '#0B0F16'], strategy: { kind: 'search', queries: ['sad hindi'], youtube: ['sad hindi songs'], lang: 'hindi' } },
  { slug: 'party', name: 'Party', local: 'पार्टी', group: 'mood', language: 'hindi', blurb: 'Turn it up', tint: ['#C026D3', '#160619'], strategy: { kind: 'search', queries: ['party hindi'], youtube: ['hindi party songs'], lang: 'hindi' } },
  { slug: 'old-hindi', name: 'Purane Gaane', local: 'पुराने गाने', group: 'mood', language: 'hindi', blurb: 'Golden-era Hindi film songs', tint: ['#B45309', '#170D04'], strategy: { kind: 'search', queries: ['old hindi', 'kishore kumar'], youtube: ['kishore kumar lata mangeshkar song', 'mohammed rafi song'], lang: 'hindi' } },
  { slug: '90s-classics', name: '1990 – 2000', local: '90 के गाने', group: 'era', language: 'hindi', blurb: 'Kumar Sanu, Udit Narayan, Alka Yagnik and the 90s', tint: ['#7C3AED', '#100720'], strategy: { kind: 'search', queries: ['90s hindi', 'kumar sanu'], youtube: ['kumar sanu alka yagnik song', 'udit narayan song 90s'], lang: 'hindi' } },
  { slug: 'bhajan', name: 'Bhajan', local: 'भजन', group: 'mood', language: 'hindi', blurb: 'Bhajans, aarti and devotional songs', tint: ['#EA580C', '#1A0A03'], strategy: { kind: 'search', queries: ['bhajan', 'aarti'], youtube: ['hindi bhajan'], lang: 'hindi' } },
  { slug: 'ghazal-qawwali', name: 'Ghazal & Sufi', local: 'ग़ज़ल', group: 'mood', language: 'hindi', blurb: 'Ghazals, qawwali and sufi songs', tint: ['#A16207', '#170F03'], strategy: { kind: 'search', queries: ['ghazal', 'qawwali'], lang: 'hindi' } },
  // decades of Hindi film songs (recorded film songs start in 1931; nothing was recorded in the 1700s–1800s)
  { slug: '1930s-1940s', name: '1930 – 1950', local: 'शुरुआती दौर', group: 'era', language: 'hindi', blurb: 'The first Hindi film songs: K. L. Saigal, Noor Jehan, Shamshad Begum', tint: ['#78716C', '#0F0E0D'], strategy: { kind: 'search', queries: ['saigal', 'old hindi'], youtube: ['k l saigal noor jehan old song'], lang: 'hindi' } },
  { slug: '1950s', name: '1950 – 1960', local: '50 के गाने', group: 'era', language: 'hindi', blurb: 'Talat Mahmood, Geeta Dutt, Hemant Kumar and the golden fifties', tint: ['#A8A29E', '#100F0E'], strategy: { kind: 'search', queries: ['old hindi'], youtube: ['1950s hindi film songs talat mahmood geeta dutt'], lang: 'hindi' } },
  { slug: '1960s', name: '1960 – 1970', local: '60 के गाने', group: 'era', language: 'hindi', blurb: 'Mohammed Rafi, Lata Mangeshkar and the sixties', tint: ['#B45309', '#170D04'], strategy: { kind: 'search', queries: ['mohammed rafi'], youtube: ['1960s hindi songs mohammed rafi'], lang: 'hindi' } },
  { slug: '1970s', name: '1970 – 1980', local: '70 के गाने', group: 'era', language: 'hindi', blurb: 'Kishore Kumar, R. D. Burman and the seventies', tint: ['#C2410C', '#1A0A03'], strategy: { kind: 'search', queries: ['kishore kumar'], youtube: ['1970s hindi songs kishore kumar rd burman'], lang: 'hindi' } },
  { slug: '1980s', name: '1980 – 1990', local: '80 के गाने', group: 'era', language: 'hindi', blurb: 'Bappi Lahiri, Laxmikant–Pyarelal and the eighties', tint: ['#BE185D', '#1A0510'], strategy: { kind: 'search', queries: ['80s hindi'], youtube: ['1980s hindi songs'], lang: 'hindi' } },
  { slug: '2000s', name: '2000 – 2010', local: '2000 के गाने', group: 'era', language: 'hindi', blurb: 'Sonu Nigam, Shreya Ghoshal, Himesh and the 2000s', tint: ['#0E7490', '#04151A'], strategy: { kind: 'search', queries: ['2000s hindi'], youtube: ['2000s hindi songs sonu nigam shreya ghoshal'], lang: 'hindi' } },
  { slug: '2010s', name: '2010 – 2020', local: '2010 के गाने', group: 'era', language: 'hindi', blurb: 'Arijit Singh, Atif Aslam and the 2010s', tint: ['#4F46E5', '#0B0A1F'], strategy: { kind: 'search', queries: ['arijit singh'], youtube: ['2010s hindi songs arijit singh'], lang: 'hindi' } },
  { slug: '2020s', name: '2020 – 2026', local: 'नए गाने', group: 'era', language: 'hindi', blurb: 'The newest Hindi songs, 2020 to today', tint: ['#E11D48', '#1A0710'], strategy: { kind: 'search', queries: ['new hindi song'], youtube: ['new hindi songs 2025 2026'], lang: 'hindi' } },
  // live radio (Hindi stations)
  { slug: 'bollywood-radio', name: 'Bollywood Radio', group: 'radio', language: 'hindi', blurb: 'Live Bollywood stations playing full songs non-stop', tint: ['#BE123C', '#141414'], strategy: { kind: 'radio', tags: ['bollywood', 'hindi'] } },
  { slug: 'retro-radio', name: 'Retro Hindi Radio', group: 'radio', language: 'hindi', blurb: 'Live stations for 90s and golden-era Hindi songs', tint: ['#92400E', '#141414'], strategy: { kind: 'radio', tags: ['bollywood 90s', 'retro bollywood', 'purane', 'old hindi', 'kishore', 'rafi', 'lata', 'mukesh'] } },
  { slug: 'bhakti-radio', name: 'Bhakti Radio', group: 'radio', language: 'hindi', blurb: 'Live bhajan and devotional stations', tint: ['#C2410C', '#141414'], strategy: { kind: 'radio', tags: ['bhajan', 'devotional', 'hindu', 'bhakti'] } },
];

/** The decades, oldest first. */
export const ERAS = CATEGORIES.filter((c) => c.group === 'era').sort((a, b) => a.name.localeCompare(b.name));

/** The four languages, in order. */
export const LANGUAGES = CATEGORIES.filter((c) => c.group === 'language');

export const getCategory = (slug: string): Category | undefined =>
  CATEGORIES.find((c) => c.slug === slug);

export function formatDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '0:00';
  const s = Math.floor(totalSeconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

export function formatCount(n: number | undefined | null): string {
  if (n == null) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(n);
}

/** Input validation helpers (used before anything reaches an API or the database). */
export function sanitizeQuery(input: string, maxLen = 80): string {
  return input
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 254;
}

export function validatePassword(pw: string): string | null {
  if (pw.length < 8) return 'Password must be at least 8 characters.';
  if (pw.length > 72) return 'Password must be 72 characters or fewer.';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Use at least one letter and one number.';
  return null;
}

export function validateTitle(title: string, maxLen = 80): string | null {
  const t = title.trim();
  if (!t) return 'Name is required.';
  if (t.length > maxLen) return `Name must be ${maxLen} characters or fewer.`;
  return null;
}

/** Only ids made of safe characters are ever interpolated into provider URLs. */
export function isSafeId(id: string | null | undefined): id is string {
  return !!id && /^[A-Za-z0-9_-]{1,64}$/.test(id);
}
