// One picture in the studio: a source image (or the current frame of a
// video), how it is cropped, the look it is drawn with, and what the
// pipeline has made of it so far. The studio page edits it, a
// PicturePipeline component keeps its products up to date.

import type { CellGrid } from '$lib/rstr2/grid';
import type { LayerConfig } from '$lib/rstr2/layers';
import type { Rstr2Params } from '$lib/rstr2/params';
import type { FrameShape, HatchedLayer, LayerResult } from '$lib/rstr2/pipeline';
import type { Placement } from '$lib/rstr2/placement';
import type { ParamSection, UndoStep } from '$lib/rstr2/sectionDice';
import type { Rstr2Settings } from '$lib/rstr2/presets';
import { matteToCanvas, type PreviewBase } from '$lib/rstr2/sourcePixels';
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

	/**
	 * Where the picture sits on the page while a page format is on: its
	 * center, its printed width and its angle. Without a page the picture is
	 * the sheet and this is not read.
	 */
	placement: Placement = $state({ cxMm: 0, cyMm: 0, widthMm: 100, rotation: 0 });
	/**
	 * The next load of `inputImage` restores a picture that already has its
	 * crop, cut-out and placement (a copy, a saved design): leave them be
	 * (not reactive, cleared by that load).
	 */
	keepStateOnLoad = false;
	/** on a page, but its image was not there yet to be placed (not reactive) */
	needsPlacement = false;

	// Background removal. It belongs to the picture, not to its look:
	// presets, the dice and reset leave it alone.
	cutout = $state({
		/** draw only the subject */
		on: false,
		/** where the cut runs through the matte's soft edge, 0..1 */
		edge: 0.5,
		/** keep the other half: the background without its subject */
		invert: false
	});
	/**
	 * The other half of a subject and background pair, by id. The two share
	 * source, crop, cut and place on the page, and differ in their look.
	 */
	linkId: string | null = $state(null);
	/** where it lies, the pictures under it draw nothing */
	knockOut = $state(true);
	/**
	 * The model's matte for the current source: matteSize × matteSize values
	 * (255 = subject) stretched over the whole source. Null until the model
	 * has run on this source.
	 */
	matte: Uint8ClampedArray | null = $state.raw(null);
	matteSize = 0;
	/** the matte as a canvas, to draw through the crop view (not reactive) */
	matteCanvas: HTMLCanvasElement | null = null;
	/** the last frame read, before the cut: the edge control re-cuts from these (not reactive) */
	framePixels: Uint8ClampedArray | null = null;
	frameMatte: Uint8ClampedArray | null = null;

	// What the pipeline made of it. Grids and line lists hold typed arrays
	// and long number lists, so they stay raw: only reassignment is tracked.
	pixels: Uint8ClampedArray | null = $state.raw(null);
	/** the frame `pixels` was read into: the source's own size (set with the pixels) */
	pixelsW = $state(0);
	pixelsH = $state(0);
	previewBase: PreviewBase | null = $state.raw(null);
	/**
	 * Where the frame holds picture, for a frame with see-through parts
	 * (a transparent image, a crop that leaves paper bare, a cut-out). Null
	 * for a frame that is covered everywhere.
	 */
	shape: FrameShape | null = $state.raw(null);
	/** counts shapes: goes up whenever the pixels were read anew */
	shapeVersion = $state(0);
	cellGrid: CellGrid | null = $state.raw(null);
	adjustedGrid: CellGrid | null = $state.raw(null);
	layerResults: LayerResult[] = $state.raw([]);
	/**
	 * The lines of the hatch pass in flight or last finished, one entry per
	 * layer done so far: the stage draws them as they come in.
	 */
	lines: HatchedLayer[] = $state.raw([]);
	/**
	 * The same pass in the picture's own frame: straight lines, nothing
	 * clipped. On a page this is what gets placed, and what follows the
	 * pointer while the picture is moved. Without a page it is `lines`.
	 */
	frameLines: HatchedLayer[] = $state.raw([]);
	/** `frameLines` holds a whole pass */
	frameComplete = $state(false);
	/**
	 * On a page: the same lines at their place on the sheet, before the
	 * pictures above take their share and before the wobble (not reactive)
	 */
	placed: HatchedLayer[] = [];
	/** the frame `frameLines` was hatched in and its scale (not reactive) */
	frameLinesW = 0;
	frameLinesH = 0;
	frameLinesPxPerMm = 0;
	/** a hatch pass has finished for the current source */
	hatchReady = $state(false);
	/** counts finished hatch passes: the lines changed for good */
	hatchVersion = $state(0);
	/** a re-render is under way: `lines` may hold part of a pass (not reactive) */
	stale = false;
	/** the sheet the last finished pass made its lines for, in px (not reactive) */
	linesW = 0;
	linesH = 0;

	status = $state({ busy: false, segMs: 0, hatchMs: 0, regions: 0, lines: 0 });

	// Undo steps per section, see pushUndo in sectionDice: a roll or reset
	// can be stepped back until the section is edited by hand.
	paramUndo: Record<ParamSection, UndoStep<Partial<Rstr2Params>>[]> = $state.raw({
		image: [],
		segmentation: [],
		lines: []
	});
	layerUndo: UndoStep<LayerConfig[]>[] = $state.raw([]);

	setMatte(alpha: Uint8ClampedArray, size: number) {
		this.matte = alpha;
		this.matteSize = size;
		this.matteCanvas = matteToCanvas(alpha, size);
	}

	/** a new source: the matte of the old one says nothing about it */
	clearMatte() {
		this.matte = null;
		this.matteSize = 0;
		this.matteCanvas = null;
		this.frameMatte = null;
		this.cutout.on = false;
		this.cutout.invert = false;
	}

	constructor(id: string, settings: Rstr2Settings, baseline?: Rstr2Settings | null) {
		this.id = id;
		this.params = settings.params;
		this.layers = settings.layers;
		this.baseline = baseline ?? plainCopy(settings);
	}
}
