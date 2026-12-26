import * as THREE from 'three';

import { BOXES, PAINT } from './layout';

const PIECES = 70;
const LIFETIME = 1.9;
const GRAVITY = 6.5;

interface Piece {
  velocity: THREE.Vector3;
  spin: THREE.Vector3;
  position: THREE.Vector3;
  rotation: THREE.Euler;
}

/** Paper offcuts in the five lacquer colours, thrown when a card is mastered. One draw call, and none while idle. */
export class Confetti {
  readonly mesh: THREE.InstancedMesh;
  private readonly pieces: Piece[] = [];
  private readonly dummy = new THREE.Object3D();
  private age = LIFETIME;

  constructor(private readonly requestRender: () => void) {
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.15, 0.09), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), PIECES);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    for (let i = 0; i < PIECES; i++) {
      this.mesh.setColorAt(i, new THREE.Color(PAINT[BOXES[i % 5]!].fill));
      this.pieces.push({ velocity: new THREE.Vector3(), spin: new THREE.Vector3(), position: new THREE.Vector3(), rotation: new THREE.Euler() });
    }
  }

  get active(): boolean {
    return this.age < LIFETIME;
  }

  burst(origin: THREE.Vector3): void {
    for (const piece of this.pieces) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.6 + Math.random() * 2.6;
      piece.position.copy(origin);
      piece.velocity.set(Math.cos(angle) * speed, 2.6 + Math.random() * 3.6, Math.sin(angle) * speed * 0.7 + 0.5);
      piece.spin.set(Math.random() * 14 - 7, Math.random() * 14 - 7, Math.random() * 10 - 5);
      piece.rotation.set(Math.random() * 3, Math.random() * 3, 0);
    }
    this.age = 0;
    this.mesh.visible = true;
    this.requestRender();
  }

  update(delta: number): void {
    if (!this.active) return;
    this.age += delta;
    const scale = THREE.MathUtils.smoothstep(LIFETIME - this.age, 0, 0.5);
    for (const [i, { position, velocity, spin, rotation }] of this.pieces.entries()) {
      velocity.y -= GRAVITY * delta;
      // Paper falls slowly: drag caps the speed on the way down.
      velocity.multiplyScalar(1 - Math.min(1, delta * 1.5));
      position.addScaledVector(velocity, delta);
      rotation.x += spin.x * delta;
      rotation.y += spin.y * delta;
      rotation.z += spin.z * delta;
      this.dummy.position.copy(position);
      this.dummy.rotation.copy(rotation);
      this.dummy.scale.setScalar(scale);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (!this.active) this.mesh.visible = false;
  }
}
