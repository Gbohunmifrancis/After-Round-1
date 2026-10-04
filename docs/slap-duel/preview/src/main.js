// Boot: build the UI, the 3D stage and the sound engine, then hand control to the director.
import { bus } from "./bus.js";
import { clock } from "./clock.js";
import { Director } from "./director.js";
import { sound } from "./sound.js";
import { Stage } from "./stage.js";
import { UI } from "./ui.js";

async function boot() {
  const root = document.getElementById("app");
  const ui = new UI(root, { bus, clock });
  let stage = null;
  try {
    stage = new Stage(ui.stageCanvas, { bus, clock });
    await stage.ready;
    ui.setProjector((what) => stage.project(what));
  } catch (err) {
    console.error("3D stage failed", err);
    ui.showNoWebGL(err);
  }
  sound.attach({ bus, clock });
  const director = new Director({ bus, clock });
  Object.assign(window, { __bus: bus, __clock: clock, __director: director, __stage: stage, __ui: ui, __sound: sound });
  director.boot();
  clock.start();
  window.__previewReady = true;
}

boot();
