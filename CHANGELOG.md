# Changelog

RSTR uses [semantic versioning](https://semver.org), read for a web app:

- **major**: a new generation of the tool, or a change that breaks saved presets, embedded SVG settings or links
- **minor**: features worth announcing
- **patch**: fixes and polish

Each version is a git tag (`v2.3.0`) with a matching [GitHub release](https://github.com/dxviie/RSTR/releases). What's planned next lives in the [milestones](https://github.com/dxviie/RSTR/milestones) and on the landing page's roadmap.

Versions up to 2.3.0 were tagged after the fact, on the commit that was live at the time.

## Unreleased

- Studio: layers on the left, pens on the right. The pictures of a plot are now a list of layers, top of the stack first, and each row holds what belongs to that picture: replace, copy, order, remove and whether it hides what lies under it. The image picker is gone, the section under the list is called adjust, and the eye in its title shows the adjusted input while you hold it. What used to be called layers on the right are now pens.
- Studio: a removed background can have its own style. The background select under the cut-out keeps the background as a second picture right under the subject, with its own pens and lines. Subject and background share crop, edge and place on the page.
- Studio: a picture hides what lies under it. The lines of the pictures below stop at its edge, or at its outline for a cut-out or see-through image. A switch per picture turns that off.
- Studio: lines end at the exact edge of a cut-out or see-through image. Before, the edge ran in steps along the sampling grid.
- Studio: several pictures in one plot. The layers list at the top of the left column adds, copies, reorders and removes pictures. Each one has its own crop, background removal, adjustments, lines and pens, and all of them share one page. The SVG groups the lines by pen across pictures, and the PNG, plot time and plot orders cover the whole sheet.
- Studio: on an output format, reposition now places the picture on the page. Drag to move it, scroll or pull a corner to size it, alt/⌥ + scroll or the handle above it to turn it, and nudge with the arrow keys. Double-click the picture to crop inside it. A crop you made before picking the format is kept, and the PNG of a page is between 1600 and 4096 px wide whatever the size of the input.
- Studio: remove the background of an image. A switch in the adjust section finds the subject and leaves everything else as bare paper, with an edge control for the cut. The model runs in your browser, so the image stays on your device. It is fetched once, on first use.
- Studio: paper the picture does not cover stays bare. A transparent PNG keeps its shape, and the space around a picture on a page format, or past the corners of a rotated crop, gets no lines from any pen. Before, pens that read light as ink (red, green, blue, luminance) hatched that space solid.
- Studio: a dice for every section. Segmentation, lines and pens each roll on their own, next to an undo and a reset back to the preset you started from. Click a setting's name to lock it, and the dice and reset skip it; pen width starts locked. The pens dice lets you pick what it changes: inks, channels, angles, line overrides, pen count, or only pen sets that exist. The one randomize-everything button is gone.
- Studio: zoom into the artwork on the canvas. Scroll or pinch to zoom, drag to move around, double-click to zoom in or see the whole sheet. Nothing re-renders, the lines stay sharp, and the zoom holds while you change settings. Moving the input inside the sheet is now its own mode. Switch to it with the arrows button on the canvas, or press R.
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
