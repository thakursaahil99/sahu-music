import type { Track } from '@sahu/models';

/**
 * ORIGINAL SONGS ONLY. Listeners want the real song, not a ringtone, an instrumental, a cover
 * or a remix of it. A track is left out when its title (or tags) says it is one of these,
 * or when it is too short to be a song. Live radio is exempt (a station, not a single song).
 */
const NOT_ORIGINAL = [
  'ringtone', 'ring tone', 'tone', 'tones', 'bgm', 'background music', 'instrumental', 'karaoke', 'unplugged', 'cover', 'covered by',
  'cover song', 'remix', 'remixed', 'mashup', 'mash up', 'lofi', 'lo fi', 'slowed', 'reverb', 'sped up', 'speed up', 'nightcore',
  '8d', '8d audio', '16d', 'flute', 'piano version', 'guitar version', 'violin', 'saxophone', 'whistle', 'humming', 'status video',
  'whatsapp status', 'shorts', 'dj remix', 'dj mix', 'dholki', 'jhankar', 'female version', 'male version', 'sad version', 'reprise',
  'type beat', 'tutorial', 'lesson', 'chords', 'reaction', 'parody', 'spoof', 'teaser', 'glimpse',
  'trailer', 'promo', 'making of', 'behind the scenes', 'interview', 'dialogue', 'dialogues', 'ringtones', 'extended mix', 'club mix', 'radio edit', 'jukebox', 'nonstop', 'non stop', 'hits mix', 'mix by', 'mp3', 'mp3 320k', '320k', '128k', '70k', 'audio jukebox',
  'acoustic', 'acapella', 'a cappella', 'rendition', 'tribute', 'cover version', 'unplugged version', 'fan made', 'fanmade', 'ai cover', 'ai song',
  'sitar', 'santoor', 'shehnai', 'harmonium', 'tabla', 'dhun', 'music only', 'only music', 'without lyrics', 'no vocals', 'theme music', 'bgm music',
  'humming version', 'whistle version', 'cinematic version', 'orchestral', 'symphony', 'study music', 'sleep music', 'meditation music', 'relaxing music',
];
const PHRASE = new RegExp(` (${NOT_ORIGINAL.join('|')}) `);

const clean = (s: string): string => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

/** Shortest and longest length of a single song, in seconds. */
export const SONG_MIN_SECONDS = 90;
export const SONG_MAX_SECONDS = 15 * 60;

/** Why this is not an original song (ringtone, cover, remix…), or null when it is. */
export function notOriginal(t: Pick<Track, 'title' | 'tags' | 'duration' | 'live' | 'preview' | 'provider'>): string | null {
  // radio stations, opt-in preview clips and the built-in demo audio are not judged as songs
  if (t.live || t.preview || t.provider === 'demo') return null;
  if (t.duration > 0 && t.duration < SONG_MIN_SECONDS) return 'too short';
  if (t.duration > SONG_MAX_SECONDS) return 'too long (a mix or a full album)';
  const hit = PHRASE.exec(clean(t.title));
  if (hit) return hit[1];
  return null;
}

export const isOriginalSong = (t: Track): boolean => notOriginal(t) === null;
