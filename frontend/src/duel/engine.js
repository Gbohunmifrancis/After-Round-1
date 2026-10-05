// Boots one slap duel screen (UI, 3D stage, sound) on its own bus and clock, like the preview's main.js.
// The match page feeds it server duels through the bus (see src/components/SlapDuel.tsx).
import { createBus } from "./bus.js";
import { createClock } from "./clock.js";
import { createSound } from "./sound.js";
import { Stage } from "./stage.js";
import { UI } from "./ui.js";

export function createDuelEngine(root, { reducedMotion = false, sound: soundOn = true, music = true, volume = 0.8, overrides = {} } = {}) {
  const bus = createBus();
  const clock = createClock({ reducedMotion });
  const ui = new UI(root, { bus, clock, reducedMotion });
  const sound = createSound();
  let stage = null;
  let disposed = false;
  sound.attach({ bus, clock });
  sound.setOverrides(overrides);
  sound.setVolume(volume);
  try {
    stage = new Stage(ui.stageCanvas, { bus, clock });
    stage.ready.then(
      () => !disposed && ui.setProjector((what) => stage.project(what)),
      () => !disposed && ui.showNoWebGL(),
    );
  } catch {
    stage = null;
    ui.showNoWebGL();
  }
  bus.emit("duel:config", { reducedMotion, sound: soundOn, music });
  clock.start();
  return {
    bus,
    clock,
    ui,
    sound,
    get stage() {
      return stage;
    },
    dispose() {
      disposed = true;
      clock.stop();
      sound.detach();
      stage?.dispose();
      ui.dispose();
      bus.clear();
    },
  };
}
