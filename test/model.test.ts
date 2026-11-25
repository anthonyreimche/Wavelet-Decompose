import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_PARAMS,
  MAX_SCALES,
  RESIDUAL,
  RESULT,
  decompose,
  gimpComposite,
  hatBlur,
  levels,
  radiusTexels,
  stageOutput,
  stageResult,
  viewGain,
  viewLevels,
  type Params,
} from "../src/model";

interface Reference {
  width: number;
  height: number;
  scales: number;
  image: number[];
  layers: number[][];
  residual: number[];
}

// Built by test/reference/gegl_ref.c from GEGL's and GIMP's own code.
const REF = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "reference", "gegl-reference.json"), "utf8"),
) as Reference;
const W = REF.width;
const H = REF.height;
const IMAGE = Float32Array.from(REF.image);

const worst = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let d = 0;
  for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i] - b[i]));
  return d;
};

const withOpacity = (opacity: number[], scales = REF.scales): Params => ({
  scales,
  opacity: [...opacity, ...Array<number>(MAX_SCALES - opacity.length).fill(100)],
});

const output = (p: Params, view = RESULT) => stageOutput(IMAGE, stageResult(IMAGE, W, H, p, view), view);

describe("the decomposition", () => {
  it("matches GEGL's wavelet blur and GIMP's grain extract, edges clamped, past the image's size", () => {
    const d = decompose(IMAGE, W, H, REF.scales);
    expect(d.layers).toHaveLength(REF.scales);
    for (let k = 0; k < REF.scales; k++) expect(worst(d.layers[k], REF.layers[k]), `Scale ${k + 1}`).toBeLessThan(1e-6);
    expect(worst(d.residual, REF.residual)).toBeLessThan(1e-6);
  });

  it("adds back up to the photo: the residual plus every layer less its grey", () => {
    const d = decompose(IMAGE, W, H, REF.scales);
    const sum = d.residual.map((v, i) => v + d.layers.reduce((s, l) => s + l[i] - 0.5, 0));
    expect(worst(sum, IMAGE)).toBeLessThan(1e-6);
    expect(worst(gimpComposite(d, Array<number>(REF.scales).fill(100)), IMAGE)).toBeLessThan(1e-5);
  });

  it("blurs between texels at a fractional reach, and exactly GEGL's way at a whole one", () => {
    const flat = new Float32Array(9 * 3).fill(0);
    flat[3 * 4] = 1; // one bright texel in the middle of a 9 x 1 row
    const half = hatBlur(flat, 9, 1, 0.5);
    expect([half[3 * 3], half[3 * 4], half[3 * 5]]).toEqual([0.125, 0.75, 0.125]);
    const whole = hatBlur(flat, 9, 1, 2);
    expect([whole[3 * 2], whole[3 * 4], whole[3 * 6]]).toEqual([0.25, 0.5, 0.25]);
  });
});

describe("the stage's change", () => {
  it("is nothing at 100% everywhere, and computes no level", () => {
    expect(levels(DEFAULT_PARAMS)).toBe(0);
    expect(worst(output({ ...DEFAULT_PARAMS, scales: REF.scales }), IMAGE)).toBe(0);
  });

  it("stacks exactly as GIMP does with each scale hidden or kept", () => {
    const d = decompose(IMAGE, W, H, REF.scales);
    for (const opacity of [
      [0, 100, 100, 100, 100, 100],
      [100, 0, 0, 100, 100, 100],
      [0, 0, 0, 0, 0, 0],
      [100, 100, 100, 100, 100, 0],
    ]) {
      expect([opacity, worst(output(withOpacity(opacity)), gimpComposite(d, opacity)) < 1e-5]).toEqual([opacity, true]);
    }
  });

  it("composites one scale's partial opacity in linear light exactly as GIMP does", () => {
    const d = decompose(IMAGE, W, H, REF.scales);
    for (const opacity of [
      [50, 100, 100, 100, 100, 100],
      [100, 100, 20, 100, 100, 100],
      [100, 100, 100, 100, 100, 75],
      [0, 0, 40, 100, 100, 100],
    ]) {
      expect([opacity, worst(output(withOpacity(opacity)), gimpComposite(d, opacity)) < 1e-6]).toEqual([opacity, true]);
    }
  });

  it("stays within a few thousandths of GIMP's stack with several partial scales", () => {
    const d = decompose(IMAGE, W, H, REF.scales);
    for (const opacity of [
      [30, 60, 80, 100, 100, 100],
      [100, 100, 100, 50, 50, 50],
      [100, 50, 0, 100, 100, 100],
    ]) {
      const ours = output(withOpacity(opacity));
      expect([opacity, worst(ours, gimpComposite(d, opacity)) < 0.002]).toEqual([opacity, true]);
      expect(worst(ours, IMAGE), "the case changes the image").toBeGreaterThan(0.04);
    }
  });

  it("strengthens a scale above 100% as a copy of its layer at the extra opacity would", () => {
    const d = decompose(IMAGE, W, H, REF.scales);
    for (const opacity of [[200], [150], [100, 100, 100, 130]]) {
      const full = [...opacity, ...Array<number>(REF.scales - opacity.length).fill(100)];
      expect([opacity, worst(output(withOpacity(opacity)), gimpComposite(d, full)) < 1e-6]).toEqual([opacity, true]);
    }
    const doubled = IMAGE.map((v, i) => v + d.layers[0][i] - 0.5);
    expect(worst(output(withOpacity([200])), doubled)).toBeLessThan(1e-6);
  });

  it("ignores the opacity of a scale past the scale count", () => {
    const p = withOpacity([100, 100, 40], 2);
    expect(levels(p)).toBe(0);
    expect(worst(output(p), IMAGE)).toBe(0);
  });
});

describe("the views", () => {
  const p = withOpacity([20, 150, 0, 100, 100, 100]);
  const d = decompose(IMAGE, W, H, REF.scales);

  it("shows one scale on its own as its grey layer, whatever the opacities", () => {
    for (let k = 1; k <= REF.scales; k++) expect(worst(output(p, k), d.layers[k - 1]), `Scale ${k}`).toBeLessThan(1e-6);
  });

  it("shows the residual", () => {
    expect(worst(output(p, RESIDUAL), d.residual)).toBeLessThan(1e-6);
  });

  it("computes only the levels a view needs", () => {
    expect(levels(p)).toBe(3);
    expect(viewLevels(p, RESULT)).toBe(3);
    expect(viewLevels(p, 2)).toBe(2);
    expect(viewLevels(p, RESIDUAL)).toBe(REF.scales);
    expect(viewLevels({ ...p, scales: 4 }, 6)).toBe(4);
  });

  it("keeps one layer, or takes them all away", () => {
    expect([0, 1, 2].map((k) => viewGain(2, k))).toEqual([0, 1, 0]);
    expect([0, 1, 2].map((k) => viewGain(RESIDUAL, k))).toEqual([-1, -1, -1]);
  });
});

describe("the radius", () => {
  it("is 2^k of the full-size photo's pixels, scaled to the render", () => {
    expect([0, 1, 6].map((k) => radiusTexels(k, 6000, 6000))).toEqual([1, 2, 64]);
    expect(radiusTexels(3, 4096, 8192)).toBe(4);
    expect(radiusTexels(2, 960, 0)).toBe(4);
  });
});
