# Changelog

RSTR uses [semantic versioning](https://semver.org), read for a web app:

- **major**: a new generation of the tool, or a change that breaks saved presets, embedded SVG settings or links
- **minor**: features worth announcing
- **patch**: fixes and polish

Each version is a git tag (`v2.3.0`) with a matching [GitHub release](https://github.com/dxviie/RSTR/releases). What's planned next lives in the [milestones](https://github.com/dxviie/RSTR/milestones) and on the landing page's roadmap.

Versions up to 2.3.0 were tagged after the fact, on the commit that was live at the time.

## Unreleased

- Studio: layers on the left, pens on the right. Your pictures are a list of layers, with replace, copy, order and remove in each row. What was called layers on the right are now pens.
- Studio: several pictures in one plot, each with its own crop, adjustments, lines and pens, on one shared page. The SVG groups the lines by pen.
- Studio: remove the background of an image. The model runs in your browser and is fetched once, on first use.
- Studio: a removed background can keep its own style, as a second picture under the subject.
- Studio: a picture hides the lines of the pictures under it. A switch per picture turns that off.
- Studio: on an output format, reposition places the picture on the page: move, size, turn, and double-click to crop inside it.
- Studio: transparent images keep their shape. Paper the picture does not cover gets no lines, and the lines end at its exact edge.
- Studio: the PNG of a page is between 1600 and 4096 px wide, whatever the size of the input.
- Studio: a dice, undo and reset for every section, with locks for single settings. The randomize-everything button is gone.
- Studio: zoom into the artwork on the canvas. Moving the input inside the sheet is now its own mode: the arrows button, or R.
- Version numbers: the footer shows which version is running, with a link to its release notes.
- A roadmap on the landing page: what's planned, what shipped, and a way to suggest something.
- Issue forms for requests and bug reports, and a release workflow that publishes each version tag with its changelog section.
- The landing page's story has new copy and a link to the project page, signed off in my own handwriting.

## 2.3.0 · 2026-10-02

**The paper & ink landing page, and Framesheet templates.**

- New landing page: a walkthrough with stage images rendered by the real engine, and a way to open the studio straight from the landing page with your own picture or the Milkmaid.
- "Plan a plot with me": an inquiry form next to the instant plot order.
- #madewithrstr: send your plots in through a form.
- Prep: export a Framesheet Studio frame template with multi-frame zips, with its boxes placed on the paper outlines.
- Studio: the captured part of a video's timeline is easier to see.
- Rewritten landing and help copy, dependency updates and audit fixes.

## 2.2.0 · 2026-08-06

**Any ink, any framing.**

- Ink swatch picker for each layer's pen color, shown as a bottom sheet on small screens. The CMY preset now uses pens from the ink palette.
- "Match pen color" channel: a hue-selective separation for layers in any color.
- Crop and reposition the input directly on the render: drag, zoom, rotate.
- Output formats: fixed pages (A6 to A3, more sizes, custom) with a masked margin.
- Small inputs scale up to fill the stage.
- Video: a clear error when a video can't be decoded.
- Prep: several SVGs at once for studio frame sequences, with frame numbers placed independently of the frame margin.
- Help: the legend navigates, and desktop gets an on-this-page panel.
- Cross-browser slider styling, reworked plot pricing, and a fix for the ink panel collapsing on iOS Safari.

## 2.1.0 · 2026-07-22

**Hand-drawn lines.**

- Optional hand-drawn wobble on hatch lines, with squiggle, wave and variation-seed controls.
- The ink threshold is now a two-ended band: a low and a high pass.
- A smarter randomizer: a tuned default profile, rolled per-layer overrides, and guaranteed coverage of channels and color harmonies.
- Better tap sizing for the input picture on mobile.
- The landing page lightbox fills the screen.

## 2.0.0 · 2026-07-17

**The studio: RSTR rebuilt from the ground up.**

- A new engine. Four segmentation methods (watershed, posterize, k-means, SLIC) carve the image into tonal regions, and each region is hatched with lines spaced by how much ink it needs.
- Layers: one pen per layer, each with its own image channel (CMYK, RGB or luminance), an ink color, hatch angles and optional overrides.
- Video input with timeline scrubbing and frame-sequence export.
- Presets: built-ins, a randomize die, and JSON import/export.
- Estimated plot time. SVG exports carry their settings, PNG exports get a watermark.
- Order a physical plot from the studio, with a live price and a feasibility check.
- `/prep`, a plot-prep tool with calibration outlines.
- An installable app (PWA), a landing page, and a help page that documents every control. The original version lives on at `/classic`.

## 1.0.0 · 2024-11-21

**RSTR 1.0: a new look, and a layout that works on mobile.**

- Unified d17e.dev branding, a brand footer and an about page.
- A layout that works on mobile.

## 1.0.0-beta · 2024-09-13

**The first public version**, grown from a Genuary 2024 sketch ("in the style of Vera Molnár").

- Turns an image into a grid of tonal groups and fills them with hatched lines, exported as an SVG with one layer per color.
- Harmonious random palettes, color picking, a randomize-colors button and saved palettes.
- Automatic rasterization with safe resolution limits.
