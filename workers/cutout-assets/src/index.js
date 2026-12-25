// rstr-cutout-assets: serves the background removal model and its runtime.
//
// The studio removes backgrounds in the browser. For that it downloads a
// model (about 88 MB) and an ONNX Runtime WebAssembly build (15 to 29 MB)
// once per device. Those files are too large for the site's static hosting
// (Cloudflare Pages caps an asset at 25 MiB), so they live in an R2 bucket
// and this Worker hands them out on a route of the site's own domain:
//
//   GET https://rstr.d17e.dev/cutout/<key>  ->  R2 object <key>
//
// Same origin as the app, so no CORS is involved and no third party sees a
// request. Read-only: GET and HEAD, nothing else. Every file but the
// manifest is content-addressed by name (the model's name changes with the
// model, the runtime sits in a folder per version), so they are served as
// immutable. The manifest lists what the folder holds and is the one file
// that is replaced in place.

const PREFIX = '/cutout/';

// one or more path segments of plain file-name characters, none starting
// with a dot: no "..", no empty segments, no leading slash
const KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/;

const MANIFEST_KEY = 'manifest.json';

const CONTENT_TYPES = {
	json: 'application/json',
	mjs: 'text/javascript',
	onnx: 'application/octet-stream',
	// WebAssembly.instantiateStreaming refuses any other type
	wasm: 'application/wasm'
};

const contentType = (key) =>
	CONTENT_TYPES[key.slice(key.lastIndexOf('.') + 1)] ?? 'application/octet-stream';

const notFound = () => new Response('not found', { status: 404 });

/**
 * One byte range of a `size` byte file, from a Range header.
 * Returns null for no (or an unsupported) header: the whole file is sent.
 * Returns 'unsatisfiable' for a range that starts past the end.
 */
export const parseRange = (header, size) => {
	const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
	if (!match || (match[1] === '' && match[2] === '')) return null;
	if (match[1] === '') {
		// "bytes=-500": the last 500 bytes
		const length = Math.min(Number(match[2]), size);
		return length > 0 ? { offset: size - length, length } : 'unsatisfiable';
	}
	const offset = Number(match[1]);
	if (offset >= size) return 'unsatisfiable';
	const end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
	if (end < offset) return null;
	return { offset, length: end - offset + 1 };
};

const etagMatches = (header, etag) =>
	!!header &&
	header.split(',').some((candidate) => {
		const value = candidate.trim().replace(/^W\//, '');
		return value === '*' || value === etag;
	});

export default {
	async fetch(request, env) {
		if (request.method !== 'GET' && request.method !== 'HEAD')
			return new Response('method not allowed', { status: 405, headers: { allow: 'GET, HEAD' } });

		const { pathname } = new URL(request.url);
		if (!pathname.startsWith(PREFIX)) return notFound();
		const key = pathname.slice(PREFIX.length);
		if (!KEY_RE.test(key)) return notFound();

		const head = await env.FILES.head(key);
		if (!head) return notFound();

		const headers = new Headers({
			'content-type': contentType(key),
			etag: head.httpEtag,
			'accept-ranges': 'bytes',
			'cache-control':
				key === MANIFEST_KEY ? 'public, max-age=300' : 'public, max-age=31536000, immutable',
			// public files, the same anyone can get upstream: a preview
			// deployment on another origin may read them too
			'access-control-allow-origin': '*',
			'access-control-expose-headers': 'content-length, content-range, etag',
			'cross-origin-resource-policy': 'cross-origin',
			'x-content-type-options': 'nosniff'
		});

		if (etagMatches(request.headers.get('if-none-match'), head.httpEtag))
			return new Response(null, { status: 304, headers });

		const range = parseRange(request.headers.get('range'), head.size);
		if (range === 'unsatisfiable') {
			headers.set('content-range', `bytes */${head.size}`);
			return new Response(null, { status: 416, headers });
		}
		if (range) {
			headers.set(
				'content-range',
				`bytes ${range.offset}-${range.offset + range.length - 1}/${head.size}`
			);
		}
		headers.set('content-length', String(range ? range.length : head.size));
		const status = range ? 206 : 200;
		if (request.method === 'HEAD') return new Response(null, { status, headers });

		const object = await env.FILES.get(key, range ? { range } : undefined);
		// deleted between the two calls
		if (!object) return notFound();
		return new Response(object.body, { status, headers });
	}
};
