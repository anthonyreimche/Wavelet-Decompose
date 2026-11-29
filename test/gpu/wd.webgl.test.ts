// The stage on the real renderer. Run via `npm run test:gpu` (run.cjs copies
// this file into a SafeLight checkout and runs it under its headless
// Chromium + SwiftShader rig). What the CPU suite cannot check:
//  - the four passes compile with the host's namespacing and draw as many
//    times as the edit or the view needs;
//  - an untouched edit leaves the frame as it was;
//  - the levels, each scale's opacity, the views and a render smaller than the
//    photo (radii between texels) land on the CPU model in src/model.ts;
//  - a mask's copy shows a view inside the mask only, from view values the
//    host draws over that mask's bag (Safelight 3.2.9);
//  - a frame's cost on a 4096 px photo with all seven levels.

import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, MAX_SCALES, RESIDUAL, RESULT, stageOutput, stageResult, type Params, type View } from "@wd/model";
import { bagPatch, resetPatch, viewPatch } from "@wd/params";
import { waveletStage } from "@wd/stage";
import { CURRENT_PROCESS_VERSION } from "@/catalog/process-version";
import { defaultMaskAdjustments, type Mask } from "@/catalog/types";
import type { ProcessingStageContribution } from "@/extensions/types";
import { OPEN_PROBE, builtinStages, floatImage, identityParams, withRenderer } from "@/rendering/webgl/webgl.test-support";

const W = 160;
const H = 112;
const AS_DRAWN = { encoding: "perceptual", primaries: "rec709" } as const;
const UNTOUCHED = 2e-6;

/** A deterministic hash in [0, 1). */
function hash(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/** Detail at every scale over a dark-to-light ramp: 1 px noise, a fine checker, blocks of 6 and 23 px,
 *  a soft blob, coloured noise and a hard edge, reaching into the darkest values. */
function scene(w: number, h: number) {
  return floatImage(w, h, (x, y) => {
    const ramp = 0.01 + 0.8 * (x / (w - 1));
    const fine = 0.04 * (2 * hash(x, y) - 1) + 0.03 * ((x + y) % 2 ? -1 : 1);
    const blocks = 0.06 * ((Math.floor(x / 6) + Math.floor(y / 6)) % 2 ? -1 : 1) + 0.08 * (Math.floor(x / 23) % 2 ? 1 : -1);
    const blob = 0.15 * Math.exp(-((x - 0.3 * w) ** 2 + (y - 0.6 * h) ** 2) / (2 * (0.12 * w) ** 2));
    const edge = y > 0.7 * h ? 0.1 : 0;
    return [0, 17, 41].map((p) => {
      const colour = 0.05 * (2 * hash(x + p, y - p) - 1);
      return Math.min(Math.max(ramp + fine + blocks + blob + edge + colour, 0.001), 0.999);
    }) as [number, number, number];
  });
}
const SCENE = scene(W, H);

const full = (opacity: number[], scales = DEFAULT_PARAMS.scales): Params => ({
  scales,
  opacity: [...opacity, ...Array<number>(MAX_SCALES - opacity.length).fill(100)],
});

interface Case {
  name: string;
  params: Params;
  view: View;
}

const CASES: Case[] = [
  { name: "Scale 1 hidden", params: full([0]), view: RESULT },
  { name: "Scale 2 at 50%", params: full([100, 50]), view: RESULT },
  { name: "Scales 1 to 3 at 30, 60 and 80%", params: full([30, 60, 80]), view: RESULT },
  { name: "Scale 1 at 200%, Scale 4 at 140%", params: full([200, 100, 100, 140]), view: RESULT },
  { name: "Seven scales, Scale 7 hidden", params: full([100, 100, 100, 100, 100, 100, 0], 7), view: RESULT },
  { name: "Scale 2 on its own", params: full([40]), view: 2 },
  { name: "the residual on its own", params: full([40]), view: RESIDUAL },
];

const bagOf = (c: Case) => ({ ...bagPatch(c.params), ...viewPatch(c.params, c.view) });

interface Frames {
  width: number;
  height: number;
  data: Record<string, Float32Array>;
}

/** A mask over the right half of the frame, its step at u = 0.5, holding `bag`. */
const rightHalf = (bag: Record<string, unknown>): Mask => ({
  id: "m",
  name: "m",
  visible: true,
  invert: false,
  opacity: 100,
  adj: defaultMaskAdjustments(),
  panels: [],
  components: [{ id: "right", kind: "linear", mode: "add", invert: false, linear: { x0: 0.5, y0: 0, x1: 0.5001, y1: 0 } }],
  bag,
});

function render(
  image: ReturnType<typeof floatImage>,
  bags: Record<string, Record<string, unknown>>,
  stages: ProcessingStageContribution[] = [waveletStage()],
  maxEdge?: number,
  masks: Record<string, Mask[]> = {},
): Frames {
  const out: Frames = { width: 0, height: 0, data: {} };
  withRenderer({ stages: [...builtinStages(), ...stages], pipeline: OPEN_PROBE }, (renderer) => {
    if (maxEdge) renderer.setImage(image, maxEdge);
    else renderer.setImage(image);
    for (const [name, bag] of Object.entries(bags)) {
      renderer.setParams(identityParams({ processVersion: CURRENT_PROCESS_VERSION, masks: masks[name] ?? [] }));
      renderer.setContributedParams(bag);
      const frame = renderer.readFloatFrame("pre-output", Infinity, AS_DRAWN);
      if (!frame) throw new Error(`no frame for ${name}`);
      out.width = frame.width;
      out.height = frame.height;
      out.data[name] = frame.data;
    }
  });
  return out;
}

/** How a half-float target rounds a float: SwiftShader to nearest, ANGLE's D3D11 toward zero. */
type Rounding = "nearest" | "zero";

function targetRounding(): Rounding {
  const gl = document.createElement("canvas").getContext("webgl2");
  if (!gl || !gl.getExtension("EXT_color_buffer_float")) throw new Error("no float render targets");
  const shader = (type: number, src: string) => {
    const s = gl.createShader(type);
    if (!s) throw new Error("no shader");
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  };
  const program = gl.createProgram();
  gl.attachShader(program, shader(gl.VERTEX_SHADER, "#version 300 es\nvoid main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 0.0, 1.0); }"));
  gl.attachShader(program, shader(gl.FRAGMENT_SHADER, "#version 300 es\nprecision highp float;\nout vec4 o;\nvoid main() { o = vec4(1.0 + 0.75 * exp2(-10.0)); }"));
  gl.linkProgram(program);
  gl.useProgram(program);
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 1, 1, 0, gl.RGBA, gl.HALF_FLOAT, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  gl.viewport(0, 0, 1, 1);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  const out = new Float32Array(4);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, out);
  if (out[0] === 1 + 2 ** -10) return "nearest";
  if (out[0] === 1) return "zero";
  throw new Error(`a half-float target stored ${out[0]}`);
}
const ROUNDING = targetRounding();

/** A number rounded to a half float's 11 significant bits. */
function half(x: number, rounding: Rounding): number {
  if (x === 0) return 0;
  const step = 2 ** (Math.max(Math.floor(Math.log2(Math.abs(x))), -14) - 10);
  if (rounding === "zero") return Math.trunc(x / step) * step;
  const q = x / step;
  const f = Math.floor(q);
  const d = q - f;
  const r = d < 0.5 ? f : d > 0.5 ? f + 1 : f % 2 === 0 ? f : f + 1;
  return r * step;
}

const quantile = (sorted: number[], q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];

/** How close the frame lands on the model. Both round every store to a half float, but the GPU sums a
 *  blur's taps in another order, so now and then a store rounds the other way: one half-float step,
 *  4.9e-4 between 0.5 and 1, then carried through the coarser levels. The residual view carries the
 *  most, as its change is all of the detail. All of it stays under a third of an 8-bit step (3.9e-3). */
const TOLERANCE = { p50: 1.5e-4, p99: 8e-4, max: 1.5e-3 };

function expectClose(stats: { p50: number; p99: number; max: number }, label: string) {
  expect(stats.p50, label).toBeLessThan(TOLERANCE.p50);
  expect(stats.p99, label).toBeLessThan(TOLERANCE.p99);
  expect(stats.max, label).toBeLessThan(TOLERANCE.max);
}

/** The CPU model's frame: the passes read the stage's input as the host stored it and round their own
 *  stores to nearest; the inline adds the change to the exact input. */
function expected(identity: Float32Array, w: number, h: number, c: Case, radiusScale: number): Float32Array {
  const exact = new Float32Array(w * h * 3);
  const stored = new Float32Array(w * h * 3);
  for (let k = 0; k < w * h; k++) {
    for (let ch = 0; ch < 3; ch++) {
      exact[3 * k + ch] = identity[4 * k + ch];
      stored[3 * k + ch] = half(identity[4 * k + ch], ROUNDING);
    }
  }
  const change = stageResult(stored, w, h, c.params, c.view, radiusScale, (v) => half(v, "nearest"));
  return stageOutput(exact, change, c.view);
}

function compare(frames: Frames, c: Case, radiusScale: number) {
  const { width: w, height: h } = frames;
  const want = expected(frames.data.identity, w, h, c, radiusScale);
  const got = frames.data[c.name];
  const errors: number[] = [];
  let moved = 0;
  for (let k = 0; k < w * h; k++) {
    for (let ch = 0; ch < 3; ch++) {
      errors.push(Math.abs(got[4 * k + ch] - want[3 * k + ch]));
      moved = Math.max(moved, Math.abs(want[3 * k + ch] - frames.data.identity[4 * k + ch]));
    }
  }
  const sorted = errors.sort((a, b) => a - b);
  const stats = { moved, p50: quantile(sorted, 0.5), p99: quantile(sorted, 0.99), max: sorted[sorted.length - 1] };
  console.log(c.name, JSON.stringify(stats));
  return stats;
}

describe("Wavelet Decompose on the GPU", () => {
  const bags: Record<string, Record<string, unknown>> = { identity: resetPatch() };
  for (const c of CASES) bags[c.name] = bagOf(c);
  const frames = render(SCENE, bags);

  it("renders at the photo's size", () => {
    expect([frames.width, frames.height]).toEqual([W, H]);
  });

  it("leaves the frame as it was while every scale is at 100%", () => {
    const without = render(SCENE, { identity: {} }, []).data.identity;
    let worst = 0;
    for (let i = 0; i < without.length; i++) worst = Math.max(worst, Math.abs(frames.data.identity[i] - without[i]));
    expect(worst).toBeLessThan(UNTOUCHED);
  });

  it.each(CASES.map((c) => [c.name, c] as const))("matches the CPU model: %s", (_, c) => {
    const stats = compare(frames, c, 1);
    expect(stats.moved, "the case changes the image").toBeGreaterThan(0.03);
    expectClose(stats, c.name);
  });

  it("blurs between texels when the render is smaller than the photo", () => {
    const big = scene(224, 157);
    const cases: Case[] = [
      { name: "small: Scale 1 hidden", params: full([0]), view: RESULT },
      { name: "small: Scale 3 at 150%, Scale 2 at 40%", params: full([100, 40, 150]), view: RESULT },
      { name: "small: Scale 4 on its own", params: full([]), view: 4 },
    ];
    const small: Record<string, Record<string, unknown>> = { identity: resetPatch() };
    for (const c of cases) small[c.name] = bagOf(c);
    const out = render(big, small, [waveletStage()], 160);
    expect(Math.max(out.width, out.height)).toBe(160);
    const radiusScale = Math.max(out.width, out.height) / 224;
    for (const c of cases) {
      const stats = compare(out, c, radiusScale);
      expect(stats.moved, c.name).toBeGreaterThan(0.03);
      expectClose(stats, c.name);
    }
  });

  // The host draws a mask panel's view values over that mask's bag, so the
  // mask's copy shows the residual and the photo's own stage the result.
  it("shows the residual inside a mask only, from view values in the mask's bag", () => {
    const residual = CASES.find((c) => c.view === RESIDUAL)!;
    const masked = render(SCENE, { identity: resetPatch(), masked: resetPatch() }, [waveletStage()], undefined, {
      masked: [rightHalf(bagOf(residual))],
    });
    const { width: w, height: h } = masked;
    const want = frames.data[residual.name];
    const identity = frames.data.identity;
    // Columns either side of the step, clear of its two-column coverage ramp.
    let inside = 0;
    let outside = 0;
    let moved = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (Math.abs(x - w / 2) <= 2) continue;
        for (let ch = 0; ch < 3; ch++) {
          const k = 4 * (y * w + x) + ch;
          const got = masked.data.masked[k];
          if (x > w / 2) {
            inside = Math.max(inside, Math.abs(got - want[k]));
            moved = Math.max(moved, Math.abs(want[k] - identity[k]));
          } else outside = Math.max(outside, Math.abs(got - identity[k]));
        }
      }
    }
    console.log("residual in a mask", JSON.stringify({ inside, outside, moved }));
    expect(moved, "the residual differs from the photo").toBeGreaterThan(0.03);
    expect(inside, "inside the mask: the residual").toBeLessThan(TOLERANCE.max);
    expect(outside, "outside the mask: the photo as it was").toBeLessThan(TOLERANCE.max);
  });

  it("draws a 4096 px photo with all seven levels, every value finite", () => {
    const photo = floatImage(4096, 2731, (x, y) => {
      const v = 0.3 + 0.4 * hash(x, y) * (x / 4096);
      return [v, v * 0.9, v * 0.8];
    });
    const started = performance.now();
    withRenderer({ stages: [...builtinStages(), waveletStage()], pipeline: OPEN_PROBE }, (renderer) => {
      renderer.setImage(photo);
      renderer.setParams(identityParams({ processVersion: CURRENT_PROCESS_VERSION }));
      renderer.setContributedParams(bagPatch(full([50, 100, 100, 100, 100, 100, 0], 7)));
      const frame = renderer.readFloatFrame("pre-output", Infinity, AS_DRAWN);
      expect(frame).not.toBeNull();
      expect(frame?.data.every(Number.isFinite)).toBe(true);
    });
    console.log("4096 px frame, 16 draws and the readback", Math.round(performance.now() - started), "ms (SwiftShader)");
  });
});
