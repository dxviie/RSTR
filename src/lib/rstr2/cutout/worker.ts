// The cutout worker: owns the ONNX Runtime session and runs the model off
// the main thread, so a ten second run on a slow device never freezes the
// studio.
//
// The page sends everything the worker needs as bytes: the runtime's glue
// module, its WebAssembly build and the model. The worker fetches nothing
// itself, which keeps downloads, progress and caching in one place
// (modelStore.ts) and lets the whole thing work offline once the files are
// on the device.
//
// One runtime build is loaded per worker and it cannot be swapped. The
// WebGPU build also carries the CPU kernels, so a GPU session that fails to
// start, throws, or returns garbage is replaced by a CPU session inside the
// same worker. If the runtime itself fails to boot the page starts a fresh
// worker with the plain build.

import type * as OrtNamespace from 'onnxruntime-web';
import type { CutoutProvider } from './assets';
import { isBrokenOutput, modelOutputToMatte, rgbaToModelInput } from './matte';
import type { WorkerReply, WorkerRequest } from './protocol';

type Ort = typeof OrtNamespace;

interface WorkerScope {
	postMessage(message: WorkerReply, transfer?: Transferable[]): void;
	addEventListener(type: 'message', listener: (event: MessageEvent<WorkerRequest>) => void): void;
	close(): void;
}

const scope = self as unknown as WorkerScope;

interface GpuLike {
	requestAdapter(): Promise<{ features: { has(name: string): boolean } } | null>;
}

/**
 * WebGPU is only worth the larger runtime when the adapter can compute in
 * half precision: the model's weights are 16-bit floats, and without
 * shader-f16 the GPU build would hand most of the graph back to the CPU.
 */
const probe = async (): Promise<CutoutProvider> => {
	const gpu = (navigator as unknown as { gpu?: GpuLike }).gpu;
	if (!gpu) return 'wasm';
	try {
		const adapter = await gpu.requestAdapter();
		return adapter && adapter.features.has('shader-f16') ? 'webgpu' : 'wasm';
	} catch {
		return 'wasm';
	}
};

const messageOf = (error: unknown): string =>
	error instanceof Error ? error.message : typeof error === 'string' ? error : 'unknown error';

let ort: Ort | null = null;
let session: OrtNamespace.InferenceSession | null = null;
/** what the live session runs on */
let active: CutoutProvider = 'wasm';
/** the model, kept until a GPU session has proven itself, for the CPU fallback */
let spareModel: Uint8Array | null = null;
/** the glue module as a blob URL, alive until the runtime has started */
let glueUrl: string | null = null;
/** why the GPU was given up on, reported once with the next reply */
let gpuNote: string | undefined;

const takeNote = (): string | undefined => {
	const note = gpuNote;
	gpuNote = undefined;
	return note;
};

const bootRuntime = async (provider: CutoutProvider, glue: ArrayBuffer, binary: ArrayBuffer) => {
	// both entries are the builds without an inlined .wasm (see vite.config.ts)
	const runtime: Ort =
		provider === 'webgpu'
			? await import('onnxruntime-web/webgpu')
			: await import('onnxruntime-web/wasm');
	runtime.env.logLevel = 'error';
	// no cross-origin isolation on this site, so threads are not available
	runtime.env.wasm.numThreads = 1;
	runtime.env.wasm.proxy = false;
	runtime.env.wasm.wasmBinary = binary;
	glueUrl = URL.createObjectURL(new Blob([glue], { type: 'text/javascript' }));
	runtime.env.wasm.wasmPaths = { mjs: glueUrl };
	ort = runtime;
};

/** the runtime reads its files while the first session starts: after that they can go */
const releaseRuntimeFiles = () => {
	if (!ort || !glueUrl) return;
	URL.revokeObjectURL(glueUrl);
	glueUrl = null;
	ort.env.wasm.wasmBinary = undefined;
};

const createSession = async (model: Uint8Array, provider: CutoutProvider) => {
	if (!ort) throw new Error('the runtime is not loaded');
	session = await ort.InferenceSession.create(model, { executionProviders: [provider] });
	active = provider;
};

const load = async (request: Extract<WorkerRequest, { type: 'load' }>): Promise<CutoutProvider> => {
	if (session) return active;
	if (!ort) await bootRuntime(request.provider, request.glue, request.binary);
	const model = new Uint8Array(request.model);
	try {
		if (request.provider === 'webgpu') {
			try {
				await createSession(model, 'webgpu');
				spareModel = model;
				return active;
			} catch (error) {
				// no GPU session on this device after all: the same runtime runs on the CPU
				gpuNote = `no GPU session: ${messageOf(error)}`;
			}
		}
		await createSession(model, 'wasm');
		return active;
	} finally {
		releaseRuntimeFiles();
	}
};

const infer = async (input: Float32Array, size: number): Promise<Float32Array> => {
	if (!ort || !session) throw new Error('the model is not loaded');
	const tensor = new ort.Tensor('float32', input, [1, 3, size, size]);
	const results = await session.run({ [session.inputNames[0]]: tensor });
	const output = results[session.outputNames[0]];
	const data = (await output.getData()) as Float32Array;
	// copy out of the runtime's memory before the tensor is released
	const copy = new Float32Array(data);
	output.dispose();
	tensor.dispose();
	return copy;
};

/** swap a GPU session that misbehaved for a CPU one, if the model is still at hand */
const fallBackToCpu = async (reason: string): Promise<boolean> => {
	const model = spareModel;
	if (active !== 'webgpu' || !model) return false;
	spareModel = null;
	gpuNote = reason;
	try {
		await session?.release();
	} catch {
		// a session that is already broken may not release cleanly
	}
	session = null;
	await createSession(model, 'wasm');
	return true;
};

const run = async (request: Extract<WorkerRequest, { type: 'run' }>): Promise<WorkerReply> => {
	const input = rgbaToModelInput(new Uint8ClampedArray(request.rgba), request.size);
	const started = performance.now();
	let output: Float32Array;
	try {
		output = await infer(input, request.size);
		if (isBrokenOutput(output) && (await fallBackToCpu('the GPU run returned no usable values'))) {
			output = await infer(input, request.size);
		}
	} catch (error) {
		if (!(await fallBackToCpu(`the GPU run failed: ${messageOf(error)}`))) throw error;
		output = await infer(input, request.size);
	}
	// the session works: the spare copy of the model can go
	spareModel = null;
	const { alpha, peak } = modelOutputToMatte(output);
	return {
		type: 'result',
		id: request.id,
		alpha: alpha.buffer as ArrayBuffer,
		provider: active,
		ms: performance.now() - started,
		peak,
		note: takeNote()
	};
};

scope.addEventListener('message', (event) => {
	const request = event.data;
	const handle = async (): Promise<[WorkerReply, Transferable[]]> => {
		switch (request.type) {
			case 'probe':
				return [{ type: 'probed', id: request.id, provider: await probe() }, []];
			case 'load': {
				const started = performance.now();
				const provider = await load(request);
				return [
					{
						type: 'loaded',
						id: request.id,
						provider,
						ms: performance.now() - started,
						note: takeNote()
					},
					[]
				];
			}
			case 'run': {
				const reply = await run(request);
				return [reply, reply.type === 'result' ? [reply.alpha] : []];
			}
			case 'dispose':
				try {
					await session?.release();
				} catch {
					// closing anyway
				}
				session = null;
				spareModel = null;
				return [{ type: 'disposed', id: request.id }, []];
		}
	};
	// every failure goes back as a message: nothing here may end as an
	// unhandled rejection the page cannot tie to a request
	handle().then(
		([reply, transfer]) => {
			scope.postMessage(reply, transfer);
			if (reply.type === 'disposed') scope.close();
		},
		(error) => scope.postMessage({ type: 'error', id: request.id, message: messageOf(error) })
	);
});
