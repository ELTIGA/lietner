import * as THREE from 'three';
import { onThemeChange } from '../theme';
import { Backdrop } from './backdrop';
import { BOXES, CARD_SIZE, PAINT, TOWER, towerHeight, towerPosition } from './layout';
import { shared } from './materials';
import { smoothShadowEdges } from './softShadows';
import { setMaxAnisotropy } from './textures';
import type { Theme } from './theme';
import { currentTheme, loadMask, THEMES } from './theme';
import type { LayoutMode } from './views';

/** Home shows the staircase under the headline, aside moves it next to a tall sheet, review leans in behind the card. */
export type ShotName = 'home' | 'aside' | 'review';

interface Frame {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface ShotSpec {
  /** Degrees around and above the desk. */
  azimuth: number;
  elevation: number;
  /** Where the staircase goes, in fractions of the screen; it touches the bottom edge of this frame. */
  frame: Frame;
}

interface Pose {
  position: THREE.Vector3;
  target: THREE.Vector3;
}

/** Framing also depends on height: a phone on its side has no room to stack things. */
type Framing = LayoutMode | 'short';
/** Below this many CSS pixels a landscape screen is framed as `short`; matches max-height: 480px in style.css. */
const SHORT_HEIGHT = 480;

const FOV: Record<LayoutMode, number> = { landscape: 26, portrait: 30 };
const SHOTS: Record<Framing, Record<ShotName, ShotSpec>> = {
  landscape: {
    home: { azimuth: -13, elevation: 15, frame: { left: 0.05, right: 0.965, top: 0.17, bottom: 0.875 } },
    aside: { azimuth: -13, elevation: 15, frame: { left: 0.38, right: 0.965, top: 0.2, bottom: 0.86 } },
    review: { azimuth: -10, elevation: 18, frame: { left: 0.05, right: 0.955, top: 0.16, bottom: 0.93 } },
  },
  short: {
    home: { azimuth: -13, elevation: 15, frame: { left: 0.42, right: 0.965, top: 0.22, bottom: 0.84 } },
    aside: { azimuth: -13, elevation: 15, frame: { left: 0.54, right: 0.965, top: 0.22, bottom: 0.84 } },
    review: { azimuth: -10, elevation: 18, frame: { left: 0.12, right: 0.9, top: 0.2, bottom: 0.94 } },
  },
  portrait: {
    home: { azimuth: -14, elevation: 29, frame: { left: 0.06, right: 0.94, top: 0.3, bottom: 0.755 } },
    aside: { azimuth: -14, elevation: 29, frame: { left: 0.06, right: 0.94, top: 0.12, bottom: 0.58 } },
    review: { azimuth: -12, elevation: 30, frame: { left: 0.05, right: 0.95, top: 0.2, bottom: 0.78 } },
  },
};

/** The card being read, held up in the middle: height of its centre and largest size, in fractions of the screen. */
const READING: Record<Framing, { y: number; width: number; height: number }> = {
  landscape: { y: 0.43, width: 0.8, height: 0.66 },
  short: { y: 0.56, width: 0.52, height: 0.72 },
  portrait: { y: 0.47, width: 0.92, height: 0.5 },
};
/** How far in front of the camera the card is read, in world units. */
const READING_DISTANCE = 9;

/** How far the camera sways with the mouse. A review holds still: the card would slide away from the buttons under it. */
const PARALLAX: Record<ShotName, number> = { home: 0.5, aside: 0.5, review: 0 };
/** Camera easing, per second: pointer parallax drifts, a review starts promptly, so the first card meets the camera where it expects it. */
const FOLLOW_RATE: Record<ShotName, number> = { home: 4.5, aside: 4.5, review: 9 };
/** Keep rendering until the camera is this close to its pose (squared world units). */
const SETTLE_EPSILON = 1e-6;
/** Frames rendered after everything goes quiet, so the final animation state is drawn. */
const TRAILING_FRAMES = 2;

/** Automatic quality drop: average frame time (ms) above this over a window of animated frames. */
const SLOW_FRAME_MS = 24;
const SAMPLE_WINDOW = 30;
/** Shadow map size after a quality drop: a softer edge, never a jagged one. */
const LOW_SHADOW_SIZE = 512;

function isPhone(): boolean {
  return window.matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 768;
}

export interface ScreenRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Renderer, camera, the one real-time light, and an on-demand render loop: frames are drawn only
 * while something changes (an animation, the camera settling, a requested redraw).
 */
export class Stage {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(FOV.landscape, 1, 1, 120);
  /** Where the camera ends up during a review: cards are placed relative to this, not to the moving camera. */
  readonly readingCamera = new THREE.PerspectiveCamera(FOV.landscape, 1, 1, 120);
  readonly renderer: THREE.WebGLRenderer;
  /** True while animations are off (Instant speed): the camera cuts instead of moving. */
  isInstant: () => boolean = () => false;
  private readonly pointer = new THREE.Vector2();
  private readonly raycaster = new THREE.Raycaster();
  private readonly frameCallbacks: Array<(delta: number) => void> = [];
  private readonly layoutCallbacks: Array<(mode: LayoutMode) => void> = [];
  private readonly animationSources: Array<{ isAnimating: () => boolean; subjectOnly: boolean }> = [];
  private readonly timer = new THREE.Timer();
  private readonly key = new THREE.SpotLight('#ffffff', 1, 0, 0.36, 0.25, 0);
  private readonly fill = new THREE.HemisphereLight('#ffffff', '#c9b79d', 1);
  private readonly poses: Record<ShotName, Pose> = { home: newPose(), aside: newPose(), review: newPose() };
  private readonly live: Pose = newPose();
  private readonly goal: Pose = newPose();
  private readonly themeReady: Promise<void>;
  private shot: ShotName = 'home';
  private mode: LayoutMode = 'landscape';
  private framing: Framing = 'landscape';
  private pixelRatio: number;
  private readonly backdrop = new Backdrop();
  private subject: { object: THREE.Object3D; amount: () => number } | null = null;
  private lastFocus = 0;
  private looping = false;
  private dirty = true;
  /** Something other than the object in focus has changed. */
  private sceneDirty = true;
  private idleFrames = 0;
  private lastFrameTime = 0;
  private frameSamples: number[] = [];

  constructor(private readonly host: HTMLElement) {
    smoothShadowEdges();
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    const phone = isPhone();
    this.pixelRatio = Math.min(window.devicePixelRatio, phone ? 1.75 : 2);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // Redrawn only when something that casts a shadow has moved, not for camera moves.
    this.renderer.shadowMap.autoUpdate = false;
    // Keeps the lacquer colours true; filmic curves shift their hues.
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    setMaxAnisotropy(Math.min(8, this.renderer.capabilities.getMaxAnisotropy()));
    host.appendChild(this.renderer.domElement);

    this.key.castShadow = true;
    this.key.shadow.mapSize.setScalar(phone ? 1024 : 2048);
    this.key.shadow.bias = -0.0006;
    this.key.shadow.normalBias = 0.02;
    this.key.shadow.radius = phone ? 2.2 : 3.4;
    this.key.shadow.camera.near = 8;
    this.key.shadow.camera.far = 45;
    this.scene.add(this.key, this.key.target, this.fill);
    this.themeReady = this.applyTheme();
    onThemeChange(() => void this.applyTheme());

    window.addEventListener('resize', this.resize);
    window.addEventListener('pointermove', this.trackPointer);
    this.resize();
  }

  get layout(): LayoutMode {
    return this.mode;
  }

  get theme(): Theme {
    return THEMES[currentTheme()];
  }

  onFrame(callback: (delta: number) => void): void {
    this.frameCallbacks.push(callback);
  }

  /** Called after every resize, with the rig already updated (rotation, window changes). */
  onLayout(callback: (mode: LayoutMode) => void): void {
    this.layoutCallbacks.push(callback);
  }

  /** The loop keeps running while any source reports an animation in progress. `subjectOnly` sources move just the object in focus. */
  addAnimationSource(isAnimating: () => boolean, subjectOnly = false): void {
    this.animationSources.push({ isAnimating, subjectOnly });
  }

  /** The object that stays sharp while `amount` (0 to 1) takes everything else out of focus. */
  focusOn(object: THREE.Object3D, amount: () => number): void {
    this.subject = { object, amount };
  }

  /** Redraw, but only the object in focus has moved. */
  requestFrame = (): void => this.wake();

  /** Something in the scene changed: redraw it, shadows included. */
  requestRender = (): void => {
    this.sceneDirty = true;
    this.renderer.shadowMap.needsUpdate = true;
    this.wake();
  };

  /**
   * Builds every shader, then draws one unseen frame of a review with everything on screen at once: the card, the
   * focus effect, and whatever else is waiting out of sight. Graphics drivers put off work until something is first
   * drawn; this way none of it is left for the first card.
   */
  async rehearse(): Promise<void> {
    await this.themeReady;
    await this.renderer.compileAsync(this.scene, this.camera);
    if (!this.subject) return;
    const { object } = this.subject;
    const hidden: THREE.Object3D[] = [];
    this.scene.traverse((item) => {
      if (!item.visible) hidden.push(item);
    });
    for (const item of hidden) item.visible = true;
    const { position, quaternion } = this.readingSlot();
    object.position.copy(position);
    object.quaternion.copy(quaternion);
    this.renderer.shadowMap.needsUpdate = true;
    this.backdrop.render(this.renderer, this.scene, this.readingCamera, object, 1, false);
    this.renderer.render(this.scene, this.camera);
    for (const item of hidden) item.visible = false;
    this.requestRender();
  }

  /** Sends textures to the GPU ahead of the moment they are first drawn. */
  upload(textures: THREE.Texture[]): void {
    for (const texture of textures) this.renderer.initTexture(texture);
  }

  /** Gives up the canvas (falling back to text mode). */
  dispose(): void {
    window.removeEventListener('resize', this.resize);
    window.removeEventListener('pointermove', this.trackPointer);
    this.renderer.setAnimationLoop(null);
    this.backdrop.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  setShot(shot: ShotName): void {
    this.shot = shot;
    if (this.isInstant()) {
      copyPose(this.live, this.poses[shot]);
      applyPose(this.camera, this.live);
    }
    this.wake();
  }

  /** The ray under the mouse, for hover. */
  pointerRay(): THREE.Ray {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    return this.raycaster.ray;
  }

  /** Pose and scale-free size of the card being read, facing the reading camera. */
  readingSlot(): { position: THREE.Vector3; quaternion: THREE.Quaternion } {
    const { y } = READING[this.framing];
    const camera = this.readingCamera;
    const distance = this.readingDistance();
    const halfHeight = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * distance;
    const position = new THREE.Vector3(0, (1 - y * 2) * halfHeight, -distance).applyMatrix4(camera.matrixWorld);
    return { position, quaternion: camera.quaternion.clone() };
  }

  /** The reading card's place on screen in CSS pixels, so the controls can sit right under it. */
  readingRect(): ScreenRect {
    const { clientWidth, clientHeight } = this.host;
    const { y } = READING[this.framing];
    const height = (CARD_SIZE.height / this.worldPerPixel()) | 0;
    return { x: clientWidth / 2, y: y * clientHeight, width: (height * CARD_SIZE.width) / CARD_SIZE.height, height };
  }

  /** World units per CSS pixel at the reading distance. */
  worldPerPixel(): number {
    return (2 * Math.tan(THREE.MathUtils.degToRad(this.readingCamera.fov / 2)) * this.readingDistance()) / this.host.clientHeight;
  }

  /** The distance at which the card fills its share of the screen. */
  private readingDistance(): number {
    const { width, height } = READING[this.framing];
    const tan = 2 * Math.tan(THREE.MathUtils.degToRad(FOV[this.mode] / 2));
    return Math.min(READING_DISTANCE, Math.max(CARD_SIZE.height / (tan * height), CARD_SIZE.width / (tan * this.camera.aspect * width)));
  }

  private wake(): void {
    this.dirty = true;
    if (this.looping) return;
    this.looping = true;
    this.idleFrames = 0;
    this.renderer.setAnimationLoop(this.tick);
  }

  private async applyTheme(): Promise<void> {
    const { theme } = this;
    const mask = await loadMask(theme.mask).catch(() => null);
    if (theme !== this.theme) return;
    this.scene.background = new THREE.Color(theme.wall);
    shared.sky.value.set(theme.sky).multiplyScalar(theme.skyStrength);
    shared.paper.value = theme.paper;
    this.key.color.set(theme.key);
    this.key.intensity = theme.keyStrength;
    this.key.map = mask;
    this.fill.color.set(theme.sky);
    this.fill.intensity = theme.skyStrength * 3;
    this.placeKey();
    this.requestRender();
  }

  private placeKey(): void {
    this.key.position.set(...this.theme.keyPosition[this.mode]);
    this.key.target.position.set(0, this.mode === 'landscape' ? 1.6 : 1.4, 0);
  }

  private readonly resize = (): void => {
    const { clientWidth: width, clientHeight: height } = this.host;
    if (!width || !height) return;
    const aspect = width / height;
    this.mode = aspect < 1 ? 'portrait' : 'landscape';
    this.framing = this.mode === 'landscape' && height <= SHORT_HEIGHT ? 'short' : this.mode;
    this.placeKey();
    for (const camera of [this.camera, this.readingCamera]) {
      camera.aspect = aspect;
      camera.fov = FOV[this.mode];
      camera.updateProjectionMatrix();
    }
    for (const name of ['home', 'aside', 'review'] as const) this.poses[name] = frameStairs(this.mode, SHOTS[this.framing][name], aspect);
    applyPose(this.readingCamera, this.poses.review);
    // Snap rather than ease so nothing drifts while a window is being resized.
    copyPose(this.live, this.poses[this.shot]);
    applyPose(this.camera, this.live);
    this.renderer.setSize(width, height);
    for (const callback of this.layoutCallbacks) callback(this.mode);
    this.requestRender();
  };

  private readonly trackPointer = (event: PointerEvent): void => {
    // Parallax and hover are mouse-only: a finger shouldn't swing the camera.
    if (event.pointerType !== 'mouse') return;
    this.pointer.set((event.clientX / window.innerWidth) * 2 - 1, -(event.clientY / window.innerHeight) * 2 + 1);
    this.wake();
  };

  private readonly tick = (time: number): void => {
    this.timer.update(time);
    const delta = Math.min(this.timer.getDelta(), 0.1);
    copyPose(this.goal, this.poses[this.shot]);
    if (this.mode === 'landscape') {
      const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
      this.goal.position.addScaledVector(right, this.pointer.x * PARALLAX[this.shot]);
      this.goal.position.y += this.pointer.y * PARALLAX[this.shot] * 0.5;
    }
    const amount = this.isInstant() ? 1 : 1 - Math.exp(-delta * FOLLOW_RATE[this.shot]);
    this.live.position.lerp(this.goal.position, amount);
    this.live.target.lerp(this.goal.target, amount);
    applyPose(this.camera, this.live);
    const settling =
      this.live.position.distanceToSquared(this.goal.position) > SETTLE_EPSILON || this.live.target.distanceToSquared(this.goal.target) > SETTLE_EPSILON;
    const running = this.animationSources.filter(({ isAnimating }) => isAnimating());
    const animating = running.length > 0;
    for (const callback of this.frameCallbacks) callback(delta);
    const focus = this.subject?.amount() ?? 0;
    // Fully in focus with a room that holds still, only the object itself needs drawing.
    const still = focus === 1 && this.lastFocus === 1 && !this.sceneDirty && !settling && running.every(({ subjectOnly }) => subjectOnly);
    if (animating && !still) this.renderer.shadowMap.needsUpdate = true;
    if (focus > 0) this.backdrop.render(this.renderer, this.scene, this.camera, this.subject!.object, focus, still);
    else this.renderer.render(this.scene, this.camera);
    this.lastFocus = focus;
    this.sceneDirty = false;

    this.sampleFrame(time, animating);
    if (this.dirty || animating || settling) {
      this.idleFrames = 0;
    } else if (++this.idleFrames >= TRAILING_FRAMES) {
      this.looping = false;
      this.lastFrameTime = 0;
      this.renderer.setAnimationLoop(null);
    }
    this.dirty = false;
  };

  /** Measures frame times during animations and lowers quality one step when they run slow. */
  private sampleFrame(time: number, animating: boolean): void {
    const elapsed = time - this.lastFrameTime;
    // Skip the first frame after idling and long gaps (background tabs).
    if (animating && this.lastFrameTime && elapsed < 250) this.frameSamples.push(elapsed);
    this.lastFrameTime = time;
    if (this.frameSamples.length < SAMPLE_WINDOW) return;
    const average = this.frameSamples.reduce((sum, value) => sum + value, 0) / this.frameSamples.length;
    this.frameSamples = [];
    if (average > SLOW_FRAME_MS && this.lowerQuality()) console.info(`Frames averaged ${average.toFixed(1)} ms; lowered render quality.`);
  }

  private lowerQuality(): boolean {
    if (this.pixelRatio > 1) {
      this.pixelRatio = Math.max(1, this.pixelRatio - 0.25);
      this.renderer.setPixelRatio(this.pixelRatio);
      this.renderer.setSize(this.host.clientWidth, this.host.clientHeight);
      return true;
    }
    const shadowMap = this.renderer.shadowMap;
    if (shadowMap.enabled && this.key.shadow.mapSize.width > LOW_SHADOW_SIZE) {
      this.key.shadow.mapSize.setScalar(LOW_SHADOW_SIZE);
      this.key.shadow.radius = 1.5;
      this.key.shadow.map?.dispose();
      this.key.shadow.map = null;
      this.requestRender();
      return true;
    }
    if (shadowMap.enabled) {
      shadowMap.enabled = false;
      this.refreshMaterials();
      return true;
    }
    return false;
  }

  /** Shader programs depend on the shadow settings, so materials must recompile after a change. */
  private refreshMaterials(): void {
    this.scene.traverse((object) => {
      const material = (object as THREE.Mesh).material;
      for (const item of Array.isArray(material) ? material : material ? [material] : []) item.needsUpdate = true;
    });
    this.requestRender();
  }
}

function newPose(): Pose {
  return { position: new THREE.Vector3(), target: new THREE.Vector3() };
}

function copyPose(to: Pose, from: Pose): void {
  to.position.copy(from.position);
  to.target.copy(from.target);
}

function applyPose(camera: THREE.PerspectiveCamera, pose: Pose): void {
  camera.position.copy(pose.position);
  camera.lookAt(pose.target);
  camera.updateMatrixWorld();
}

/** Corners of every block, with headroom for the cards standing in it. */
function stairCorners(mode: LayoutMode): THREE.Vector3[] {
  return BOXES.flatMap((box) => {
    const { x, z } = towerPosition(box, mode);
    const top = towerHeight(box) + 0.4;
    return [-1, 1].flatMap((sx) => [-1, 1].flatMap((sz) => [0, top].map((y) => new THREE.Vector3(x + (sx * TOWER.width) / 2, y, z + (sz * TOWER.depth) / 2))));
  });
}

/**
 * Finds the camera pose that fits the staircase into a frame of the screen at any aspect ratio: the direction is
 * fixed, so only distance and sideways shift are solved for, by a few rounds of project-and-correct.
 */
function frameStairs(mode: LayoutMode, { azimuth, elevation, frame }: ShotSpec, aspect: number): Pose {
  const corners = stairCorners(mode);
  const centre = new THREE.Box3().setFromPoints(corners).getCenter(new THREE.Vector3());
  const phi = THREE.MathUtils.degToRad(elevation);
  const theta = THREE.MathUtils.degToRad(azimuth);
  const back = new THREE.Vector3(Math.sin(theta) * Math.cos(phi), Math.sin(phi), Math.cos(theta) * Math.cos(phi));
  const camera = new THREE.PerspectiveCamera(FOV[mode], aspect, 1, 120);
  const tan = Math.tan(THREE.MathUtils.degToRad(FOV[mode] / 2));
  const offset = new THREE.Vector3();
  let distance = 24;
  const pose = newPose();
  const place = () => {
    pose.target.copy(centre).add(offset);
    pose.position.copy(pose.target).addScaledVector(back, distance);
    applyPose(camera, pose);
  };
  for (let round = 0; round < 12; round++) {
    place();
    const bounds = new THREE.Box2().setFromPoints(
      corners.map((corner) => {
        const point = corner.clone().project(camera);
        return new THREE.Vector2(point.x / 2 + 0.5, 0.5 - point.y / 2);
      }),
    );
    const scale = Math.max((bounds.max.x - bounds.min.x) / (frame.right - frame.left), (bounds.max.y - bounds.min.y) / (frame.bottom - frame.top));
    const dx = (bounds.min.x + bounds.max.x - frame.left - frame.right) / 2;
    const dy = bounds.max.y - frame.bottom;
    offset.addScaledVector(new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0), dx * 2 * tan * aspect * distance);
    offset.addScaledVector(new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1), -dy * 2 * tan * distance);
    distance *= scale;
  }
  place();
  return pose;
}

/** The lacquer colours, for effects that belong to no single box. */
export const LACQUER = BOXES.map((box) => PAINT[box].fill);
