import { describe, expect, it } from 'vitest';
import type { Track } from '@sahu/models';
import { isAllowedLanguage, isOriginalSong, otherLanguage, notOriginal, rankSearch } from '@sahu/api';

const t = (title: string, extra: Partial<Track> = {}): Track =>
  ({
    provider: 'youtube',
    providerTrackId: title,
    title,
    artist: 'Someone',
    artwork: null,
    streamUrl: 'https://www.youtube.com/watch?v=x',
    duration: 240,
    rights: { status: 'approved', streamingPermitted: true, commercialUse: 'unconfirmed', advertising: 'unconfirmed', license: null, basis: '' },
    ...extra,
  }) as Track;

describe('languages', () => {
  it('keeps Hindi, Haryanvi, Pahadi and English songs', () => {
    for (const s of [
      t('Kesariya - Brahmastra | Arijit Singh'),
      t('52 Gaj Ka Daman | Renuka Panwar | Haryanvi Song'),
      t('Fyonladiya | Garhwali Song | Pahadi'),
      t('Kumaoni Song Bedu Pako'),
      t('Shape of You - Ed Sheeran', { language: 'en' }),
      t('तेरी मिट्टी', { language: 'hi' }),
      t('Himachali Nati Non Stop'),
    ]) expect(isAllowedLanguage(s), s.title).toBe(true);
  });

  it('leaves out Bhojpuri, Punjabi, Tamil, Telugu and other languages', () => {
    expect(otherLanguage(t('Lollipop Lagelu | Bhojpuri Song'))).toMatch(/bhojpuri/);
    expect(otherLanguage(t('Raja Ji', { artist: 'Khesari Lal Yadav' }))).toMatch(/khesari/);
    expect(otherLanguage(t('Pawan Singh New Song'))).toMatch(/pawan singh/);
    expect(otherLanguage(t('भोजपुरी गाना'))).not.toBeNull();
    expect(otherLanguage(t('New Punjabi Song 2026'))).toMatch(/punjabi/);
    // Raju Punjabi is a Haryanvi singer: his name alone does not make a song Punjabi
    expect(otherLanguage(t('Desi Desi Na Bolya Kar | Raju Punjabi | Haryanvi Song'))).toBeNull();
    expect(otherLanguage(t('Raju Punjabi new Punjabi song'))).toMatch(/punjabi/);
    expect(otherLanguage(t('Arabic Kuthu', { language: 'ta' }))).toBe('language:ta');
    expect(otherLanguage(t('Naatu Naatu (తెలుగు)'))).toBe('script');
    expect(otherLanguage(t('Zingaat | Marathi'))).toMatch(/marathi/);
  });
});

describe('original songs only', () => {
  it('leaves out ringtones, instrumentals, unplugged, covers, remixes and clips', () => {
    for (const title of [
      'Tum Hi Ho Ringtone',
      'Kesariya Instrumental',
      'Tum Hi Ho (Unplugged)',
      'Kesariya cover by Ritu',
      'Apna Bana Le Remix',
      'Bollywood Mashup 2026',
      'Raataan Lambiyan Lofi',
      'Pasoori slowed + reverb',
      'Tere Vaaste Flute Version',
      'Kesariya Piano Version',
      'Jhoome Jo Pathaan Karaoke',
      'Animal Teaser',
    ]) expect(isOriginalSong(t(title)), title).toBe(false);
    expect(notOriginal(t('Short clip', { duration: 30 }))).toBe('too short');
  });

  it('keeps the real songs, including names that contain DJ', () => {
    for (const title of ['Kesariya - Official Video', 'DJ Waley Babu', 'Tum Hi Ho', 'Teri Mitti - Kesari'])
      expect(isOriginalSong(t(title)), title).toBe(true);
    expect(isOriginalSong(t('Bollywood Radio', { live: true, duration: 0 }))).toBe(true);
  });
});

describe('search ranking: most played first', () => {
  it('among songs matching the typed word, the one played most on YouTube comes first', () => {
    const found = rankSearch('kesariya', [
      t('Kesariya Song New Upload', { playCount: 1_200 }),
      t('Kesariya - Brahmastra | Arijit Singh', { playCount: 650_000_000, official: true }),
      t('Kesariya Tera Ishq Hai Piya', { playCount: 2_000_000 }),
    ]);
    expect(found[0].title).toBe('Kesariya - Brahmastra | Arijit Singh');
    expect(found[1].title).toBe('Kesariya Tera Ishq Hai Piya');
  });
});

import { languageOf, similarTracks } from '@sahu/api';

describe('more like this', () => {
  it('knows the language of a song', () => {
    expect(languageOf(t('52 Gaj Ka Daman', { artist: 'Renuka Panwar' }))).toBe('haryanvi');
    expect(languageOf(t('Bedu Pako Baramasa | Kumaoni Song'))).toBe('pahadi');
    expect(languageOf(t('Kesariya', { artist: 'Arijit Singh' }))).toBe('hindi');
    expect(languageOf(t('Shape of You', { artist: 'Ed Sheeran', language: 'en' }))).toBe('english');
  });

  it('follows a song with songs in the same language, same singer first', () => {
    const now = t('Teri Lat Lag Jagi', { artist: 'Masoom Sharma' });
    const pool = [
      t('Kesariya', { artist: 'Arijit Singh', playCount: 900_000_000 }),
      t('Tu Cheez Lajawab', { artist: 'Pranjal Dahiya' }),
      t('Khatarnaak', { artist: 'Masoom Sharma' }),
      t('Shape of You', { artist: 'Ed Sheeran', language: 'en' }),
      t('Haryanvi Hit', { artist: 'Ajay Hooda' }),
      t('Teri Lat Lag Jagi', { artist: 'Masoom Sharma' }),
    ];
    const next = similarTracks(now, pool, 3).map((x) => x.title);
    expect(next[0]).toBe('Khatarnaak');
    expect(next).not.toContain('Teri Lat Lag Jagi');
    expect(next.slice(0, 3).every((n) => ['Khatarnaak', 'Tu Cheez Lajawab', 'Haryanvi Hit'].includes(n))).toBe(true);
  });
});

describe('no fake versions, tunes or music-only uploads', () => {
  it('leaves them out but keeps songs whose name has the Hindi word "tune"', () => {
    for (const title of ['Kesariya Acoustic', 'Tum Hi Ho Sitar Dhun', 'Raghupati Raghav (Music Only)', 'Lag Ja Gale Tribute', 'Kesariya AI Cover', 'Om Shanti Om Sleep Music'])
      expect(isOriginalSong(t(title)), title).toBe(false);
    expect(isOriginalSong(t('Tune Maari Entriyaan'))).toBe(true);
  });
});
