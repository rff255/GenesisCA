# Library cards with pictures

**Status: design C chosen by the user and built (2026-12-28).** What is true now is in `docs/areas/modeler-ui.md`
(Models Library) and `docs/areas/macros.md` (Thumbnails); this file keeps the choice and its reasons.
Mockup with the real models, both themes, grouping, search and narrow widths:
[PLAN_LIBRARY_THUMBNAIL_CARDS.html](PLAN_LIBRARY_THUMBNAIL_CARDS.html).

## How it was before

- `modelsLibraryPlugin` in `vite.config.ts` writes `public/models/index.json` (27 KB) and one
  `<file>.thumb.<ext>` per model from `properties.thumbnail`. The cards never load a `.gcaproj`.
- 26 of the 33 shipped models have a thumbnail: 24 animated GIFs and 2 PNGs, 19 MB together. The card does
  not show it; only the hover panel does.
- Without one: Boids - Hemifield Vision, GoL Replicate Statistics, Graph Metrics - Growth Sweep, Life on Bonds,
  Life3D, Morphogenesis - Growing Tissue, SDCA - Couplers and Decouplers.
- The hover panel opens with the mouse only. A card cannot be reached with the keyboard.
- There are two themes, Nocturne and Blender. Both are dark.

## Designs

| | Picture | Card height |
|---|---|---|
| A | in place of the description | 224 px, as today |
| B | behind the whole card, words on dark strips | 224 px |
| **C (recommended)** | on top, words below on the plain card | 300 px |

## The plan for the build

1. **Stills.** The plugin also writes `<file>.still.thumb.webp`: the last frame, small boards enlarged by a whole
   factor with nearest-neighbour to about 600 px, the smaller of lossless and quality 82. Measured: 281 KB for
   all 26. It uses `sharp`, already installed through `@vite-pwa/assets-generator`; it would become a direct
   dev dependency. A WebM clip gives no still with `sharp`, and no shipped model has one: such a card shows
   the clip's first frame, not playing.
2. **Index.** Up to three short fields per model: the still's name, whether to show it whole, and the edge colour when
   at least 97% of the edge has one colour. With that colour the picture is shown whole on it; without it the picture is cropped to fill. Pictures
   narrower than 0.6 or wider than 2.8 are always shown whole.
3. **Offline.** Nothing to add: the name matches the PWA rules, `.gitignore` and the plugin's clean-up already.
4. **Description.** The panel stays, opens on hover after about a third of a second, on keyboard focus at once, and from an "i" button where
   there is no hover. Escape closes it. Enter on a card loads the model.
5. **Search.** Unchanged, and a card whose match is only in the description shows the text around it.
6. **Authors.** The card keeps "Rule by"; "Project by" moves to the panel.
7. **Docs.** `modeler-ui.md`, `macros.md` (Thumbnails), `io-and-formats.md` (precache), Help, README.

## Pictures that say little on a small card

Boids - Flocking (very dark), Snake, Game of Life, MNCA (its last frame is grey) and Chemotaxis. They work, but a new
recording would do more for them than any card design. This also changes shipped files, so only with an OK.
