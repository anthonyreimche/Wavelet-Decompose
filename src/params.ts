// The param-bag contract. The edit is the scale count and each scale's opacity
// under the stage's qualified keys. Two keys are worked out, never set by hand:
// `draws`, the levels the passes compute (0 while every scale is at 100%, so
// an untouched photo never runs them), and `view`, which only the live view's
// values set, to show one scale or the residual on its own.

import { DEFAULT_PARAMS, MAX_SCALES, RANGES, RESULT, levels, viewLevels, type Params, type View } from "./model";

export const EXT_ID = "wavelet-decompose";
export const STAGE_ID = `${EXT_ID}.layers`;

/** Scale k's opacity is under `scale{k}`, as GIMP names the layer. */
export const OPACITY_KEYS = Array.from({ length: MAX_SCALES }, (_, k) => `scale${k + 1}`);
export const EDIT_KEYS: readonly string[] = ["scales", ...OPACITY_KEYS];
export const DRAWS_KEY = "draws";
export const VIEW_KEY = "view";

export const qualified = (key: string): string => `${STAGE_ID}.${key}`;

type Bag = Readonly<Record<string, unknown>>;
type Patch = Record<string, number>;

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const clamp = (v: number, r: { min: number; max: number }) => Math.min(Math.max(v, r.min), r.max);

/** A value set from the panel, held to its range and step: core's Slider passes a typed value through as typed. */
export const toRange = (v: number, r: { min: number; max: number; step: number }): number =>
  clamp(Math.round(v / r.step) * r.step, r);

/** `bag` is the host's untyped per-photo bag; a missing or mistyped value reads as the default. */
export function readParams(bag: Bag): Params {
  const scales = bag[qualified("scales")];
  return {
    scales: finite(scales) ? clamp(Math.round(scales), RANGES.scales) : DEFAULT_PARAMS.scales,
    opacity: OPACITY_KEYS.map((key, k) => {
      const v = bag[qualified(key)];
      return finite(v) ? clamp(v, RANGES.opacity) : DEFAULT_PARAMS.opacity[k];
    }),
  };
}

/** The edit and its draw count. */
export function bagPatch(p: Params): Patch {
  const out: Patch = { [qualified("scales")]: p.scales };
  OPACITY_KEYS.forEach((key, k) => (out[qualified(key)] = p.opacity[k]));
  out[qualified(DRAWS_KEY)] = levels(p);
  return out;
}

/** The draw count the bag's edit needs, when the bag holds a different one. */
export function rederivePatch(bag: Bag): Patch | null {
  if (!EDIT_KEYS.some((key) => qualified(key) in bag) && !(qualified(DRAWS_KEY) in bag)) return null;
  const draws = levels(readParams(bag));
  return bag[qualified(DRAWS_KEY)] === draws ? null : { [qualified(DRAWS_KEY)]: draws };
}

export const resetPatch = (): Patch => bagPatch(DEFAULT_PARAMS);

/** The live view's values that show one scale or the residual on its own; null for the result. */
export function viewPatch(p: Params, view: View): Patch | null {
  if (view === RESULT) return null;
  return { [qualified(VIEW_KEY)]: view, [qualified(DRAWS_KEY)]: viewLevels(p, view) };
}
