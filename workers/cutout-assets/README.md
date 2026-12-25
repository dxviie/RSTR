# cutout-assets worker

Serves the files the studio's background removal downloads on first use: the
ISNet model and the ONNX Runtime WebAssembly build. They sit in an R2 bucket
and this Worker hands them out read-only at `/cutout/*` on the site's own
domain, so the app fetches them from its own origin.

Why a bucket and a Worker: the model is 88 MB and one of the two runtime
builds is 29 MB, and Cloudflare Pages refuses any asset above 25 MiB. Why
host them at all: without this the app falls back to public copies on
Hugging Face and jsDelivr (see [docs/cutout-hosting.md](../../docs/cutout-hosting.md)).
That works, but it depends on two third parties and tells them that someone
is using the feature.

The picture a person works on is never part of any of this. Only these
files travel, and only towards the browser.

## Files

`npm run cutout:fetch` (from the repository root) builds the folder to
upload in `cutout-assets/`:

| key in the bucket                                 | size    | what                         |
| ------------------------------------------------- | ------- | ---------------------------- |
| `isnet-general-use-fp16.onnx`                     | 88.2 MB | the model                    |
| `ort-1.31.1/ort-wasm-simd-threaded.mjs`           | 25 kB   | runtime glue, CPU build      |
| `ort-1.31.1/ort-wasm-simd-threaded.wasm`          | 14.8 MB | runtime, CPU build           |
| `ort-1.31.1/ort-wasm-simd-threaded.asyncify.mjs`  | 53 kB   | runtime glue, WebGPU build   |
| `ort-1.31.1/ort-wasm-simd-threaded.asyncify.wasm` | 28.7 MB | runtime, WebGPU build        |
| `manifest.json`                                   | 1 kB    | lists the five files by hash |

A device downloads the model and one of the two builds: 103 MB on the CPU
path, 117 MB with WebGPU.

## First setup

```bash
# 1. the files, checked against the hashes in src/lib/rstr2/cutout/assets.json
npm run cutout:fetch

# 2. the bucket
cd workers/cutout-assets
npx wrangler login   # once
npx wrangler r2 bucket create rstr-cutout-assets

# 3. upload: the fetch script prints these six commands, run them from the
#    repository root. The manifest goes last.
cd ../..
npx wrangler r2 object put rstr-cutout-assets/isnet-general-use-fp16.onnx --file cutout-assets/isnet-general-use-fp16.onnx --content-type application/octet-stream --remote
# ... the four runtime files ...
npx wrangler r2 object put rstr-cutout-assets/manifest.json --file cutout-assets/manifest.json --content-type application/json --remote

# 4. the worker
cd workers/cutout-assets
npx wrangler deploy
```

`--remote` writes to the real bucket. Wrangler versions that write there by
default do not know the flag: drop it if wrangler rejects it. Wrangler
uploads files up to 315 MB, so the model fits.

Then check that the route answers:

```bash
curl -I https://rstr.d17e.dev/cutout/manifest.json
# HTTP/2 200, content-type: application/json
```

When it does, the app picks the copy up by itself on the next page load. No
rebuild and no setting are needed: it asks for `/cutout/manifest.json` on its
own origin, and uses this copy when the manifest lists the files that build
expects.

## If the route does not answer

`wrangler.toml` routes `rstr.d17e.dev/cutout/*` to this Worker. Cloudflare
documents that a route runs before a Worker custom domain on the same
hostname. The docs make no such statement for a Pages project, and this
setup has not been tried against the live site yet. If the `curl` above
still shows the site's 404 page:

1. In `wrangler.toml`, set `workers_dev = true` and remove the `routes` line
   (or point the route at a hostname of its own, such as
   `cutout.d17e.dev/cutout/*`).
2. `npx wrangler deploy`, and note the URL it prints.
3. Set `PUBLIC_CUTOUT_BASE` to that URL plus `/cutout/` in the site's build
   environment, for example
   `PUBLIC_CUTOUT_BASE=https://rstr-cutout-assets.<account>.workers.dev/cutout/`,
   and redeploy the site.

The Worker answers with `access-control-allow-origin: *`, so reading it from
another origin works. The same setting lets a preview deployment use the
production copy.

## After upgrading onnxruntime-web

The runtime files must match the JavaScript in the app exactly, so they sit
in a folder named after the version. After a version bump:

1. Update `src/lib/rstr2/cutout/assets.json` (version, sizes, hashes). The
   unit test in `assets.test.ts` fails until it matches `node_modules`.
2. `npm run cutout:fetch`, upload the new `ort-<version>/` files, then the
   new `manifest.json`.
3. Deploy the site.

Leave the old folder in the bucket for a while: tabs still running the
previous release keep working from their cache, and a browser that never got
that far can still fetch from it. Between the site deploy and the manifest
upload, the new release finds a manifest that does not list its files and
uses the public copies. Nothing breaks in either order.

## Costs and limits

R2 does not charge for egress. Each first use is three GET requests to the
Worker (manifest lookups add one per page load that opens the feature), far
inside the free plan. The Worker is read-only and serves only keys made of
plain file-name characters under `/cutout/`.
