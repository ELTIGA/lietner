import { describe, expect, it } from 'vitest';

import { hasArabic, hasArabicDiacritics, isRtl, wrapLines, wrapText } from './wrap';

// One unit per code point keeps the expectations readable.
const measure = (text: string) => Array.from(text).length;

describe('wrapText', () => {
  it('breaks between words', () => {
    expect(wrapText('the quick brown fox', 10, measure)).toEqual(['the quick', 'brown fox']);
  });

  it('keeps explicit line breaks', () => {
    expect(wrapText('one\ntwo', 10, measure)).toEqual(['one', 'two']);
  });

  it('keeps punctuation with the word before it', () => {
    expect(wrapText('hello, world', 6, measure)).toEqual(['hello,', 'world']);
  });

  it('keeps Arabic punctuation attached to the right side of words', () => {
    expect(wrapText('مرحبا، كيف حالك؟', 10, measure)).toEqual(['مرحبا، كيف', 'حالك؟']);
    expect(wrapText('كلمة «كتاب» (مفرد)؟', 10, measure)).toEqual(['كلمة', '«كتاب»', '(مفرد)؟']);
    expect(wrapText('ما معنى "كتاب"؟', 10, measure)).toEqual(['ما معنى', '"كتاب"؟']);
  });

  it('keeps long cursive Arabic words intact when splitLongWords is false', () => {
    const word = 'الاستقلالية';
    expect(wrapText(word, 6, measure, { splitLongWords: false })).toEqual([word]);
  });

  it('never splits Arabic tashkeel away from its base letter when breaking a very long word', () => {
    const vocalized = 'السَّلَامُ';
    const lines = wrapText(vocalized, 2, (text) => (text ? Array.from(new Intl.Segmenter().segment(text)).length : 0));
    expect(lines.join('')).toBe(vocalized);
    // No line may start with a combining diacritic mark.
    expect(lines.every((line) => !/^[\u064B-\u065F\u0670]/.test(line))).toBe(true);
  });

  it('breaks Chinese at word boundaries without spaces', () => {
    const lines = wrapText('我喜欢学习中文和日语', 4, measure);
    expect(lines.join('')).toBe('我喜欢学习中文和日语');
    expect(lines.every((line) => measure(line) <= 4)).toBe(true);
    expect(lines.length).toBeGreaterThan(2);
  });

  it('breaks Thai at word boundaries', () => {
    const text = 'ฉันชอบเรียนภาษาไทย';
    const lines = wrapText(text, 8, measure);
    expect(lines.join('')).toBe(text);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.every((line) => measure(line) <= 8)).toBe(true);
  });

  it('splits a word longer than the line between characters', () => {
    expect(wrapText('abcdefghij', 4, measure)).toEqual(['abcd', 'efgh', 'ij']);
  });

  it('never splits a grapheme cluster', () => {
    const family = '👨‍👩‍👧';
    expect(wrapText(`${family}${family}`, 1, (text) => (text ? Array.from(new Intl.Segmenter().segment(text)).length : 0))).toEqual([family, family]);
  });
});

describe('wrapLines', () => {
  it('assigns direction per paragraph on mixed Arabic and English cards', () => {
    const lines = wrapLines('السَّلَامُ عَلَيْكُمْ\nPeace be upon you!', 40, (line) => measure(line));
    expect(lines).toEqual([
      { text: 'السَّلَامُ عَلَيْكُمْ', rtl: true },
      { text: 'Peace be upon you!', rtl: false },
    ]);
  });

  it('inherits card direction for neutral paragraphs', () => {
    const lines = wrapLines('السؤال الأول\n2026', 40, (line) => measure(line));
    expect(lines).toEqual([
      { text: 'السؤال الأول', rtl: true },
      { text: '2026', rtl: true },
    ]);
  });
});

describe('isRtl and Arabic helpers', () => {
  it('detects the direction of the first strong character', () => {
    expect(isRtl('مرحبا')).toBe(true);
    expect(isRtl('١. السَّلَامُ عَلَيْكُمْ')).toBe(true);
    expect(isRtl('\u200Fhello')).toBe(true);
    expect(isRtl('\u200Eمرحبا')).toBe(false);
    expect(isRtl('١٢٣؟')).toBe(true);
    expect(isRtl('שלום')).toBe(true);
    expect(isRtl('123 שלום')).toBe(true);
    expect(isRtl('hello שלום')).toBe(false);
    expect(isRtl('你好')).toBe(false);
    expect(isRtl('42')).toBe(false);
  });

  it('detects Arabic script and diacritics (tashkeel)', () => {
    expect(hasArabic('مرحبا')).toBe(true);
    expect(hasArabic('What is كتاب؟')).toBe(true);
    expect(hasArabic('١٢٣')).toBe(true);
    expect(hasArabic('hello')).toBe(false);

    expect(hasArabicDiacritics('السَّلَامُ عَلَيْكُمْ')).toBe(true);
    expect(hasArabicDiacritics('السلام عليكم')).toBe(false);
    expect(hasArabicDiacritics('café')).toBe(false);
  });
});
