import * as THREE from "three";

/**
 * A player's hand on the table: the owner's palm-down hand photos (tools/armory/flat_hands.py → armory/<skin>/flat-0..5.webp, the
 * skin's cuff fabric on the cuff) laid flat on the board, fingers to the middle, cuff on the rim. Its shadow is the pose's own outline,
 * blurred (hands/flat-shadow-<n>.webp): dark and close while it lies on the wood, so the hand sits on the board rather than in it,
 * wider and fainter as it lifts for the drop.
 *
 * Local frame: the plane lies on the table (XZ), fingers along −z, and the origin is the cuff's middle, so the table puts that point on
 * the rim. Every pose shares one canvas with the wrist in the same place, so swapping poses never moves the hand.
 */

/** Size of the pose canvas in table units (the hand and cuff about 0.9 of the board's radius, as in the approved mockup). */
export const HAND_LENGTH = 3.9;
const ASPECT = 446 / 640;
/** The cuff's middle, as a fraction of the canvas from the top. */
const CUFF_MID = 0.9;

const geo = (() => {
  const g = new THREE.PlaneGeometry(HAND_LENGTH * ASPECT, HAND_LENGTH);
  g.rotateX(-Math.PI / 2); // image top (fingers) towards −z
  g.translate(0, 0, -HAND_LENGTH * (CUFF_MID - 0.5)); // the cuff's middle to the origin
  return g;
})();

/** The shadow outlines filled white, made once per shadow and shared by every hand: the warm rim behind a hand (setLook). */
const rims = new WeakMap<THREE.Texture, THREE.Texture>();
function rimOf(shadow: THREE.Texture | null): THREE.Texture | null {
  const img = shadow?.image as (CanvasImageSource & { width: number; height: number }) | undefined;
  if (!shadow || !img?.width) return null;
  let rim = rims.get(shadow);
  if (!rim) {
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0);
    g.globalCompositeOperation = "source-in";
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    rim = new THREE.CanvasTexture(c);
    rim.colorSpace = THREE.SRGBColorSpace;
    rims.set(shadow, rim);
  }
  return rim;
}

export class FlatHand {
  /** Positioned, turned and tilted by the table. */
  readonly root = new THREE.Group();
  /** Lies on the table under the hand (not tilted with it). */
  readonly shadow: THREE.Mesh;
  private mat: THREE.MeshBasicMaterial;
  private shadowMat: THREE.MeshBasicMaterial;
  private rim: THREE.Mesh;
  private rimMat: THREE.MeshBasicMaterial;
  private bright = 1;
  private rimOpacity = 0;
  private poses: (THREE.Texture | null)[] = [null, null, null, null, null, null];
  private shadows: (THREE.Texture | null)[] = [null, null, null, null, null, null];
  private shown = 0;

  constructor() {
    // Unlit: the photos carry their own light, and the room's coloured lights would only muddy the skin.
    this.mat = new THREE.MeshBasicMaterial({ transparent: true, alphaTest: 0.04, side: THREE.DoubleSide, toneMapped: false });
    const mesh = new THREE.Mesh(geo, this.mat);
    mesh.renderOrder = 6;
    this.root.rotation.order = "YXZ";
    this.root.add(mesh);
    this.shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.7, depthWrite: false });
    this.shadow = new THREE.Mesh(geo, this.shadowMat);
    this.shadow.renderOrder = 5;
    // A soft warm outline just behind the hand (off unless setLook asks for it), so a dark hand reads on a dark board.
    this.rimMat = new THREE.MeshBasicMaterial({ color: 0xffd890, transparent: true, opacity: 0, depthWrite: false, toneMapped: false });
    this.rim = new THREE.Mesh(geo, this.rimMat);
    this.rim.renderOrder = 5.5;
    this.rim.position.y = -0.01;
    this.rim.scale.set(1.035, 1, 1.035);
    this.rim.visible = false;
    this.root.add(this.rim);
    this.root.visible = false;
    this.shadow.visible = false;
  }

  /** The skin's six poses (index = fingers shown); the hand appears once its first pose is in. */
  setPoses(textures: (THREE.Texture | null)[]) {
    this.poses = textures;
    this.show(this.shown);
  }

  /** The six soft shadows (shared by every skin). */
  setShadows(textures: (THREE.Texture | null)[]) {
    this.shadows = textures;
    this.mat.map = null;
    this.show(this.shown);
  }

  /** Show `n` fingers (0 = fist). */
  show(n: number) {
    this.shown = Math.max(0, Math.min(5, Math.round(n)));
    const tex = this.poses[this.shown] ?? this.poses.find(Boolean) ?? null;
    if (tex === this.mat.map) return;
    this.mat.map = tex;
    this.shadowMat.map = this.shadows[this.shown] ?? tex;
    this.rimMat.map = this.rimOpacity > 0 ? rimOf(this.shadows[this.shown]) : null;
    this.rimMat.needsUpdate = true;
    this.rim.visible = !!this.rimMat.map;
    this.mat.needsUpdate = true;
    this.shadowMat.needsUpdate = true;
    this.root.visible = !!tex;
    this.shadow.visible = !!tex;
  }

  /** How the hand is lit: `bright` lifts the photo (1 = as shot), `rim` 0..1 is the warm outline's strength. */
  setLook(bright: number, rim: number) {
    this.bright = bright;
    this.rimOpacity = rim;
    this.rimMat.map = rim > 0 ? rimOf(this.shadows[this.shown]) : null;
    this.rimMat.needsUpdate = true;
    this.rim.visible = !!this.rimMat.map;
  }

  /**
   * Height above the board drives the shadow: tight and dark when lying on the wood, offset away from the key light, wider and fainter
   * as the hand lifts. `dim` 0..1 fades a losing hand; `glow` 0..1 warms a winning one.
   */
  place(x: number, y: number, z: number, yaw: number, pitch: number, scale: { x: number; z: number }, dim: number, glow: number) {
    this.root.position.set(x, y, z);
    this.root.rotation.set(pitch, yaw, 0);
    this.root.scale.set(scale.x, 1, scale.z);
    const lift = Math.max(0, y);
    this.shadow.position.set(x - 0.08 - lift * 0.22, 0.012, z + 0.06 - lift * 0.12);
    this.shadow.rotation.set(0, yaw, 0);
    const spread = 1 + lift * 0.06;
    this.shadow.scale.set(scale.x * spread, 1, scale.z * spread);
    this.shadowMat.opacity = THREE.MathUtils.clamp(0.78 - lift * 0.2, 0.15, 0.78) * (1 - dim * 0.5);
    // a losing hand fades a little; a winning one warms towards gold
    const c = (1 - dim * 0.2) * this.bright;
    this.rimMat.opacity = this.rimOpacity * (1 - dim * 0.6);
    this.mat.color.setRGB(c + glow * 0.12, c + glow * 0.08, c - glow * 0.04);
  }

  dispose() {
    this.mat.dispose();
    this.shadowMat.dispose();
  }
}
