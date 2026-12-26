import * as THREE from 'three';

import deskUrl from './assets/desk.bin?url';

/** Positions are stored as 16-bit fractions of this many units. */
const POSITION_RANGE = 4;

/**
 * Loads the six blocks sculpted in Blender (assets/blender/build_desk.py). A tiny format instead of glTF: the
 * loader alone would weigh more than the geometry.
 *
 *   u32 count · count × (u32 vertices, u32 indices) · then per block:
 *   i16×4 position (w unused) · u16×4 wood uv, light uv · i8×4 normal, oak (127 where bare wood shows) · u16 indices, padded to 4 bytes
 */
export async function loadTowers(): Promise<THREE.BufferGeometry[]> {
  const response = await fetch(deskUrl);
  if (!response.ok) throw new Error(`Desk geometry: HTTP ${response.status}`);
  const buffer = await response.arrayBuffer();
  const view = new DataView(buffer);
  const count = view.getUint32(0, true);
  let offset = 4 + count * 8;
  return Array.from({ length: count }, (_, i) => {
    const vertices = view.getUint32(4 + i * 8, true);
    const indices = view.getUint32(8 + i * 8, true);
    const position = new THREE.InterleavedBuffer(new Int16Array(buffer, offset, vertices * 4), 4);
    offset += vertices * 8;
    const uv = new THREE.InterleavedBuffer(new Uint16Array(buffer, offset, vertices * 4), 4);
    offset += vertices * 8;
    const normal = new THREE.InterleavedBuffer(new Int8Array(buffer, offset, vertices * 4), 4);
    offset += vertices * 4;
    const index = new THREE.BufferAttribute(new Uint16Array(buffer, offset, indices), 1);
    offset += Math.ceil(indices / 2) * 4;

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(position, 3, 0, true));
    geometry.setAttribute('normal', new THREE.InterleavedBufferAttribute(normal, 3, 0, true));
    geometry.setAttribute('oak', new THREE.InterleavedBufferAttribute(normal, 1, 3, true));
    geometry.setAttribute('uv', new THREE.InterleavedBufferAttribute(uv, 2, 0, true));
    geometry.setAttribute('uv1', new THREE.InterleavedBufferAttribute(uv, 2, 2, true));
    geometry.setIndex(index);
    return geometry;
  });
}

/** Undoes the 16-bit packing; put on the mesh that shows a tower. */
export const TOWER_SCALE = POSITION_RANGE;
