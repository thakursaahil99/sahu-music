import type { Track } from '@sahu/models';

/**
 * "MORE LIKE THIS": songs to show under the one playing, and to keep playing when the queue ends.
 * Same language first (a Haryanvi song is followed by Haryanvi songs), then the same singer, then
 * songs that share words with its name, then the most played. Only songs from `pool` are used.
 */

export type SongLanguage = 'hindi' | 'haryanvi' | 'pahadi' | 'english';

const words = (s: string): string => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

const HARYANVI = /\b(haryanvi|haryana|हरियाणवी|renuka panwar|masoom sharma|pranjal dahiya|sapna choudhary|ajay hooda|raju punjabi|amanraj gill|khasa aala chahar|sumit goswami|diler kharkiya|ruchika jangid|surender romio|gulzaar chhaniwala|anjali raghav|ndee kundu|mk sharma|vr bros)\b/;
const PAHADI = /\b(pahadi|pahari|garhwali|gadwali|kumaoni|kumauni|himachali|nati|jaunsari|dogri|uttarakhandi|uttarakhand|पहाड़ी|गढ़वाली|कुमाऊनी|हिमाचली|narendra singh negi|inder arya|kishan mahipal|gajendra rana|pritam bhartwan|amit saagar|darshan farswan|kamal negi|kumar sanu himachali|thakur das rathi|ajay chauhan|kuldeep sharma|nati king)\b/;
const DEVANAGARI = /[ऀ-ॿ]/;
const HINDI_HINTS = /\b(hindi|bollywood|filmi|arijit|shreya|kishore|lata|rafi|udit|kumar sanu|alka|sonu nigam|atif|jubin|neha kakkar|badshah|pritam|vishal|shekhar|t series|tseries|zee music|sony music india|tips|saregama|yrf|bhajan|aarti|ghazal|qawwali|sufi|dil|pyar|ishq|tera|teri|mera|meri|tum|hum|sajna|mahi|yaara|jaan|zindagi)\b/;

/** The language of a song, from what the source says and from its name, singer and tags. */
export function languageOf(t: Pick<Track, 'title' | 'artist' | 'album' | 'tags' | 'language'>): SongLanguage {
  const text = words(`${t.title} ${t.artist} ${t.album ?? ''} ${t.tags ?? ''}`);
  if (HARYANVI.test(text)) return 'haryanvi';
  if (PAHADI.test(text)) return 'pahadi';
  const code = (t.language ?? '').toLowerCase().split(/[-_]/)[0];
  if (code === 'bgc') return 'haryanvi';
  if (['gbm', 'kfy', 'doi', 'dgo', 'him', 'xnr', 'jns', 'mjl'].includes(code)) return 'pahadi';
  if (code === 'hi' || code === 'ur') return 'hindi';
  if (DEVANAGARI.test(`${t.title} ${t.artist}`) || HINDI_HINTS.test(text)) return 'hindi';
  if (code === 'en') return 'english';
  return /^[\x00-\x7F]*$/.test(`${t.title}`) ? 'english' : 'hindi';
}

const STOP = new Set([
  'the', 'a', 'an', 'of', 'and', 'in', 'on', 'to', 'for', 'ft', 'feat', 'official', 'video', 'audio', 'song', 'songs', 'full', 'lyrics',
  'lyrical', 'new', 'latest', 'hd', '4k', 'music', 'from', 'movie', 'film', 'with', 'by', 'version', 'hindi', 'haryanvi', 'pahadi',
  'garhwali', 'english', '2024', '2025', '2026', 'ka', 'ki', 'ke', 'se', 'hai', 'ho', 'na', 'me', 'mein', 'tu', 'ye', 'wo',
]);
const keyWords = (s: string): string[] => words(s).trim().split(' ').filter((w) => w.length > 2 && !STOP.has(w));
const sameSong = (a: Track, b: Track) =>
  (a.provider === b.provider && a.providerTrackId === b.providerTrackId) || words(a.title).trim() === words(b.title).trim();

/** Up to `limit` songs from `pool` most like `current`, best first, never `current` itself or `skip`. */
export function similarTracks(current: Track, pool: Track[], limit = 30, skip: Track[] = []): Track[] {
  const lang = languageOf(current);
  const artist = words(current.artist).trim();
  const titleWords = new Set(keyWords(current.title));
  const seen = new Set<string>();
  const scored: { t: Track; s: number }[] = [];
  for (const t of pool) {
    const key = `${t.provider}:${t.providerTrackId}`;
    if (seen.has(key) || sameSong(t, current) || skip.some((x) => sameSong(x, t)) || t.live) continue;
    seen.add(key);
    let s = 0;
    if (languageOf(t) === lang) s += 100;
    if (artist && words(t.artist).trim() === artist) s += 40;
    for (const w of keyWords(t.title)) if (titleWords.has(w)) s += 8;
    if (t.video === current.video) s += 5;
    s += Math.min(25, Math.log10((t.playCount ?? 0) + 1) * 3);
    scored.push({ t, s });
  }
  // a different language only fills in when there are not enough songs in this one
  const same = scored.filter((x) => x.s >= 100);
  const list = same.length >= Math.min(limit, 8) ? same : scored;
  return list.sort((a, b) => b.s - a.s).slice(0, limit).map((x) => x.t);
}
