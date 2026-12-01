/** Text layout helpers for card faces, kept free of canvas and three.js so they can be unit tested. */

const ARABIC_SCRIPT = /\p{Script=Arabic}/u;
/** Tashkeel / harakat and Quranic annotation marks that extend above and below Arabic baselines. */
const ARABIC_DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/u;
const RTL_SCRIPTS =
  /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}\p{Script=Samaritan}\p{Script=Mandaic}]/u;
/** First strong directional character: letters plus explicit Unicode directional marks (ALM, LRM, RLM). */
const STRONG_CHAR = /[\p{L}\u061C\u200E\u200F]/u;
const WHITESPACE = /^\s+$/u;
const OPENING_PUNCTUATION = /^[\p{Ps}\p{Pi}]+$/u;
const PUNCTUATION = /^\p{P}+$/u;
const STRAIGHT_QUOTE = /^["']+$/;

/** True when the text contains any Arabic-script character (letters, diacritics, digits or punctuation). */
export function hasArabic(text: string): boolean {
  return ARABIC_SCRIPT.test(text);
}

/** True when the text contains Arabic diacritics (tashkeel / harakat) needing extra line height. */
export function hasArabicDiacritics(text: string): boolean {
  return ARABIC_DIACRITICS.test(text);
}

/** Direction of the first strong character, like `dir="auto"`. */
export function isRtl(text: string): boolean {
  const first = text.match(STRONG_CHAR);
  if (first) {
    const ch = first[0];
    return ch === '\u061C' || ch === '\u200F' || RTL_SCRIPTS.test(ch);
  }
  return ARABIC_SCRIPT.test(text);
}

const wordSegmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'word' }) : null;
const graphemeSegmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

/**
 * Splits a paragraph into breakable runs and whitespace: opening brackets/quotes stay with what
 * follows them, while closing and trailing punctuation (including Arabic `،`, `؛`, `؟`) stays with
 * what precedes it.
 */
function units(paragraph: string): string[] {
  const raw = wordSegmenter ? Array.from(wordSegmenter.segment(paragraph), ({ segment }) => segment) : paragraph.split(/(\s+)/).filter(Boolean);
  const out: string[] = [];
  let current = '';
  let prefix = '';

  const flushCurrent = () => {
    if (current) {
      out.push(current);
      current = '';
    }
  };
  const flushPrefix = () => {
    if (prefix) {
      out.push(prefix);
      prefix = '';
    }
  };

  for (const segment of raw) {
    if (!segment) continue;
    if (WHITESPACE.test(segment)) {
      flushCurrent();
      flushPrefix();
      out.push(segment);
    } else if (OPENING_PUNCTUATION.test(segment)) {
      flushCurrent();
      prefix += segment;
    } else if (PUNCTUATION.test(segment)) {
      if (current) current += segment;
      else if (STRAIGHT_QUOTE.test(segment)) prefix += segment;
      else {
        current = prefix + segment;
        prefix = '';
      }
    } else {
      flushCurrent();
      current = prefix + segment;
      prefix = '';
    }
  }
  flushCurrent();
  flushPrefix();
  return out;
}

function graphemes(text: string): string[] {
  return graphemeSegmenter ? Array.from(graphemeSegmenter.segment(text), ({ segment }) => segment) : Array.from(text);
}

export interface WrapOptions {
  /** Break a single word between graphemes when it exceeds the line width (default true). */
  splitLongWords?: boolean;
}

export interface WrappedLine {
  text: string;
  rtl: boolean;
}

/**
 * Greedy line breaking per paragraph, carrying each paragraph's own RTL direction so mixed
 * Arabic/English multi-line cards keep each line's punctuation and bidi order intact.
 */
export function wrapLines(text: string, width: number, measure: (line: string, rtl: boolean) => number, options: WrapOptions = {}): WrappedLine[] {
  const { splitLongWords = true } = options;
  const fallbackRtl = isRtl(text);
  const lines: WrappedLine[] = [];

  for (const paragraph of text.split('\n')) {
    const rtl = STRONG_CHAR.test(paragraph) || ARABIC_SCRIPT.test(paragraph) ? isRtl(paragraph) : fallbackRtl;
    let line = '';
    const push = () => {
      lines.push({ text: line.trim(), rtl });
      line = '';
    };
    for (const unit of units(paragraph)) {
      if (WHITESPACE.test(unit)) {
        if (line) line += unit;
        continue;
      }
      const candidate = line + unit;
      if (!line.trim() || measure(candidate.trim(), rtl) <= width) {
        line = candidate;
      } else {
        push();
        line = unit;
      }
      if (splitLongWords && measure(line.trim(), rtl) > width) {
        // Too wide even on its own line: break it between grapheme clusters.
        const prefix = line.slice(0, line.length - unit.length);
        line = prefix;
        for (const grapheme of graphemes(unit)) {
          if (line.trim() && measure((line + grapheme).trim(), rtl) > width) push();
          line += grapheme;
        }
      }
    }
    push();
  }
  return lines;
}

/**
 * Greedy line breaking at word boundaries. A piece wider than the whole line is split
 * between graphemes so long words and URLs still fit.
 */
export function wrapText(text: string, width: number, measure: (text: string) => number, options?: WrapOptions): string[] {
  return wrapLines(text, width, (line) => measure(line), options).map((line) => line.text);
}
