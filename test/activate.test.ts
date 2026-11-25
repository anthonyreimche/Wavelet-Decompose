import { describe, expect, it } from "vitest";
import { PANEL_ID, activate, deactivate } from "../src/index";
import { STAGE_ID, qualified } from "../src/params";
import { fakeApi } from "./support/fake-api";

describe("activate", () => {
  it("registers the stage and a panel that also edits masks", () => {
    const rig = fakeApi();
    activate(rig.api);
    expect(rig.stages.map((s) => s.id)).toEqual([STAGE_ID]);
    expect(rig.panels.map((p) => p.id)).toEqual([PANEL_ID]);
    expect(rig.panels[0].title).toBe("Wavelet Decompose");
    expect(rig.panels[0].mask?.owns).toEqual(
      ["scales", "scale1", "scale2", "scale3", "scale4", "scale5", "scale6", "scale7", "draws"].map(qualified),
    );
    deactivate();
  });

  it("resets the photo's edit to an untouched one", () => {
    const rig = fakeApi({ [qualified("scales")]: 3, [qualified("scale2")]: 0, [qualified("draws")]: 2 });
    activate(rig.api);
    rig.panels[0].onReset?.();
    expect(rig.params()).toMatchObject({ [qualified("scales")]: 5, [qualified("scale2")]: 100, [qualified("draws")]: 0 });
    expect(rig.commits).toEqual(["Wavelet Decompose reset"]);
    deactivate();
  });

  it("re-derives the draw count of a pasted edit, and a mask's", () => {
    const rig = fakeApi();
    activate(rig.api);
    rig.replace({ [qualified("scale3")]: 25 });
    expect(rig.params()[qualified("draws")]).toBe(3);
    rig.setMasks([{ id: "m1", bag: { [qualified("scale1")]: 0 } }]);
    expect(rig.maskBag("m1")?.[qualified("draws")]).toBe(1);
    deactivate();
  });

  it("stops re-deriving once deactivated", () => {
    const rig = fakeApi();
    activate(rig.api);
    deactivate();
    rig.replace({ [qualified("scale3")]: 25 });
    expect(rig.params()[qualified("draws")]).toBeUndefined();
  });
});
