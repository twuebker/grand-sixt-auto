import * as THREE from 'three';

/** Simple blocky humanoid (≈1.8 m) used for the player. Origin at the feet. */
export class Figure {
  readonly root = new THREE.Group();
  private legL: THREE.Object3D;
  private legR: THREE.Object3D;
  private armL: THREE.Object3D;
  private armR: THREE.Object3D;
  private phase = 0;

  constructor(shirt: THREE.ColorRepresentation = 0xe0533a, pants: THREE.ColorRepresentation = 0x2c3e66) {
    const skin = new THREE.MeshStandardMaterial({ color: 0xe8b48f, roughness: 0.7 });
    const shirtM = new THREE.MeshStandardMaterial({ color: shirt, roughness: 0.8 });
    const pantsM = new THREE.MeshStandardMaterial({ color: pants, roughness: 0.8 });
    const shoe = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.8 });
    const add = (parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      parent.add(m);
      return m;
    };
    add(this.root, new THREE.BoxGeometry(0.5, 0.62, 0.28), shirtM, 0, 1.22, 0);
    add(this.root, new THREE.BoxGeometry(0.26, 0.28, 0.26), skin, 0, 1.68, 0);
    add(this.root, new THREE.BoxGeometry(0.28, 0.08, 0.3), new THREE.MeshStandardMaterial({ color: 0x3b2a1e }), 0, 1.84, -0.01);
    const limb = (x: number, y: number, len: number, w: number, mat: THREE.Material, foot?: THREE.Material) => {
      const pivot = new THREE.Object3D();
      pivot.position.set(x, y, 0);
      add(pivot, new THREE.BoxGeometry(w, len, w), mat, 0, -len / 2, 0);
      if (foot) add(pivot, new THREE.BoxGeometry(w + 0.02, 0.08, w + 0.12), foot, 0, -len + 0.04, 0.05);
      this.root.add(pivot);
      return pivot;
    };
    this.legL = limb(0.13, 0.92, 0.92, 0.2, pantsM, shoe);
    this.legR = limb(-0.13, 0.92, 0.92, 0.2, pantsM, shoe);
    this.armL = limb(0.33, 1.5, 0.62, 0.14, shirtM);
    this.armR = limb(-0.33, 1.5, 0.62, 0.14, shirtM);
  }

  /** Swing limbs proportional to ground speed. */
  animate(dt: number, speed: number, airborne: boolean): void {
    if (airborne) {
      this.legL.rotation.x = -0.5; this.legR.rotation.x = 0.3;
      this.armL.rotation.x = -2.4; this.armR.rotation.x = -2.4;
      return;
    }
    this.phase += dt * (2.5 + speed * 1.7);
    const amp = Math.min(speed / 4, 1) * 0.75;
    const s = Math.sin(this.phase) * amp;
    this.legL.rotation.x = s; this.legR.rotation.x = -s;
    this.armL.rotation.x = -s * 0.9; this.armR.rotation.x = s * 0.9;
  }
}
