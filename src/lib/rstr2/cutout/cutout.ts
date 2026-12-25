// Background removal, the part the studio calls.
//
// removeBackground() takes a picture and returns a matte: one byte per pixel
// at the model's resolution, 255 where the subject is. The first call on a
// device downloads the model and the runtime (about 100 MB, kept in a cache
// that survives app releases), later calls start from that cache. The model
// runs in a worker, on the GPU where the device has a usable one and on the
// CPU otherwise. The picture never leaves the device.
//
// Import this module with a dynamic import() on first use. It is small, but
// it pulls in the worker and, through it, the runtime's JavaScript.

import { env } from '$env/dynamic/public';
import { MODEL_FILE, MODEL_INPUT, RUNTIME_DIR, runtimeFiles, type CutoutProvider } from './assets';
import { sourceToModelRgba, type CutoutSource } from './matteCanvas';
import {
	abortError,
	deleteModel,
	fetchModel,
	fetchRuntime,
	isCutoutFileCached,
	isModelCached
} from './modelStore';
import type { WorkerReply, WorkerRequest } from './protocol';
import { resolveSources, type CutoutSourceKind, type CutoutSources } from './sources';

export type { CutoutProvider } from './assets';
export type { CutoutSource } from './matteCanvas';
export type { CutoutSourceKind } from './sources';
export { matteToCanvas } from './matteCanvas';

export interface CutoutProgress {
	/**
	 * download: fetching files, with loaded and total in bytes. Skipped when
	 * everything is on the device already.
	 * load: starting the runtime and reading the model, a few seconds.
	 * run: the model is working on the picture.
	 */
	phase: 'download' | 'load' | 'run';
	loaded?: number;
	total?: number;
}

export interface CutoutResult {
	/** the matte, size × size bytes, 0 = background, 255 = subject */
	alpha: Uint8ClampedArray;
	size: number;
	provider: CutoutProvider;
	/** time the model took, without downloads and loading */
	ms: number;
	/** the model's highest raw answer, 0..1: under about 0.5 it found no clear subject */
	peak: number;
	/** set when the GPU was tried and given up on: the reason, for the console */
	note?: string;
}

export interface CutoutOptions {
	onProgress?: (progress: CutoutProgress) => void;
	signal?: AbortSignal;
}

export const cutoutSupported = (): boolean =>
	typeof Worker !== 'undefined' &&
	typeof WebAssembly !== 'undefined' &&
	typeof document !== 'undefined';

let sourcesPromise: Promise<CutoutSources> | null = null;
const sources = (): Promise<CutoutSources> =>
	(sourcesPromise ??= resolveSources({ publicBase: env.PUBLIC_CUTOUT_BASE }));

/** 'own' when the files come from RSTR's own hosting, 'upstream' from the public copies */
export const cutoutSource = async (): Promise<CutoutSourceKind> => (await sources()).kind;

/** the model is on this device already */
export const isCutoutReady = (): Promise<boolean> => isModelCached();

/** remove the downloaded files from this device */
export const forgetCutout = async (): Promise<void> => {
	disposeCutout();
	await deleteModel();
};

type ReplyOf<T extends WorkerReply['type']> = Extract<WorkerReply, { type: T }>;
type RequestBody = WorkerRequest extends infer R
	? R extends unknown
		? Omit<R, 'id'>
		: never
	: never;

/** one worker and the calls waiting on it */
class WorkerLink {
	readonly worker: Worker;
	private nextId = 1;
	private pending = new Map<
		number,
		{ resolve: (reply: WorkerReply) => void; reject: (error: unknown) => void }
	>();
	private dead = false;

	constructor() {
		this.worker = new Worker(new URL('./worker.ts', import.meta.url), {
			type: 'module',
			name: 'rstr-cutout'
		});
		this.worker.addEventListener('message', (event: MessageEvent<WorkerReply>) => {
			const reply = event.data;
			const waiting = this.pending.get(reply.id);
			if (!waiting) return;
			this.pending.delete(reply.id);
			if (reply.type === 'error') waiting.reject(new Error(reply.message));
			else waiting.resolve(reply);
		});
		this.worker.addEventListener('error', (event) => {
			this.terminate(new Error(event.message || 'the cutout worker stopped'));
		});
	}

	call<T extends WorkerReply['type']>(
		expect: T,
		body: RequestBody,
		transfer: Transferable[] = []
	): Promise<ReplyOf<T>> {
		if (this.dead) return Promise.reject(new Error('the cutout worker is gone'));
		const id = this.nextId++;
		return new Promise<ReplyOf<T>>((resolve, reject) => {
			this.pending.set(id, {
				resolve: (reply) =>
					reply.type === expect
						? resolve(reply as ReplyOf<T>)
						: reject(new Error(`unexpected ${reply.type} from the cutout worker`)),
				reject
			});
			this.worker.postMessage({ ...body, id } as WorkerRequest, transfer);
		});
	}

	get alive(): boolean {
		return !this.dead;
	}

	terminate(reason: unknown) {
		if (this.dead) return;
		this.dead = true;
		this.worker.terminate();
		for (const waiting of this.pending.values()) waiting.reject(reason);
		this.pending.clear();
	}
}

interface Engine {
	link: WorkerLink;
	provider: CutoutProvider;
	/** why the GPU was given up on while loading, handed to the first result */
	note?: string;
}

/** the loaded session, reused for every picture until disposeCutout() */
let engine: Engine | null = null;
/** a worker that is still downloading or loading */
let starting: WorkerLink | null = null;
/** the GPU path failed here once: stay on the CPU for the rest of the visit */
let cpuOnly = false;
/** counts disposeCutout() calls, so a start that was disposed of mid-way can tell */
let disposals = 0;

/**
 * A loaded session holds about a gigabyte on the CPU path (measured in
 * Chromium: the WebAssembly heap grows during a run and never shrinks). So
 * it is freed once no cutout has been asked for in this long. The next one
 * reloads it from the cached files, which takes about a second.
 */
export const CUTOUT_IDLE_MS = 20_000;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
/** cutouts waiting or running */
let busy = 0;

// Not surfaced in the UI. In the console:
//   localStorage.setItem('rstr:cutout:provider', 'wasm')    -> always the CPU
//   localStorage.setItem('rstr:cutout:provider', 'webgpu')  -> try the GPU even without half-float shaders
//   localStorage.removeItem('rstr:cutout:provider')         -> back to the device's own answer
// For a GPU that misbehaves, and for testing either path on one machine.
const PROVIDER_STORAGE_KEY = 'rstr:cutout:provider';
const forcedProvider = (): CutoutProvider | null => {
	try {
		const stored = localStorage.getItem(PROVIDER_STORAGE_KEY);
		return stored === 'wasm' || stored === 'webgpu' ? stored : null;
	} catch {
		return null;
	}
};

/** which provider the loaded session runs on, null before the first cutout */
export const cutoutProvider = (): CutoutProvider | null => engine?.provider ?? null;

/** free the worker and the session. Whatever is running ends as cancelled. */
export const disposeCutout = (): void => {
	clearTimeout(idleTimer);
	disposals++;
	const reason = abortError();
	starting?.terminate(reason);
	starting = null;
	engine?.link.terminate(reason);
	engine = null;
};

/** the bytes a session needs, with one progress count across the three files */
const download = async (
	from: CutoutSources,
	provider: CutoutProvider,
	options: CutoutOptions
): Promise<{ glue: ArrayBuffer; binary: ArrayBuffer; model: ArrayBuffer }> => {
	const { glue, binary } = runtimeFiles(provider);
	const runtimeBytes = glue.bytes + binary.bytes;
	const total = runtimeBytes + MODEL_FILE.bytes;
	const [glueCached, binaryCached, modelCached] = await Promise.all([
		isCutoutFileCached(RUNTIME_DIR + glue.file),
		isCutoutFileCached(RUNTIME_DIR + binary.file),
		isModelCached()
	]);
	const report =
		glueCached && binaryCached && modelCached
			? undefined
			: (loaded: number) => options.onProgress?.({ phase: 'download', loaded, total });
	report?.(0);
	const runtime = await fetchRuntime(from, provider, {
		signal: options.signal,
		onProgress: report && ((loaded) => report(loaded))
	});
	const model = await fetchModel(from, {
		signal: options.signal,
		onProgress: report && ((loaded) => report(runtimeBytes + loaded))
	});
	return { ...runtime, model };
};

const ensureEngine = async (options: CutoutOptions): Promise<Engine> => {
	if (engine?.link.alive) return engine;
	engine = null;
	const from = await sources();
	const disposalsAtStart = disposals;
	let link = (starting = new WorkerLink());
	try {
		let provider: CutoutProvider = cpuOnly
			? 'wasm'
			: (forcedProvider() ?? (await link.call('probed', { type: 'probe' })).provider);
		for (;;) {
			// a failed download is not the GPU's fault: it ends the attempt
			const bytes = await download(from, provider, options);
			options.onProgress?.({ phase: 'load' });
			try {
				const loaded = await link.call('loaded', { type: 'load', provider, ...bytes }, [
					bytes.glue,
					bytes.binary,
					bytes.model
				]);
				engine = { link, provider: loaded.provider, note: loaded.note };
				return engine;
			} catch (error) {
				// disposed of while it was starting: that is a cancel, not a GPU fault
				if (disposals !== disposalsAtStart) throw abortError();
				if (options.signal?.aborted || provider === 'wasm') throw error;
				// the GPU build did not come up at all: once more, on the CPU,
				// in a clean worker with the plain build
				cpuOnly = true;
				provider = 'wasm';
				link.terminate(error);
				link = starting = new WorkerLink();
			}
		}
	} catch (error) {
		link.terminate(error);
		throw error;
	} finally {
		if (starting === link) starting = null;
	}
};

const cutOut = async (rgba: Uint8ClampedArray, options: CutoutOptions): Promise<CutoutResult> => {
	const { signal } = options;
	if (signal?.aborted) throw abortError();
	// the model cannot be interrupted mid-run, so a cancel ends the worker.
	// The next cutout starts a new one from the cached files.
	const onAbort = () => disposeCutout();
	signal?.addEventListener('abort', onAbort, { once: true });
	try {
		const live = await ensureEngine(options);
		const { link } = live;
		options.onProgress?.({ phase: 'run' });
		// the bytes are copied, not transferred: 4 MB, and the caller keeps them
		const reply = await link.call('result', {
			type: 'run',
			rgba: rgba.buffer as ArrayBuffer,
			size: MODEL_INPUT
		});
		// a session that moved to the CPU mid-run says so in its reply
		live.provider = reply.provider;
		const note = reply.note ?? live.note;
		live.note = undefined;
		return {
			alpha: new Uint8ClampedArray(reply.alpha),
			size: MODEL_INPUT,
			provider: reply.provider,
			ms: reply.ms,
			peak: reply.peak,
			...(note ? { note } : {})
		};
	} catch (error) {
		if (signal?.aborted) throw abortError();
		// a session that threw mid-run is not trusted with the next picture
		disposeCutout();
		throw error;
	} finally {
		signal?.removeEventListener('abort', onAbort);
	}
};

/** cutouts run one at a time: the session is shared and the model is heavy */
let queue: Promise<unknown> = Promise.resolve();

/**
 * Find the subject of a picture. Resolves with the matte, rejects with an
 * AbortError when `signal` fires (before, during the download, or during
 * the run) and with a plain Error when a download or the model fails.
 */
export const removeBackground = (
	source: CutoutSource,
	options: CutoutOptions = {}
): Promise<CutoutResult> => {
	if (!cutoutSupported()) {
		return Promise.reject(new Error('background removal is not available in this browser'));
	}
	const { signal } = options;
	if (signal?.aborted) return Promise.reject(abortError());
	let rgba: Uint8ClampedArray;
	try {
		// read the picture now: the caller may swap it while this waits its turn
		rgba = sourceToModelRgba(source);
	} catch (error) {
		return Promise.reject(error);
	}
	busy++;
	clearTimeout(idleTimer);
	const job = queue.then(() => cutOut(rgba, options));
	queue = job
		.catch(() => undefined)
		.then(() => {
			if (--busy === 0 && engine) idleTimer = setTimeout(disposeCutout, CUTOUT_IDLE_MS);
		});
	if (!signal) return job;
	// a cancel while waiting in line answers at once, not when the turn comes
	return new Promise<CutoutResult>((resolve, reject) => {
		const onAbort = () => reject(abortError());
		signal.addEventListener('abort', onAbort, { once: true });
		job.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
	});
};
