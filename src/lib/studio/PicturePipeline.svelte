<script lang="ts">
	// Keeps one picture's pipeline products up to date. Renders nothing: each
	// stage is an effect that reads the picture's settings and the stage
	// before it, and writes its result back onto the picture.
	//
	//   image -> pixels -> cell grid -> adjusted grid -> segmentation per
	//   layer -> lines in the picture's frame -> lines on the sheet
	//
	// The picture's frame is its source's own size. Without a page format the
	// frame is the sheet and the last step falls away. On a page the picture
	// is hatched in its frame first and placed after (see placeLayer), so
	// moving it costs no new hatching.
	//
	// Reading the source into `pixels` stays with the page (video frame grab,
	// crop gestures, the cut-out): a loaded image is handed to it through
	// `onsource`. Everything after the pixels happens here.

	import { onDestroy, untrack } from 'svelte';
	import { computeCellGrid, type CellGrid } from '$lib/rstr2/grid';
	import {
		adjustGrid,
		edgeLayer,
		finishLayer,
		frameShape,
		hatchLayer,
		placeLayer,
		segmentLayer,
		wobbleLayer,
		wobbleOptions,
		type Cover,
		type FrameShape,
		type HatchedLayer,
		type LayerResult,
		type SheetPlacement
	} from '$lib/rstr2/pipeline';
	import type { Picture } from './picture.svelte';

	interface Props {
		picture: Picture;
		/** frame px per mm of paper: sizes pens and spacing (and, with no page, the wobble) */
		pxPerMm: number;
		/** where the picture goes on the page; null while there is no page */
		sheet: SheetPlacement | null;
		/** the sheet's size in px (with no page: the frame's) */
		sheetW: number;
		sheetH: number;
		/** what the pictures above this one hide of it, in sheet px */
		covers: Cover[];
		/** the picture's image finished loading */
		onsource: (picture: Picture, image: HTMLImageElement) => void;
	}

	const { picture, pxPerMm, sheet, sheetW, sheetH, covers, onsource }: Props = $props();

	const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

	// image source -> its element, handed to the page (which reads the pixels)
	$effect(() => {
		const src = picture.inputImage;
		if (!src || typeof window === 'undefined') return;
		picture.hatchReady = false;
		const img = new Image();
		img.onload = () => {
			// a newer source (another image, or a video frame) won the race
			if (picture.inputImage !== src) return;
			onsource(picture, img);
		};
		img.src = src;
	});

	// pixels -> the picture's own shape, when its frame has see-through parts.
	// Runs before the grid below, so the shape is in place long before the
	// regions of the same pixels arrive.
	$effect(() => {
		const px = picture.pixels;
		const w = picture.pixelsW;
		const h = picture.pixelsH;
		if (!px || !w || !h) return;
		untrack(() => {
			picture.shape = frameShape(px, w, h);
			picture.shapeVersion++;
		});
	});

	// pixels + resolution -> cell grid (single pass over the pixel buffer)
	$effect(() => {
		const px = picture.pixels;
		const resolution = picture.params.resolution;
		const w = picture.pixelsW;
		const h = picture.pixelsH;
		if (!px || !w || !h || !resolution) return;
		picture.cellGrid = computeCellGrid(px, w, h, resolution);
	});

	// cell grid + adjustments -> adjusted grid (cheap, O(cells))
	$effect(() => {
		const grid = picture.cellGrid;
		const params = picture.params;
		// real reads: adjustGrid only looks at them all when it has a grid
		void params.brightness;
		void params.contrast;
		void params.imageGamma;
		void params.saturation;
		void params.vibrance;
		picture.adjustedGrid = grid ? adjustGrid(grid, params) : null;
	});

	// Per-layer dependency reads for the segmentation and hatch effects. These
	// MUST be called directly inside the effect body: routing the reads
	// through a $derived key string doesn't re-trigger the effects on deep
	// per-layer mutations in the pinned Svelte 5 prerelease. The field lists
	// stay deliberately narrow: segmentation only cares about channel/enabled
	// (mapping tweaks must not retrigger the watershed), hatching about
	// everything that shapes or colors the lines. The one exception: a
	// pen-matched ('ink') layer extracts FROM its color, so there color is a
	// segmentation input too, not just a stroke style.
	const trackSegLayerDeps = () => {
		for (const layer of picture.layers) {
			void layer.channel;
			void layer.enabled;
			if (layer.channel === 'ink') void layer.color;
		}
	};
	const trackHatchLayerDeps = () => {
		for (const layer of picture.layers) {
			void layer.enabled;
			void layer.angleMin;
			void layer.angleMax;
			void layer.penWidthMm;
			void layer.spacingMinMm;
			void layer.spacingMaxMm;
			void layer.thresholdLow;
			void layer.thresholdHigh;
			void layer.inkGamma;
			void layer.inkBoost;
			void layer.color;
		}
	};

	// adjusted grid + layers -> segmentation per layer
	let segGeneration = 0;
	$effect(() => {
		// reactive dependencies
		trackSegLayerDeps();
		const params = picture.params;
		void params.algorithm;
		void params.tolerance;
		void params.smoothing;
		void params.minRegionSize;
		void params.slicCellSize;
		void params.slicCompactness;
		const grid = picture.adjustedGrid;
		if (!grid) return;
		recomputeSegmentation(grid);
	});

	const recomputeSegmentation = async (grid: CellGrid) => {
		const generation = ++segGeneration;
		picture.stale = true;
		picture.status.busy = true;
		const t0 = performance.now();
		const results: LayerResult[] = [];
		let totalRegions = 0;

		for (const layer of picture.layers) {
			if (!layer.enabled) continue;
			const { result, regionCount } = segmentLayer(grid, layer, picture.params);
			results.push(result);
			totalRegions += regionCount;
			// yield between layers so the UI stays responsive; bail if stale
			await nextFrame();
			if (generation !== segGeneration) return;
		}

		picture.layerResults = results;
		picture.status.segMs = performance.now() - t0;
		picture.status.regions = totalRegions;
		picture.status.busy = false;
	};

	// on a page the lines are made in the frame and placed in a step of their
	// own. Read as a yes/no, so a picture that only moves is not hatched again
	const placed = $derived(sheet !== null);

	// segmentation + mapping config -> hatch lines
	let hatchGeneration = 0;
	let hatchPasses = 0;
	let rawHatchMs = 0;
	$effect(() => {
		trackHatchLayerDeps();
		const params = picture.params;
		void params.penWidthMm;
		void params.spacingMinMm;
		void params.spacingMaxMm;
		void params.hatchThresholdLow;
		void params.hatchThresholdHigh;
		void params.hatchGamma;
		void params.inkBoost;
		void params.handDrawn;
		void params.wobbleAmplitudeMm;
		void params.wobbleWavelengthMm;
		void params.wobbleSeed;
		// real reads: props only register as dependencies when used
		const scale = pxPerMm;
		const onPage = placed;
		const results = picture.layerResults;
		const w = untrack(() => picture.pixelsW);
		const h = untrack(() => picture.pixelsH);
		// the shape belongs to the pixels these regions were made from: new
		// pixels always bring new regions, so it needs no dependency of its own
		const shape = untrack(() => picture.shape);
		if (results.length === 0 || !w || !scale) {
			// no pass is coming: the lines on the picture are all there is
			picture.stale = false;
			return;
		}
		recomputeHatching(results, scale, onPage, w, h, shape);
	});

	const recomputeHatching = async (
		results: LayerResult[],
		scale: number,
		onPage: boolean,
		w: number,
		h: number,
		shape: FrameShape | null
	) => {
		const generation = ++hatchGeneration;
		const t0 = performance.now();
		picture.stale = true;
		// the stage goes back to bare paper and fills up layer by layer
		const done: HatchedLayer[] = [];
		picture.frameComplete = false;
		picture.frameLinesW = w;
		picture.frameLinesH = h;
		picture.frameLinesPxPerMm = scale;
		picture.frameLines = done;
		if (!onPage) picture.lines = done;

		// on a page the wobble waits for the placement: it runs at the sheet's scale
		const wobble = onPage ? null : wobbleOptions(picture.params, scale);
		let totalLines = 0;

		for (const layer of picture.layers) {
			if (!layer.enabled) continue;
			const result = results.find((res) => res.layerId === layer.id);
			if (!result) continue;
			// a frame the picture does not fill: its lines are trimmed to the
			// picture first and made hand-drawn after
			let hatched = hatchLayer(layer, result, picture.params, scale, null, shape ? null : wobble);
			if (shape) hatched = wobbleLayer(edgeLayer(hatched, shape), wobble);
			totalLines += hatched.lineCount;
			done.push(hatched);
			// one array for both, never read back: until the first await this
			// still runs inside the hatch effect
			const soFar = [...done];
			picture.frameLines = soFar;
			if (!onPage) picture.lines = soFar;
			await nextFrame();
			if (generation !== hatchGeneration) return;
		}

		rawHatchMs = performance.now() - t0;
		picture.frameComplete = true;
		// the placement effect below takes it from here
		if (onPage) return;
		picture.hatchReady = true;
		picture.linesW = w;
		picture.linesH = h;
		picture.stale = false;
		// written from a plain counter: with no layer to await, this still
		// runs inside the hatch effect, which must not come to depend on it
		picture.hatchVersion = ++hatchPasses;
		picture.status.hatchMs = rawHatchMs;
		picture.status.lines = totalLines;
	};

	// lines in the picture's frame + its place on the page -> lines on the
	// sheet, minus what the pictures above hide, hand-drawn last. Runs for
	// every layer a hatch pass hands over, again when the picture is moved
	// and again when a picture above it changes. Each of the two steps keeps
	// what it made before under the same conditions.
	let placedKey = '';
	// plain caches, never read by markup or effects
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	let placedByRaw = new Map<HatchedLayer, HatchedLayer>();
	let finishedKey = '';
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	let finishedByPlaced = new Map<HatchedLayer, HatchedLayer>();
	$effect(() => {
		const place = sheet;
		const raw = picture.frameLines;
		const complete = picture.frameComplete;
		const params = picture.params;
		// real reads: the wobble is made here, at the sheet's scale
		const wobbleKey = params.handDrawn
			? [params.wobbleAmplitudeMm, params.wobbleWavelengthMm, params.wobbleSeed]
			: null;
		const scale = pxPerMm;
		const w = sheetW;
		const h = sheetH;
		const above = covers;
		if (!place) return;
		untrack(() => {
			// lines hatched for another size are on their way out: the hatch
			// effect above is already making new ones
			if (picture.frameLinesPxPerMm !== scale) return;
			const t0 = performance.now();
			const key = JSON.stringify([place.matrix, place.clip]);
			const keptPlaced = key === placedKey ? placedByRaw : null;
			placedKey = key;
			placedByRaw = new Map();
			const placed = raw.map((layer) => {
				const hit = keptPlaced?.get(layer) ?? placeLayer(layer, place, null);
				placedByRaw.set(layer, hit);
				return hit;
			});

			const wobble = wobbleOptions(params, place.pxPerMm);
			const lastKey = JSON.stringify([above.map((cover) => cover.key), place.pxPerMm, wobbleKey]);
			const keptFinished = lastKey === finishedKey ? finishedByPlaced : null;
			finishedKey = lastKey;
			finishedByPlaced = new Map();
			let totalLines = 0;
			const lines = placed.map((layer) => {
				const hit = keptFinished?.get(layer) ?? finishLayer(layer, above, wobble);
				finishedByPlaced.set(layer, hit);
				totalLines += hit.lineCount;
				return hit;
			});
			picture.placed = placed;
			picture.lines = lines;
			if (!complete) return;
			picture.hatchReady = true;
			picture.linesW = w;
			picture.linesH = h;
			picture.stale = false;
			picture.hatchVersion = ++hatchPasses;
			picture.status.hatchMs = rawHatchMs + (performance.now() - t0);
			picture.status.lines = totalLines;
		});
	});

	// a removed picture: let the passes in flight run out
	onDestroy(() => {
		segGeneration++;
		hatchGeneration++;
	});
</script>
