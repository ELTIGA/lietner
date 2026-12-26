import * as THREE from 'three';

import { CARD_SIZE } from './layout';

const RADIUS = 0.049;

/**
 * An index card with rounded corners: groups 0 (edge), 1 (front, +z) and 2 (back, -z), with 0-1 UVs on both faces.
 * `shade` darkens vertices toward the foot, standing in for the light a card loses inside its box.
 */
export function cardGeometry(cornerSegments: number, shade = false): THREE.BufferGeometry {
  const { width, height, depth } = CARD_SIZE;
  const outline: Array<[number, number]> = [];
  for (const [cx, cy, start] of [
    [width / 2 - RADIUS, height / 2 - RADIUS, 0],
    [-width / 2 + RADIUS, height / 2 - RADIUS, 1],
    [-width / 2 + RADIUS, -height / 2 + RADIUS, 2],
    [width / 2 - RADIUS, -height / 2 + RADIUS, 3],
  ] as const) {
    for (let i = 0; i <= cornerSegments; i++) {
      const angle = ((start + i / cornerSegments) * Math.PI) / 2;
      outline.push([cx + Math.cos(angle) * RADIUS, cy + Math.sin(angle) * RADIUS]);
    }
  }
  const count = outline.length;
  const position: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const push = (x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number) => {
    position.push(x, y, z);
    normal.push(nx, ny, nz);
    uv.push(u, y / height + 0.5);
  };

  for (const [i, [x, y]] of outline.entries()) {
    const [px, py] = outline[(i + count - 1) % count]!;
    const [qx, qy] = outline[(i + 1) % count]!;
    const length = Math.hypot(qx - px, qy - py);
    const nx = (qy - py) / length;
    const ny = -(qx - px) / length;
    push(x, y, depth / 2, nx, ny, 0, 0);
    push(x, y, -depth / 2, nx, ny, 0, 0);
    const a = i * 2;
    const b = ((i + 1) % count) * 2;
    index.push(a, a + 1, b, b, a + 1, b + 1);
  }
  const edge = index.length;
  for (const side of [1, -1]) {
    const base = position.length / 3;
    for (const [x, y] of outline) push(x, y, (side * depth) / 2, 0, 0, side, side > 0 ? x / width + 0.5 : 0.5 - x / width);
    for (let i = 1; i < count - 1; i++) index.push(base, base + (side > 0 ? i : i + 1), base + (side > 0 ? i + 1 : i));
  }
  const face = (index.length - edge) / 2;

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.addGroup(0, edge, 0);
  geometry.addGroup(edge, face, 1);
  geometry.addGroup(edge + face, face, 2);
  if (shade) {
    const color: number[] = [];
    for (let i = 1; i < position.length; i += 3) {
      const light = THREE.MathUtils.lerp(0.42, 1, THREE.MathUtils.smoothstep(position[i]!, -height / 2, height * 0.32));
      color.push(light, light, light);
    }
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  }
  return geometry;
}
