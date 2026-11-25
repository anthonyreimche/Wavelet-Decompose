import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, RESIDUAL, RESULT, type Params } from "../src/model";
import { bagPatch, qualified, readParams, rederivePatch, resetPatch, viewPatch } from "../src/params";

const opacity = (...first: number[]) => [...first, ...Array<number>(7 - first.length).fill(100)];

describe("the bag", () => {
  it("reads five scales, all at 100%, from an empty bag", () => {
    expect(readParams({})).toEqual({ scales: 5, opacity: [100, 100, 100, 100, 100, 100, 100] });
    expect(readParams({})).toEqual(DEFAULT_PARAMS);
  });

  it("names each scale's opacity as its layer is named", () => {
    expect(readParams({ [qualified("scale1")]: 40, [qualified("scale7")]: 0 }).opacity).toEqual([40, 100, 100, 100, 100, 100, 0]);
  });

  it("clamps each number to its range and skips values of the wrong type", () => {
    const p = readParams({
      [qualified("scales")]: 12,
      [qualified("scale1")]: -5,
      [qualified("scale2")]: 260,
      [qualified("scale3")]: "50",
      [qualified("scale4")]: Number.NaN,
    });
    expect(p).toEqual({ scales: 7, opacity: opacity(0, 200) });
    expect(readParams({ [qualified("scales")]: 0 }).scales).toBe(1);
    expect(readParams({ [qualified("scales")]: 3.6 }).scales).toBe(4);
  });

  it("writes the edit with its draw count: the levels up to the coarsest scale moved", () => {
    const p: Params = { scales: 5, opacity: opacity(100, 60, 100, 0) };
    expect(bagPatch(p)).toEqual({
      [qualified("scales")]: 5,
      [qualified("scale1")]: 100,
      [qualified("scale2")]: 60,
      [qualified("scale3")]: 100,
      [qualified("scale4")]: 0,
      [qualified("scale5")]: 100,
      [qualified("scale6")]: 100,
      [qualified("scale7")]: 100,
      [qualified("draws")]: 4,
    });
  });

  it("resets to an untouched edit that draws nothing", () => {
    expect(resetPatch()).toMatchObject({ [qualified("scales")]: 5, [qualified("scale1")]: 100, [qualified("draws")]: 0 });
  });
});

describe("re-deriving", () => {
  it("leaves a bag without the edit alone", () => {
    expect(rederivePatch({ "other.stage.key": 1 })).toBeNull();
  });

  it("leaves a consistent bag alone", () => {
    expect(rederivePatch(bagPatch({ scales: 5, opacity: opacity(30) }))).toBeNull();
  });

  it("fixes the draw count of a bag that carried only some of the edit", () => {
    expect(rederivePatch({ [qualified("scale2")]: 30 })).toEqual({ [qualified("draws")]: 2 });
    expect(rederivePatch({ [qualified("scale2")]: 30, [qualified("scales")]: 1 })).toEqual({ [qualified("draws")]: 0 });
    expect(rederivePatch({ [qualified("draws")]: 3 })).toEqual({ [qualified("draws")]: 0 });
  });
});

describe("the live view's values", () => {
  const p: Params = { scales: 4, opacity: opacity(50) };

  it("show the result with none", () => {
    expect(viewPatch(p, RESULT)).toBeNull();
  });

  it("show one scale, computing the levels up to it", () => {
    expect(viewPatch(p, 3)).toEqual({ [qualified("view")]: 3, [qualified("draws")]: 3 });
  });

  it("show the residual, computing every level", () => {
    expect(viewPatch(p, RESIDUAL)).toEqual({ [qualified("view")]: -1, [qualified("draws")]: 4 });
  });
});
