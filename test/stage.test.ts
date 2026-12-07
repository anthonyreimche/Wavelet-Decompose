// The stage contract the host relies on, and what a draw may cost. Unit tests
// can't run GLSL; the GPU spec (test/gpu) renders it.

import { describe, expect, it } from "vitest";
import { INLINE_GLSL, PASSES, READS_PER_LEVEL_DRAW, READS_PER_ROW, ROWS_PER_DRAW } from "../src/glsl";
import { MAX_SCALES, RESULT } from "../src/model";
import { EDIT_KEYS, OPACITY_KEYS, qualified } from "../src/params";
import { waveletStage } from "../src/stage";

const stage = waveletStage();
const ALL_KEYS = [...EDIT_KEYS, "draws", "view"];
const passes = (stage.passes ?? []).map((p, i) => ({ name: PASSES[i].name, glsl: p.glsl, helpers: p.helpers ?? "" }));

/** The body of a helper function, by name. */
function body(src: string, name: string): string {
  const start = src.search(new RegExp(`\\b\\w+\\s+${name}\\s*\\(`));
  if (start < 0) throw new Error(`no helper ${name}`);
  const open = src.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++;
    if (src[i] === "}" && --depth === 0) return src.slice(open, i + 1);
  }
  throw new Error(`unclosed helper ${name}`);
}
const count = (src: string, re: RegExp) => (src.match(re) ?? []).length;
const FETCH = /\b(?:fetchPrev4|fetchInput)\s*\(/g;

describe("the stage", () => {
  it("flags the worked-out draw count and view so History ignores them", () => {
    const flagged = (stage.uniforms ?? []).filter((u) => u.computed).map((u) => u.key);
    expect(flagged.sort()).toEqual(["draws", "view"]);
  });

  it("reads the edited image display-encoded, as GIMP's R'G'B' holds it", () => {
    expect(stage).toMatchObject({
      phase: "display-adjust",
      reads: "current",
      space: { encoding: "perceptual", primaries: "rec709" },
    });
  });

  it("runs ahead of the sharpening tools", () => {
    expect(stage.priority).toBe(110);
  });

  it("declares every key inline, for presets and paste, and the passes' keys as the same uniforms", () => {
    expect(stage.uniforms.map((u) => u.key)).toEqual(ALL_KEYS);
    expect(stage.uniforms.filter((u) => OPACITY_KEYS.includes(u.key)).map((u) => u.label)).toEqual(
      Array.from({ length: MAX_SCALES }, (_, k) => `Scale ${k + 1}`),
    );
    const inline = new Map(stage.uniforms.map((u) => [u.key, u]));
    for (const pass of stage.passes ?? []) for (const u of pass.uniforms ?? []) expect(inline.get(u.key)).toEqual(u);
  });

  it("gives each pass only the keys its shader reads", () => {
    stage.passes?.forEach((pass, i) => {
      expect(pass.uniforms?.map((u) => u.key)).toEqual(PASSES[i].keys);
      for (const key of ALL_KEYS) {
        const reads = new RegExp(`\\b${key}\\b`).test(`${passes[i].helpers}\n${passes[i].glsl}`);
        expect([passes[i].name, key, PASSES[i].keys.includes(key)]).toEqual([passes[i].name, key, reads]);
      }
    });
  });

  it("starts each colour chain once and runs one draw per level, all as many as the edit needs", () => {
    expect(passes.map((p) => p.name)).toEqual(["red and green: start", "red and green: levels", "blue: start", "blue: levels"]);
    expect(stage.passes?.map((p) => [p.channels, p.iterations])).toEqual([
      [4, { key: "draws", max: 1 }],
      [4, { key: "draws", max: MAX_SCALES }],
      [4, { key: "draws", max: 1 }],
      [4, { key: "draws", max: MAX_SCALES }],
    ]);
  });

  it("is dormant while nothing is drawn, and changes nothing until the passes have drawn", () => {
    expect(stage.dormantWhen).toEqual({ draws: 0 });
    expect(INLINE_GLSL.trim().startsWith("if (draws > 0)")).toBe(true);
  });

  it("scales the radius from the photo's pixels to the render's", () => {
    for (const p of passes.filter((p) => p.name.endsWith("levels"))) expect(p.helpers).toContain("uSourceSize");
  });

  it("holds each opacity to 0 to 200% itself, as the host binds the bag's value unclamped", () => {
    for (const p of passes.filter((p) => p.name.endsWith("levels"))) expect(body(p.helpers, "wdOpacity")).toMatch(/clamp\(.*0\.0,\s*200\.0\)/);
  });

  it("can run inside masks", () => {
    expect(stage.mask).toEqual({ maskable: true });
  });
});

describe("a draw's cost and what ANGLE's D3D11 back end needs", () => {
  it("starts a chain with one read of the input", () => {
    for (const p of passes.filter((p) => p.name.endsWith("start"))) expect([p.name, count(p.glsl + p.helpers, FETCH)]).toEqual([p.name, 1]);
  });

  it("reads 25 texels for a level: five rows of five", () => {
    expect(READS_PER_LEVEL_DRAW).toBe(25);
    for (const p of passes.filter((p) => p.name.endsWith("levels"))) {
      expect(count(p.glsl, FETCH)).toBe(0);
      expect(count(body(p.helpers, "wdAt"), FETCH)).toBe(1);
      expect(count(body(p.helpers, "wdRow"), /\bwdAt\s*\(/g)).toBe(READS_PER_ROW);
      expect(count(body(p.helpers, "wdBlur"), /\bwdRow\s*\(/g)).toBe(ROWS_PER_DRAW);
      expect(count(p.glsl, /\bwdBlur\s*\(/g)).toBe(1);
      expect(count(p.helpers.replace(body(p.helpers, "wdAt"), ""), FETCH)).toBe(0);
    }
  });

  it("loops nowhere", () => {
    for (const p of passes) expect([p.name, /\b(for|while)\s*\(/.test(p.glsl + p.helpers)]).toEqual([p.name, false]);
  });

  it("reads texels exactly, never through a filtered read", () => {
    for (const p of passes) {
      expect([p.name, (p.glsl + p.helpers).match(/\b(?:readPrev4|readPrev|texture|textureLod|readSource)\s*\(/g) ?? []]).toEqual([p.name, []]);
    }
  });

  it("rounds every store to the nearest half itself: D3D11 truncates toward 0 where SwiftShader rounds", () => {
    for (const p of passes) expect([p.name, /\bc = wdHalf4\([^;]*\);\s*$/.test(p.glsl)]).toEqual([p.name, true]);
  });

  it("leaves the passes no arrays", () => {
    for (const p of passes) expect([p.name, (p.glsl + p.helpers).match(/\w+\s*\[\s*\d*\s*\]/g) ?? []]).toEqual([p.name, []]);
  });

  it("names no uniform key as a local variable or function", () => {
    const text = [...passes.map((p) => `${p.helpers}\n${p.glsl}`), INLINE_GLSL].join("\n");
    for (const key of ALL_KEYS) expect(text).not.toMatch(new RegExp(`\\b(int|float|vec2|vec3|vec4|bool)\\s+${key}\\b`));
  });

  it("never raises a negative number to a power", () => {
    for (const p of passes) for (const call of (p.helpers.match(/pow\(([^,]*),/g) ?? [])) expect(call).toContain("max(");
  });
});

describe("computed values for a photo never opened in Develop", () => {
  it("works the draw count out from the scales and opacities alone, and leaves the view at the result", async () => {
    const paramBag = { [qualified("scales")]: 4, [qualified("scale2")]: 50 };
    const input = { photo: {} as never, paramBag, sourceSize: { width: 1, height: 1 }, readSourceSample: async () => null };
    expect(await stage.computeUniforms?.(input)).toEqual({ draws: 2, view: RESULT });
    expect(await stage.computeUniforms?.({ ...input, paramBag: {} })).toEqual({ draws: 0, view: RESULT });
  });
});
