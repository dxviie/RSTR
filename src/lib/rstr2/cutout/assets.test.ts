import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
	allCutoutPaths,
	CUTOUT_BYTES_WASM,
	CUTOUT_BYTES_WEBGPU,
	CUTOUT_CACHE,
	cutoutSizeLabel,
	isCutoutAsset,
	isCutoutCache,
	MODEL_FILE,
	MODEL_UPSTREAM_URL,
	ORT_VERSION,
	RUNTIME_UPSTREAM_BASE,
	runtimeFiles
} from './assets';

const ORT_ROOT = 'node_modules/onnxruntime-web/';

describe('the runtime files match the installed onnxruntime-web', () => {
	// The glue module, the WebAssembly build and the JavaScript that drives
	// them must come from one release. A dependency bump that forgets
	// assets.json would make the app download files that do not fit: this
	// fails first.
	it('names the installed version', () => {
		const installed = JSON.parse(readFileSync(`${ORT_ROOT}package.json`, 'utf8')).version;
		expect(ORT_VERSION).toBe(installed);
	});

	it.each(['wasm', 'webgpu'] as const)('lists the %s build by size and hash', (provider) => {
		for (const file of Object.values(runtimeFiles(provider))) {
			const bytes = readFileSync(`${ORT_ROOT}dist/${file.file}`);
			expect(bytes.length, file.file).toBe(file.bytes);
			expect(createHash('sha256').update(bytes).digest('hex'), file.file).toBe(file.sha256);
		}
	});

	it('uses the entry points that leave the .wasm out of the bundle', () => {
		// vite.config.ts selects these with the onnxruntime-web-use-extern-wasm
		// condition. Each must ask for exactly the glue file listed here.
		const exportsMap = JSON.parse(readFileSync(`${ORT_ROOT}package.json`, 'utf8')).exports;
		for (const provider of ['wasm', 'webgpu'] as const) {
			const entry = exportsMap[`./${provider}`].import['onnxruntime-web-use-extern-wasm'];
			const source = readFileSync(ORT_ROOT + entry, 'utf8');
			const asked = new Set(source.match(/ort-wasm-simd-threaded[a-z.]*\.(?:mjs|wasm)/g));
			expect([...asked], provider).toEqual([runtimeFiles(provider).glue.file]);
		}
	});
});

describe('upstream copies', () => {
	it('pins the model to a commit and the runtime to the version', () => {
		expect(MODEL_UPSTREAM_URL).toMatch(/\/resolve\/[0-9a-f]{40}\//);
		expect(RUNTIME_UPSTREAM_BASE).toContain(`onnxruntime-web@${ORT_VERSION}/`);
	});
});

describe('sizes', () => {
	it('adds the model and one runtime pair per provider', () => {
		const { glue, binary } = runtimeFiles('wasm');
		expect(CUTOUT_BYTES_WASM).toBe(MODEL_FILE.bytes + glue.bytes + binary.bytes);
		expect(CUTOUT_BYTES_WEBGPU).toBeGreaterThan(CUTOUT_BYTES_WASM);
	});

	it('labels the download in round megabytes', () => {
		expect(cutoutSizeLabel()).toBe('~100 MB');
		expect(cutoutSizeLabel('webgpu')).toBe('~120 MB');
	});

	it('keeps every hosted file but the model under the Cloudflare Pages asset limit', () => {
		// not a requirement of the app (the files live in R2), a tripwire:
		// if the WebGPU build ever shrinks below 25 MiB the hosting notes
		// can be simplified
		const overLimit = allCutoutPaths()
			.filter(({ file }) => file.bytes > 25 * 1024 * 1024)
			.map(({ file }) => file.file);
		expect(overLimit).toEqual([MODEL_FILE.file, runtimeFiles('webgpu').binary.file]);
	});
});

describe('isCutoutAsset', () => {
	it.each([
		'/cutout/manifest.json',
		'/cutout/isnet-general-use-fp16.onnx',
		'/cutout/ort-1.31.1/ort-wasm-simd-threaded.wasm',
		'/models/anything.onnx',
		'/_app/immutable/assets/ort-wasm-simd-threaded.asyncify.wasm',
		'/_app/immutable/workers/ort-wasm-simd-threaded.mjs',
		'https://rstr.d17e.dev/cutout/manifest.json?x=1'
	])('leaves %s to the cutout code', (path) => {
		expect(isCutoutAsset(path)).toBe(true);
	});

	it.each([
		'/',
		'/studio',
		'/cutouts/overview',
		'/_app/immutable/chunks/cutout.Bx81.js',
		'/_app/immutable/workers/worker-D3kd.js',
		'/how/milkmaid-source.webp',
		'/fonts/onnx.woff2'
	])('lets the service worker handle %s', (path) => {
		expect(isCutoutAsset(path)).toBe(false);
	});

	it('takes URL objects', () => {
		expect(isCutoutAsset(new URL('https://rstr.d17e.dev/cutout/manifest.json'))).toBe(true);
		expect(isCutoutAsset(new URL('https://rstr.d17e.dev/studio'))).toBe(false);
	});
});

describe('isCutoutCache', () => {
	it('spares the cutout caches and nothing else', () => {
		expect(isCutoutCache(CUTOUT_CACHE)).toBe(true);
		expect(isCutoutCache('rstr-cutout-v2')).toBe(true);
		expect(isCutoutCache('rstr-1798238369772')).toBe(false);
		expect(isCutoutCache('rstr-')).toBe(false);
	});
});
