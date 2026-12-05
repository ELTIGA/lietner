import * as THREE from 'three';

const SAMPLES = 16;
let patched = false;

/**
 * Smooths PCF shadow edges. This three.js release filters each shadow with five Vogel-disk taps rotated by
 * per-pixel noise, which shows as a grainy, dithered rim at any useful radius. This swaps in more taps on a
 * fixed rotation: each tap is still hardware-filtered, so the edge fades evenly with no noise.
 * Must run before the first material compiles. If a three.js update changes the shader, it warns and
 * leaves the stock filter in place.
 */
export function smoothShadowEdges(): void {
  if (patched) return;
  patched = true;
  const chunk = THREE.ShaderChunk.shadowmap_pars_fragment;
  const noise = 'float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;';
  const taps =
    /shadow = \(\s*(?:texture\( shadowMap, vec3\( shadowCoord\.xy \+ vogelDiskSample\( \d, 5, phi \) \* radius, shadowCoord\.z \) \)\s*\+?\s*){5}\) \* 0\.2;/;
  if (!chunk.includes(noise) || !taps.test(chunk)) {
    console.warn('Shadow shader changed upstream; keeping the default PCF filter.');
    return;
  }
  const sum = Array.from(
    { length: SAMPLES },
    (_, i) => `texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( ${i}, ${SAMPLES}, phi ) * radius, shadowCoord.z ) )`,
  );
  // Only the first PCF function (spot and directional lights) is patched; point-light shadows keep theirs.
  THREE.ShaderChunk.shadowmap_pars_fragment = chunk
    .replace(noise, 'float phi = 0.0;')
    .replace(taps, `shadow = ( ${sum.join(' + ')} ) * ${(1 / SAMPLES).toFixed(4)};`);
}
