/**
 * Records the web's synthesized sounds (frontend/src/lib/sound.ts, WebAudio) to WAV files for the mobile app, which has no WebAudio.
 * The web's own engine runs here against node-web-audio-api's OfflineAudioContext, so the app plays exactly the same effects.
 *
 *   cd <a folder with node-web-audio-api, three and tsx installed>
 *   npx tsx "<repo>/tools/mobile/bake_sounds.ts" "<that folder>/node_modules"
 *
 * Writes mobile/assets/sfx/web/<name>.wav (every effect, the pitch variants of select / count / spotlight, the "gbede" drop drums) and
 * two loops (the woro chant groove and the match groove), plus mobile/src/lib/sfx-index.ts mapping names to require() calls.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const modules = process.argv[2];
if (!modules) throw new Error("Pass the node_modules folder that has node-web-audio-api");
const req = createRequire(path.join(modules, "noop.js"));
const { OfflineAudioContext } = req("node-web-audio-api") as { OfflineAudioContext: new (ch: number, len: number, sr: number) => any };

const ROOT = "C:/Users/ADMIN/OneDrive/Desktop/PROJECTS/After Round 1";
const OUT = path.join(ROOT, "mobile", "assets", "sfx", "web");
const SR = 32000;

let current: any = null;
const g = globalThis as Record<string, unknown>;
g.window = { AudioContext: function () { return current; }, addEventListener() {} };
g.document = { visibilityState: "visible", addEventListener() {} };
g.fetch = () => Promise.reject(new Error("offline"));
g.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

function wav(buf: any): Buffer {
  const ch = buf.numberOfChannels;
  const a = buf.getChannelData(0) as Float32Array;
  const b = ch > 1 ? (buf.getChannelData(1) as Float32Array) : a;
  // mono mix, trimmed after the last sample above -60 dB (plus a short tail)
  let end = a.length - 1;
  while (end > 0 && Math.abs(a[end]) < 0.001 && Math.abs(b[end]) < 0.001) end--;
  end = Math.min(a.length, end + Math.round(SR * 0.05));
  const n = Math.max(1, end);
  const out = Buffer.alloc(44 + n * 2);
  out.write("RIFF", 0);
  out.writeUInt32LE(36 + n * 2, 4);
  out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(SR, 24);
  out.writeUInt32LE(SR * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36);
  out.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, (a[i] + b[i]) / 2)) * 32767), 44 + i * 2);
  return out;
}

async function main() {
  const mod = await import(pathToFileURL(path.join(ROOT, "frontend", "src", "lib", "sound.ts")).href);
  const sound = mod.sound as any;
  fs.mkdirSync(OUT, { recursive: true });
  const index: string[] = [];

  async function render(name: string, seconds: number, play: () => void, loop = false) {
    current = new OfflineAudioContext(2, Math.round(SR * seconds), SR);
    sound.ctx = null;
    sound.unlocked = false;
    sound.track = null;
    sound.wantTrack = null;
    sound.buffers = new Map();
    sound.unlock();
    play();
    const buf = await current.startRendering();
    fs.writeFileSync(path.join(OUT, `${name}.wav`), loop ? wavFull(buf) : wav(buf));
    index.push(`  "${name}": require("@/assets/sfx/web/${name}.wav"),`);
  }

  // A loop keeps its full length (no trimming) so it repeats on the beat.
  function wavFull(buf: any): Buffer {
    const a = buf.getChannelData(0) as Float32Array;
    const copy = { numberOfChannels: buf.numberOfChannels, getChannelData: (c: number) => buf.getChannelData(c) };
    const full = wav(copy);
    const n = a.length;
    if ((full.length - 44) / 2 >= n) return full;
    const out = Buffer.alloc(44 + n * 2);
    full.copy(out, 0, 0, 44);
    out.writeUInt32LE(36 + n * 2, 4);
    out.writeUInt32LE(n * 2, 40);
    full.copy(out, 44, 44);
    return out;
  }

  const effects: [string, number][] = [
    ["tap", 0.5], ["tab", 0.6], ["open", 0.8], ["close", 0.5], ["lock", 1], ["coin", 0.7], ["coins", 1], ["purchase", 1.6], ["checkout", 2],
    ["tick", 0.4], ["tickUrgent", 0.5], ["ready", 0.9], ["set", 0.9], ["slam", 1.4], ["win", 2.6], ["lose", 1.8], ["levelUp", 2.4],
    ["chest", 1.8], ["error", 0.6], ["notify", 0.9], ["whoosh", 0.9], ["online", 1.2], ["power", 1.8],
  ];
  for (const [name, secs] of effects) await render(name, secs, () => sound.play(name, 0));
  for (let p = 0; p < 12; p++) await render(`select-${p}`, 0.6, () => sound.play("select", p));
  for (let p = 0; p < 10; p++) await render(`count-${p}`, 0.6, () => sound.play("count", p));
  for (let p = 0; p < 5; p++) await render(`spotlight-${p}`, 0.6, () => sound.play("spotlight", p));
  await render("gbede", 1.2, () => sound.sing("gbede"));

  // The grooves: one 4-bar phrase (64 sixteenth steps), rendered straight from the sequencer.
  for (const [track, bpm] of [["chant", 96], ["match", 116]] as const) {
    const stepDur = 60 / bpm / 4;
    await render(`music-${track}`, stepDur * 64, () => {
      sound.track = track;
      sound.chantBpm = bpm;
      for (let s = 0; s < 64; s++) sound.playStep(s, s * stepDur, stepDur);
    }, true);
  }

  fs.writeFileSync(
    path.join(ROOT, "mobile", "src", "lib", "sfx-index.ts"),
    ["/* Generated by tools/mobile/bake_sounds.ts from the web's frontend/src/lib/sound.ts. Do not edit. */", "/* eslint-disable */", "export const WEB_SFX: Record<string, number> = {", ...index, "};", ""].join("\n"),
  );
  console.log(`recorded ${index.length} sounds`);
  process.exit(0);
}

void main();
