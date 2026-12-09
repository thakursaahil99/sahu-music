import type { Track } from '@sahu/models';

/**
 * LANGUAGES SAHU MUSIC PLAYS: English, Hindi (Bollywood included), Pahadi (Garhwali, Kumaoni,
 * Himachali, Jaunsari, Dogri) and Haryanvi. Songs in other languages (Bhojpuri, Punjabi, Tamil,
 * Telugu, Marathi, Bengali …) are left out of every list: search, categories and charts.
 *
 * A song is left out when any of these says it is in another language:
 *   1. the language the source reports (YouTube's audio language),
 *   2. letters of another script in the title (Tamil, Telugu, Gurmukhi, Bengali …),
 *   3. the language named in the title, artist or tags ("Bhojpuri Song", "भोजपुरी"),
 *   4. a singer known only for songs in another language (Khesari Lal Yadav, Pawan Singh …).
 */

/** ISO 639 codes of the languages we keep (base code before any "-"). */
const ALLOWED_CODES = new Set([
  'hi', 'en', 'ur', // Hindi, English; Hindi film songs are sometimes tagged Urdu
  'bgc', // Haryanvi
  'gbm', 'kfy', 'doi', 'dgo', 'him', 'xnr', 'jns', 'mjl', // Garhwali, Kumaoni, Dogri, Himachali, Kangri, Jaunsari, Mandeali
  'zxx', 'und', 'mul', // no lyrics, unknown, several
]);

/** Scripts other than Latin and Devanagari: Bengali, Gurmukhi, Gujarati, Odia, Tamil, Telugu, Kannada, Malayalam, Sinhala, Thai, Arabic, Cyrillic, CJK, Hangul. */
const OTHER_SCRIPT = /[ঀ-ൿ඀-෿฀-๿؀-ۿЀ-ӿ぀-ヿ一-鿿가-힯]/;

/** Language names in Latin letters (matched as whole words, case-insensitive). */
const OTHER_LANGUAGE_WORDS = [
  'bhojpuri', 'punjabi', 'panjabi', 'bhangra', 'tamil', 'telugu', 'kannada', 'malayalam', 'marathi', 'bengali', 'bangla',
  'gujarati', 'garba', 'odia', 'oriya', 'assamese', 'nepali', 'maithili', 'magahi', 'rajasthani', 'marwadi', 'marwari',
  'sindhi', 'kashmiri', 'kollywood', 'tollywood', 'sandalwood', 'mollywood', 'pollywood', 'bihar', 'bihari', 'chhath', 'purvanchal',
];

/** Language names in Devanagari. */
const OTHER_LANGUAGE_DEVANAGARI = ['भोजपुरी', 'पंजाबी', 'मराठी', 'गुजराती', 'राजस्थानी', 'नेपाली', 'मैथिली', 'बंगाली', 'तमिल', 'तेलुगु', 'मगही'];

/** Singers known for songs in another language (mostly Bhojpuri and Punjabi), as whole phrases. */
const OTHER_LANGUAGE_ARTISTS = [
  'khesari', 'pawan singh', 'nirahua', 'dinesh lal yadav', 'ritesh pandey', 'shilpi raj', 'arvind akela', 'kallu ji', 'neelkamal singh',
  'antra singh priyanka', 'pramod premi', 'samar singh', 'ankush raja', 'gunjan singh', 'akshara singh', 'amrapali dubey', 'tuntun yadav',
  'shivani singh', 'khushi kakkar', 'raja bhaiya bhojpuri', 'karan aujla', 'sidhu moose wala', 'sidhu moosewala', 'ap dhillon',
  'gurnam bhullar', 'arjan dhillon', 'babbu maan', 'ammy virk', 'jassa dhillon', 'satinder sartaaj', 'nimrat khaira', 'amrit maan',
  'r nait', 'gippy grewal', 'sharry maan', 'jordan sandhu',
];

/** Haryanvi singers whose name holds a language word ("Raju Punjabi" sings Haryanvi): the name alone does not mark a song. */
const NAMES_WITH_LANGUAGE_WORDS = ['raju punjabi'];

const words = (s: string): string => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
const WORD_RE = new RegExp(` (${OTHER_LANGUAGE_WORDS.join('|')}) `);

/** Why a track is in a language SAHU MUSIC does not carry, or null when it is fine. */
export function otherLanguage(t: Pick<Track, 'title' | 'artist' | 'album' | 'tags' | 'genre' | 'language'>): string | null {
  const code = (t.language ?? '').toLowerCase().split(/[-_]/)[0];
  if (code && !ALLOWED_CODES.has(code)) return `language:${code}`;
  if (OTHER_SCRIPT.test(t.title)) return 'script';
  const raw = `${t.title} ${t.artist} ${t.album ?? ''} ${t.tags ?? ''} ${t.genre ?? ''}`;
  const text = NAMES_WITH_LANGUAGE_WORDS.reduce((x, n) => x.replaceAll(` ${n} `, ' '), words(raw));
  const named = WORD_RE.exec(text);
  if (named) return `named:${named[1]}`;
  if (OTHER_LANGUAGE_DEVANAGARI.some((w) => raw.includes(w))) return 'named';
  const singer = OTHER_LANGUAGE_ARTISTS.find((a) => text.includes(` ${a} `));
  if (singer) return `artist:${singer}`;
  return null;
}

export const isAllowedLanguage = (t: Track): boolean => otherLanguage(t) === null;
