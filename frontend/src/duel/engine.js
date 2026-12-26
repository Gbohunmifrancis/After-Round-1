// Boots one slap duel screen (the top-down view and sound) on its own bus and clock.
// The match page feeds it server duels through the bus (see src/components/SlapDuel.tsx).
import { createBus } from "./bus.js";
import { createClock } from "./clock.js";
import { createSound } from "./sound.js";
import { TopView } from "./top-view.js";

export function createDuelEngine(root, { reducedMotion = false, sound: soundOn = true, music = true, volume = 0.8, overrides = {} } = {}) {
  const bus = createBus();
  const clock = createClock({ reducedMotion });
  const view = new TopView(root, { bus, clock, reducedMotion });
  const sound = createSound();
  sound.attach({ bus, clock });
  sound.setOverrides(overrides);
  sound.setVolume(volume);
  bus.emit("duel:config", { reducedMotion, sound: soundOn, music });
  clock.start();
  return {
    bus,
    clock,
    view,
    sound,
    /** Everything stands still and silent, and goes on from there. */
    hold(on) {
      clock.hold(on);
      sound.hold(on);
    },
    dispose() {
      clock.stop();
      sound.detach();
      view.dispose();
      bus.clear();
    },
  };
}
