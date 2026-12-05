import * as THREE from 'three';

import { maxTextureAnisotropy } from './textures';
import color1k from './textures/dark-wood-1k-color.webp?url';
import normal1k from './textures/dark-wood-1k-normal.webp?url';
import roughness1k from './textures/dark-wood-1k-roughness.webp?url';
import color2k from './textures/dark-wood-2k-color.webp?url';
import normal2k from './textures/dark-wood-2k-normal.webp?url';
import roughness2k from './textures/dark-wood-2k-roughness.webp?url';

/**
 * Photo-scanned "Dark Wood" by Poly Haven (CC0): https://polyhaven.com/a/dark_wood
 * One tile covers 2 m of real wood. A 5-inch index card is 1.3 units, so a unit is ~10 cm.
 */
export const WOOD_TILE = 20;

export interface WoodMaps {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
}

const SETS = {
  '1k': { color: color1k, normal: normal1k, roughness: roughness1k },
  '2k': { color: color2k, normal: normal2k, roughness: roughness2k },
} as const;

/**
 * Loads the wood maps: 2K on large mouse-driven screens, 1K on phones. The 1K set is precached by the
 * service worker, so it is also the fallback when the 2K set can't be fetched offline. Null when neither loads.
 */
export async function loadWood(): Promise<WoodMaps | null> {
  const large = window.matchMedia('(min-width: 1024px) and (pointer: fine)').matches;
  for (const size of large ? (['2k', '1k'] as const) : (['1k'] as const)) {
    try {
      return await loadSet(SETS[size]);
    } catch (error) {
      console.warn(`Desk wood (${size}) failed to load`, error);
    }
  }
  return null;
}

async function loadSet(urls: (typeof SETS)[keyof typeof SETS]): Promise<WoodMaps> {
  const loader = new THREE.TextureLoader();
  const [map, normalMap, roughnessMap] = await Promise.all([loader.loadAsync(urls.color), loader.loadAsync(urls.normal), loader.loadAsync(urls.roughness)]);
  // Only the colour map holds sRGB colour; normal and roughness are linear data.
  map.colorSpace = THREE.SRGBColorSpace;
  for (const texture of [map, normalMap, roughnessMap]) {
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = maxTextureAnisotropy();
  }
  return { map, normalMap, roughnessMap };
}

/**
 * Rescales a BoxGeometry's UVs to world size, so the grain keeps its real scale on every face
 * (a thin wall no longer squeezes a whole tile). `offset` shifts the pattern so parts don't repeat.
 */
export function worldScaleUVs(geometry: THREE.BoxGeometry, offset = 0): THREE.BoxGeometry {
  const { width, height, depth } = geometry.parameters;
  // Face order is +x, -x, +y, -y, +z, -z, four vertices each (one segment per side).
  const faces: Array<[number, number]> = [
    [depth, height],
    [depth, height],
    [width, depth],
    [width, depth],
    [width, height],
    [width, height],
  ];
  const uv = geometry.getAttribute('uv');
  faces.forEach(([u, v], face) => {
    for (let i = face * 4; i < face * 4 + 4; i++) uv.setXY(i, (uv.getX(i) * u) / WOOD_TILE + offset, (uv.getY(i) * v) / WOOD_TILE + offset);
  });
  uv.needsUpdate = true;
  return geometry;
}
