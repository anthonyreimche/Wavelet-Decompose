// The numbers of a wavelet decomposition, shared by the shaders (glsl.ts) and
// the panel, and the CPU models the tests hold the shaders to.
//
// GIMP's Wavelet Decompose (plug-ins/common/wavelet-decompose.c, GPL-3.0-or-
// later) splits a layer into scales and a residual. Each level is the one
// before it blurred by GEGL's wavelet blur (operations/common/wavelet-blur-1d.c)
// at radius 2^k: the "à trous" HAT kernel 1/4, 1/2, 1/4 with its taps that
// many pixels apart, along x and then along y, edges repeated outward. Scale
// k+1 is level k minus level k+1, grain-extracted around 0.5; the last level
// is the residual. Stacked as GIMP stacks them, the residual at the bottom
// and Scale 1 on top, each scale grain-merged, they add back up to the photo.
// All of it runs on display-encoded R'G'B', as GIMP's float images hold it.
//
// Here each scale's layer opacity is a slider. GIMP merges a layer in R'G'B'
// but composites its opacity in linear light, layer by layer from the residual
// up, so a partial opacity depends on everything below it. The passes go the
// other way, finest level first, so each scale is composited over the level
// it was cut from: level k+1 mixed in linear light toward level k by the
// opacity. That is GIMP's stack exactly while one scale at most sits between
// 0% and 100%, every scale coarser than it is at 100% and the finer ones are
// at 0% or 100%; otherwise it is within a few thousandths.
// Above 100% the extra is a copy of the layer stacked right above it at that
// opacity, as you would duplicate a layer in GIMP to strengthen it.

export const MAX_SCALES = 7;

export interface Params {
  /** How many scales the photo splits into, 1 to MAX_SCALES. */
  scales: number;
  /** Each scale's opacity in percent, finest first: opacity[0] is Scale 1. Always MAX_SCALES long. */
  opacity: readonly number[];
}

export const DEFAULT_PARAMS: Params = { scales: 5, opacity: Array<number>(MAX_SCALES).fill(100) };

export const RANGES = {
  scales: { min: 1, max: MAX_SCALES, step: 1 },
  opacity: { min: 0, max: 200, step: 1 },
} as const;

/** What the live view shows: the result, one scale's layer on its own (1 to MAX_SCALES), or the residual. */
export type View = number;
export const RESULT: View = 0;
export const RESIDUAL: View = -1;

/** The levels a frame computes: up to the coarsest scale whose opacity isn't 100%, so an untouched photo computes none. */
export function levels(p: Params): number {
  for (let k = p.scales; k >= 1; k--) if (p.opacity[k - 1] !== 100) return k;
  return 0;
}

/** The levels a view needs: one scale's layer needs that many, the residual all of them. */
export function viewLevels(p: Params, view: View): number {
  if (view === RESULT) return levels(p);
  if (view === RESIDUAL) return p.scales;
  return Math.min(view, p.scales);
}

/** In a view of one scale or the residual: what level `k`'s scale (0-based: Scale k+1) adds. */
export function viewGain(view: View, k: number): number {
  if (view === RESIDUAL) return -1;
  return k + 1 === view ? 1 : 0;
}

/** What one scale at `opacity` (0 to 2) changes a pixel by, given its level before the blur
 *  (`prev`) and after it (`next`): the layer composited in linear light over `next`, or above
 *  100% a copy of it at the extra opacity composited over `prev`. Exactly 0 at 1. */
export function scaleChange(prev: number, next: number, opacity: number): number {
  if (opacity === 1) return 0;
  if (opacity < 1) return linearToSrgb(srgbToLinear(next) + opacity * (srgbToLinear(prev) - srgbToLinear(next))) - prev;
  const lifted = prev + (prev - next);
  return linearToSrgb(srgbToLinear(prev) + (opacity - 1) * (srgbToLinear(lifted) - srgbToLinear(prev))) - prev;
}

/** Level k's blur radius in the render's texels: 2^k of the full-size photo's pixels. */
export function radiusTexels(k: number, renderLongEdge: number, sourceLongEdge: number): number {
  const r = 2 ** k;
  return sourceLongEdge > 0 ? (r * renderLongEdge) / sourceLongEdge : r;
}

export type Image = Float32Array;

const clampIndex = (v: number, n: number) => Math.min(Math.max(v, 0), n - 1);

/** One HAT blur at `r` texels, x then y, edges repeated outward. A fractional reach reads
 *  between the two texels around it, linearly; at a whole one it is GEGL's wavelet blur. */
export function hatBlur(img: Image, w: number, h: number, r: number, store: (v: number) => number = (v) => v): Image {
  const whole = Math.floor(r);
  const t = r - whole;
  const at = (x: number, y: number, c: number, from: Image) => from[3 * (clampIndex(y, h) * w + clampIndex(x, w)) + c];
  const pass = (from: Image, dx: number, dy: number, round: (v: number) => number): Image => {
    const out = new Float32Array(from.length);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        for (let c = 0; c < 3; c++) {
          const tap = (s: number) =>
            (1 - t) * at(x + s * whole * dx, y + s * whole * dy, c, from) +
            t * at(x + s * (whole + 1) * dx, y + s * (whole + 1) * dy, c, from);
          out[3 * (y * w + x) + c] = round(0.5 * at(x, y, c, from) + 0.25 * (tap(-1) + tap(1)));
        }
      }
    }
    return out;
  };
  return pass(pass(img, 1, 0, (v) => v), 0, 1, store);
}

export interface Decomposition {
  /** The scales' layers, finest first, grain-extracted: level minus the next, plus 0.5. */
  layers: Image[];
  residual: Image;
}

/** GIMP's decomposition of a full-size image: the reference the stage is held to. */
export function decompose(img: Image, w: number, h: number, scales: number): Decomposition {
  const layers: Image[] = [];
  let level = img;
  for (let k = 0; k < scales; k++) {
    const blur = hatBlur(level, w, h, 2 ** k);
    layers.push(level.map((v, i) => v - blur[i] + 0.5));
    level = blur;
  }
  return { layers, residual: level };
}

/** babl's sRGB TRC, as GIMP converts between its perceptual and linear spaces; below 0 it stays on the straight segment. */
export const srgbToLinear = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
export const linearToSrgb = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

/** The decomposition stacked as GIMP stacks it: the residual, then Scale N up to Scale 1, each
 *  grain-merged in perceptual values and composited at its opacity in linear light. Above 100%,
 *  a copy of the layer goes right above it at the extra opacity. */
export function gimpComposite(d: Decomposition, opacityPercent: readonly number[]): Image {
  const out = new Float32Array(d.residual);
  const merge = (layer: Image, o: number) => {
    for (let i = 0; i < out.length; i++) {
      const merged = out[i] + layer[i] - 0.5;
      out[i] = linearToSrgb(srgbToLinear(out[i]) + o * (srgbToLinear(merged) - srgbToLinear(out[i])));
    }
  };
  for (let k = d.layers.length - 1; k >= 0; k--) {
    const o = opacityPercent[k] / 100;
    merge(d.layers[k], Math.min(o, 1));
    if (o > 1) merge(d.layers[k], o - 1);
  }
  return out;
}

/** What the stage's passes hand its inline code: each scale's change summed, level by level as
 *  the passes do (level k blurred at `radiusScale` · 2^k texels).
 *  `store` rounds what each draw stores, as the GPU's half-float targets do. */
export function stageResult(
  img: Image,
  w: number,
  h: number,
  p: Params,
  view: View,
  radiusScale = 1,
  store: (v: number) => number = (v) => v,
): Image {
  const change = new Float32Array(img.length);
  let level: Image = img.map(store);
  for (let k = 0; k < viewLevels(p, view); k++) {
    const blur = hatBlur(level, w, h, radiusScale * 2 ** k, store);
    const o = p.opacity[k] / 100;
    const g = viewGain(view, k);
    for (let i = 0; i < change.length; i++) {
      const d = view === RESULT ? scaleChange(level[i], blur[i], o) : g * (level[i] - blur[i]);
      change[i] = store(change[i] + d);
    }
    level = blur;
  }
  return change;
}

/** The stage's inline: the change added to the pixel, or one scale's layer on its own around 0.5. */
export function stageOutput(img: Image, change: Image, view: View): Image {
  return view > 0 ? change.map((v) => 0.5 + v) : img.map((v, i) => v + change[i]);
}
