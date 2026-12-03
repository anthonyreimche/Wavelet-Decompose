// The GPU side. A pass carries four channels from draw to draw, and a level
// needs its colour (three) and the change so far (three), so the colours go
// through the levels in two chains: red and green, then blue.
//
//   red and green: start   (1 draw)  the input's red and green, no change yet
//   red and green: levels  (n draws) level k+1 from level k, and scale k+1's
//                                    change added: (r, g, change r, change g)
//   blue: start            (1 draw)  the input's blue, carrying the red and
//                                    green change along: (b, 0, change r, change g)
//   blue: levels           (n draws) the same for blue; the last draw stores
//                                    the change, (r, g, b), for the inline
//
// n is the levels the edit or the view needs (params.ts `draws`). Each level
// draw is one HAT blur in both directions at once: three rows of three taps,
// the taps 2^k of the photo's pixels apart, scaled to the render's texels. A
// reach that falls between texels reads the two around it, linearly, so each
// row takes five reads and a draw twenty-five. Edges repeat outward. Every
// read is an exact texel fetch.
//
// Every draw ends by rounding what it stores to the nearest half float itself:
// a store rounds to nearest on SwiftShader but toward zero through ANGLE's D3D11
// back end, which would bias the levels low.

import { MAX_SCALES, RANGES } from "./model";
import { OPACITY_KEYS } from "./params";

/** The reads in one row of a level draw, and the rows a draw reads. */
export const READS_PER_ROW = 5;
export const ROWS_PER_DRAW = 5;
export const READS_PER_LEVEL_DRAW = READS_PER_ROW * ROWS_PER_DRAW;

const HALF_GLSL = `
float wdUlp(float v) {
  highp int e = ((floatBitsToInt(v) >> 23) & 255) - 127;
  return intBitsToFloat((max(e - 10, -24) + 127) << 23);
}
float wdHalfRound(float v) {
  float x = clamp(v, -65504.0, 65504.0);
  float q = wdUlp(x);
  return roundEven(x / q) * q;
}
vec4 wdHalf4(vec4 v) { return vec4(wdHalfRound(v.x), wdHalfRound(v.y), wdHalfRound(v.z), wdHalfRound(v.w)); }
`;

const START_HELPERS = HALF_GLSL;

// The host binds the bag's value as it is, so a preset or paste past the range is held to it here.
const OPACITY_MIN = RANGES.opacity.min.toFixed(1);
const OPACITY_MAX = RANGES.opacity.max.toFixed(1);
const opacityOf = OPACITY_KEYS.map((key, k) => (k < MAX_SCALES - 1 ? `k == ${k} ? ${key} : ` : key)).join("");

/** The level draws' helpers: the HAT row, the radius, and a scale's change (model.ts scaleChange). */
const LEVEL_HELPERS = `${HALF_GLSL}
float wdRadius(int k, vec2 texel, vec2 sourceSize) {
  float source = max(sourceSize.x, sourceSize.y);
  float render = max(1.0 / texel.x, 1.0 / texel.y);
  float r = exp2(float(k));
  return source > 0.0 ? r * render / source : r;
}
ivec2 wdLast(vec2 texel) { return ivec2(floor(1.0 / texel + 0.5)) - 1; }
vec4 wdAt(int x, int y, ivec2 last) { return fetchPrev4(clamp(ivec2(x, y), ivec2(0), last)); }
vec4 wdRow(int x, int y, int whole, float t, ivec2 last) {
  vec4 left = mix(wdAt(x - whole, y, last), wdAt(x - whole - 1, y, last), t);
  vec4 right = mix(wdAt(x + whole, y, last), wdAt(x + whole + 1, y, last), t);
  return 0.5 * wdAt(x, y, last) + 0.25 * (left + right);
}
vec4 wdBlur(ivec2 q, int k) {
  ivec2 last = wdLast(uTexel);
  float r = wdRadius(k, uTexel, uSourceSize);
  int whole = int(floor(r));
  float t = r - float(whole);
  vec4 above = mix(wdRow(q.x, q.y - whole, whole, t, last), wdRow(q.x, q.y - whole - 1, whole, t, last), t);
  vec4 below = mix(wdRow(q.x, q.y + whole, whole, t, last), wdRow(q.x, q.y + whole + 1, whole, t, last), t);
  return 0.5 * wdRow(q.x, q.y, whole, t, last) + 0.25 * (above + below);
}
float wdToLinear(float v) { return v <= 0.04045 ? v / 12.92 : pow((max(v, 0.0) + 0.055) / 1.055, 2.4); }
float wdToSrgb(float v) { return v <= 0.0031308 ? v * 12.92 : 1.055 * pow(max(v, 0.0), 1.0 / 2.4) - 0.055; }
float wdOpacity(int k) { return clamp(${opacityOf}, ${OPACITY_MIN}, ${OPACITY_MAX}) / 100.0; }
float wdChange(float prev, float next, int k) {
  if (view != 0) return (view < 0 || k + 1 == view ? (view < 0 ? -1.0 : 1.0) : 0.0) * (prev - next);
  float o = wdOpacity(k);
  if (o == 1.0) return 0.0;
  if (o < 1.0) return wdToSrgb(mix(wdToLinear(next), wdToLinear(prev), o)) - prev;
  return wdToSrgb(mix(wdToLinear(prev), wdToLinear(2.0 * prev - next), o - 1.0)) - prev;
}
`;

const START_RG = `
c = wdHalf4(vec4(fetchInput(ivec2(gl_FragCoord.xy)).rg, 0.0, 0.0));
`;

const LEVELS_RG = `
vec4 wdNext = wdBlur(ivec2(gl_FragCoord.xy), uPassIndex);
vec2 wdDelta = vec2(wdChange(c.x, wdNext.x, uPassIndex), wdChange(c.y, wdNext.y, uPassIndex));
c = wdHalf4(vec4(wdNext.xy, c.zw + wdDelta));
`;

const START_B = `
c = wdHalf4(vec4(fetchInput(ivec2(gl_FragCoord.xy)).b, 0.0, c.zw));
`;

const LEVELS_B = `
vec4 wdNext = wdBlur(ivec2(gl_FragCoord.xy), uPassIndex);
float wdDelta = c.y + wdChange(c.x, wdNext.x, uPassIndex);
c = wdHalf4(uPassIndex == uPassCount - 1 ? vec4(c.zw, wdDelta, 1.0) : vec4(wdNext.x, wdDelta, c.zw));
`;

export interface PassSource {
  name: string;
  glsl: string;
  helpers: string;
  /** The most draws a frame takes. */
  maxDraws: number;
  /** The keys the shader reads. */
  keys: string[];
}

const LEVEL_KEYS = [...OPACITY_KEYS, "view"];

export const PASSES: PassSource[] = [
  { name: "red and green: start", glsl: START_RG, helpers: START_HELPERS, maxDraws: 1, keys: [] },
  { name: "red and green: levels", glsl: LEVELS_RG, helpers: LEVEL_HELPERS, maxDraws: MAX_SCALES, keys: LEVEL_KEYS },
  { name: "blue: start", glsl: START_B, helpers: START_HELPERS, maxDraws: 1, keys: [] },
  { name: "blue: levels", glsl: LEVELS_B, helpers: LEVEL_HELPERS, maxDraws: MAX_SCALES, keys: LEVEL_KEYS },
];

/** The change added to the pixel, or in a view of one scale its layer around 0.5. */
export const INLINE_GLSL = `
if (draws > 0) {
  c = view > 0 ? 0.5 + stageResult : c + stageResult;
}
`;
