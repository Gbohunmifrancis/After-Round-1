// STUB: replaced by the ui agent (SPEC.md §4.3).
export class UI {
  constructor(root, { bus, clock }) {
    this.stageCanvas = document.createElement("canvas");
    root.append(this.stageCanvas);
  }
  setProjector() {}
  showNoWebGL() {}
}
