import gsap from 'gsap';
import * as THREE from 'three';

import type { Box, Card } from '../domain/types';
import { MASTERED } from '../domain/types';
import roomLightLandscape from './assets/light-room-landscape.webp?url';
import roomLightPortrait from './assets/light-room-portrait.webp?url';
import towerLightLandscape from './assets/light-towers-landscape.webp?url';
import towerLightPortrait from './assets/light-towers-portrait.webp?url';
import oakUrl from './assets/oak.webp?url';
import { cardGeometry } from './cardGeometry';
import { loadTowers, TOWER_SCALE } from './deskMesh';
import { BOXES, CARD_SIZE, PAINT, roomSize, TOWER, towerHeight, towerPosition } from './layout';
import { bakedMaterial, paperMaterial } from './materials';
import { blankTexture, canvasTexture, drawBoxLabel, drawCardFace, LABEL_SIZE, maxTextureAnisotropy, stripeTexture } from './textures';
import type { DeskView, LayoutMode } from './views';

/** One tile of the oak photograph covers this many world units (WOOD_TILE in build_desk.py). */
const WOOD_TILE = 5;
/** A full box: more cards than this change only the number on its front. */
const MAX_VISIBLE = 14;
const CARD_TILT = -0.22;
const TRAY_CARD_STEP = 0.014;
/** From one filed card to the next: wide enough to see each one's stripe. */
const CARD_STEP = 0.064;
/** CSS pixels: how wide a filed card is ever shown, for the sharpness of its text. */
export const FILED_WIDTH = 320;
/** Lettering on the front of a block: width, height, and the gap from the block's top edge. */
const LABEL = { width: 1.33, height: 0.551, drop: 0.09 } as const;
const PRESS_DEPTH = 0.07;

export interface Slot {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
}

interface BoxView {
  box: Box;
  group: THREE.Group;
  /** The box's cards, the one put in last at the end. */
  cards: Card[];
  /** Every card but the front one: the box's stripe, no text. */
  stack: THREE.InstancedMesh;
  /** The front card, with its text. */
  front: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  /** What the front card shows now. */
  shown: string;
  labelCanvas: HTMLCanvasElement;
  labelTexture: THREE.CanvasTexture;
  material: THREE.MeshStandardMaterial;
  /** The block's extent in the world, for hover. */
  bounds: THREE.Box3;
}

interface LightMaps {
  room: THREE.Texture;
  towers: THREE.Texture;
}

export interface DeskAssets {
  towers: THREE.BufferGeometry[];
  oak: THREE.Texture;
  light: LightMaps;
  mode: LayoutMode;
}

const LIGHT_URLS: Record<LayoutMode, { room: string; towers: string }> = {
  landscape: { room: roomLightLandscape, towers: towerLightLandscape },
  portrait: { room: roomLightPortrait, towers: towerLightPortrait },
};

/** One more try after a dropped connection: without these files the session would run in text mode. */
const retry = <T>(load: () => Promise<T>): Promise<T> => load().catch(() => new Promise((resolve) => setTimeout(resolve, 400)).then(load));

async function loadColor(url: string): Promise<THREE.Texture> {
  const texture = await retry(() => new THREE.TextureLoader().loadAsync(url));
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

async function loadLight(mode: LayoutMode): Promise<LightMaps> {
  const [room, towers] = await Promise.all([loadColor(LIGHT_URLS[mode].room), loadColor(LIGHT_URLS[mode].towers)]);
  for (const texture of [room, towers]) texture.channel = 1;
  return { room, towers };
}

/** Everything the desk is made of, for the layout the screen has now. The other layout's light loads on rotation. */
export async function loadDeskAssets(mode: LayoutMode): Promise<DeskAssets> {
  const [towers, oak, light] = await Promise.all([retry(loadTowers), loadColor(oakUrl), loadLight(mode)]);
  oak.wrapS = oak.wrapT = THREE.RepeatWrapping;
  return { towers, oak, light, mode };
}

/** The desk, five lacquered blocks climbing like stairs, the mastered tray on top, and the cards inside them. */
export class Desk implements DeskView {
  readonly root = new THREE.Group();
  /** Asks the stage for a redraw (labels, stacks or positions changed). */
  onInvalidate: () => void = () => {};
  private readonly views = new Map<Box, BoxView>();
  private readonly room: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private readonly light = new Map<LayoutMode, Promise<LightMaps>>();
  private readonly motions = new Set<gsap.core.Animation>();
  private mode: LayoutMode;
  private highlighted: Box | null = null;

  constructor(assets: DeskAssets, wall: THREE.ColorRepresentation) {
    this.mode = assets.mode;
    this.light.set(assets.mode, Promise.resolve(assets.light));
    assets.oak.anisotropy = maxTextureAnisotropy();
    this.room = new THREE.Mesh(roomGeometry(assets.mode), bakedMaterial({ color: wall, wood: assets.oak, light: assets.light.room, roughness: 0.95 }));
    this.room.receiveShadow = true;
    this.root.add(this.room);
    const state = { read: { value: 0 }, shade: { value: 1 } };
    const paper = (options: THREE.MeshStandardMaterialParameters) => paperMaterial(options, state);
    const card = cardGeometry(4, true);
    card.clearGroups();
    // Cards standing in a box darken towards its floor; the ones lying in the tray are open to the light.
    const flat = card.clone();
    flat.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(flat.getAttribute('position').count * 3).fill(1), 3));
    for (const box of BOXES) {
      const blank = paper({ color: '#f6f9ff', map: stripeTexture(box) });
      // Drawn again with the first card; having a texture from the start settles the shader.
      const front = paper({ map: blankTexture() });
      this.buildBox(box, assets, box === MASTERED ? flat : card, blank, front);
    }
  }

  get animating(): boolean {
    return this.motions.size > 0;
  }

  setWall(color: THREE.ColorRepresentation): void {
    this.room.material.color.set(color);
    this.onInvalidate();
  }

  setCards(cards: Card[]): void {
    const sorted = [...cards].sort(byLastChange);
    for (const view of this.views.values()) {
      view.cards = sorted.filter((card) => card.box === view.box);
      this.refresh(view);
    }
  }

  putBack(card: Card): void {
    const view = this.views.get(card.box)!;
    view.cards = [...view.cards.filter(({ id }) => id !== card.id), card].sort(byLastChange);
    this.refresh(view);
  }

  /** Takes a card out of a box and returns where it stood: in front, or just behind the front card. */
  take(card: Card, box: Box): Slot {
    const view = this.views.get(box)!;
    const isFront = view.cards.at(-1)?.id === card.id;
    view.cards = view.cards.filter(({ id }) => id !== card.id);
    this.refresh(view);
    if (isFront || !view.cards.length) return this.slot(box, view.cards.length);
    const slot = this.slot(box, view.cards.length - 1);
    slot.position.add(new THREE.Vector3(0, 0, -CARD_SIZE.depth * 1.5).applyQuaternion(slot.quaternion));
    return slot;
  }

  /** Puts a card in front of the others in its box. The desk takes over `face`, the drawing of its question. */
  put(card: Card, face: THREE.Texture): void {
    const view = this.views.get(card.box)!;
    view.cards = [...view.cards.filter(({ id }) => id !== card.id), card];
    this.refresh(view, face);
  }

  /** Where the next card put in this box will stand. */
  nextSlot(box: Box): Slot {
    return this.slot(box, this.views.get(box)!.cards.length);
  }

  private refresh(view: BoxView, face?: THREE.Texture): void {
    const { box, cards, front, stack } = view;
    const visible = Math.min(cards.length, MAX_VISIBLE);
    stack.count = Math.max(0, visible - 1);
    front.visible = visible > 0;
    placeInStack(front, box, Math.max(0, visible - 1));
    const card = cards.at(-1);
    const shown = card ? `${card.id}\n${card.front}` : '';
    if (card && (face || shown !== view.shown)) {
      front.material.map?.dispose();
      front.material.map = face ?? drawCardFace(card.front, 'front', box, FILED_WIDTH);
      view.shown = shown;
    }
    drawBoxLabel(view.labelCanvas, box, cards.length);
    view.labelTexture.needsUpdate = true;
    this.onInvalidate();
  }

  setLayout(mode: LayoutMode): void {
    if (mode !== this.mode) {
      this.mode = mode;
      this.room.geometry.dispose();
      this.room.geometry = roomGeometry(mode);
      void this.relight(mode);
    }
    this.settle();
    for (const view of this.views.values()) {
      const { x, z } = towerPosition(view.box, mode);
      view.group.position.set(x, 0, z);
      view.bounds.set(
        new THREE.Vector3(x - TOWER.width / 2, 0, z - TOWER.depth / 2),
        new THREE.Vector3(x + TOWER.width / 2, towerHeight(view.box), z + TOWER.depth / 2),
      );
    }
    this.root.updateMatrixWorld(true);
    this.onInvalidate();
  }

  /** World transform of the card at `index` in the box's stack (clamped to the visible range). */
  private slot(box: Box, index: number): Slot {
    const dummy = new THREE.Object3D();
    placeInStack(dummy, box, Math.min(index, MAX_VISIBLE - 1));
    const { x, z } = towerPosition(box, this.mode);
    dummy.position.x += x;
    dummy.position.z += z;
    return { position: dummy.position.clone(), quaternion: dummy.quaternion.clone() };
  }

  /** Middle of a block's top edge, where a tumbling card lands. */
  step(box: Box): THREE.Vector3 {
    const { x, z } = towerPosition(box, this.mode);
    return new THREE.Vector3(x, towerHeight(box) + 0.32, z + 0.1);
  }

  /** The nearest block under a ray, or null. */
  boxAt(ray: THREE.Ray): Box | null {
    let nearest: Box | null = null;
    let best = Infinity;
    const hit = new THREE.Vector3();
    for (const { box, bounds } of this.views.values()) {
      if (!ray.intersectBox(bounds, hit)) continue;
      const distance = hit.distanceToSquared(ray.origin);
      if (distance < best) [best, nearest] = [distance, box];
    }
    return nearest;
  }

  setHighlight(box: Box | null): void {
    if (box === this.highlighted) return;
    if (this.highlighted) this.views.get(this.highlighted)!.material.userData.glow.value = 0;
    if (box) this.views.get(box)!.material.userData.glow.value = 0.12;
    this.highlighted = box;
  }

  /** A block gives a little when a card lands in it, like a piano key. */
  press(box: Box, strength = 1): void {
    const { position } = this.views.get(box)!.group;
    this.track(
      gsap
        .timeline()
        .to(position, { y: -PRESS_DEPTH * strength, duration: 0.07, ease: 'power2.out' })
        .to(position, { y: 0, duration: 0.42, ease: 'elastic.out(1.1, 0.42)' }),
    );
  }

  /** The staircase rises out of the desk, lowest step first. */
  rise(): void {
    const timeline = gsap.timeline();
    for (const { box, group } of this.views.values()) {
      timeline.fromTo(group.position, { y: -towerHeight(box) - 0.4 }, { y: 0, duration: 0.95, ease: 'expo.out' }, (box - 1) * 0.07);
    }
    this.track(timeline);
  }

  /** A ripple up the stairs at the end of a session. */
  wave(): void {
    const timeline = gsap.timeline();
    for (const { box, group } of this.views.values()) {
      timeline.to(group.position, { y: 0.16, duration: 0.16, ease: 'sine.out', yoyo: true, repeat: 1 }, (box - 1) * 0.06);
    }
    this.track(timeline);
  }

  /** Lands every block in place. */
  settle(): void {
    for (const motion of [...this.motions]) motion.progress(1);
    for (const { group } of this.views.values()) group.position.y = 0;
  }

  private track(motion: gsap.core.Animation): void {
    this.motions.add(motion);
    motion.eventCallback('onComplete', () => {
      this.motions.delete(motion);
      this.onInvalidate();
    });
    this.onInvalidate();
  }

  /** Loads the light for the layout the screen doesn't have now, so turning a phone never waits for it. */
  async loadOtherLight(): Promise<THREE.Texture[]> {
    const { room, towers } = await this.lightFor(this.mode === 'landscape' ? 'portrait' : 'landscape');
    return [room, towers];
  }

  private lightFor(mode: LayoutMode): Promise<LightMaps> {
    let light = this.light.get(mode);
    if (!light) {
      light = loadLight(mode);
      this.light.set(mode, light);
      // A failed download is tried again the next time it is needed.
      light.catch(() => this.light.delete(mode));
    }
    return light;
  }

  private async relight(mode: LayoutMode): Promise<void> {
    try {
      const light = await this.lightFor(mode);
      if (mode !== this.mode) return;
      this.room.material.lightMap = light.room;
      for (const view of this.views.values()) view.material.lightMap = light.towers;
      this.onInvalidate();
    } catch (error) {
      console.warn('Light for this layout failed to load; keeping the other one', error);
    }
  }

  private buildBox(box: Box, assets: DeskAssets, card: THREE.BufferGeometry, blank: THREE.Material, paper: THREE.MeshStandardMaterial): void {
    const group = new THREE.Group();
    const labelCanvas = document.createElement('canvas');
    labelCanvas.width = LABEL_SIZE.width;
    labelCanvas.height = LABEL_SIZE.height;
    const labelTexture = canvasTexture(labelCanvas);
    const top = towerHeight(box);
    const rect = new THREE.Vector4(-LABEL.width / 2, top - LABEL.drop - LABEL.height, LABEL.width, LABEL.height);
    const material = bakedMaterial({
      color: PAINT[box].fill,
      wood: assets.oak,
      light: assets.light.towers,
      roughness: 0.38,
      label: {
        texture: labelTexture,
        rect: rect.divideScalar(TOWER_SCALE),
        ink: new THREE.Color(PAINT[box].ink),
        front: (TOWER.depth / 2 - 0.02) / TOWER_SCALE,
      },
    });
    const block = new THREE.Mesh(assets.towers[box - 1]!, material);
    block.scale.setScalar(TOWER_SCALE);
    block.castShadow = true;
    block.receiveShadow = true;
    group.add(block);

    const stack = new THREE.InstancedMesh(card, blank, MAX_VISIBLE);
    stack.castShadow = true;
    stack.receiveShadow = true;
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    for (let i = 0; i < MAX_VISIBLE; i++) {
      placeInStack(dummy, box, i);
      // Small jitter so the stack reads as hand-filed paper, not a solid block. Standing cards keep their feet on the floor.
      dummy.position.x += (Math.random() - 0.5) * 0.045;
      if (box === MASTERED) dummy.rotation.z += (Math.random() - 0.5) * 0.12;
      dummy.updateMatrix();
      stack.setMatrixAt(i, dummy.matrix);
      stack.setColorAt(i, color.setScalar(0.93 + Math.random() * 0.07));
    }
    stack.count = 0;
    // Bounds are computed while count is 0, so culling would hide the stack forever.
    stack.frustumCulled = false;
    group.add(stack);

    const front = new THREE.Mesh(card, paper);
    front.castShadow = true;
    front.receiveShadow = true;
    group.add(front);

    this.root.add(group);
    const view: BoxView = { box, group, cards: [], stack, front, shown: '', labelCanvas, labelTexture, material, bounds: new THREE.Box3() };
    this.views.set(box, view);
    this.refresh(view);
  }
}

/** How far the desk and wall carry on past the baked area, so no camera ever sees an edge. */
const ROOM_MARGIN = 14;

/**
 * Desk and wall as one mesh: oak below, paint above. Light-map UVs match `add_room` in build_desk.py; past the baked
 * area they stop at its edge, so the light carries on unchanged.
 */
function roomGeometry(mode: LayoutMode): THREE.BufferGeometry {
  const { wallZ, deskFront, halfWidth, wallHeight } = roomSize(mode);
  const columns = [
    [-halfWidth - ROOM_MARGIN, 0],
    [-halfWidth, 0],
    [halfWidth, 1],
    [halfWidth + ROOM_MARGIN, 1],
  ] as const;
  // Each row runs left to right: height, depth, light-map v. The desk's back edge appears again as the wall's foot.
  const surfaces = [
    {
      oak: 1,
      normal: [0, 1, 0],
      rows: [
        [0, deskFront + ROOM_MARGIN, 0],
        [0, deskFront, 0],
        [0, wallZ, 0.5],
      ],
    },
    {
      oak: 0,
      normal: [0, 0, 1],
      rows: [
        [0, wallZ, 0.5],
        [wallHeight, wallZ, 1],
        [wallHeight + ROOM_MARGIN, wallZ, 1],
      ],
    },
  ] as const;
  const position: number[] = [];
  const normal: number[] = [];
  const oak: number[] = [];
  const uv: number[] = [];
  const uv1: number[] = [];
  const index: number[] = [];
  for (const surface of surfaces) {
    surface.rows.forEach(([y, z, v], row) => {
      columns.forEach(([x, u], column) => {
        const vertex = position.length / 3;
        position.push(x, y, z);
        normal.push(...surface.normal);
        oak.push(surface.oak);
        uv.push(x / WOOD_TILE, z / WOOD_TILE);
        uv1.push(u, v);
        const far = vertex + columns.length;
        if (row < surface.rows.length - 1 && column < columns.length - 1) index.push(vertex, vertex + 1, far + 1, vertex, far + 1, far);
      });
    });
  }
  const geometry = new THREE.BufferGeometry();
  const set = (name: string, values: number[], size: number) => geometry.setAttribute(name, new THREE.Float32BufferAttribute(values, size));
  set('position', position, 3);
  set('normal', normal, 3);
  set('oak', oak, 1);
  set('uv', uv, 2);
  set('uv1', uv1, 2);
  geometry.setIndex(index);
  return geometry;
}

/** Oldest first; the same order every time, whatever order the cards come in. */
function byLastChange(a: Card, b: Card): number {
  return a.updatedAt - b.updatedAt || (a.id < b.id ? -1 : 1);
}

/** Local transform of stack card `index`: filed back to front in boxes, standing on the floor and leaning on the back wall; flat and piled in the tray. */
function placeInStack(target: THREE.Object3D, box: Box, index: number): void {
  const top = towerHeight(box);
  target.rotation.set(0, 0, 0);
  if (box === MASTERED) {
    target.position.set(0, top - TOWER.tray + CARD_SIZE.depth / 2 + index * TRAY_CARD_STEP, 0);
    target.rotation.x = -Math.PI / 2;
    return;
  }
  const lean = -CARD_TILT;
  const { height, depth } = CARD_SIZE;
  // The card at the back touches the wall's top edge; its lower back corner rests on the floor.
  const foot = -TOWER.depth / 2 + TOWER.wall + TOWER.well * Math.tan(lean) + index * CARD_STEP;
  target.position.set(
    0,
    top - TOWER.well + (height / 2) * Math.cos(lean) + (depth / 2) * Math.sin(lean),
    foot - (height / 2) * Math.sin(lean) + (depth / 2) * Math.cos(lean),
  );
  target.rotation.x = CARD_TILT;
}
