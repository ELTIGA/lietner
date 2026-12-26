import gsap from 'gsap';
import * as THREE from 'three';

import type { Box, Card } from '../domain/types';
import { MASTERED } from '../domain/types';
import { cardGeometry } from './cardGeometry';
import type { Confetti } from './confetti';
import type { Desk, Slot } from './desk';
import { FILED_WIDTH } from './desk';
import { CARD_SIZE, PAINT } from './layout';
import { paperMaterial } from './materials';
import type { Stage } from './stage';
import type { CardSide } from './textures';
import { blankTexture, drawCardFace } from './textures';
import type { AnimationSpeed, CardView } from './views';

const DURATION = { draw: 0.62, flip: 0.42, hop: 0.6, tumbleIn: 0.24, bounce: 0.085, tumbleOut: 0.2, settle: 0.25, follow: 0.1 } as const;
/** Radians of tilt per world unit of horizontal drag. */
const DRAG_TILT = 0.24;
/** How far the soft shadow floats behind the card. */
const GLOW_GAP = 0.09;
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const UP = new THREE.Vector3(0, 1, 0);
/** The live card casts a shadow only while it is within this distance of its box, not from the reading position. */
const SHADOW_REACH = 1.7;

/** One leg of a flight: an arc between two poses, `lift` units higher than a straight line at its middle. */
interface Leg {
  to: Slot;
  lift: number;
  duration: number;
  ease: string;
  /** Extra turns in the card's own plane along the way. */
  spin?: number;
  /** Runs as the leg lands. */
  land?: () => void;
}

/**
 * The single live card being reviewed. A holder group carries position and orientation
 * (box ↔ reading position); the card mesh inside it only rotates for the flip.
 */
export class CardActor implements CardView {
  readonly holder = new THREE.Group();
  private readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial[]>;
  private readonly glow: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  /** 0 in the box, 1 when held up to be read. */
  readonly read = { value: 0 };
  /** 1 while the card has the shading of one standing in a box. */
  readonly shade = { value: 0 };
  /** How far the room behind the card is out of focus. */
  private readonly blur = { value: 0 };
  private blurOut: gsap.core.Tween | null = null;
  private readonly raycaster = new THREE.Raycaster();
  private timeline: gsap.core.Timeline | null = null;
  private speed: AnimationSpeed = 1;
  private flipped = false;
  private box: Box = 1;
  /** Where the card rests while being read; drags offset from here. */
  private rest: Slot | null = null;
  private readonly drag = { x: 0 };
  private dragFollow: gsap.QuickToFunc | null = null;
  private dragSettle: gsap.core.Tween | null = null;
  shouldSkip: () => boolean = () => false;

  constructor(
    private readonly desk: Desk,
    private readonly stage: Stage,
    private readonly confetti: Confetti,
  ) {
    const materials = ['#ffffff', '#ffffff', '#ffffff'].map((color) => paperMaterial({ color, map: blankTexture() }, this));
    this.mesh = new THREE.Mesh(cardGeometry(8, true), materials);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    // A soft contact shadow that travels behind the card: it lifts white paper off a white wall.
    this.glow = new THREE.Mesh(
      new THREE.PlaneGeometry(CARD_SIZE.width * 1.42, CARD_SIZE.height * 1.62),
      new THREE.MeshBasicMaterial({ color: '#101a33', alphaMap: softRectangle(), transparent: true, opacity: 0, depthWrite: false }),
    );
    this.glow.position.set(0.012, -0.055, -GLOW_GAP);
    this.holder.add(this.glow, this.mesh);
    this.holder.visible = false;
  }

  get isFlipped(): boolean {
    return this.flipped;
  }

  get busy(): boolean {
    return this.timeline?.isActive() ?? false;
  }

  get instant(): boolean {
    return this.speed === 0;
  }

  /** Anything moving that needs frames: a timeline, the finger-follow or the snap-back. */
  get animating(): boolean {
    return this.busy || !!this.dragSettle?.isActive() || !!this.dragFollow?.tween.isActive() || !!this.blurOut?.isActive();
  }

  /** 0 to 1: how much the card has the reader's attention, and the room is out of focus. */
  get focus(): number {
    return this.blur.value;
  }

  setSpeed(speed: AnimationSpeed): void {
    this.speed = speed;
  }

  finish(): void {
    this.timeline?.progress(1);
    this.stage.requestRender();
  }

  draw(card: Card, from: Box = card.box): Promise<void> {
    this.box = card.box;
    this.blurOut?.kill();
    this.setFaces(card);
    this.resetDrag();
    this.flipped = false;
    this.mesh.rotation.set(0, 0, 0);
    this.keepClear();
    const start = this.desk.take(card, from);
    this.holder.position.copy(start.position);
    this.holder.quaternion.copy(start.quaternion);
    this.holder.visible = true;
    this.setRead(0);
    this.shade.value = from === MASTERED ? 0 : 1;

    const focus = this.stage.readingSlot();
    this.rest = focus;
    const timeline = gsap.timeline();
    // Straight up out of the box first, then over to the reader.
    const out = { position: start.position.clone().addScaledVector(UP, from === MASTERED ? 0.4 : 0.5), quaternion: start.quaternion };
    this.fly(timeline, start, [
      { to: out, lift: 0, duration: DURATION.draw * 0.3, ease: 'power2.in' },
      { to: focus, lift: 0.5, duration: DURATION.draw * 0.7, ease: 'expo.out' },
    ]);
    timeline.to(
      this.read,
      { value: 1, duration: DURATION.draw * 0.5, ease: 'power2.out', onUpdate: () => this.setRead(this.read.value) },
      DURATION.draw * 0.25,
    );
    timeline.to(this.shade, { value: 0, duration: DURATION.draw * 0.3, ease: 'none' }, 0);
    timeline.to(this.blur, { value: 1, duration: DURATION.draw * 0.75, ease: 'power2.inOut' }, DURATION.draw * 0.25);
    return this.run(timeline);
  }

  flip(): Promise<void> {
    if (this.flipped) return Promise.resolve();
    this.flipped = true;
    const timeline = gsap.timeline();
    timeline.to(this.mesh.rotation, { y: Math.PI, duration: DURATION.flip, ease: 'back.out(1.35)', onUpdate: () => this.keepClear() });
    return this.run(timeline);
  }

  /** Known cards hop up a step. Missed ones tumble back down the stairs, bouncing on every block on the way. */
  file(card: Card, knew: boolean): Promise<void> {
    const to = card.box;
    // A swipe leaves the card offset and tilted; the flight starts from wherever it is.
    this.resetDrag();
    const timeline = gsap.timeline();
    const start = { position: this.holder.position.clone(), quaternion: this.holder.quaternion.clone() };
    // The card belongs to its new box from here on, tab and all; once filed it stays there, text up front.
    this.setFace('front', card, this.flipped ? FILED_WIDTH : undefined);
    const slot = this.desk.nextSlot(to);
    const above = { position: slot.position.clone().addScaledVector(UP, to === MASTERED ? 0.7 : 0.5), quaternion: slot.quaternion };
    const effects = this.speed !== 0;
    const legs: Leg[] = [];
    if (!knew && this.box > to) {
      // Down one block at a time, each bounce lower and quicker than the last.
      for (let box = this.box; box > to; box--) {
        const first = box === this.box;
        const pose = { position: this.desk.step(box), quaternion: slot.quaternion };
        legs.push({
          to: pose,
          lift: first ? 0.3 : 0.34,
          duration: first ? DURATION.tumbleIn : DURATION.bounce,
          ease: first ? 'power2.in' : 'none',
          spin: first ? 0 : -0.5,
          land: () => effects && !this.shouldSkip() && this.desk.press(box, 0.6),
        });
      }
      legs.push({ to: above, lift: 0.3, duration: DURATION.bounce * 1.3, ease: 'none', spin: (this.box - to - 1) % 2 ? -0.5 : 0 });
    } else {
      legs.push({ to: above, lift: knew ? 0.9 : 0.4, duration: DURATION.hop * 0.66, ease: 'power2.inOut' });
    }
    legs.push({ to: slot, lift: 0, duration: DURATION.tumbleOut, ease: 'power3.in' });
    this.fly(timeline, start, legs);
    // Restore the face-forward orientation so the card files in front-first.
    timeline.to(
      this.mesh.rotation,
      { y: this.flipped ? Math.PI * 2 : 0, duration: DURATION.hop * 0.5, ease: 'power2.inOut', onUpdate: () => this.keepClear() },
      0,
    );
    timeline.to(this.read, { value: 0, duration: DURATION.hop * 0.45, ease: 'power1.in', onUpdate: () => this.setRead(this.read.value) }, 0);
    // The room comes back into focus as the card leaves for its box.
    timeline.to(this.blur, { value: 0, duration: DURATION.hop * 0.6, ease: 'power2.inOut' }, 0);
    if (to !== MASTERED) timeline.to(this.shade, { value: 1, duration: DURATION.tumbleOut, ease: 'power2.in' }, timeline.duration() - DURATION.tumbleOut);
    timeline.call(() => {
      this.holder.visible = false;
      this.rest = null;
      const [, front] = this.mesh.material as THREE.MeshStandardMaterial[];
      this.desk.put(card, front!.map!);
      front!.map = blankTexture();
      if (!effects) return;
      this.desk.press(to);
      if (to === MASTERED) this.confetti.burst(slot.position);
    });
    return this.run(timeline);
  }

  hide(): void {
    this.timeline?.kill();
    this.blurOut?.kill();
    this.blurOut = this.instant || this.shouldSkip() ? null : gsap.to(this.blur, { value: 0, duration: 0.4, ease: 'power2.out' });
    if (!this.blurOut) this.blur.value = 0;
    this.resetDrag();
    this.holder.visible = false;
    this.rest = null;
    this.stage.requestRender();
  }

  /** After a resize or rotation: move a resting card to the new reading position. */
  relayout(): void {
    if (!this.holder.visible || !this.rest || this.busy) return;
    this.resetDrag();
    this.rest = this.stage.readingSlot();
    this.holder.position.copy(this.rest.position);
    this.holder.quaternion.copy(this.rest.quaternion);
    this.stage.requestRender();
  }

  hitTest(clientX: number, clientY: number): boolean {
    if (!this.holder.visible) return false;
    // A tap can arrive before the next frame has moved the card there.
    this.holder.updateWorldMatrix(true, true);
    const ndc = new THREE.Vector2((clientX / window.innerWidth) * 2 - 1, -(clientY / window.innerHeight) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.stage.camera);
    return this.raycaster.intersectObject(this.mesh, false).length > 0;
  }

  dragTo(dx: number): void {
    if (!this.rest || this.busy) return;
    this.dragSettle?.kill();
    this.dragFollow ??= gsap.quickTo(this.drag, 'x', { duration: DURATION.follow, ease: 'power3.out', onUpdate: () => this.applyDrag() });
    this.dragFollow(dx * this.stage.worldPerPixel());
    this.stage.requestFrame();
  }

  dragCancel(): void {
    this.dragFollow?.tween.kill();
    this.dragFollow = null;
    this.dragSettle = gsap.to(this.drag, { x: 0, duration: DURATION.settle, ease: 'power3.out', onUpdate: () => this.applyDrag() });
    this.stage.requestFrame();
  }

  private resetDrag(): void {
    this.dragFollow?.tween.kill();
    this.dragFollow = null;
    this.dragSettle?.kill();
    this.dragSettle = null;
    this.drag.x = 0;
  }

  /** Slides the card sideways in screen space and tilts it like a card pushed by a finger. */
  private applyDrag(): void {
    if (!this.rest) return;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.rest.quaternion);
    this.holder.position.copy(this.rest.position).addScaledVector(right, this.drag.x);
    this.holder.quaternion.copy(this.rest.quaternion).multiply(new THREE.Quaternion().setFromAxisAngle(Z_AXIS, -this.drag.x * DRAG_TILT));
    this.stage.requestFrame();
  }

  /**
   * Turns the card at arm's length: its near edge never comes closer to the reader than the card at rest, and
   * its shadow stays behind the far edge, as narrow as the card looks.
   */
  private keepClear(): void {
    const { y } = this.mesh.rotation;
    const reach = Math.abs(Math.sin(y)) * (CARD_SIZE.width / 2);
    this.mesh.position.z = -reach;
    this.glow.position.z = -2 * reach - GLOW_GAP;
    this.glow.scale.x = Math.max(Math.abs(Math.cos(y)), 0.1);
  }

  private setRead(value: number): void {
    this.read.value = value;
    this.glow.material.opacity = value * 0.42;
    this.glow.visible = value > 0.01;
  }

  /** Adds the legs one after another, each an arc with the orientation turning along. */
  private fly(timeline: gsap.core.Timeline, start: Slot, legs: Leg[]): void {
    let from = start;
    let at = 0;
    const spin = new THREE.Quaternion();
    for (const { to, lift, duration, ease, spin: turns = 0, land } of legs) {
      const origin = from;
      const proxy = { t: 0 };
      timeline.to(
        proxy,
        {
          t: 1,
          duration,
          ease,
          onUpdate: () => {
            const { t } = proxy;
            this.holder.position.lerpVectors(origin.position, to.position, t).addScaledVector(UP, lift * 4 * t * (1 - t));
            this.holder.quaternion.slerpQuaternions(origin.quaternion, to.quaternion, t);
            if (turns) this.holder.quaternion.multiply(spin.setFromAxisAngle(Z_AXIS, turns * t * Math.PI * 2));
            // Near the blocks the shadow grounds the card; from the reading position it would darken half the desk.
            this.mesh.castShadow = this.read.value < 0.5 && this.holder.position.distanceTo(to.position) < SHADOW_REACH;
          },
          onComplete: () => land?.(),
        },
        at,
      );
      at += duration;
      from = to;
    }
  }

  private run(timeline: gsap.core.Timeline): Promise<void> {
    this.timeline?.progress(1);
    this.timeline = timeline;
    const done = new Promise<void>((resolve) => timeline.eventCallback('onComplete', () => resolve()));
    if (this.speed === 0 || this.shouldSkip()) timeline.progress(1);
    else timeline.timeScale(this.speed);
    this.stage.requestFrame();
    return done;
  }

  private setFaces(card: Card): void {
    const [edge] = this.mesh.material;
    edge!.color.set(PAINT[card.box].fill).lerp(new THREE.Color('#ffffff'), 0.6);
    this.setFace('front', card);
    this.setFace('back', card);
  }

  private setFace(side: CardSide, card: Card, width = this.stage.readingRect().width): void {
    const material = this.mesh.material[side === 'front' ? 1 : 2]!;
    material.map?.dispose();
    material.map = drawCardFace(side === 'front' ? card.front : card.back, side, card.box, width);
  }
}

/** Blurred rounded rectangle, for the card's travelling shadow. */
function softRectangle(): THREE.DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const edge = (value: number, inner: number) => THREE.MathUtils.smoothstep(1 - Math.abs((value + 0.5) / (size / 2) - 1), 0, inner);
      const alpha = Math.round(255 * edge(x, 0.42) * edge(y, 0.5));
      data.fill(alpha, (y * size + x) * 4, (y * size + x) * 4 + 4);
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
