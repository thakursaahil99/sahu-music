import { describe, expect, it } from 'vitest';
import { CATEGORIES, ERAS, LANGUAGES, formatCount, formatDuration, getCategory, isSafeId, isValidEmail, sanitizeQuery, validatePassword, validateTitle } from '../src';

describe('categories', () => {
  it('has the four languages first, and no other languages', () => {
    expect(LANGUAGES.map((c) => c.name)).toEqual(['Hindi', 'Haryanvi', 'Pahadi', 'English']);
    expect(CATEGORIES.some((c) => /punjabi|bhojpuri|lofi/i.test(c.slug + c.name))).toBe(false);
    const names = CATEGORIES.map((c) => c.name);
    for (const n of ['Romantic', 'Sad', 'Party', 'Purane Gaane', '1990 – 2000', 'Bhajan', 'Trending in India']) {
      expect(names).toContain(n);
    }
  });

  it('has a category for every decade from the 1930s to today, oldest first', () => {
    expect(ERAS.map((c) => c.name)).toEqual(['1930 – 1950', '1950 – 1960', '1960 – 1970', '1970 – 1980', '1980 – 1990', '1990 – 2000', '2000 – 2010', '2010 – 2020', '2020 – 2026']);
  });

  it('has unique slugs and a live-data strategy for each', () => {
    expect(new Set(CATEGORIES.map((c) => c.slug)).size).toBe(CATEGORIES.length);
    expect(getCategory('haryanvi')?.strategy).toMatchObject({ kind: 'search', youtube: ['haryanvi songs'] });
    expect(getCategory('nope')).toBeUndefined();
  });
});

describe('validation', () => {
  it('sanitizes search input', () => {
    expect(sanitizeQuery('  hindi \n\t songs\u0000 ')).toBe('hindi songs');
    expect(sanitizeQuery('x'.repeat(200))).toHaveLength(80);
  });

  it('validates email, password, titles and ids', () => {
    expect(isValidEmail('a@b.co')).toBe(true);
    expect(isValidEmail('a@b')).toBe(false);
    expect(validatePassword('short1')).toBeTruthy();
    expect(validatePassword('longenough')).toBeTruthy();
    expect(validatePassword('longenough1')).toBeNull();
    expect(validateTitle('   ')).toBeTruthy();
    expect(validateTitle('My playlist')).toBeNull();
    expect(isSafeId('AbC_12-3')).toBe(true);
    expect(isSafeId('../x')).toBe(false);
    expect(isSafeId('')).toBe(false);
  });
});

describe('formatting', () => {
  it('formats durations and counts', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(3725)).toBe('1:02:05');
    expect(formatDuration(NaN)).toBe('0:00');
    expect(formatCount(999)).toBe('999');
    expect(formatCount(1500)).toBe('1.5K');
    expect(formatCount(2_000_000)).toBe('2M');
  });
});
