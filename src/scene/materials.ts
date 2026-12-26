import * as THREE from 'three';

/** Baked skylight is stored at 1/1.6 (SCALE in assets/blender/pack_light.py); π turns it into irradiance. */
const LIGHT_SCALE = Math.PI * 1.6;

/** Uniforms every material shares, so a theme change is a handful of value writes. */
export const shared = {
  sky: { value: new THREE.Color() },
  /** World direction of the bright window, for the soft reflection on lacquer. */
  windowDirection: { value: new THREE.Vector3(-0.62, 0.55, 0.56).normalize() },
  paper: { value: 1 },
};

export interface BakedOptions {
  color: THREE.ColorRepresentation;
  wood: THREE.Texture;
  light: THREE.Texture;
  roughness: number;
  /** Lettering painted on the front face: a white-on-transparent canvas and where it sits (x, y, width, height), in front of depth `front`. */
  label?: { texture: THREE.Texture; rect: THREE.Vector4; ink: THREE.Color; front: number };
}

/**
 * Lacquer and bare oak in one material, lit by the baked skylight plus one real-time light. Which of the two a
 * surface is comes from the `oak` vertex attribute, so a whole block (or the desk and wall) is one draw call.
 * No environment map: the lacquer's sheen is a window-shaped lobe computed in the shader.
 */
export function bakedMaterial({ color, wood, light, roughness, label }: BakedOptions): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color, map: wood, lightMap: light, lightMapIntensity: LIGHT_SCALE, roughness, dithering: true });
  const glow = { value: 0 };
  material.userData.glow = glow;
  material.defines = { ...material.defines, ...(label ? { USE_LABEL: '' } : {}) };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uSky: shared.sky, uWindow: shared.windowDirection, uGlow: glow });
    if (label)
      Object.assign(shader.uniforms, {
        uLabel: { value: label.texture },
        uLabelRect: { value: label.rect },
        uLabelInk: { value: label.ink },
        uLabelFront: { value: label.front },
      });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float oak;\nvarying float vOak;\nvarying vec3 vLocal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvOak = oak;\nvLocal = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying float vOak;
varying vec3 vLocal;
uniform vec3 uSky;
uniform vec3 uWindow;
uniform float uGlow;
#ifdef USE_LABEL
uniform sampler2D uLabel;
uniform vec4 uLabelRect;
uniform vec3 uLabelInk;
uniform float uLabelFront;
#endif`,
      )
      .replace(
        '#include <map_fragment>',
        `vec3 oakColor = texture2D( map, vMapUv ).rgb;
diffuseColor.rgb = mix( diffuseColor.rgb * ( 1.0 + uGlow ), oakColor, vOak );
#ifdef USE_LABEL
vec2 labelUv = ( vLocal.xy - uLabelRect.xy ) / uLabelRect.zw;
float painted = texture2D( uLabel, labelUv ).a * step( uLabelFront, vLocal.z ) * step( 0.0, labelUv.x ) * step( labelUv.x, 1.0 ) * step( 0.0, labelUv.y ) * step( labelUv.y, 1.0 );
diffuseColor.rgb = mix( diffuseColor.rgb, uLabelInk, painted );
#endif`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix( roughness, 0.55, vOak );')
      .replace(
        '#include <opaque_fragment>',
        `#include <opaque_fragment>
#ifdef USE_LABEL
// Lettering takes only part of the light, so it stays readable under the lamp and in shadow.
gl_FragColor.rgb = mix( gl_FragColor.rgb, uLabelInk, painted * 0.6 );
#endif`,
      )
      .replace(
        '#include <lights_fragment_maps>',
        `vec3 baked = texture2D( lightMap, vLightMapUv ).rgb * lightMapIntensity;
irradiance = baked * uSky;
vec3 bounce = inverseTransformDirection( reflect( - geometryViewDir, geometryNormal ), viewMatrix );
float pane = smoothstep( 0.35, 0.95, dot( bounce, uWindow ) );
radiance = uSky * ( 0.35 + 2.4 * pane ) * smoothstep( 0.0, 3.0, baked.g );`,
      );
  };
  material.customProgramCacheKey = () => (label ? 'baked-label' : 'baked');
  return material;
}

export interface PaperState {
  /** 0 to 1: from scene lighting to an even, true-colour face for reading. */
  read: { value: number };
  /** 0 to 1: how much of the vertex shading of a card down in its box to show. */
  shade: { value: number };
}

/** Index-card stock. */
export function paperMaterial(options: THREE.MeshStandardMaterialParameters, { read, shade }: PaperState): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.92, vertexColors: true, ...options });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uRead: read, uShade: shade, uPaper: shared.paper });
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uRead;\nuniform float uShade;\nuniform float uPaper;')
      .replace('#include <color_fragment>', 'diffuseColor.rgb *= mix( vec3( 1.0 ), vColor.rgb, uShade );')
      .replace(
        '#include <tonemapping_fragment>',
        '#include <tonemapping_fragment>\ngl_FragColor.rgb = mix( gl_FragColor.rgb, diffuseColor.rgb * uPaper, uRead );',
      );
  };
  material.customProgramCacheKey = () => 'paper';
  return material;
}
