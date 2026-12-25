import { createReadStream, statSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defaultClientConditions, type Connect, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

// Background removal fetches its model and runtime from /cutout/ when a copy
// is hosted there (see docs/cutout-hosting.md). `npm run cutout:fetch` puts a
// local copy in cutout-assets/, outside static/, because those files are far
// above the 25 MiB a Cloudflare Pages asset may weigh and must never be part
// of a build. This serves that folder in dev and preview only.
const CUTOUT_DIR = 'cutout-assets';
const CUTOUT_TYPES: Record<string, string> = {
	'.json': 'application/json',
	'.mjs': 'text/javascript',
	'.onnx': 'application/octet-stream',
	'.wasm': 'application/wasm'
};

const serveCutoutAssets: Connect.NextHandleFunction = (req, res, next) => {
	const path = (req.url ?? '').split('?')[0];
	if (!path.startsWith('/cutout/')) return next();
	const root = join(process.cwd(), CUTOUT_DIR);
	const file = normalize(join(root, decodeURIComponent(path.slice('/cutout/'.length))));
	let size = -1;
	try {
		const stat = file.startsWith(root + sep) ? statSync(file) : null;
		if (stat?.isFile()) size = stat.size;
	} catch {
		// not there
	}
	if (size < 0) {
		res.statusCode = 404;
		res.end('not found');
		return;
	}
	res.setHeader('content-type', CUTOUT_TYPES[extname(file)] ?? 'application/octet-stream');
	res.setHeader('content-length', size);
	res.setHeader('cache-control', 'no-cache');
	if (req.method === 'HEAD') res.end();
	else createReadStream(file).pipe(res);
};

const cutoutDevAssets = (): Plugin => ({
	name: 'rstr-cutout-dev-assets',
	configureServer(server) {
		server.middlewares.use(serveCutoutAssets);
	},
	configurePreviewServer(server) {
		server.middlewares.use(serveCutoutAssets);
	}
});

export default defineConfig({
	plugins: [tailwindcss(), sveltekit(), cutoutDevAssets()],
	resolve: {
		// onnxruntime-web ships two flavours of each entry. The default one
		// references its .wasm so bundlers copy it into the build: a 27 MiB
		// file. This condition selects the flavour that leaves the .wasm out.
		// The cutout code downloads it on first use instead.
		conditions: ['onnxruntime-web-use-extern-wasm', ...defaultClientConditions]
	},
	optimizeDeps: {
		// already a single ES module per entry. Left to the dev server's
		// pre-bundling, its first use would reload the page mid-cutout.
		exclude: ['onnxruntime-web']
	},
	worker: {
		// the cutout worker loads the runtime with a dynamic import, which the
		// default single-file worker format cannot split
		format: 'es'
	},
	test: {
		include: ['src/**/*.{test,spec}.{js,ts}', 'workers/**/*.{test,spec}.{js,ts}']
	}
});
