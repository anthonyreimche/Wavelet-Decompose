// Wavelet Decompose in the interface's language (Safelight 3.2.11, #326). Its
// text is keyed by the English: the panel reads it through api.i18n, and what
// it registers (the panel's title) Safelight translates under the same key.
// Every locale file translates every key the extension shows.

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import manifest from "../safelight.json";
import { activate, deactivate } from "../src/index";
import { WaveletPanel } from "../src/Panel";
import { qualified } from "../src/params";
import { React } from "../src/rt";
import { fakeApi } from "./support/fake-api";

const LOCALES = join(dirname(fileURLToPath(import.meta.url)), "..", "locales");
const locale = (code: string): Record<string, string> => JSON.parse(readFileSync(join(LOCALES, `${code}.json`), "utf8"));
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

afterEach(() => {
  cleanup();
  deactivate();
});

/** Every key Wavelet Decompose shows: what it registers, and what its panel
 *  asks for, the photo's and a mask's. */
function shownKeys(): Set<string> {
  const keys = new Set<string>([manifest.name]);
  const photo = fakeApi();
  activate(photo.api);
  for (const p of photo.panels) keys.add(p.title);
  render(<WaveletPanel />);
  cleanup();
  deactivate();
  const mask = fakeApi({}, { maskId: "m1" });
  activate(mask.api);
  render(<WaveletPanel />);
  for (const rig of [photo, mask]) for (const k of rig.asked) keys.add(k);
  return keys;
}

describe("Wavelet Decompose in other languages", () => {
  it("declares the languages it ships, and needs the Safelight that reads them", () => {
    const files = readdirSync(LOCALES).map((f) => f.replace(/\.json$/, "")).sort();
    expect([...manifest.languages.available].sort()).toEqual(files);
    expect(manifest.minAppVersion).toBe("3.2.11");
  });

  it("translates every key it shows, in every language, with the same placeholders", () => {
    const keys = [...shownKeys()].sort();
    for (const code of manifest.languages.available) {
      const table = locale(code);
      expect(keys.filter((k) => !(k in table)), `${code} is missing`).toEqual([]);
      expect(Object.keys(table).filter((k) => !keys.includes(k)), `${code} has unused`).toEqual([]);
      for (const k of keys) expect(placeholders(table[k]), `${code} ${k}`).toEqual(placeholders(k));
    }
  });

  it("labels the sliders and what the canvas shows in the language in use, and keeps Undo's step names in English", () => {
    const de = locale("de");
    const rig = fakeApi({ [qualified("scales")]: 3 }, { language: "de", messages: de });
    activate(rig.api);
    const view = render(<WaveletPanel />);
    const sliders = rig.sliders(view.container);
    const scale = (k: number) => de["Scale {number}"].replace("{number}", String(k));
    expect(sliders.map((s) => s.label)).toEqual([de.Scales, scale(1), scale(2), scale(3)]);
    expect(sliders[2].title).toBe(de["Detail about {size} px across in the full-size photo. 0% removes it, 100% keeps it, 200% doubles it."].replace("{size}", "4"));
    const show = screen.getByLabelText(de.Show) as HTMLSelectElement;
    expect([...show.options].map((o) => o.textContent)).toEqual([de.Result, scale(1), scale(2), scale(3), de.Residual]);
    act(() => sliders[2].onCommit?.());
    expect(rig.commits).toEqual(["Wavelet Decompose: Scale 2"]);
  });
});
