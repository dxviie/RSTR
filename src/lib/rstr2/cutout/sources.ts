// Where the model and the runtime are fetched from.
//
// Three places are tried, in this order:
//   1. PUBLIC_CUTOUT_BASE, when the build sets it: a folder of our own on
//      another origin, such as an R2 bucket behind its own domain.
//   2. /cutout/ on the app's own origin, when a manifest there lists every
//      file: the local copy in development, or the Worker route in
//      production (workers/cutout-assets).
//   3. The public upstream copies: the model from Hugging Face, pinned to a
//      commit, and the runtime from jsDelivr, pinned to the npm version.
// 1 and 2 count as 'own', 3 as 'upstream'. The picture itself is never sent
// anywhere in any of them: these are plain downloads.

import {
	allCutoutPaths,
	CUTOUT_PATH,
	MODEL_FILE,
	MODEL_UPSTREAM_URL,
	ORT_VERSION,
	RUNTIME_DIR,
	RUNTIME_UPSTREAM_BASE
} from './assets';

export type CutoutSourceKind = 'own' | 'upstream';

export interface CutoutSources {
	kind: CutoutSourceKind;
	/** the folder everything comes from, null for the upstream copies */
	base: string | null;
	modelUrl: string;
	/** URL of one runtime file, by its file name */
	runtimeUrl: (file: string) => string;
}

export const MANIFEST_FILE = 'manifest.json';
export const MANIFEST_FORMAT = 'rstr-cutout';

export interface CutoutManifest {
	format: typeof MANIFEST_FORMAT;
	version: 1;
	ortVersion: string;
	files: { path: string; bytes: number; sha256: string }[];
}

const withSlash = (base: string): string => (base.endsWith('/') ? base : `${base}/`);

/** sources for a folder laid out like the fetch script writes it */
export const sourcesFromBase = (base: string): CutoutSources => {
	const root = withSlash(base);
	return {
		kind: 'own',
		base: root,
		modelUrl: root + MODEL_FILE.file,
		runtimeUrl: (file) => root + RUNTIME_DIR + file
	};
};

export const upstreamSources = (): CutoutSources => ({
	kind: 'upstream',
	base: null,
	modelUrl: MODEL_UPSTREAM_URL,
	runtimeUrl: (file) => RUNTIME_UPSTREAM_BASE + file
});

/** the manifest a complete copy of the current files carries */
export const buildManifest = (): CutoutManifest => ({
	format: MANIFEST_FORMAT,
	version: 1,
	ortVersion: ORT_VERSION,
	files: allCutoutPaths().map(({ path, file }) => ({
		path,
		bytes: file.bytes,
		sha256: file.sha256
	}))
});

/**
 * True when a parsed manifest lists every file this build needs, with the
 * hashes this build expects. A folder that holds an older runtime or another
 * model fails here, and the app falls back to the upstream copies instead of
 * loading files that do not fit together.
 */
export const manifestCovers = (manifest: unknown): boolean => {
	if (typeof manifest !== 'object' || manifest === null) return false;
	const candidate = manifest as Partial<CutoutManifest>;
	if (candidate.format !== MANIFEST_FORMAT || !Array.isArray(candidate.files)) return false;
	const listed = new Map<string, string>();
	for (const entry of candidate.files) {
		if (entry && typeof entry.path === 'string' && typeof entry.sha256 === 'string') {
			listed.set(entry.path, entry.sha256.toLowerCase());
		}
	}
	return allCutoutPaths().every(({ path, file }) => listed.get(path) === file.sha256);
};

export interface ResolveOptions {
	/** PUBLIC_CUTOUT_BASE as the build saw it */
	publicBase?: string | null;
	fetchImpl?: typeof fetch;
}

/** pick the sources for this page load: see the list at the top of the file */
export const resolveSources = async (options: ResolveOptions = {}): Promise<CutoutSources> => {
	const publicBase = options.publicBase?.trim();
	if (publicBase) return sourcesFromBase(publicBase);
	const fetchImpl = options.fetchImpl ?? fetch;
	try {
		const response = await fetchImpl(CUTOUT_PATH + MANIFEST_FILE, { cache: 'no-store' });
		// a host that answers every path with its HTML shell still fails the parse
		if (response.ok && manifestCovers(await response.json())) return sourcesFromBase(CUTOUT_PATH);
	} catch {
		// no manifest, not JSON, or offline: the upstream copies it is
	}
	return upstreamSources();
};
