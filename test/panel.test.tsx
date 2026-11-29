import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { activate, deactivate } from "../src/index";
import { WaveletPanel } from "../src/Panel";
import { qualified } from "../src/params";
import { React } from "../src/rt";
import { fakeApi, type FakeOptions } from "./support/fake-api";

function setup(params: Record<string, unknown> = {}, options: FakeOptions = {}) {
  const rig = fakeApi(params, options);
  activate(rig.api);
  const view = render(<WaveletPanel />);
  const slider = (label: string) => {
    const found = rig.sliders(view.container).find((s) => s.label === label);
    if (!found) throw new Error(`no slider ${label}`);
    return found;
  };
  const picker = () => view.getByRole("combobox", { name: "Show" }) as HTMLSelectElement;
  const show = (value: string) => fireEvent.change(picker(), { target: { value } });
  return { rig, view, slider, picker, show };
}

afterEach(() => {
  cleanup();
  deactivate();
});

describe("the panel", () => {
  it("lists the scale count, then one opacity per scale, finest first", () => {
    const { rig, view } = setup();
    expect(rig.sliders(view.container).map((s) => s.label)).toEqual(["Scales", "Scale 1", "Scale 2", "Scale 3", "Scale 4", "Scale 5"]);
  });

  it("starts with five scales, each at 100%", () => {
    const { slider } = setup();
    expect(slider("Scales")).toMatchObject({ value: 5, min: 1, max: 7, step: 1, defaultValue: 5 });
    expect(slider("Scale 3")).toMatchObject({ value: 100, min: 0, max: 200, step: 1, defaultValue: 100 });
  });

  it("explains each control on hover, never in the panel", () => {
    const { view } = setup();
    const tips = [...view.container.querySelectorAll("[title]")].map((el) => el.getAttribute("title") ?? "");
    expect(tips.some((t) => t.includes("finest"))).toBe(true);
    expect(tips.filter((t) => /px/.test(t))).toHaveLength(5);
    expect(view.container.querySelectorAll("p")).toHaveLength(0);
  });

  it("writes an opacity and the draw count as a slider moves, and one undo step on release", () => {
    const { rig, slider } = setup();
    act(() => slider("Scale 2").onChange(40));
    expect(rig.params()).toEqual({ [qualified("scale2")]: 40, [qualified("draws")]: 2 });
    act(() => slider("Scale 2").onCommit?.());
    expect(rig.commits).toEqual(["Wavelet Decompose: Scale 2"]);
    act(() => slider("Scale 2").onChange(100));
    expect(rig.params()[qualified("draws")]).toBe(0);
  });

  it("shows as many opacities as scales, and leaves out those past the count when drawing", () => {
    const { rig, view, slider } = setup({ [qualified("scale4")]: 50, [qualified("draws")]: 4 });
    act(() => slider("Scales").onChange(3));
    expect(rig.params()).toMatchObject({ [qualified("scales")]: 3, [qualified("draws")]: 0 });
    expect(rig.sliders(view.container).map((s) => s.label)).toEqual(["Scales", "Scale 1", "Scale 2", "Scale 3"]);
    act(() => slider("Scales").onCommit?.());
    expect(rig.commits).toEqual(["Wavelet Decompose: Scales"]);
  });
});

describe("showing one scale", () => {
  it("offers the result, each scale and the residual from one dropdown, the result chosen", () => {
    const { picker } = setup();
    expect([...picker().options].map((o) => o.textContent)).toEqual(["Result", "Scale 1", "Scale 2", "Scale 3", "Scale 4", "Scale 5", "Residual"]);
    expect(picker().value).toBe("0");
    expect(picker().title).toMatch(/grey detail layer/);
  });

  it("lists all seven scales at the most, in one control that never outgrows a narrow dock", () => {
    const { picker, slider } = setup();
    act(() => slider("Scales").onChange(7));
    expect(picker().options).toHaveLength(9);
  });

  it("draws a scale or the residual in the live view only, never into the edit", () => {
    const { rig, show } = setup({ [qualified("scale1")]: 30 });
    show("2");
    expect(rig.viewValues.at(-1)).toEqual({ [qualified("view")]: 2, [qualified("draws")]: 2 });
    show("-1");
    expect(rig.viewValues.at(-1)).toEqual({ [qualified("view")]: -1, [qualified("draws")]: 5 });
    show("0");
    expect(rig.viewValues.at(-1)).toBeNull();
    expect(rig.params()).toEqual({ [qualified("scale1")]: 30 });
    expect(rig.commits).toEqual([]);
  });

  it("follows the scale count, and goes back to the result when the shown scale is gone", () => {
    const { rig, slider, picker, show } = setup();
    show("-1");
    act(() => slider("Scales").onChange(6));
    expect(rig.viewValues.at(-1)).toEqual({ [qualified("view")]: -1, [qualified("draws")]: 6 });
    show("5");
    act(() => slider("Scales").onChange(4));
    expect(rig.viewValues.at(-1)).toBeNull();
    expect(picker().value).toBe("0");
  });

  it("stops showing it when the panel closes", () => {
    const { rig, view, show } = setup();
    show("3");
    view.unmount();
    expect(rig.viewValues.at(-1)).toBeNull();
  });

  it("draws a scale or the residual inside a mask for that mask only, never into its edit", () => {
    const { rig, picker, show } = setup({ [qualified("scale1")]: 30 }, { maskId: "m1" });
    expect([...picker().options].map((o) => o.textContent)).toContain("Residual");
    show("-1");
    expect(rig.viewValues.at(-1)).toEqual({ [qualified("view")]: -1, [qualified("draws")]: 5 });
    show("0");
    expect(rig.viewValues.at(-1)).toBeNull();
    expect(rig.viewMasks.every((m) => m === "m1")).toBe(true);
    expect(rig.params()).toEqual({ [qualified("scale1")]: 30 });
    expect(rig.commits).toEqual([]);
  });

  it("stops showing it in the mask when the mask's panel closes", () => {
    const { rig, view, show } = setup({}, { maskId: "m1" });
    show("2");
    view.unmount();
    expect(rig.viewValues.at(-1)).toBeNull();
    expect(rig.viewMasks.at(-1)).toBe("m1");
  });

  it("shows the photo's view on the photo's values only", () => {
    const { rig, show } = setup();
    show("2");
    expect(rig.viewMasks.every((m) => m === null)).toBe(true);
  });
});
