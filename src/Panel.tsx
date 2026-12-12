// The panel: how many scales the photo splits into, what the live view shows,
// and each scale's opacity, finest first, as GIMP lists the layers.
//
// It edits whatever useParamScope hands it: the photo's bag in the dock, a
// mask's in the Masking panel. A drag writes the value and the draw count
// live and commits on release, so one gesture is one undo step; each change
// reads the bag the scope holds now, as drags outrun renders. Showing one
// scale goes through the live view's values only, so it never reaches the
// edit, an export or a thumbnail; a mask's panel sets them for its mask, so
// only the mask's copy of the stage shows the scale.

import { DEFAULT_PARAMS, RANGES, RESIDUAL, RESULT, levels, type View } from "./model";
import { DRAWS_KEY, OPACITY_KEYS, qualified, readParams, toRange, viewPatch } from "./params";
import { React, api } from "./rt";
import { SCALE_LABEL } from "./stage";

const TITLE = "Wavelet Decompose";
const SCALES_TIP =
  "How many sizes of detail the photo splits into. Scale 1 is the finest; each scale after it holds detail twice the size, and the residual keeps what is coarser still.";
const SCALE_TIP = "Detail about {size} px across in the full-size photo. 0% removes it, 100% keeps it, 200% doubles it.";

const SHOW_TIP =
  "What the canvas shows: the result, one scale on its own as a grey detail layer, or the residual left once every scale is taken away. Shown here only; the edit keeps the result.";

export function WaveletPanel() {
  const { Slider } = api.components;
  const { Field, Select, Stack } = api.ui;
  const scope = api.develop.useParamScope();
  const t = api.i18n.useT();
  const scaleLabel = (k: number) => t("Scale {number}", { number: k });
  const params = readParams(scope.getParams());
  const { maskId } = scope;
  const [view, setView] = React.useState<View>(RESULT);
  const shown = view > params.scales ? RESULT : view;

  React.useEffect(() => {
    if (view !== shown) setView(shown);
  }, [view, shown]);

  React.useEffect(() => {
    api.develop.setViewValues(viewPatch(params, shown), { maskId });
  }, [maskId, shown, params.scales]);

  React.useEffect(() => () => api.develop.setViewValues(null, { maskId }), [maskId]);

  const write = (key: string, typed: number) => {
    const value = toRange(typed, key === "scales" ? RANGES.scales : RANGES.opacity);
    const current = readParams(scope.getParams());
    const next =
      key === "scales"
        ? { ...current, scales: value }
        : { ...current, opacity: current.opacity.map((o, k) => (OPACITY_KEYS[k] === key ? value : o)) };
    scope.setParams({ [qualified(key)]: value, [qualified(DRAWS_KEY)]: levels(next) });
  };

  return (
    <Stack gap={6} style={maskId === null ? { padding: 12 } : undefined}>
      <Slider
        label={t("Scales")}
        title={t(SCALES_TIP)}
        value={params.scales}
        min={RANGES.scales.min}
        max={RANGES.scales.max}
        step={RANGES.scales.step}
        defaultValue={DEFAULT_PARAMS.scales}
        onChange={(value) => write("scales", value)}
        onCommit={() => scope.commit(`${TITLE}: Scales`)}
      />
      <Field label={t("Show")}>
        <Select
          ariaLabel={t("Show")}
          title={t(SHOW_TIP)}
          value={String(shown)}
          options={[
            { value: String(RESULT), label: t("Result") },
            ...Array.from({ length: params.scales }, (_, k) => ({ value: String(k + 1), label: scaleLabel(k + 1) })),
            { value: String(RESIDUAL), label: t("Residual") },
          ]}
          onChange={(value) => setView(Number(value))}
        />
      </Field>
      <Stack gap={2}>
        {OPACITY_KEYS.slice(0, params.scales).map((key, k) => (
          <Slider
            key={key}
            label={scaleLabel(k + 1)}
            title={t(SCALE_TIP, { size: 2 ** (k + 1) })}
            value={Math.round(params.opacity[k] / RANGES.opacity.step) * RANGES.opacity.step}
            min={RANGES.opacity.min}
            max={RANGES.opacity.max}
            step={RANGES.opacity.step}
            defaultValue={DEFAULT_PARAMS.opacity[k]}
            onChange={(value) => write(key, value)}
            onCommit={() => scope.commit(`${TITLE}: ${SCALE_LABEL(k + 1)}`)}
          />
        ))}
      </Stack>
    </Stack>
  );
}
