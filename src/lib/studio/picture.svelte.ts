// One picture in the studio: a source image (or the current frame of a
// video), how it is cropped, the look it is drawn with, and what the
// pipeline has made of it so far. The studio page edits it, a
// PicturePipeline component keeps its products up to date.

import type { CellGrid } from '$lib/rstr2/grid';
import type { LayerConfig } from '$lib/rstr2/layers';
import type { Rstr2Params } from '$lib/rstr2/params';
import type { HatchedLayer, LayerResult } from '$lib/rstr2/pipeline';
import type { Rstr2Settings } from '$lib/rstr2/presets';
import type { PreviewBase } from '$lib/rstr2/sourcePixels';
import { identityView, type InputView } from '$lib/rstr2/viewTransform';

/** a plain deep copy; also unwraps $state proxies, which structuredClone refuses */
export const plainCopy = <T>(value: T): T => JSON.parse(JSON.stringify(value));

export class Picture {
	readonly id: string;

	// the look: what presets, the dice and the settings panes change
	params: Rstr2Params = $state() as Rstr2Params;
	layers: LayerConfig[] = $state([]);
	/**
	 * Where the current look started: the preset or settings file last
	 * applied, or what the session opened on. The reset button of each
	 * section goes back to it.
	 */
	baseline: Rstr2Settings = $state.raw() as Rstr2Settings;

	// the source
	inputImage = $state('');
	/** filename of the image source, for export names; '' when none */
	inputName = $state('');
	/** the source's natural dimensions */
	srcWidth = $state(0);
	srcHeight = $state(0);
	/**
	 * The source drawable (an image element, or the video element), kept
	 * out of $state so gestures and re-extraction can draw it at will.
	 */
	sourceEl: HTMLImageElement | HTMLVideoElement | null = null;
	/** crop / reposition of the source inside its frame */
	view: InputView = $state(identityView());

	// What the pipeline made of it. Grids and line lists hold typed arrays
	// and long number lists, so they stay raw: only reassignment is tracked.
	pixels: Uint8ClampedArray | null = $state.raw(null);
	previewBase: PreviewBase | null = $state.raw(null);
	cellGrid: CellGrid | null = $state.raw(null);
	adjustedGrid: CellGrid | null = $state.raw(null);
	layerResults: LayerResult[] = $state.raw([]);
	/**
	 * The lines of the hatch pass in flight or last finished, one entry per
	 * layer done so far: the stage draws them as they come in.
	 */
	lines: HatchedLayer[] = $state.raw([]);
	/** a hatch pass has finished for the current source */
	hatchReady = $state(false);
	/** counts finished hatch passes: the lines changed for good */
	hatchVersion = $state(0);
	/** a re-render is under way: `lines` may hold part of a pass (not reactive) */
	stale = false;
	/** the frame the last finished pass hatched for, in px (not reactive) */
	linesW = 0;
	linesH = 0;

	status = $state({ busy: false, segMs: 0, hatchMs: 0, regions: 0, lines: 0 });

	constructor(id: string, settings: Rstr2Settings, baseline?: Rstr2Settings | null) {
		this.id = id;
		this.params = settings.params;
		this.layers = settings.layers;
		this.baseline = baseline ?? plainCopy(settings);
	}
}
