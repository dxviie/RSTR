import { describe, expect, it } from 'vitest';
import { allCutoutPaths, MODEL_FILE, ORT_VERSION, runtimeFiles } from './assets';
import {
	buildManifest,
	manifestCovers,
	resolveSources,
	sourcesFromBase,
	upstreamSources
} from './sources';

const jsonResponse = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const fetchReturning =
	(response: () => Response | Promise<Response>): typeof fetch =>
	async () =>
		response();

describe('sourcesFromBase', () => {
	it('lays the files out the way the fetch script writes them', () => {
		const sources = sourcesFromBase('/cutout/');
		expect(sources.kind).toBe('own');
		expect(sources.modelUrl).toBe(`/cutout/${MODEL_FILE.file}`);
		expect(sources.runtimeUrl('ort-wasm-simd-threaded.wasm')).toBe(
			`/cutout/ort-${ORT_VERSION}/ort-wasm-simd-threaded.wasm`
		);
	});

	it('accepts a base without a trailing slash', () => {
		expect(sourcesFromBase('https://models.example.org/cutout').modelUrl).toBe(
			`https://models.example.org/cutout/${MODEL_FILE.file}`
		);
	});
});

describe('upstreamSources', () => {
	it('points at the pinned public copies', () => {
		const sources = upstreamSources();
		expect(sources.kind).toBe('upstream');
		expect(sources.base).toBeNull();
		expect(new URL(sources.modelUrl).host).toBe('huggingface.co');
		expect(sources.runtimeUrl(runtimeFiles('webgpu').binary.file)).toBe(
			`https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/ort-wasm-simd-threaded.asyncify.wasm`
		);
	});
});

describe('manifestCovers', () => {
	it('accepts the manifest of a complete folder', () => {
		expect(manifestCovers(buildManifest())).toBe(true);
		expect(buildManifest().files).toHaveLength(allCutoutPaths().length);
	});

	it('refuses a folder with a file missing', () => {
		const manifest = buildManifest();
		manifest.files.pop();
		expect(manifestCovers(manifest)).toBe(false);
	});

	it('refuses a folder that holds another runtime version or another model', () => {
		const other = buildManifest();
		other.files = other.files.map((file) => ({
			...file,
			path: file.path.replace(`ort-${ORT_VERSION}/`, 'ort-1.0.0/')
		}));
		expect(manifestCovers(other)).toBe(false);

		const changed = buildManifest();
		changed.files[0] = { ...changed.files[0], sha256: 'f'.repeat(64) };
		expect(manifestCovers(changed)).toBe(false);
	});

	it('refuses anything that is not a manifest', () => {
		for (const junk of [null, undefined, 'manifest', 42, [], {}, { format: 'rstr-cutout' }]) {
			expect(manifestCovers(junk)).toBe(false);
		}
		expect(manifestCovers({ ...buildManifest(), format: 'something-else' })).toBe(false);
		expect(manifestCovers({ format: 'rstr-cutout', files: [null, 3, { path: 7 }] })).toBe(false);
	});
});

describe('resolveSources', () => {
	it('takes PUBLIC_CUTOUT_BASE first, without asking the network', async () => {
		let asked = false;
		const sources = await resolveSources({
			publicBase: ' https://models.example.org/cutout/ ',
			fetchImpl: fetchReturning(() => {
				asked = true;
				return jsonResponse(buildManifest());
			})
		});
		expect(sources.kind).toBe('own');
		expect(sources.base).toBe('https://models.example.org/cutout/');
		expect(asked).toBe(false);
	});

	it('uses the copy on its own origin when the manifest covers this build', async () => {
		const asked: string[] = [];
		const sources = await resolveSources({
			fetchImpl: async (input) => {
				asked.push(String(input));
				return jsonResponse(buildManifest());
			}
		});
		expect(asked).toEqual(['/cutout/manifest.json']);
		expect(sources.kind).toBe('own');
		expect(sources.base).toBe('/cutout/');
	});

	it.each([
		['a 404', () => new Response('not found', { status: 404 })],
		// a host that answers every path with the app shell
		['an HTML page with a 200', () => new Response('<!doctype html><html></html>')],
		['a manifest for other files', () => jsonResponse({ format: 'rstr-cutout', files: [] })],
		['an empty value', () => jsonResponse(null)],
		[
			'no network',
			() => {
				throw new TypeError('Failed to fetch');
			}
		]
	])('falls back to the upstream copies on %s', async (_name, response) => {
		const sources = await resolveSources({ publicBase: '  ', fetchImpl: fetchReturning(response) });
		expect(sources.kind).toBe('upstream');
	});
});
