import type { Box } from '../domain/types';
import { MASTERED } from '../domain/types';
import spec from './deskLayout.json';
import type { LayoutMode } from './views';

/** Sizes, positions and colours shared with the Blender build (assets/blender/build_desk.py). */
export const CARD_SIZE = spec.card;
export const TOWER = spec.tower;

export const BOXES: readonly Box[] = [1, 2, 3, 4, 5, MASTERED];

export function towerHeight(box: Box): number {
  return spec.heights[box - 1]!;
}

export function towerPosition(box: Box, mode: LayoutMode): { x: number; z: number } {
  const [x, z] = spec[mode].positions[box - 1] as [number, number];
  return { x, z };
}

export function roomSize(mode: LayoutMode): { wallZ: number; deskFront: number; halfWidth: number; wallHeight: number } {
  return spec[mode];
}

export interface BoxPaint {
  /** Lacquer colour. In the interface, colour always means a box. */
  fill: string;
  /** Lettering that stays readable on `fill`. */
  ink: string;
}

const INK = '#14203a';
const WHITE = '#ffffff';

export const PAINT: Record<Box, BoxPaint> = {
  1: { fill: spec.colors[0]!, ink: WHITE },
  2: { fill: spec.colors[1]!, ink: INK },
  3: { fill: spec.colors[2]!, ink: WHITE },
  4: { fill: spec.colors[3]!, ink: INK },
  5: { fill: spec.colors[4]!, ink: WHITE },
  6: { fill: spec.colors[5]!, ink: INK },
};
