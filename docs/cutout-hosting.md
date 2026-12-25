# Background removal: the model, the runtime and where they come from

The studio can cut a picture's subject out of its background. A neural
network does that, and it runs in the browser: the picture never leaves the
device. What the browser does have to fetch, once per device, is the network
itself and the runtime that executes it. This document covers what those
files are, where the app gets them, how to host them, and the licence
question around the model.

The code lives in `src/lib/rstr2/cutout/`. Deploying the hosting Worker is
covered in [workers/cutout-assets/README.md](../workers/cutout-assets/README.md).

## What gets downloaded

| file                                          | size    | when                                  |
| --------------------------------------------- | ------- | ------------------------------------- |
| `isnet-general-use-fp16.onnx`                 | 88.2 MB | always                                |
| `ort-wasm-simd-threaded.wasm` + glue          | 14.9 MB | the device runs the model on the CPU  |
| `ort-wasm-simd-threaded.asyncify.wasm` + glue | 28.8 MB | the device runs the model with WebGPU |

So a first use is 103 MB on the CPU path and 117 MB on the WebGPU path. The
interface says "~100 MB". The `.wasm` files travel compressed where the host
compresses them. The model does not compress.

- **Model**: ISNet, general use, in half precision (16-bit weights). It
  takes a 1024×1024 picture and returns a 1024×1024 matte, one value per
  pixel: how sure it is that the pixel belongs to the subject.
- **Runtime**: [ONNX Runtime Web](https://onnxruntime.ai/docs/get-started/with-javascript/web.html)
  1.31.1 (MIT). The JavaScript part is bundled with the app, about 125 kB in
  two lazy chunks. The WebAssembly part is the download above.
- **WebGPU or CPU**: the cutout worker asks the browser for a GPU adapter
  with the `shader-f16` feature. The runtime's WebGPU provider refuses a
  half precision model without it. With such an adapter the WebGPU build is
  used, otherwise the plain one. The site sends no cross-origin isolation
  headers, so the CPU path runs on one thread.

All sizes and hashes are in `src/lib/rstr2/cutout/assets.json`. Every
download is checked against its SHA-256 before it is used or stored.

## Where the files are kept on the device

In Cache Storage, in a cache named `rstr-cutout-v1`. The service worker
replaces its own cache on every release and leaves this one alone
(`isCutoutCache` in `assets.ts`), so a new version of RSTR does not download
the model again. It also never intercepts or precaches these files
(`isCutoutAsset`).

After a download the app asks the browser to keep its storage
(`navigator.storage.persist()`). Browsers may still evict it: Safari drops
script-written storage of a site that was not visited for seven days, and
then the next use downloads again.

Entries are keyed by file path, not by the URL they came from. A copy
fetched from the public hosts is found again after the app moves to its own
hosting.

## Where the app fetches them from

`resolveSources` in `sources.ts` picks one of three, in this order:

1. **`PUBLIC_CUTOUT_BASE`**, when the site's build environment sets it. A
   folder on any origin, laid out like `cutout-assets/`. Counts as "own".
2. **`/cutout/` on the app's own origin**, when `/cutout/manifest.json`
   answers and lists exactly the files this build expects. That is the local
   copy in development and the Worker route in production. Counts as "own".
3. **The public copies**: the model from
   `huggingface.co/imgly/isnet-general-onnx`, pinned to a commit, and the
   runtime from `cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1`. Counts as
   "upstream".

`cutoutSource()` reports which one is in use, so the interface can say so.

With the public copies, two third parties see a request from the visitor's
browser: an address and a time, no cookies and no referrer (the requests are
sent with `credentials: 'omit'` and `referrerPolicy: 'no-referrer'`). The
picture is not involved. It still makes the feature depend on hosts RSTR
does not control, which is why hosting the files is the intended setup and
the public copies are the fallback that keeps a fresh deployment working.

## Hosting the files yourself

### Local development

```bash
npm run cutout:fetch
```

This puts the model and the runtime into `cutout-assets/` and writes the
manifest. The dev server and `npm run preview` serve that folder at
`/cutout/` (a small plugin in `vite.config.ts`). The folder is ignored by
git. It is deliberately not inside `static/`: everything in `static/` is
copied into the build, and a build that holds an 88 MB file cannot be
deployed to Cloudflare Pages. `cutout-assets/` is for development and for
uploading, nothing else.

Without the folder, development uses the public copies, like a fresh
deployment does.

### Production

Upload `cutout-assets/` to an R2 bucket and deploy the Worker in
`workers/cutout-assets/`. The steps are in its README. Once
`https://<site>/cutout/manifest.json` answers, the app uses that copy. No
rebuild is needed.

### Checking that nothing large is in a build

```bash
npm run build
find .svelte-kit/output -type f -size +20M
```

The second command must print nothing. `vite.config.ts` selects the
onnxruntime-web entry points that do not reference their `.wasm` (the
`onnxruntime-web-use-extern-wasm` condition). With the default entry points
the bundler would copy a 27 MiB file into the build.

## The licence of the model

Stated plainly, because it is not settled:

- The ISNet **code** ([xuebinqin/DIS](https://github.com/xuebinqin/DIS)) is
  under Apache-2.0. Its README says so for "code and evaluation metric".
- The authors have put **no licence on the trained weights**.
- The terms of the **DIS5K dataset** the model family was trained on forbid
  commercial use. The README does not say what the general use weights were
  trained on.
- [xuebinqin/DIS#150](https://github.com/xuebinqin/DIS/issues/150) asks the
  authors for permission to use the general use weights commercially. It is
  open and has no answer from a maintainer.
- The ONNX conversion RSTR downloads is published by IMG.LY on Hugging Face
  with an MIT tag. A tag on a conversion does not settle the status of the
  weights it was converted from.

RSTR's repository contains no weights. They are fetched at run time, from
your own bucket or from the public copy. The studio is free to use and does
not charge for background removal. It does take paid orders for plots, and a
plot ordered from a cut-out picture is a commercial use of what the model
produced. Whether the weights allow that is the open question above, and it
is the site owner's call to make. If the authors answer the issue, this
section needs another look. A model with a clear licence for the weights
exists (BiRefNet, MIT, whose authors state the weights may be used
commercially). It is several times heavier to run, which is why it was not
chosen.

ONNX Runtime Web is MIT licensed.

## Changing the model or the runtime

- **Runtime**: see "After upgrading onnxruntime-web" in the Worker's README.
  `assets.test.ts` fails when `assets.json` and `node_modules` disagree.
- **Model**: give the new file a new name, update `assets.json` (name, size,
  hash, upstream URL) and bump `CUTOUT_CACHE` in `assets.ts` so devices drop
  the old file. Check the input normalisation and the output handling in
  `matte.ts` against the new export: the current one takes values of
  `v/255 − 0.5` and ends in a sigmoid.
