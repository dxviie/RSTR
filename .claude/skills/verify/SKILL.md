---
name: verify
description: Build, launch and drive the RSTR app to verify changes end-to-end (vite dev server + headless Chromium via Playwright).
---

# Verifying RSTR changes

SvelteKit app. Unit tests (`npm test`) cover the pure `$lib` modules; anything
touching the pages, canvas rendering or exports needs a real browser.

## Launch

```bash
npm ci                                  # once
npm run dev -- --port 5199 --strictPort # http://localhost:5199
```

Routes: `/studio` (main app, `/v2` redirects here), `/classic`, `/prep`,
`/` (landing).

## Drive (headless Chromium)

In the remote environment Playwright is installed globally, browsers under
`/opt/pw-browsers`. ESM scripts must import it by absolute path — bare
`import 'playwright'` won't resolve outside a package:

```js
import { chromium } from 'file:///opt/node22/lib/node_modules/playwright/index.mjs';
const browser = await chromium.launch();
const context = await browser.newContext({ acceptDownloads: true });
```

## Studio gotchas

- A fresh session (empty localStorage) loads a **random** sample image and a
  random built-in preset — some presets have a single pen. Pick a preset
  deterministically via the select under the "presets" group title
  (`page.selectOption('select:below(:text("presets"))', 'CMY classic')`).
- Each section title holds its tools as icon buttons, found by `aria-label`
  inside `.group-tools`: `roll the … settings` / `roll the pens`,
  `reset the …`, `undo the last roll or reset of the …`, and
  `pens dice options` (opens `.dice-config`). Undo and reset only exist
  while they apply. A lockable row's name is a `button.row-label`
  (`aria-label="lock <name>"`, `aria-pressed`); the slider inputs carry the
  row name as `aria-label`. A dice roll persists the settings like an edit.
  The open rng debug panel covers the left pane: use its own section
  buttons (`.roll-sections`) while it is open.
- The left pane starts with the layers list (`.pic-list`): one
  `.pic-row[data-n]` per picture, top of the stack first, where `data-n` is
  the picture's number (1 is the bottom). `.row-select` picks a picture. The
  selected row holds `replace` and `copy` (`.act`) and, with several
  pictures, the `hides what lies under it` box. `.row-btn` are ▲ ▼ ✕, there
  only with several pictures, and ✕ takes two clicks. `.add-picture` opens
  the hidden `.picture-only input[type=file]`; replace opens
  `input[accept="image/*,video/*"]`. A background part is a `.pic-row.nested`
  under its subject. The eye in the adjust title is `.tool-btn.hold`.
- The export buttons (`↓ SVG`, `↓ PNG`) are disabled while
  segmentation/hatching runs; wait for the PNG button to become enabled
  before and after every settings change.
- Downloads: `Promise.all([page.waitForEvent('download'), page.click(...)])`,
  then `download.saveAs(...)` and inspect the file.
- The stage has two modes. Inspect (default): wheel/pinch zooms the view
  (a CSS transform on the `canvas.render` surfaces, read it from
  `style.transform`), drag pans, double-click zooms in or fits. About 90 ms
  after the view rests, `canvas.sharp` redraws the lines at screen
  resolution; it stays hidden at fit. Reposition (the second
  `.stage-modes` button, or `R`; `Esc` leaves): the same gestures reframe
  the input and re-run the pipeline. `main.stage` carries the mode as a
  class (`inspect` / `reposition`, plus `zoomed`).
- To eyeball a canvas/PNG region, crop it in-page (`drawImage` onto a small
  canvas, `toDataURL()`) and save the base64 — screenshots of the full page
  scale the render down too much.
- To drive the **video pipeline** headlessly: generate a short webm in-page
  (canvas `captureStream()` + `MediaRecorder`, return it base64) and feed it
  via `page.setInputFiles('input[accept="image/*,video/*"]', {name, mimeType,
buffer})`. Wait for `.timeline` to appear, tick the `.seq-formats` boxes,
  then click the button with title `*"download the sequence"*` and unzip the
  download (stored, no compression).
