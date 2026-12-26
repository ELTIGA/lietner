import * as THREE from 'three';

import { isDark } from '../theme';
import nightUrl from './assets/lamp-pool.webp?url';
import dayUrl from './assets/sun-window.webp?url';

export type ThemeName = 'day' | 'night';

export interface Theme {
  /** Paint on the wall, and the colour the page fades to. */
  wall: string;
  /** Colour and strength of the baked skylight. */
  sky: string;
  skyStrength: number;
  /** The one direct light: sun through a window by day, a desk lamp at night. */
  key: string;
  keyStrength: number;
  keyPosition: Record<'landscape' | 'portrait', [number, number, number]>;
  /** What the light passes through (window bars, lampshade), projected onto the scene. */
  mask: string;
  /** Brightness of paper held up to be read. */
  paper: number;
}

export const THEMES: Record<ThemeName, Theme> = {
  day: {
    wall: '#e8ecf2',
    sky: '#dfe9f7',
    skyStrength: 0.74,
    key: '#ffecd2',
    keyStrength: 2.9,
    keyPosition: { landscape: [-13, 13.5, 17], portrait: [-11, 17, 15] },
    mask: dayUrl,
    paper: 1,
  },
  night: {
    wall: '#6a7dc0',
    sky: '#8296d8',
    skyStrength: 0.2,
    key: '#ffd6a3',
    keyStrength: 4.4,
    keyPosition: { landscape: [-8, 17, 14], portrait: [-7, 19, 13] },
    mask: nightUrl,
    paper: 0.86,
  },
};

/** The desk follows the same light or dark setting as the page around it. */
export function currentTheme(): ThemeName {
  return isDark() ? 'night' : 'day';
}

/** What the light passes through in both themes, so switching between them never waits for a file. */
export function loadMasks(): Promise<THREE.Texture[]> {
  return Promise.all(Object.values(THEMES).map(({ mask }) => loadMask(mask)));
}

const masks = new Map<string, Promise<THREE.Texture>>();

export function loadMask(url: string): Promise<THREE.Texture> {
  let mask = masks.get(url);
  if (!mask) {
    mask = new THREE.TextureLoader().loadAsync(url).then((texture) => {
      texture.generateMipmaps = false;
      texture.minFilter = THREE.LinearFilter;
      return texture;
    });
    masks.set(url, mask);
  }
  return mask;
}
