import * as THREE from "three";
import type { TableKit } from "./themes";

/**
 * The room's own table in 3D (themes.ts: the table painted in each room plate): top, edge band, rim, apron and legs, the rug under it,
 * and a ground that only catches shadows, so the table stands on the plate's painted floor. Shared by the
 * web and the phone; each passes its own textures (canvas-drawn on the web, baked images on the phone).
 *
 * Scale: about 1 unit = 9 cm, the same as the clay hands. The table top is at y = 0, the floor a table-height below.
 */

export const TABLE_R = 4.2;
export const FLOOR_Y = -8.2;

export interface EnvTextures {
  tableTop: THREE.Texture;
  band: THREE.Texture;
  /** Soft dark ring under the board's edge, so the table stands out from any backdrop plate. */
  halo: THREE.Texture;
  /** The room's rug, when it has one. */
  rug: THREE.Texture | null;
  /** Admin art from the room's catalog entry, replacing the drawn top / band once loaded. */
  tableArt?: Promise<THREE.Texture | null>;
  bandArt?: Promise<THREE.Texture | null>;
}

export interface EnvOptions {
  shadows?: boolean;
}

const std = (color: number, roughness: number, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });

export class TableEnvironment {
  readonly group = new THREE.Group();
  private disposed = false;

  constructor(
    private kit: TableKit,
    private tex: EnvTextures,
    private opts: EnvOptions = {},
  ) {
    this.buildTable();
    this.buildGround();
  }

  private buildTable() {
    const K = this.kit;
    const velvet = K.top === "velvet";
    const top = new THREE.MeshStandardMaterial({ map: this.tex.tableTop, roughness: velvet ? 0.85 : 0.55, metalness: 0.03 });
    this.tex.band.repeat.set(K.band.style === "plain" ? 2 : 6, 1);
    const side = new THREE.MeshStandardMaterial({ map: this.tex.band, roughness: 0.6, metalness: K.band.style === "zigzag" ? 0.15 : 0.02 });
    const legMat = std(K.legs.color, K.legs.roughness, K.legs.metalness);
    // a thick top so the band reads, then the rim, apron, four splayed legs and a stretcher ring
    const slab = new THREE.Mesh(new THREE.CylinderGeometry(TABLE_R, TABLE_R + 0.06, 0.9, 96), [side, top, legMat]);
    slab.position.y = -0.45;
    slab.receiveShadow = true;
    slab.castShadow = true;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(TABLE_R, 0.14, 16, 128), std(K.rim.color, K.rim.roughness, K.rim.metalness));
    rim.rotation.x = Math.PI / 2;
    rim.castShadow = true;
    const apron = new THREE.Mesh(new THREE.CylinderGeometry(TABLE_R - 0.55, TABLE_R - 0.55, 0.8, 48, 1, true), legMat);
    apron.position.y = -1.3;
    apron.castShadow = true;
    this.group.add(slab, rim, apron);
    const legLen = -0.9 - FLOOR_Y;
    const legGeo = new THREE.CylinderGeometry(0.34, 0.26, legLen, 14);
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 4 + (k * Math.PI) / 2;
      const r = TABLE_R - 0.8;
      const leg = new THREE.Mesh(legGeo, legMat);
      leg.position.set(Math.sin(a) * r, -0.9 - legLen / 2, -Math.cos(a) * r);
      leg.rotation.set(Math.cos(a) * 0.05, 0, Math.sin(a) * 0.05);
      leg.castShadow = true;
      this.group.add(leg);
      if (K.legs.foot) {
        const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.42, 0.5, 14), std(K.legs.foot, 0.3, 0.85));
        foot.position.set(Math.sin(a) * (r + 0.2), FLOOR_Y + 0.25, -Math.cos(a) * (r + 0.2));
        this.group.add(foot);
      }
    }
    const stretcher = new THREE.Mesh(new THREE.TorusGeometry(TABLE_R - 0.85, 0.12, 8, 48), legMat);
    stretcher.rotation.x = Math.PI / 2;
    stretcher.position.y = FLOOR_Y + 2.4;
    this.group.add(stretcher);

    // the admin's own art for this room, when set, replaces the drawn top or band
    void this.tex.tableArt?.then((t) => {
      if (!t || this.disposed) return;
      top.map = t;
      top.needsUpdate = true;
    });
    void this.tex.bandArt?.then((t) => {
      if (!t || this.disposed) return;
      t.wrapS = THREE.RepeatWrapping;
      t.repeat.set(6, 1);
      side.map = t;
      side.needsUpdate = true;
    });
  }

  /** The rug (if the room has one) on a ground that shows only shadows, so the plate's own floor shows through. */
  private buildGround() {
    // a soft shadow round the board, just under the top: the table reads against any plate, light or dark
    const halo = new THREE.Mesh(new THREE.CircleGeometry(TABLE_R * 1.42, 72), new THREE.MeshBasicMaterial({ map: this.tex.halo, transparent: true, depthWrite: false }));
    halo.rotation.x = -Math.PI / 2;
    halo.position.y = -0.95;
    this.group.add(halo);
    const ground = new THREE.Mesh(new THREE.CircleGeometry(30, 48), new THREE.ShadowMaterial({ opacity: 0.4 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = FLOOR_Y;
    ground.receiveShadow = this.opts.shadows !== false;
    this.group.add(ground);
    if (this.tex.rug) {
      const rug = new THREE.Mesh(new THREE.CircleGeometry(TABLE_R + 6.5, 72), new THREE.MeshStandardMaterial({ map: this.tex.rug, roughness: 0.95 }));
      rug.rotation.x = -Math.PI / 2;
      rug.position.y = FLOOR_Y + 0.03;
      rug.receiveShadow = this.opts.shadows !== false;
      this.group.add(rug);
    }
  }

  dispose() {
    this.disposed = true;
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose?.();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose?.();
    });
  }
}
