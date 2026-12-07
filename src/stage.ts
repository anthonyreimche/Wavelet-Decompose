// The processing stage. GIMP decomposes the finished layer, so the stage reads
// the image as edited up to it, display-encoded as GIMP's R'G'B' holds it. It
// sits in display-adjust ahead of the sharpening tools, so a scale softened to
// retouch skin isn't sharpened back first.

import { INLINE_GLSL, PASSES } from "./glsl";
import { DEFAULT_PARAMS, RANGES, RESULT, levels } from "./model";
import { DRAWS_KEY, OPACITY_KEYS, STAGE_ID, VIEW_KEY, readParams } from "./params";
import type { ProcessingStageContribution, UniformDeclaration } from "./safelight";

export const SCALE_LABEL = (k: number): string => `Scale ${k}`;

const SCALES: UniformDeclaration = {
  key: "scales",
  glslType: "int",
  default: DEFAULT_PARAMS.scales,
  range: RANGES.scales,
  label: "Scales",
};

const OPACITY: UniformDeclaration[] = OPACITY_KEYS.map((key, k) => ({
  key,
  glslType: "float",
  default: DEFAULT_PARAMS.opacity[k],
  range: RANGES.opacity,
  label: SCALE_LABEL(k + 1),
}));

const DRAWS: UniformDeclaration = { key: DRAWS_KEY, glslType: "int", default: 0, computed: true };
const VIEW: UniformDeclaration = { key: VIEW_KEY, glslType: "int", default: RESULT, computed: true };

const UNIFORMS = new Map([SCALES, ...OPACITY, DRAWS, VIEW].map((u) => [u.key, u]));
const uniform = (key: string): UniformDeclaration => {
  const u = UNIFORMS.get(key);
  if (!u) throw new Error(`no uniform ${key}`);
  return u;
};

export function waveletStage(): ProcessingStageContribution {
  return {
    id: STAGE_ID,
    name: "Wavelet Decompose",
    phase: "display-adjust",
    // Ahead of Sharpen Edges (120), Sharpen Microcontrast (130), USM and RL Sharpening (140) and High Pass Sharpen (150).
    priority: 110,
    reads: "current",
    space: { encoding: "perceptual", primaries: "rec709" },
    glsl: INLINE_GLSL,
    // Presets and paste read their parameters from these; the passes keep their own copies.
    uniforms: [...UNIFORMS.values()],
    passes: PASSES.map((pass) => ({
      channels: 4 as const,
      glsl: pass.glsl,
      helpers: pass.helpers,
      iterations: { key: DRAWS_KEY, max: pass.maxDraws },
      uniforms: pass.keys.map(uniform),
    })),
    computeUniforms: ({ paramBag }) => ({ [DRAWS_KEY]: levels(readParams(paramBag)), [VIEW_KEY]: RESULT }),
    dormantWhen: { [DRAWS_KEY]: 0 },
    mask: { maskable: true },
  };
}
