// The worker is a thin read-only door on a bucket. What can go wrong is the
// edge of that door: which paths map to keys, which methods get through,
// and whether ranges and revalidation answer the way browsers expect.
import { describe, expect, it } from 'vitest';
import worker, { parseRange } from './index.js';

const SITE = 'https://rstr.d17e.dev';
const text = (value) => new TextEncoder().encode(value);

const FILES = {
	'manifest.json': text('{"format":"rstr-cutout"}'),
	'isnet-general-use-fp16.onnx': text('0123456789'),
	'ort-1.31.1/ort-wasm-simd-threaded.wasm': text('\0asm....'),
	'ort-1.31.1/ort-wasm-simd-threaded.mjs': text('export default 1;')
};

const bucketStub = (files = FILES) => {
	const calls = [];
	const describeObject = (key) =>
		key in files ? { key, size: files[key].length, httpEtag: `"etag-${key.length}"` } : null;
	return {
		calls,
		head: async (key) => {
			calls.push(['head', key]);
			return describeObject(key);
		},
		get: async (key, options) => {
			calls.push(['get', key, options]);
			const object = describeObject(key);
			if (!object) return null;
			const { offset = 0, length = object.size } = options?.range ?? {};
			return { ...object, body: files[key].slice(offset, offset + length) };
		}
	};
};

const ask = (path, { method = 'GET', headers = {}, env = { FILES: bucketStub() } } = {}) =>
	worker.fetch(new Request(`${SITE}${path}`, { method, headers }), env).then((response) => ({
		response,
		env
	}));

describe('serving files', () => {
	it('serves the model whole, as an immutable download', async () => {
		const { response } = await ask('/cutout/isnet-general-use-fp16.onnx');
		expect(response.status).toBe(200);
		expect(await response.text()).toBe('0123456789');
		expect(response.headers.get('content-type')).toBe('application/octet-stream');
		expect(response.headers.get('content-length')).toBe('10');
		expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
		expect(response.headers.get('etag')).toBe('"etag-27"');
		expect(response.headers.get('accept-ranges')).toBe('bytes');
	});

	it('serves the runtime from its version folder with the types browsers insist on', async () => {
		const wasm = await ask('/cutout/ort-1.31.1/ort-wasm-simd-threaded.wasm');
		expect(wasm.response.status).toBe(200);
		expect(wasm.response.headers.get('content-type')).toBe('application/wasm');
		expect(wasm.env.FILES.calls[0]).toEqual(['head', 'ort-1.31.1/ort-wasm-simd-threaded.wasm']);

		const glue = await ask('/cutout/ort-1.31.1/ort-wasm-simd-threaded.mjs');
		expect(glue.response.headers.get('content-type')).toBe('text/javascript');
	});

	it('lets the manifest change: a short cache, not immutable', async () => {
		const { response } = await ask('/cutout/manifest.json');
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toBe('application/json');
		expect(response.headers.get('cache-control')).toBe('public, max-age=300');
	});

	it('answers HEAD with the headers and no body, without reading the object', async () => {
		const { response, env } = await ask('/cutout/isnet-general-use-fp16.onnx', { method: 'HEAD' });
		expect(response.status).toBe(200);
		expect(response.headers.get('content-length')).toBe('10');
		expect(await response.text()).toBe('');
		expect(env.FILES.calls.map(([call]) => call)).toEqual(['head']);
	});

	it('can be read from another origin', async () => {
		const { response } = await ask('/cutout/manifest.json', {
			headers: { origin: 'https://preview.example.pages.dev' }
		});
		expect(response.headers.get('access-control-allow-origin')).toBe('*');
		expect(response.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
	});
});

describe('what stays outside', () => {
	it.each([
		'/cutout/nope.onnx',
		'/cutout/',
		'/cutout',
		'/',
		'/studio',
		'/other/manifest.json',
		'/cutout/../secrets.txt',
		'/cutout/%2e%2e/secrets.txt',
		'/cutout/.hidden',
		'/cutout/ort-1.31.1/',
		'/cutout//manifest.json',
		'/cutout/a b.onnx'
	])('answers 404 for %s', async (path) => {
		const { response } = await ask(path);
		expect(response.status).toBe(404);
	});

	it('never asks the bucket for a key it would not serve', async () => {
		const { env } = await ask('/cutout/%2e%2e%2fmanifest.json');
		expect(env.FILES.calls).toEqual([]);
	});

	it.each(['PUT', 'POST', 'DELETE', 'PATCH', 'OPTIONS'])('refuses %s', async (method) => {
		const { response, env } = await ask('/cutout/manifest.json', { method });
		expect(response.status).toBe(405);
		expect(response.headers.get('allow')).toBe('GET, HEAD');
		expect(env.FILES.calls).toEqual([]);
	});

	it('answers 404 when the object vanishes between the lookup and the read', async () => {
		const bucket = bucketStub();
		bucket.get = async () => null;
		const { response } = await ask('/cutout/manifest.json', { env: { FILES: bucket } });
		expect(response.status).toBe(404);
	});
});

describe('revalidation', () => {
	it('answers 304 when the browser already holds the file', async () => {
		const { response, env } = await ask('/cutout/isnet-general-use-fp16.onnx', {
			headers: { 'if-none-match': '"etag-27"' }
		});
		expect(response.status).toBe(304);
		expect(await response.text()).toBe('');
		expect(env.FILES.calls.map(([call]) => call)).toEqual(['head']);
	});

	it('understands weak and listed validators', async () => {
		const weak = await ask('/cutout/manifest.json', {
			headers: { 'if-none-match': 'W/"etag-13"' }
		});
		expect(weak.response.status).toBe(304);
		const listed = await ask('/cutout/manifest.json', {
			headers: { 'if-none-match': '"old", "etag-13"' }
		});
		expect(listed.response.status).toBe(304);
	});

	it('sends the file again when the validator is stale', async () => {
		const { response } = await ask('/cutout/manifest.json', {
			headers: { 'if-none-match': '"something-else"' }
		});
		expect(response.status).toBe(200);
	});
});

describe('ranges', () => {
	it('serves a slice with its position in the file', async () => {
		const { response, env } = await ask('/cutout/isnet-general-use-fp16.onnx', {
			headers: { range: 'bytes=2-5' }
		});
		expect(response.status).toBe(206);
		expect(await response.text()).toBe('2345');
		expect(response.headers.get('content-range')).toBe('bytes 2-5/10');
		expect(response.headers.get('content-length')).toBe('4');
		expect(env.FILES.calls[1]).toEqual([
			'get',
			'isnet-general-use-fp16.onnx',
			{ range: { offset: 2, length: 4 } }
		]);
	});

	it('serves open-ended and suffix ranges', async () => {
		const tail = await ask('/cutout/isnet-general-use-fp16.onnx', {
			headers: { range: 'bytes=7-' }
		});
		expect(await tail.response.text()).toBe('789');
		expect(tail.response.headers.get('content-range')).toBe('bytes 7-9/10');

		const suffix = await ask('/cutout/isnet-general-use-fp16.onnx', {
			headers: { range: 'bytes=-3' }
		});
		expect(await suffix.response.text()).toBe('789');
	});

	it('answers 416 for a range past the end', async () => {
		const { response } = await ask('/cutout/isnet-general-use-fp16.onnx', {
			headers: { range: 'bytes=10-20' }
		});
		expect(response.status).toBe(416);
		expect(response.headers.get('content-range')).toBe('bytes */10');
	});

	it('sends the whole file for a header it does not understand', async () => {
		const { response } = await ask('/cutout/isnet-general-use-fp16.onnx', {
			headers: { range: 'bytes=0-1,4-5' }
		});
		expect(response.status).toBe(200);
		expect(await response.text()).toBe('0123456789');
	});
});

describe('parseRange', () => {
	it.each([
		['bytes=0-0', 10, { offset: 0, length: 1 }],
		['bytes=0-9', 10, { offset: 0, length: 10 }],
		['bytes=0-99', 10, { offset: 0, length: 10 }],
		['bytes=5-', 10, { offset: 5, length: 5 }],
		['bytes=-4', 10, { offset: 6, length: 4 }],
		['bytes=-40', 10, { offset: 0, length: 10 }],
		['bytes=9-9', 10, { offset: 9, length: 1 }]
	])('reads %s of %i bytes', (header, size, expected) => {
		expect(parseRange(header, size)).toEqual(expected);
	});

	it.each([[null], [''], ['bytes=-'], ['items=0-1'], ['bytes=5-2'], ['bytes=a-b']])(
		'ignores %s',
		(header) => {
			expect(parseRange(header, 10)).toBeNull();
		}
	);

	it.each([['bytes=10-'], ['bytes=11-12'], ['bytes=-0']])('cannot satisfy %s', (header) => {
		expect(parseRange(header, 10)).toBe('unsatisfiable');
	});
});
