// Download and keep the cutout files.
//
// Each file is streamed with progress, checked against the size and hash in
// assets.json, and only then written to Cache Storage, in a cache of its own
// that outlives app releases (the service worker spares it, see assets.ts).
// A download that is cancelled or fails writes nothing. Entries are keyed by
// the file's own path, not by the URL it came from, so a copy fetched from
// upstream is still found after the app moves to its own hosting.

import {
	CUTOUT_CACHE,
	CUTOUT_PATH,
	isCutoutCache,
	MODEL_FILE,
	RUNTIME_DIR,
	runtimeFiles,
	type CutoutFile,
	type CutoutProvider
} from './assets';
import type { CutoutSources } from './sources';

export type ByteProgress = (loadedBytes: number, totalBytes: number) => void;

export interface FetchOptions {
	onProgress?: ByteProgress;
	signal?: AbortSignal;
}

export const abortError = (): DOMException => new DOMException('cutout cancelled', 'AbortError');

export const isAbortError = (error: unknown): boolean =>
	error instanceof DOMException && error.name === 'AbortError';

const throwIfAborted = (signal?: AbortSignal) => {
	if (signal?.aborted) throw abortError();
};

const cacheKey = (path: string): string => CUTOUT_PATH + path;

/** Cache Storage is missing outside secure contexts and in some private modes */
const openCache = async (): Promise<Cache | null> => {
	if (typeof caches === 'undefined') return null;
	try {
		return await caches.open(CUTOUT_CACHE);
	} catch {
		return null;
	}
};

const toHex = (buffer: ArrayBuffer): string =>
	Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');

/** false only when the hash could be computed and differs */
const hashMatches = async (bytes: ArrayBuffer, file: CutoutFile): Promise<boolean> => {
	if (typeof crypto === 'undefined' || !crypto.subtle) return true;
	return toHex(await crypto.subtle.digest('SHA-256', bytes)) === file.sha256;
};

const readCached = async (path: string, file: CutoutFile): Promise<ArrayBuffer | null> => {
	const cache = await openCache();
	if (!cache) return null;
	try {
		const hit = await cache.match(cacheKey(path));
		if (!hit) return null;
		const bytes = await hit.arrayBuffer();
		if (bytes.byteLength === file.bytes) return bytes;
		await cache.delete(cacheKey(path));
	} catch {
		// a broken entry is the same as no entry
	}
	return null;
};

const download = async (
	url: string,
	file: CutoutFile,
	{ onProgress, signal }: FetchOptions
): Promise<ArrayBuffer> => {
	// no cookies and no referrer go out: an upstream host learns nothing but
	// that someone asked for the file. no-store keeps a second copy out of
	// the HTTP cache.
	const response = await fetch(url, {
		signal,
		cache: 'no-store',
		credentials: 'omit',
		referrerPolicy: 'no-referrer'
	});
	if (!response.ok) throw new Error(`${file.file}: the download answered ${response.status}`);
	const bytes = new Uint8Array(file.bytes);
	let loaded = 0;
	if (response.body) {
		const reader = response.body.getReader();
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			if (loaded + value.length > file.bytes) {
				await reader.cancel();
				throw new Error(`${file.file}: the download is larger than expected`);
			}
			bytes.set(value, loaded);
			loaded += value.length;
			onProgress?.(loaded, file.bytes);
		}
	} else {
		const whole = new Uint8Array(await response.arrayBuffer());
		if (whole.length > file.bytes)
			throw new Error(`${file.file}: the download is larger than expected`);
		bytes.set(whole);
		loaded = whole.length;
		onProgress?.(loaded, file.bytes);
	}
	if (loaded !== file.bytes) {
		throw new Error(`${file.file}: got ${loaded} of ${file.bytes} bytes`);
	}
	if (!(await hashMatches(bytes.buffer, file))) {
		throw new Error(`${file.file}: the download does not match its checksum`);
	}
	return bytes.buffer;
};

/**
 * One cutout file as bytes: from the cache when it is there, from `url`
 * otherwise. `path` is the file's place under the cutout folder.
 */
export const fetchCutoutFile = async (
	url: string,
	path: string,
	file: CutoutFile,
	options: FetchOptions = {}
): Promise<ArrayBuffer> => {
	throwIfAborted(options.signal);
	const cached = await readCached(path, file);
	if (cached) {
		options.onProgress?.(file.bytes, file.bytes);
		return cached;
	}
	throwIfAborted(options.signal);
	let bytes: ArrayBuffer;
	try {
		bytes = await download(url, file, options);
	} catch (error) {
		// fetch reports a cancel in its own words: say it in ours
		if (options.signal?.aborted) throw abortError();
		throw error;
	}
	const cache = await openCache();
	if (cache) {
		try {
			await cache.put(
				cacheKey(path),
				new Response(bytes, {
					headers: {
						'content-type': file.file.endsWith('.wasm')
							? 'application/wasm'
							: file.file.endsWith('.mjs')
								? 'text/javascript'
								: 'application/octet-stream',
						'content-length': String(file.bytes)
					}
				})
			);
			// ask the browser not to evict the files. Whatever it answers, the
			// file is usable now.
			void navigator.storage?.persist?.().catch(() => false);
		} catch {
			// out of quota or storage switched off: carry on without a copy
		}
	}
	return bytes;
};

export const fetchModel = (
	sources: CutoutSources,
	options: FetchOptions = {}
): Promise<ArrayBuffer> => fetchCutoutFile(sources.modelUrl, MODEL_FILE.file, MODEL_FILE, options);

export interface RuntimeBytes {
	glue: ArrayBuffer;
	binary: ArrayBuffer;
}

export const fetchRuntime = async (
	sources: CutoutSources,
	provider: CutoutProvider,
	options: FetchOptions = {}
): Promise<RuntimeBytes> => {
	const { glue, binary } = runtimeFiles(provider);
	const total = glue.bytes + binary.bytes;
	const glueBytes = await fetchCutoutFile(
		sources.runtimeUrl(glue.file),
		RUNTIME_DIR + glue.file,
		glue,
		{
			signal: options.signal,
			onProgress: (loaded) => options.onProgress?.(loaded, total)
		}
	);
	const binaryBytes = await fetchCutoutFile(
		sources.runtimeUrl(binary.file),
		RUNTIME_DIR + binary.file,
		binary,
		{
			signal: options.signal,
			onProgress: (loaded) => options.onProgress?.(glue.bytes + loaded, total)
		}
	);
	return { glue: glueBytes, binary: binaryBytes };
};

/** one file, by its path under the cutout folder, is on this device */
export const isCutoutFileCached = async (path: string): Promise<boolean> => {
	if (typeof caches === 'undefined') return false;
	try {
		// asked first, so that a look never creates the cache
		if (!(await caches.has(CUTOUT_CACHE))) return false;
		const cache = await caches.open(CUTOUT_CACHE);
		return !!(await cache.match(cacheKey(path)));
	} catch {
		return false;
	}
};

/** the model is on this device: the next cutout starts without a download of it */
export const isModelCached = (): Promise<boolean> => isCutoutFileCached(MODEL_FILE.file);

/** the runtime for a provider is on this device */
export const isRuntimeCached = async (provider: CutoutProvider): Promise<boolean> => {
	const { glue, binary } = runtimeFiles(provider);
	return (
		(await isCutoutFileCached(RUNTIME_DIR + glue.file)) &&
		(await isCutoutFileCached(RUNTIME_DIR + binary.file))
	);
};

/** remove the model and the runtime from this device, older cache generations included */
export const deleteModel = async (): Promise<void> => {
	if (typeof caches === 'undefined') return;
	for (const name of await caches.keys()) {
		if (isCutoutCache(name)) await caches.delete(name);
	}
};
