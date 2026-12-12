# Wavelet Decompose for Safelight

A [Safelight](https://github.com/anthonyreimche/SafeLight) extension that
splits the photo into wavelet scales: layers of detail at one size each,
from the finest pixels up, plus a residual that holds what's left. Each
scale has its own opacity. This is the classic wavelet decompose filter
from image editors, except that it's live in Develop. You don't build a
stack of layers you can't change later.

Retouchers use it for frequency separation:

- Lower the scales that hold skin texture or blemishes of one size to
  soften just that size. Pores, finer and coarser detail stay as they are.
- Raise a scale to bring out texture at that size.

## The controls

- **Scales** (1 to 7, default 5): how many scales the photo splits into.
  Scale 1 holds the finest detail. Each scale after it holds detail twice
  the size, about 2, 4, 8 … 128 px across in the full-size photo.
- **Show** (Result, Scale 1 … Scale N, Residual): what the canvas shows.
  Hold Shift and scroll over it to step through them.
  - **Result** is the photo with every scale at its opacity.
  - A number shows that scale on its own, as a grey detail layer.
  - **Residual** shows what's left once every scale is taken away.

  Show only changes the view. The edit always keeps the result, and exports
  and thumbnails never show a single scale.
- **Scale 1 … Scale N** (0 to 200%, default 100%): each scale's opacity.
  - 100% keeps the scale as it is.
  - 0% removes it.
  - 200% doubles it.

  While every scale is at 100%, the stage is dormant and costs nothing.

**In masks:** to work on part of the photo only, such as skin, add Wavelet
Decompose to a mask from the Masking panel's Adjust tab. Show works there too:
it shows the scale or the residual inside the mask only, with the rest of the
photo as it was.

## Languages

From 1.2.0, on Safelight 3.2.11 or newer, the panel follows Safelight's language: English, French, German, Simplified Chinese and Traditional Chinese. The translations are in `locales/`, keyed by the English text. Undo's step names stay in English, because they are saved with the edit.

## The math

- **The levels:** each level is the one before it blurred by a HAT kernel
  (¼, ½, ¼) whose taps are 2^k pixels apart, along x and then y. Edges
  repeat outward.
- **The scales:** a scale is the difference between two neighbouring levels.
  The last level is the residual.
- **The values it works on:** display-encoded RGB (the sRGB curve), the way
  an 8- or 16-bit RGB document holds it. The decomposition matches the
  original filter's output to float precision. The tests check it against
  vectors built from the upstream C code.
- **Opacity:** each scale is merged back over the level it was cut from,
  with its opacity mixed in linear light, as layer opacity composites in
  editors.
  - The result is exact while at most one scale sits between 0% and 100%,
    every coarser scale is at 100%, and the finer ones are at 0% or 100%.
  - Otherwise it stays within a few thousandths of the layer stack.
  - Above 100%, the extra opacity works like a duplicate of the layer
    stacked on top of it.

### Where it sits

The stage runs in the display phase, ahead of the sharpening tools, so a
scale you soften for retouching isn't sharpened again first. It reads the
photo as edited up to that point, as a decomposition of the finished layer
would.

### How it maps onto Safelight

A GPU pass carries four values per pixel from draw to draw. A level needs
its colour (three values) and the change built up so far (three more), so
the colour channels go through the levels in two chains:

1. red and green;
2. blue, which also carries the red and green change along.

Each level is one draw that reads 25 texels: three rows of three taps, with
two reads where a tap falls between texels. A frame takes one draw per level
it needs in each chain, plus one draw to start each chain. A level stops at
the coarsest scale you changed, so lowering Scale 1 alone takes four draws.

- **Radius scaling:** radii are in the full-size photo's pixels. Develop's
  smaller render and thumbnails scale them down, so a preview blurs the same
  part of the scene an export does.
- **Precision:** the levels are stored as half floats. Develop matches the
  CPU model to under a third of an 8-bit step.

## Tests

- `npm test`: the model against the upstream vectors
  (`test/reference/`), the bag contract, the stage's shape and
  per-draw reads, the panel, and the built bundle (run `npm run build`
  first).
- `npm run test:gpu`: renders the stage in a Safelight checkout's WebGL rig
  (headless Chromium on SwiftShader) and compares it with the CPU model.
  This covers the views, a render smaller than the photo, and a 4096 px
  frame with all seven levels. Set `SAFELIGHT_CORE` if the checkout isn't
  beside this folder.

## Licence

GPL-3.0-or-later. The decomposition follows GPL-3.0-or-later upstream code;
the source files cite it.
