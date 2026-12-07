// Wavelet Decompose, a Safelight extension (GPL-3.0-or-later).
//
// GIMP's Wavelet Decompose (Filters > Enhance), made live: the photo split
// into wavelet scales and a residual, each scale's layer at an opacity you
// set. Registers the display-adjust stage (stage.ts) and the Develop panel
// (Panel.tsx), which also edits a mask's in the Masking panel.

import { WaveletPanel } from "./Panel";
import { DRAWS_KEY, EDIT_KEYS, EXT_ID, qualified, rederivePatch, resetPatch } from "./params";
import { api, initRuntime } from "./rt";
import type { DevelopState, SafelightAPI } from "./safelight";
import { waveletStage } from "./stage";

export const PANEL_ID = `${EXT_ID}.panel`;

let unsubscribe: (() => void) | null = null;

function reset(): void {
  const dev = api.stores.useDevelopStore.getState();
  dev.setDynParams(resetPatch());
  void dev.commitEdit("Wavelet Decompose reset", { detail: "All settings" });
}

export function activate(host: SafelightAPI): void {
  initRuntime(host);
  host.registerProcessingStage(waveletStage());
  host.registerPanel({
    id: PANEL_ID,
    title: "Wavelet Decompose",
    component: WaveletPanel,
    defaultDock: { module: "develop", direction: "right", width: 280 },
    modules: ["develop"],
    onReset: reset,
    mask: { component: WaveletPanel, owns: [...EDIT_KEYS, DRAWS_KEY].map(qualified) },
  });

  unsubscribe?.();
  // A bag whose draw count disagrees with its edit (a preset or paste that
  // carried only some keys) is re-derived live, the photo's and each mask's.
  unsubscribe = host.stores.useDevelopStore.subscribe((state: DevelopState, prev: DevelopState) => {
    if (state.params.masks !== prev.params.masks) {
      for (const mask of state.params.masks) {
        if (prev.params.masks.some((m) => m.id === mask.id && m.bag === mask.bag)) continue;
        const patch = mask.bag ? rederivePatch(mask.bag) : null;
        if (patch) state.updateMaskBag(mask.id, patch);
      }
    }
    if (state.paramBag === prev.paramBag) return;
    const patch = rederivePatch(state.paramBag);
    if (patch) state.setDynParams(patch);
  });
}

/** The host sweeps the stage, the panel and the live view's values after every deactivate. */
export function deactivate(): void {
  unsubscribe?.();
  unsubscribe = null;
}
