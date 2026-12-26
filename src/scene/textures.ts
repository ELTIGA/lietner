import * as THREE from 'three';

import type { Box } from '../domain/types';
import { MASTERED } from '../domain/types';
import { t } from '../strings';
import { PAINT } from './layout';
import type { WrappedLine } from './wrap';
import { hasArabic, hasArabicDiacritics, wrapLines } from './wrap';

/** Noto Naskh Arabic for Arabic and Readex Pro for Latin (both self-hosted); the rest cover other scripts. */
export const CARD_FONT =
  '"Noto Naskh Arabic", "Readex Pro Variable", "Noto Sans", "Noto Sans Hebrew", "Noto Sans CJK SC", "Noto Sans Thai", "Hiragino Sans", "PingFang SC", system-ui, sans-serif';
export const LABEL_FONT = '"Readex Pro Variable", system-ui, sans-serif';

const PAPER = '#fffefb';
const INK = '#14203a';

let maxAnisotropy = 1;
export function setMaxAnisotropy(value: number): void {
  maxAnisotropy = value;
}

export function maxTextureAnisotropy(): number {
  return maxAnisotropy;
}

export function canvasTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = maxAnisotropy;
  return texture;
}

/** One white pixel, standing in until there is a face to draw. */
export function blankTexture(): THREE.DataTexture {
  const texture = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/**
 * A question card filed behind others, where only its top shows: a paper edge, then its box's colour, darker where
 * the card in front begins, so a full box still reads as separate cards.
 */
export function stripeTexture(box: Box): THREE.DataTexture {
  const rows = 256;
  const stripe = Math.round((rows * STRIPE) / CARD_H);
  const edge = 1;
  const fill = Number.parseInt(PAINT[box].fill.slice(1), 16);
  const data = new Uint8Array(rows * 4).fill(255);
  for (let i = edge; i < stripe; i++) {
    const light = 1 - 0.55 * Math.min(1, (i - edge) / 8);
    data.set(
      [fill >> 16, (fill >> 8) & 255, fill & 255].map((channel) => channel * light),
      (rows - 1 - i) * 4,
    );
  }
  const texture = new THREE.DataTexture(data, 1, rows);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Waits for web fonts (including the Arabic subset) so canvas text never falls back to a default face. The weight has
 * to be the one cards are drawn in: Arabic has a file per weight.
 */
export async function loadFonts(): Promise<void> {
  try {
    await Promise.all([document.fonts.load(`${TEXT_WEIGHT} 64px ${CARD_FONT}`), document.fonts.load(`${TEXT_WEIGHT} 64px ${CARD_FONT}`, 'أ')]);
    await document.fonts.ready;
  } catch (error) {
    console.error('Font loading failed, using fallbacks', error);
  }
}

export type CardSide = 'front' | 'back';

/** Card faces are laid out on this grid, then drawn at the resolution the screen needs. */
const CARD_W = 1024;
const CARD_H = 630;
/** Height of the coloured band along the top of a question card. */
const STRIPE = 26;
const PADDING = 84;
const MAX_FONT_SIZE = 124;
const MIN_WORD_FONT_SIZE = 24;
const MIN_FALLBACK_FONT_SIZE = 20;
const TEXT_WEIGHT = 500;

/**
 * One face of an index card. The question is white stock with a tab in its box's colour; the answer turns the whole
 * card that colour. `cssWidth` is how wide the card is shown, so the text is sharp without oversized textures.
 */
export function drawCardFace(text: string, side: CardSide, box: Box, cssWidth: number): THREE.CanvasTexture {
  const scale = Math.min(2, Math.max(0.75, (cssWidth * Math.min(window.devicePixelRatio, 2)) / CARD_W));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(CARD_W * scale);
  canvas.height = Math.round(CARD_H * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);
  const paint = PAINT[box];
  const front = side === 'front';
  ctx.fillStyle = front ? PAPER : paint.fill;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  if (front) {
    ctx.fillStyle = paint.fill;
    ctx.fillRect(0, 0, CARD_W, STRIPE);
  }

  const ink = front ? INK : paint.ink;
  ctx.textBaseline = 'alphabetic';
  // About 15 CSS pixels, whatever size the card is read at.
  ctx.font = `500 ${Math.min(40, Math.max(16, (15 * CARD_W) / cssWidth))}px ${LABEL_FONT}`;
  ctx.textAlign = 'left';
  ctx.fillStyle = ink;
  ctx.globalAlpha = front ? 0.62 : 1;
  ctx.fillText(front ? t.card.question : t.card.answer, 52, 84);
  ctx.textAlign = 'right';
  ctx.fillText(t.card.box(box), CARD_W - 52, 84);
  ctx.globalAlpha = 1;

  // Centred on the card, so the text also clears the rim when the card stands in its box.
  const top = 104;
  fitText(ctx, text, ink, PADDING, top, CARD_W - PADDING * 2, CARD_H - top * 2);
  return canvasTexture(canvas);
}

interface FittedBlock {
  size: number;
  lines: WrappedLine[];
}

function fitText(ctx: CanvasRenderingContext2D, text: string, ink: string, x: number, y: number, width: number, height: number): void {
  const arabic = hasArabic(text);
  // Arabic glyphs and stacked diacritics (tashkeel) need taller lines than Latin to avoid collisions.
  const lineRatio = hasArabicDiacritics(text) ? 1.65 : arabic ? 1.55 : 1.22;
  if (arabic && 'lang' in ctx) (ctx as CanvasRenderingContext2D & { lang?: string }).lang = 'ar';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const measureLine = (line: string, rtl: boolean): TextMetrics => {
    ctx.direction = rtl ? 'rtl' : 'ltr';
    return ctx.measureText(line);
  };
  const measureWidth = (line: string, rtl: boolean): number => measureLine(line, rtl).width;

  const tryFit = (minSize: number, splitLongWords: boolean): FittedBlock | null => {
    for (let size = MAX_FONT_SIZE; size >= minSize; size -= 4) {
      ctx.font = `${TEXT_WEIGHT} ${size}px ${CARD_FONT}`;
      const lines = wrapLines(text, width, measureWidth, { splitLongWords });
      if (!lines.every((line) => measureWidth(line.text, line.rtl) <= width)) continue;
      const lineHeight = size * lineRatio;
      const first = lines[0];
      const last = lines[lines.length - 1];
      const topAscent = first?.text ? measureLine(first.text, first.rtl).actualBoundingBoxAscent : 0;
      const bottomDescent = last?.text ? measureLine(last.text, last.rtl).actualBoundingBoxDescent : 0;
      const boxHeight = lines.length * lineHeight;
      const inkHeight = lines.length > 0 && (topAscent > 0 || bottomDescent > 0) ? (lines.length - 1) * lineHeight + topAscent + bottomDescent : boxHeight;
      if (Math.max(boxHeight, inkHeight) <= height) return { size, lines };
    }
    return null;
  };

  // Shrink before splitting words so cursive Arabic words stay connected instead of breaking mid-word.
  let fitted = tryFit(MIN_WORD_FONT_SIZE, false) ?? tryFit(MIN_FALLBACK_FONT_SIZE, true);
  if (!fitted) {
    ctx.font = `${TEXT_WEIGHT} ${MIN_FALLBACK_FONT_SIZE}px ${CARD_FONT}`;
    fitted = { size: MIN_FALLBACK_FONT_SIZE, lines: wrapLines(text, width, measureWidth, { splitLongWords: true }) };
  }

  ctx.font = `${TEXT_WEIGHT} ${fitted.size}px ${CARD_FONT}`;
  const lineHeight = fitted.size * lineRatio;
  let blockTop = y + (height - fitted.lines.length * lineHeight) / 2;

  // Keep tall ascenders / tashkeel clear of the top rule and deep descenders clear of the bottom edge.
  const first = fitted.lines[0];
  const last = fitted.lines[fitted.lines.length - 1];
  const firstAscent = first?.text ? measureLine(first.text, first.rtl).actualBoundingBoxAscent : 0;
  const lastDescent = last?.text ? measureLine(last.text, last.rtl).actualBoundingBoxDescent : 0;
  if (firstAscent > 0) {
    const topOverflow = y - (blockTop + lineHeight * 0.5 - firstAscent);
    if (topOverflow > 0) blockTop += topOverflow;
  }
  if (lastDescent > 0) {
    const bottomOverflow = blockTop + lineHeight * (fitted.lines.length - 0.5) + lastDescent - (y + height);
    if (bottomOverflow > 0) {
      const maxShift = firstAscent > 0 ? Math.max(0, blockTop + lineHeight * 0.5 - firstAscent - y) : bottomOverflow;
      blockTop -= Math.min(bottomOverflow, maxShift);
    }
  }

  ctx.fillStyle = ink;
  for (const [index, line] of fitted.lines.entries()) {
    ctx.direction = line.rtl ? 'rtl' : 'ltr';
    ctx.fillText(line.text, x + width / 2, blockTop + lineHeight * (index + 0.5));
  }
}

/** Canvas pixels for the lettering on a block; the shape matches LABEL in desk.ts. */
export const LABEL_SIZE = { width: 700, height: 290 } as const;
/** Room beside the thumb notch for the number on the left and the count on the right. */
const LABEL_SIDE = 192;

/** Lettering for the front of a block: its number and how many cards it holds either side of the notch, how often they come due below. */
export function drawBoxLabel(canvas: HTMLCanvasElement, box: Box, count: number): void {
  const ctx = canvas.getContext('2d')!;
  const { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);
  // Only the alpha is used: the block's shader mixes in the paint colour.
  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  const baseline = 158;
  ctx.font = `700 210px ${LABEL_FONT}`;
  if (box === MASTERED) drawStar(ctx, 80, 86, 80);
  else ctx.fillText(String(box), 0, baseline);
  ctx.textAlign = 'right';
  const digits = String(count);
  ctx.font = `500 128px ${LABEL_FONT}`;
  const size = Math.min(128, (128 * LABEL_SIDE) / ctx.measureText(digits).width);
  ctx.font = `500 ${size}px ${LABEL_FONT}`;
  ctx.fillText(digits, width - 4, baseline);
  ctx.textAlign = 'center';
  ctx.font = `500 90px ${LABEL_FONT}`;
  ctx.fillText(t.desk.rhythm(box), width / 2, height - 24);
}

function drawStar(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const angle = (i * Math.PI) / 5 - Math.PI / 2;
    const r = i % 2 ? radius * 0.46 : radius;
    ctx.lineTo(x + Math.cos(angle) * r, y + Math.sin(angle) * r);
  }
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.lineWidth = radius * 0.16;
  ctx.strokeStyle = '#ffffff';
  ctx.fill();
  ctx.stroke();
}
