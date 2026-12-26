import * as THREE from 'three';

/** Blur buffers, each half the size of the one before, from half the CSS size down. */
const LEVELS = 4;
/** Sample spread at full strength; larger is blurrier. */
const SPREAD = 1.25;

const VERTEX = `varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4( position.xy, 0.0, 1.0 );
}`;

/* Dual Kawase blur: a few samples per step, and most of the work happens on tiny buffers. */
const DOWN = `uniform sampler2D uFrom;
uniform vec2 uStep;
varying vec2 vUv;
void main() {
  vec4 sum = texture2D( uFrom, vUv ) * 4.0;
  sum += texture2D( uFrom, vUv - uStep );
  sum += texture2D( uFrom, vUv + uStep );
  sum += texture2D( uFrom, vUv + vec2( uStep.x, - uStep.y ) );
  sum += texture2D( uFrom, vUv + vec2( - uStep.x, uStep.y ) );
  gl_FragColor = sum / 8.0;
}`;

const UP = `uniform sampler2D uFrom;
uniform vec2 uStep;
varying vec2 vUv;
void main() {
  vec4 sum = texture2D( uFrom, vUv + vec2( - uStep.x * 2.0, 0.0 ) );
  sum += texture2D( uFrom, vUv + vec2( uStep.x * 2.0, 0.0 ) );
  sum += texture2D( uFrom, vUv + vec2( 0.0, uStep.y * 2.0 ) );
  sum += texture2D( uFrom, vUv + vec2( 0.0, - uStep.y * 2.0 ) );
  sum += texture2D( uFrom, vUv + vec2( - uStep.x, uStep.y ) ) * 2.0;
  sum += texture2D( uFrom, vUv + vec2( uStep.x, uStep.y ) ) * 2.0;
  sum += texture2D( uFrom, vUv + vec2( uStep.x, - uStep.y ) ) * 2.0;
  sum += texture2D( uFrom, vUv - uStep ) * 2.0;
  gl_FragColor = sum / 12.0;
}`;

const SHOW = `uniform sampler2D uSharp;
uniform sampler2D uSoft;
uniform float uAmount;
varying vec2 vUv;
void main() {
  vec3 color = mix( texture2D( uSharp, vUv ).rgb, texture2D( uSoft, vUv ).rgb, smoothstep( 0.0, 0.4, uAmount ) );
  color *= 1.0 - 0.1 * uAmount;
  // A grain too fine to see, so the wall's soft gradients don't break into bands.
  color += ( fract( sin( dot( gl_FragCoord.xy, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) - 0.5 ) / 255.0;
  gl_FragColor = vec4( color, 1.0 );
}`;

/**
 * Shallow depth of field for one object held up close: everything else goes out of focus, the object stays sharp.
 *
 * The room is drawn to the canvas as usual and copied from there, so it needs no second set of shaders and keeps its
 * antialiasing. The blurred copy is drawn over it, then the object on top. The depth buffer survives all that, so an
 * object still halfway inside a box is hidden by the box as it should be.
 */
export class Backdrop {
  private readonly quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  private readonly quadScene = new THREE.Scene();
  private readonly quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly down = screenMaterial(DOWN, { uFrom: { value: null }, uStep: { value: new THREE.Vector2() } });
  private readonly up = screenMaterial(UP, { uFrom: { value: null }, uStep: { value: new THREE.Vector2() } });
  private readonly show = screenMaterial(SHOW, { uSharp: { value: null }, uSoft: { value: null }, uAmount: { value: 0 } });
  private readonly size = new THREE.Vector2();
  private sharp: THREE.FramebufferTexture | null = null;
  private targets: THREE.WebGLRenderTarget[] = [];
  /** The blurred copy still matches the room. */
  private fresh = false;

  constructor() {
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  /** With `still`, nothing but the subject has moved since the last frame, so the blurred room is used again. */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, subject: THREE.Object3D, amount: number, still: boolean): void {
    this.resize(renderer);
    const { autoClear } = renderer;
    if (!still || !this.fresh) {
      // Out of sight, but still there for its shadow.
      const restore = maskSubject(subject);
      renderer.render(scene, camera);
      restore();
      renderer.copyFramebufferToTexture(this.sharp!);
      renderer.autoClear = false;
      this.blur(renderer, amount);
      this.fresh = true;
    } else {
      renderer.clear();
      renderer.autoClear = false;
    }
    this.show.uniforms.uAmount!.value = amount;
    this.draw(renderer, this.show, null);

    const { background } = scene;
    const hidden = scene.children.filter((child) => child !== subject && !(child as THREE.Light).isLight && child.visible);
    scene.background = null;
    for (const child of hidden) child.visible = false;
    renderer.render(scene, camera);
    for (const child of hidden) child.visible = true;
    scene.background = background;
    renderer.autoClear = autoClear;
  }

  dispose(): void {
    this.sharp?.dispose();
    for (const target of this.targets) target.dispose();
    for (const material of [this.down, this.up, this.show]) material.dispose();
    this.quad.geometry.dispose();
  }

  private blur(renderer: THREE.WebGLRenderer, amount: number): void {
    const spread = SPREAD * (0.35 + 0.65 * amount);
    let from: THREE.Texture = this.sharp!;
    const pass = (material: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget, size: { width: number; height: number }) => {
      material.uniforms.uFrom!.value = from;
      (material.uniforms.uStep!.value as THREE.Vector2).set((0.5 * spread) / size.width, (0.5 * spread) / size.height);
      this.draw(renderer, material, to);
      from = to.texture;
    };
    // Steps are measured in texels of the smaller buffer going down and of the source going up.
    for (const target of this.targets) pass(this.down, target, target);
    for (let i = this.targets.length - 1; i > 0; i--) pass(this.up, this.targets[i - 1]!, this.targets[i]!);
    renderer.setRenderTarget(null);
  }

  private draw(renderer: THREE.WebGLRenderer, material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void {
    this.quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(this.quadScene, this.quadCamera);
  }

  private resize(renderer: THREE.WebGLRenderer): void {
    const { width, height } = renderer.getDrawingBufferSize(this.size);
    if (this.sharp?.image.width === width && this.sharp.image.height === height) return;
    this.sharp?.dispose();
    for (const target of this.targets) target.dispose();
    this.sharp = new THREE.FramebufferTexture(width, height);
    this.sharp.minFilter = this.sharp.magFilter = THREE.LinearFilter;
    const ratio = renderer.getPixelRatio();
    this.targets = Array.from({ length: LEVELS }, (_, level) => {
      const scale = 1 / (ratio * 2 ** (level + 1));
      return new THREE.WebGLRenderTarget(Math.max(2, Math.round(width * scale)), Math.max(2, Math.round(height * scale)), { depthBuffer: false });
    });
    this.show.uniforms.uSharp!.value = this.sharp;
    this.show.uniforms.uSoft!.value = this.targets[0]!.texture;
    this.fresh = false;
  }
}

function screenMaterial(fragmentShader: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false });
}

/** Stops an object from drawing to the screen while it goes on casting its shadow. Returns the way back. */
function maskSubject(subject: THREE.Object3D): () => void {
  const masked: Array<[THREE.Material, boolean, boolean]> = [];
  subject.traverse((object) => {
    const material = (object as THREE.Mesh).material;
    for (const item of Array.isArray(material) ? material : material ? [material] : []) {
      masked.push([item, item.colorWrite, item.depthWrite]);
      item.colorWrite = item.depthWrite = false;
    }
  });
  return () => {
    for (const [item, colorWrite, depthWrite] of masked) {
      item.colorWrite = colorWrite;
      item.depthWrite = depthWrite;
    }
  };
}
