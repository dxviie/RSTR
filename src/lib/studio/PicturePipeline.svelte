<script lang="ts">
	// Keeps one picture's pipeline products up to date. Renders nothing: each
	// stage is an effect that reads the picture's settings and the stage
	// before it, and writes its result back onto the picture.
	//
	//   pixels -> cell grid -> adjusted grid -> segmentation per layer -> lines
	//
	// Reading the source into `pixels` stays with the page (image load, video
	// frame grab, crop gestures); everything after it happens here.

	import { computeCellGrid, type CellGrid } from '$lib/rstr2/grid';
	import {
		adjustGrid,
		hatchLayer,
		marginClip,
		segmentLayer,
		wobbleOptions,
		type HatchedLayer,
		type LayerResult
	} from '$lib/rstr2/pipeline';
	import type { Picture } from './picture.svelte';

	interface Props {
		picture: Picture;
		/** the working frame the picture's pixels were read into, in px */
		frameW: number;
		frameH: number;
		/** frame px per mm of paper: sizes pens, spacing and wobble */
		pxPerMm: number;
		/** margin band of an active page format, in frame px; 0 for none */
		maskInsetPx: number;
	}

	const { picture, frameW, frameH, pxPerMm, maskInsetPx }: Props = $props();

	const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

	// pixels + resolution -> cell grid (single pass over the pixel buffer)
	$effect(() => {
		const px = picture.pixels;
		const resolution = picture.params.resolution;
		if (!px || !frameW || !frameH || !resolution) return;
		picture.cellGrid = computeCellGrid(px, frameW, frameH, resolution);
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

	// segmentation + mapping config -> hatch lines
	let hatchGeneration = 0;
	let hatchPasses = 0;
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
		const inset = maskInsetPx;
		const w = frameW;
		const h = frameH;
		const results = picture.layerResults;
		if (results.length === 0 || !w) {
			// no pass is coming: the lines on the picture are all there is
			picture.stale = false;
			return;
		}
		recomputeHatching(results, scale, inset, w, h);
	});

	const recomputeHatching = async (
		results: LayerResult[],
		scale: number,
		inset: number,
		w: number,
		h: number
	) => {
		const generation = ++hatchGeneration;
		const t0 = performance.now();
		picture.stale = true;
		// the stage goes back to bare paper and fills up layer by layer
		const done: HatchedLayer[] = [];
		picture.lines = done;

		const wobble = wobbleOptions(picture.params, scale);
		const clip = marginClip(inset, w, h);
		let totalLines = 0;

		for (const layer of picture.layers) {
			if (!layer.enabled) continue;
			const result = results.find((res) => res.layerId === layer.id);
			if (!result) continue;
			const hatched = hatchLayer(layer, result, picture.params, scale, clip, wobble);
			totalLines += hatched.lineCount;
			done.push(hatched);
			picture.lines = [...done];
			await nextFrame();
			if (generation !== hatchGeneration) return;
		}

		picture.hatchReady = true;
		picture.linesW = w;
		picture.linesH = h;
		picture.stale = false;
		// written from a plain counter: with no layer to await, this still
		// runs inside the hatch effect, which must not come to depend on it
		picture.hatchVersion = ++hatchPasses;
		picture.status.hatchMs = performance.now() - t0;
		picture.status.lines = totalLines;
	};
</script>
