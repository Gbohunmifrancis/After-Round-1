import { Asset } from "expo-asset";
import * as THREE from "three";
import { FLAT_SHADOW_TEX, FLAT_TEX, TABLE_TEX, TOKEN_TEX } from "./gl-assets";

/**
 * The web's three/textures.ts for the phone: the same functions, but the canvas-drawn textures come from the baked images
 * (tools/mobile/bake_textures.ts) and every image is uploaded straight to the GPU from the app bundle (expo-gl reads a local file
 * passed as texture data). expo-gl decodes files with stb_image, which can't read WebP, so these are the PNG copies made by
 * tools/mobile/gl_png.py. Each function returns its texture at once and fills it in as soon as the file is decoded.
 *
 * In a release build an image is an Android drawable, and expo-asset hands back its resource name as the "local" file (React Native's
 * Image can draw that; expo-gl can't open it, so every texture stayed empty and the table never appeared). Such an asset is copied out
 * to a real file first (expo-asset's native download does that for resource names).
 */

export type TokenState = "free" | "selected" | "taken" | "disabled" | "auction" | "hover";

const cache = new Map<number, THREE.Texture>();

function fromModule(mod: number | undefined, srgb = true): THREE.Texture {
  if (mod === undefined) return new THREE.Texture();
  const hit = cache.get(mod);
  if (hit) return hit;
  const tex = new THREE.Texture();
  // expo-gl uploads a { localUri } image object passed as texture data; DataTexture's path hands it to texImage2D untouched.
  (tex as unknown as { isDataTexture: boolean }).isDataTexture = true;
  tex.flipY = true;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  cache.set(mod, tex);
  void fileAsset(mod)
    .then((asset) => {
      tex.image = { data: asset, width: asset.width ?? 256, height: asset.height ?? 256 } as unknown as HTMLImageElement;
      tex.needsUpdate = true;
    })
    .catch(() => cache.delete(mod));
  return tex;
}

/** The asset as a real file on disk (file://...), which is what expo-gl's texture upload reads. */
async function fileAsset(mod: number): Promise<Asset> {
  const asset = Asset.fromModule(mod);
  if (asset.localUri && !asset.localUri.startsWith("file:")) {
    // a drawable's resource name (release builds): download again, which copies the resource into the cache as a file
    asset.downloaded = false;
    asset.localUri = null;
  }
  await asset.downloadAsync();
  if (!asset.localUri?.startsWith("file:")) throw new Error(`No file for texture ${asset.name}`);
  return asset;
}

/** Resolves once a texture's file is ready (for the first frame of the table). */
export function whenLoaded(tex: THREE.Texture, timeoutMs = 4000): Promise<void> {
  return new Promise((resolve) => {
    const start = Date.now();
    const poll = () => {
      if (tex.image || Date.now() - start > timeoutMs) resolve();
      else setTimeout(poll, 30);
    };
    poll();
  });
}

export async function fontsReady() {
  /* the token numbers are baked into the images */
}

export const tableTopTexture = (_size = 1024) => fromModule(TABLE_TEX.tableTop);
export const woodSideTexture = () => fromModule(TABLE_TEX.woodSide);
export const glowTexture = (_inner?: string, _outer?: string) => fromModule(TABLE_TEX.glow);
export const shadowTexture = () => fromModule(TABLE_TEX.shadow);
export const coinFaceTexture = () => fromModule(TABLE_TEX.coinFace);

export function tokenTexture(n: number, state: TokenState): THREE.Texture {
  return fromModule(TOKEN_TEX[`${Math.max(0, Math.min(40, n))}-${state}`]);
}

/** A skin's six palm-down poses (fingers 0..5), or the classic hand's when the app has no photos for that skin. */
export async function loadFlatPoses(key: string): Promise<(THREE.Texture | null)[]> {
  const mods = FLAT_TEX[key] ?? FLAT_TEX.classic ?? [];
  const list = mods.map((m) => fromModule(m));
  await Promise.all(list.map((t) => whenLoaded(t)));
  return list;
}

/** Each pose's soft shadow on the wood (shared by every skin). */
export async function loadFlatShadows(): Promise<(THREE.Texture | null)[]> {
  const list = FLAT_SHADOW_TEX.map((m) => fromModule(m, false));
  await Promise.all(list.map((t) => whenLoaded(t)));
  return list;
}
