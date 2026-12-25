// Fetch the files background removal needs into cutout-assets/.
//
//   npm run cutout:fetch
//
// The folder mirrors what the app expects under /cutout/: the model, the
// ONNX Runtime files in a folder named after their version, and a manifest
// that lists all of it with sizes and hashes. The dev and preview servers
// serve the folder at /cutout/ (see vite.config.ts). It is ignored by git
// and is not part of any build: for production, upload it to the R2 bucket
// behind the cutout-assets Worker (workers/cutout-assets/README.md).
//
// The runtime files are copied from node_modules, so they always match the
// installed onnxruntime-web. Only the model is downloaded. Every file is
// checked against the hash in src/lib/rstr2/cutout/assets.json.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
	copyFileSync,
	createReadStream,
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const assets = JSON.parse(readFileSync(join(root, 'src/lib/rstr2/cutout/assets.json'), 'utf8'));
const outDir = join(root, 'cutout-assets');
const runtimeDir = `ort-${assets.ortVersion}`;
const ortDist = join(root, 'node_modules/onnxruntime-web/dist');

const sha256 = (path) =>
	new Promise((resolve, reject) => {
		const hash = createHash('sha256');
		createReadStream(path)
			.on('data', (chunk) => hash.update(chunk))
			.on('end', () => resolve(hash.digest('hex')))
			.on('error', reject);
	});

const matches = async (path, file) =>
	existsSync(path) && statSync(path).size === file.bytes && (await sha256(path)) === file.sha256;

const megabytes = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;

// curl first: it follows the HTTPS_PROXY and CA settings of the shell, which
// Node's fetch does not on every supported Node version
const download = async (url, target) => {
	const partial = `${target}.part`;
	rmSync(partial, { force: true });
	const curl = spawnSync('curl', ['-fL', '--retry', '3', '--progress-bar', '-o', partial, url], {
		stdio: 'inherit'
	});
	if (curl.error || curl.status !== 0) {
		if (!curl.error) console.log('curl failed, trying again with fetch');
		const response = await fetch(url);
		if (!response.ok) throw new Error(`${url} answered ${response.status}`);
		writeFileSync(partial, Buffer.from(await response.arrayBuffer()));
	}
	renameSync(partial, target);
};

const installedOrt = JSON.parse(
	readFileSync(join(root, 'node_modules/onnxruntime-web/package.json'), 'utf8')
).version;
if (installedOrt !== assets.ortVersion) {
	console.error(
		`onnxruntime-web ${installedOrt} is installed, but assets.json describes ${assets.ortVersion}.\n` +
			'Run npm ci, or update assets.json (version, sizes and hashes) after a deliberate upgrade.'
	);
	process.exit(1);
}

mkdirSync(join(outDir, runtimeDir), { recursive: true });
const listed = [];

const modelPath = join(outDir, assets.model.file);
if (await matches(modelPath, assets.model)) {
	console.log(`model      ${assets.model.file} is already here`);
} else {
	console.log(
		`model      ${assets.model.file} (${megabytes(assets.model.bytes)}) from ${new URL(assets.model.upstream).host}`
	);
	await download(assets.model.upstream, modelPath);
	if (!(await matches(modelPath, assets.model))) {
		rmSync(modelPath, { force: true });
		console.error('the downloaded model does not match its checksum. Nothing was kept.');
		process.exit(1);
	}
}
listed.push({ path: assets.model.file, bytes: assets.model.bytes, sha256: assets.model.sha256 });

for (const provider of ['wasm', 'webgpu']) {
	for (const kind of ['glue', 'binary']) {
		const file = assets.runtime[provider][kind];
		const target = join(outDir, runtimeDir, file.file);
		copyFileSync(join(ortDist, file.file), target);
		if (!(await matches(target, file))) {
			console.error(`${file.file} in node_modules does not match assets.json. Nothing was kept.`);
			rmSync(target, { force: true });
			process.exit(1);
		}
		console.log(`runtime    ${runtimeDir}/${file.file} (${megabytes(file.bytes)})`);
		listed.push({ path: `${runtimeDir}/${file.file}`, bytes: file.bytes, sha256: file.sha256 });
	}
}

// written last: a manifest only ever describes a complete folder
const manifest = {
	format: 'rstr-cutout',
	version: 1,
	ortVersion: assets.ortVersion,
	files: listed
};
writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, '\t') + '\n');

const total = listed.reduce((sum, file) => sum + file.bytes, 0);
console.log(`\ncutout-assets/ is complete: ${listed.length} files, ${megabytes(total)}.`);
console.log('The dev and preview servers now serve it at /cutout/.');
console.log('\nTo host it for production, upload it to the R2 bucket of the cutout-assets Worker:');
const types = {
	'.onnx': 'application/octet-stream',
	'.wasm': 'application/wasm',
	'.mjs': 'text/javascript'
};
for (const file of listed) {
	const type = types[file.path.slice(file.path.lastIndexOf('.'))];
	console.log(
		`  npx wrangler r2 object put rstr-cutout-assets/${file.path} --file cutout-assets/${file.path} --content-type ${type} --remote`
	);
}
console.log(
	'  npx wrangler r2 object put rstr-cutout-assets/manifest.json --file cutout-assets/manifest.json --content-type application/json --remote'
);
console.log('Upload the manifest last. The full steps are in workers/cutout-assets/README.md.');
