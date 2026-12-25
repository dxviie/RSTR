// The files background removal needs at run time, and how to recognise them.
//
// Nothing here pulls in the model runtime: this module is plain data plus a
// few string helpers, so the studio page, the service worker and the tests
// can all import it. The numbers live in assets.json because the Node script
// that fetches the files (scripts/fetch-cutout-assets.mjs) reads them too.
//
// Three kinds of file exist:
//   model    the ISNet weights, one .onnx file
//   glue     the small .mjs that boots the ONNX Runtime WebAssembly build
//   binary   the WebAssembly build itself, one per execution provider
// A device downloads the model plus one glue and binary pair: the plain
// build when it runs on the CPU, the WebGPU build when it has a usable GPU.

import data from './assets.json';

export type CutoutProvider = 'webgpu' | 'wasm';

export interface CutoutFile {
	/** file name, also the last part of every URL it is served from */
	file: string;
	bytes: number;
	/** lowercase hex */
	sha256: string;
}

/** must equal the installed onnxruntime-web version: assets.test.ts checks it */
export const ORT_VERSION: string = data.ortVersion;

/** side of the square the model takes and returns */
export const MODEL_INPUT = 1024;

export const MODEL_FILE: CutoutFile = {
	file: data.model.file,
	bytes: data.model.bytes,
	sha256: data.model.sha256
};

export const MODEL_UPSTREAM_URL: string = data.model.upstream;
export const RUNTIME_UPSTREAM_BASE: string = data.runtime.upstream;

/** same-origin path the files are served from when RSTR hosts them itself */
export const CUTOUT_PATH = '/cutout/';

/** runtime files sit in a folder per version, so a release can move on while old tabs still run */
export const RUNTIME_DIR = `ort-${ORT_VERSION}/`;

/**
 * Cache Storage bucket for the downloaded files. The service worker throws
 * away every cache but its own on each release, and spares the ones this
 * prefix marks. Bump the number when the model file changes.
 */
export const CUTOUT_CACHE_PREFIX = 'rstr-cutout-';
export const CUTOUT_CACHE = `${CUTOUT_CACHE_PREFIX}v1`;

export const runtimeFiles = (provider: CutoutProvider): { glue: CutoutFile; binary: CutoutFile } =>
	data.runtime[provider];

/** every file a full copy holds, as paths under the cutout folder */
export const allCutoutPaths = (): { path: string; file: CutoutFile }[] => [
	{ path: MODEL_FILE.file, file: MODEL_FILE },
	...(['wasm', 'webgpu'] as const).flatMap((provider) => {
		const { glue, binary } = runtimeFiles(provider);
		return [
			{ path: RUNTIME_DIR + glue.file, file: glue },
			{ path: RUNTIME_DIR + binary.file, file: binary }
		];
	})
];

/** bytes one device stores for a provider: the model plus that provider's runtime */
export const cutoutBytes = (provider: CutoutProvider): number => {
	const { glue, binary } = runtimeFiles(provider);
	return MODEL_FILE.bytes + glue.bytes + binary.bytes;
};

/** the CPU path's total: what the UI names before it knows the device */
export const CUTOUT_BYTES_WASM = cutoutBytes('wasm');
export const CUTOUT_BYTES_WEBGPU = cutoutBytes('webgpu');

/** "~100 MB": the download rounded to the nearest ten megabytes */
export const cutoutSizeLabel = (provider: CutoutProvider = 'wasm'): string =>
	`~${Math.round(cutoutBytes(provider) / 1e7) * 10} MB`;

/**
 * True for a request the service worker must leave alone: anything under the
 * cutout folder, a model file, or an ONNX Runtime build. These are large,
 * the cutout code keeps them in its own cache, and a copy in the versioned
 * app cache would be thrown away and downloaded again on every release.
 */
export const isCutoutAsset = (input: string | URL): boolean => {
	let pathname: string;
	if (typeof input === 'string') {
		try {
			pathname = new URL(input, 'https://rstr.invalid').pathname;
		} catch {
			return false;
		}
	} else {
		pathname = input.pathname;
	}
	if (pathname.startsWith(CUTOUT_PATH)) return true;
	if (pathname.endsWith('.onnx')) return true;
	return /\/ort-wasm[^/]*\.(wasm|mjs)$/.test(pathname);
};

/** a cache the service worker keeps across releases */
export const isCutoutCache = (name: string): boolean => name.startsWith(CUTOUT_CACHE_PREFIX);
