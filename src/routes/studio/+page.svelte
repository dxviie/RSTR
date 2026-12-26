<script lang="ts">
	import { flushSync, onMount, untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { exampleById } from '$lib/rstr2/examples';
	import { takeHandedOffFile } from '$lib/studioHandoff';
	import DualRangeInput from '@stanko/dual-range-input';
	import '@stanko/dual-range-input/dist/index.css';
	import { inkRange } from '$lib/inkRange';
	import BrandFooter from '$lib/components/BrandFooter.svelte';
	import InkSwatchPicker from '$lib/components/InkSwatchPicker.svelte';
	import TallyEmbed, { type EmbedStatus } from '$lib/components/TallyEmbed.svelte';
	import TopBar from '$lib/components/TopBar.svelte';
	import { adjustColors, isNeutralAdjustment } from '$lib/rstr2/imageAdjust';
	import {
		CHANNEL_LABELS,
		createLayer,
		defaultCmyLayers,
		parseStoredLayers,
		type LayerConfig
	} from '$lib/rstr2/layers';
	import {
		defaultParams,
		parseStoredParams,
		PARAMS_STORAGE_KEY,
		type Rstr2Params,
		type SegmentationAlgorithm
	} from '$lib/rstr2/params';
	import {
		builtinPresets,
		parseSettingsFile,
		parseStoredPresets,
		PRESETS_STORAGE_KEY,
		serializeSettings,
		type Rstr2Settings,
		type SettingsPreset
	} from '$lib/rstr2/presets';
	import { shippedDefaultRngProfileId } from '$lib/rstr2/rngBuiltinProfiles';
	import {
		activeRng,
		activeRngProfile,
		hydrateRngDebug,
		rollRandomSettings,
		rollSectionSettings,
		type RolledSection
	} from '$lib/rstr2/rngRuntime.svelte';
	import type { DiceRow } from '$lib/rstr2/randomize';
	import {
		BASELINE_STORAGE_KEY,
		DEFAULT_LOCKS,
		LAYER_DICE_PARTS,
		LAYERS_DICE_STORAGE_KEY,
		layersDiffer,
		LOCKS_STORAGE_KEY,
		parseLayersDiceConfig,
		parseLocks,
		parseStoredBaseline,
		pushUndo,
		resetSection,
		sectionDiffers,
		sectionValues,
		serializeLocks,
		undoTarget,
		type DiceSection,
		type LayerDicePart,
		type LayersDiceConfig,
		type ParamSection
	} from '$lib/rstr2/sectionDice';
	import { polylinesToSegments } from '$lib/rstr2/handDrawn';
	import {
		type Cover,
		coverOf,
		effectiveHatch,
		finishLayer,
		type FrameShape,
		renderFrame,
		shapeTest,
		type SheetPlacement,
		wobbleOptions
	} from '$lib/rstr2/pipeline';
	import {
		applyAffine,
		applyPlacementGesture,
		containPlacement,
		defaultPlacement,
		invertAffine,
		placementCornersMm,
		placementMatrix,
		placementsEqual,
		pointInPlacement,
		rescalePlacement,
		resizeFromCorner,
		rotationFromHandle,
		type Placement
	} from '$lib/rstr2/placement';
	import { groupByPen, type PenLines } from '$lib/rstr2/penGroups';
	import { PAPER_COLOR, setInkStyle, strokeLayer, strokeLayerIn } from '$lib/rstr2/draw';
	import {
		createFrameReader,
		cutPixels,
		drawSourceFrame,
		matteThreshold
	} from '$lib/rstr2/sourcePixels';
	import { CutoutJob } from '$lib/studio/cutoutJob.svelte';
	import { cutoutSizeLabel } from '$lib/rstr2/cutout/assets';
	import { Picture, plainCopy } from '$lib/studio/picture.svelte';
	import PicturePipeline from '$lib/studio/PicturePipeline.svelte';
	import PictureStrip from '$lib/studio/PictureStrip.svelte';
	import {
		buildDesignSvg,
		buildSvgDocument,
		designSettingsComments,
		type ExportLayer
	} from '$lib/rstr2/svgExport';
	import {
		defaultPlotterConfig,
		estimateLayerPlotTime,
		formatPlotTime,
		parseStoredPlotterConfig,
		PLOTTER_STORAGE_KEY,
		type PlotterConfig
	} from '$lib/rstr2/plotTime';
	import {
		defaultVideoConfig,
		exportFrameRange,
		frameTime,
		MAX_SEQUENCE_FRAMES,
		parseStoredVideoConfig,
		totalFrameCount,
		VIDEO_STORAGE_KEY,
		type VideoExportConfig
	} from '$lib/rstr2/video';
	import {
		applyGesture,
		gestureBetween,
		identityView,
		snapAngle,
		viewMatrix,
		viewRotationDeg,
		viewsEqual,
		type Point
	} from '$lib/rstr2/viewTransform';
	import {
		fitInspectView,
		inspectTransform,
		inspectViewsEqual,
		isInspectZoomed,
		isOnSheet,
		panInspect,
		pinchInspect,
		refitInspectView,
		rideAlongTransform,
		sharpMapping,
		zoomInspectAt,
		type InspectView,
		type StageGeometry
	} from '$lib/rstr2/inspectView';
	import {
		autoOrientation,
		clampMarginMm,
		CUSTOM_FORMAT_ID,
		frameHeightFor,
		MORE_FORMATS,
		QUICK_FORMATS,
		resolveOutputFormat,
		sanitizeCustomMm,
		type ResolvedFormat
	} from '$lib/rstr2/outputFormat';
	import { buildZip, type ZipEntry } from '$lib/rstr2/zip';
	import { buildExportName } from '$lib/rstr2/exportName';
	import type { Orientation } from '$lib/prep/pages';
	import {
		allowedPens,
		checkOrder,
		designFingerprint,
		inquiryHiddenFields,
		orderHiddenFields,
		quoteOrder,
		ORDER_MARGIN_MM,
		PRICING,
		type OrderCheck,
		type OrderQuote
	} from '$lib/rstr2/order';
	import { INQUIRY_FORM_ID, ORDER_FORM_ID } from '$lib/rstr2/orderForm';
	import { uploadOrderSvg } from '$lib/rstr2/orderUpload';

	//***************************************************************
	// 														STATE
	//***************************************************************

	const LAYER_STORAGE_KEY = 'rstr:v2:layers';
	const SAMPLE_IMAGES = ['/bbrasa-imp.png', '/knest-imp.png'];

	// On a fresh session (nothing persisted yet) we open on a random built-in
	// preset — otherwise a returning session restores exactly what it left.
	let initialPresetName = '';
	// the stored baseline of a returning session, see `baseline` below
	let storedBaseline: Rstr2Settings | null = null;
	const loadInitialSettings = (): Rstr2Settings => {
		if (typeof localStorage === 'undefined') {
			return { params: defaultParams(), layers: defaultCmyLayers() };
		}
		const storedParams = localStorage.getItem(PARAMS_STORAGE_KEY);
		const storedLayers = localStorage.getItem(LAYER_STORAGE_KEY);
		if (storedParams === null && storedLayers === null) {
			const presets = builtinPresets();
			const choice = presets[Math.floor(Math.random() * presets.length)];
			initialPresetName = choice.name;
			return choice.settings;
		}
		storedBaseline = parseStoredBaseline(localStorage.getItem(BASELINE_STORAGE_KEY));
		return {
			params: parseStoredParams(storedParams),
			layers: parseStoredLayers(storedLayers) ?? defaultCmyLayers()
		};
	};

	const initialSettings = loadInitialSettings();
	// The pictures of the design, bottom of the stack first. Each has its own
	// source, crop, look and place on the page, and its own pipeline. One of
	// them is selected: the settings panes and the stage gestures work on it.
	// The names below are how the rest of this file has always read the
	// selected picture's values; anything that replaces one of them (rather
	// than changing something inside it) writes through `pic`.
	const pictures: Picture[] = $state([new Picture('p1', initialSettings, storedBaseline)]);
	let pictureSeq = 1;
	let selectedId = $state('p1');
	const pic = $derived(pictures.find((picture) => picture.id === selectedId) ?? pictures[0]);
	const selectedIndex = $derived(Math.max(pictures.indexOf(pic), 0));
	// where the current look started, see Picture.baseline
	const baseline = $derived(pic.baseline);
	const params = $derived(pic.params);
	const layers = $derived(pic.layers);

	const inputImage = $derived(pic.inputImage);
	// filename of the current image source (for export names); '' when none
	// source natural dimensions: the working frame (imgWidth/imgHeight,
	// derived below) follows them, reshaped to the page aspect while an
	// output format is active
	const srcWidth = $derived(pic.srcWidth);
	const srcHeight = $derived(pic.srcHeight);
	const cellGrid = $derived(pic.cellGrid);
	const previewBase = $derived(pic.previewBase);
	// there is something to show on the sheet / every picture has its lines
	const hatchReady = $derived(pictures.some((picture) => picture.hatchReady));
	const allHatched = $derived(pictures.every((picture) => picture.hatchReady));
	// the render as a whole: the numbers under "export" count every picture
	const status = $derived.by(() => {
		const sum = { busy: false, segMs: 0, hatchMs: 0, regions: 0, lines: 0 };
		for (const picture of pictures) {
			sum.busy ||= picture.status.busy;
			sum.segMs += picture.status.segMs;
			sum.hatchMs += picture.status.hatchMs;
			sum.regions += picture.status.regions;
			sum.lines += picture.status.lines;
		}
		return sum;
	});
	// counts finished hatch passes of any picture: the sheet changed for good
	const hatchVersion = $derived(
		pictures.reduce((sum, picture) => sum + picture.hatchVersion, pictures.length)
	);

	let hatchCanvas: HTMLCanvasElement | undefined = $state();
	let adjustCanvas: HTMLCanvasElement | undefined = $state();

	let fileInput: HTMLInputElement | undefined = $state();
	let dragActive = $state(false);

	// video input — the source element stays hidden, frames are pulled out of
	// it on demand and fed into the same pipeline an image goes through
	const loadVideoConfig = (): VideoExportConfig => {
		if (typeof localStorage === 'undefined') return defaultVideoConfig();
		return parseStoredVideoConfig(localStorage.getItem(VIDEO_STORAGE_KEY));
	};
	const video: VideoExportConfig = $state(loadVideoConfig());
	let videoSrc = $state('');
	let videoName = $state('');
	let videoEl: HTMLVideoElement | undefined = $state();
	let videoDuration = $state(0);
	/** timeline position, in output frames at the chosen fps */
	let currentFrame = $state(0);

	// Set when a picked file can't be used — a video the browser's decoder
	// rejects (typically an HEVC .mov straight off a phone), or a drop that is
	// neither image nor video. Cleared on the next pick. `convert` switches on
	// the convert-to-MP4/WebM guidance in the dropzone hint.
	interface InputError {
		title: string;
		detail: string;
		convert: boolean;
	}
	let inputError: InputError | null = $state(null);

	const videoTotalFrames = $derived(totalFrameCount(videoDuration, video.fps));
	const videoRange = $derived(exportFrameRange(videoDuration, video));

	// While the user works the adjust sliders we show the (adjusted) input
	// image instead of the hatch render, so the effect of the sliders on the
	// source is visible; shortly after the last interaction we flip back.
	let adjustActive = $state(false);
	let adjustTimer: ReturnType<typeof setTimeout> | undefined;
	const noteAdjust = () => {
		adjustActive = true;
		clearTimeout(adjustTimer);
		adjustTimer = setTimeout(() => (adjustActive = false), 900);
	};

	// Holding the input thumb shows the same adjusted-source view for as long
	// as the press lasts.
	let previewHeld = $state(false);
	const showAdjustPreview = $derived(adjustActive || previewHeld);

	const holdPreview = (event: PointerEvent) => {
		if (!previewBase) return;
		// capture so the release fires even when the pointer leaves the thumb
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		previewHeld = true;
	};
	const releasePreview = () => (previewHeld = false);

	// Output format: an optional fixed page the render composes into, driven
	// by the A6..A3 toggles and the more-formats picker. At most one is
	// active; none is the default. Ephemeral like the crop — every new source
	// starts back at "no format" (the output width setting itself stays).
	let outputFormatId = $state('');
	let formatOrientation: Orientation = $state('portrait');
	const customFormat = $state({ w: 210, h: 297 });
	const resolvedFormat = $derived(
		resolveOutputFormat(outputFormatId, customFormat.w, customFormat.h, formatOrientation)
	);
	// The sheet all canvases and exports live in. Without a page format it is
	// the picture's own frame. On a page it has the page's shape and is as
	// wide as the widest picture on it, within bounds that keep thin pens
	// drawable and the canvases affordable. The lines are vectors either way.
	const SHEET_MIN_PX = 1600;
	const SHEET_MAX_PX = 4096;
	const imgWidth = $derived(
		resolvedFormat && srcWidth
			? Math.min(
					Math.max(SHEET_MIN_PX, ...pictures.map((picture) => picture.srcWidth)),
					SHEET_MAX_PX
				)
			: srcWidth
	);
	const imgHeight = $derived(
		resolvedFormat && imgWidth ? frameHeightFor(imgWidth, resolvedFormat) : srcHeight
	);
	// the page as it is this instant, for code that has just changed it
	const currentPage = (): ResolvedFormat | null => resolvedFormat;
	// sheet px per mm of page; 0 without a page
	const sheetPxPerMm = $derived(resolvedFormat && imgWidth ? imgWidth / resolvedFormat.wMm : 0);
	// physical output size: the page when a format is active, else the
	// user's width setting with the height following the frame aspect
	const outputWidthEff = $derived(resolvedFormat ? resolvedFormat.wMm : params.outputWidthMm);
	const outputHeightEff = $derived(
		resolvedFormat
			? resolvedFormat.hMm
			: imgWidth
				? (params.outputWidthMm * imgHeight) / imgWidth
				: 0
	);
	// the mask: a band this wide around the page edge stays clear of ink
	const marginMmEff = $derived(
		resolvedFormat ? clampMarginMm(params.fitMarginMm, resolvedFormat) : 0
	);
	const marginPx = $derived(
		resolvedFormat && imgWidth ? (marginMmEff * imgWidth) / resolvedFormat.wMm : 0
	);

	// Crop / reposition of the input inside its frame — drag, zoom and rotate
	// on the stage. In-memory only and reset with every new source; scrubbing
	// a video keeps it, so all frames of a sequence share the framing.
	const view = $derived(pic.view);
	// what the crop's reset chip returns to: the image exactly as loaded
	const defaultView = identityView();
	const viewIsDefault = $derived(viewsEqual(view, defaultView));

	// On a page every picture is hatched in its own frame and then placed:
	// where it goes, what the page cuts off and at which scale.
	const sheetFor = (picture: Picture): SheetPlacement | null =>
		resolvedFormat && sheetPxPerMm && picture.srcWidth
			? {
					matrix: placementMatrix(
						picture.placement,
						picture.srcWidth,
						picture.srcHeight,
						sheetPxPerMm
					),
					clip: { x0: marginPx, y0: marginPx, x1: imgWidth - marginPx, y1: imgHeight - marginPx },
					pxPerMm: sheetPxPerMm
				}
			: null;
	/** the other half of a subject and background pair, if the picture has one */
	const partnerOf = (picture: Picture): Picture | null =>
		picture.linkId ? (pictures.find((other) => other.id === picture.linkId) ?? null) : null;

	/**
	 * What the pictures above this one hide of it. A plain picture hides its
	 * whole frame, one with a shape (a cut-out, a transparent image) only
	 * where it is. The two halves of a pair never hide each other: they
	 * share one edge. `without` leaves pictures out, for the preview of a
	 * page while they are being moved.
	 */
	const coversFor = (picture: Picture, without: Picture[] = []): Cover[] => {
		const covers: Cover[] = [];
		if (!resolvedFormat || !sheetPxPerMm) return covers;
		for (let i = pictures.indexOf(picture) + 1; i < pictures.length; i++) {
			const above = pictures[i];
			if (!above.knockOut || !above.srcWidth) continue;
			if (above.linkId === picture.id || without.includes(above)) continue;
			const matrix = placementMatrix(
				above.placement,
				above.srcWidth,
				above.srcHeight,
				sheetPxPerMm
			);
			const key = `${above.id}:${above.shapeVersion}:${JSON.stringify(matrix)}`;
			covers.push(coverOf(matrix, above.srcWidth, above.srcHeight, above.shape, key));
		}
		return covers;
	};

	// frame px per mm of paper: the picture's own printed width on a page,
	// the output width setting without one
	const framePxPerMm = (picture: Picture): number => {
		if (!picture.srcWidth) return 0;
		const widthMm = resolvedFormat ? picture.placement.widthMm : picture.params.outputWidthMm;
		return widthMm > 0 ? picture.srcWidth / widthMm : 0;
	};

	// On a page, reposition moves the selected picture: drag it, scroll to
	// size it, ⌥ scroll to turn it, or pull a handle. "Crop inside" hands the
	// same gestures to the crop, inside the picture's own frame. Without a
	// page the picture is the sheet and reposition is the crop, as before.
	let cropInside = $state(false);
	// the placement a gesture in flight has reached; the picture takes it
	// over when the gesture ends, and only then are its lines placed anew
	let livePlacement: Placement | null = $state.raw(null);
	const placementNow = $derived(livePlacement ?? pic.placement);
	// what the placement's reset chip returns to: the whole picture, as large
	// as the drawable area takes it
	const fittedPlacement = $derived(
		resolvedFormat && srcWidth
			? containPlacement(srcWidth, srcHeight, resolvedFormat.wMm, resolvedFormat.hMm, marginMmEff)
			: null
	);
	const placementIsDefault = $derived(
		fittedPlacement === null || placementsEqual(pic.placement, fittedPlacement)
	);
	let stageEl: HTMLElement | undefined = $state();
	let cropCanvas: HTMLCanvasElement | undefined = $state();
	// a crop gesture is in flight right now (pointers down / recent wheel)
	let cropActive = $state(false);
	// pixels were re-extracted for a new view and the hatch render hasn't
	// caught up — keep the crop preview up instead of the stale render
	let cropPending = $state(false);
	// like the adjust preview: while the user reframes, the stage shows the
	// (transformed) source instead of the not-yet-recomputed hatch render
	const showCropPreview = $derived((cropActive || cropPending) && !showAdjustPreview);

	// The stage has two modes. Inspect, the default, zooms and pans the
	// finished artwork and changes nothing but the view. Reposition hands the
	// same gestures to the crop above, which re-runs the pipeline.
	type StageMode = 'inspect' | 'reposition';
	let stageMode = $state('inspect' as StageMode);
	// reposition is moving the picture on its page right now, not cropping it
	const placing = $derived(stageMode === 'reposition' && resolvedFormat !== null && !cropInside);
	// Display only: this never reaches the pipeline or an export. It survives
	// re-renders (zoom into an eye, move a slider, still on the eye) and goes
	// back to the fit with a new source, a reshaped frame or a reposition.
	const inspect: InspectView = $state(fitInspectView());
	const inspectZoomed = $derived(isInspectZoomed(inspect));
	// every render surface carries the same transform, so whichever one is up
	// shows the same spot of the sheet
	const sheetTransform = $derived(inspectTransform(inspect));
	// an eased jump of the view (fit, double-click zoom) is in flight
	let viewAnimating = $state(false);
	// the zoomed lines, redrawn at screen resolution over the scaled bitmap
	let sharpCanvas: HTMLCanvasElement | undefined = $state();
	let sharpShown = $state(false);
	// keeps what the sharp canvas shows on the sheet while a gesture moves it
	let sharpRide = $state('');
	// the stage's own size, so a resize can refit the zoomed view
	let stageBox = $state({ w: 0, h: 0 });
	// the label under the mode buttons: the hovered one, or the mode just set
	let modeTip: StageMode | null = $state(null);

	const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

	// Settings (params + layers) persist only once the user actually engages with
	// the config — a manual edit, a dice roll, a preset pick, or an import. The
	// random preset we open on stays ephemeral until then, so a plain refresh
	// re-rolls instead of pinning the first random start. markSettingsEdited
	// flips this on; see the config panes' input/change handler and the mutators.
	let persistSettings = $state(false);
	const markSettingsEdited = () => (persistSettings = true);
	const noteSettingsEdit = (event: Event) => {
		const target = event.target as HTMLElement | null;
		// file pickers (image/video/import) and the dice's own options aren't config edits
		if (target instanceof HTMLInputElement && target.type === 'file') return;
		if (target?.closest?.('.dice-config')) return;
		// neither is what belongs to the picture and not to its look (the cut-out)
		if (target?.closest?.('.picture-only')) return;
		markSettingsEdited();
	};

	// persist settings (JSON.stringify also registers deep dependencies)
	$effect(() => {
		const json = JSON.stringify(params);
		if (persistSettings && typeof localStorage !== 'undefined')
			localStorage.setItem(PARAMS_STORAGE_KEY, json);
	});
	$effect(() => {
		const json = JSON.stringify(layers);
		if (persistSettings && typeof localStorage !== 'undefined')
			localStorage.setItem(LAYER_STORAGE_KEY, json);
	});
	// the baseline travels with the settings, so reset still knows where the
	// look started after a reload
	$effect(() => {
		const json = JSON.stringify(baseline);
		if (persistSettings && typeof localStorage !== 'undefined')
			localStorage.setItem(BASELINE_STORAGE_KEY, json);
	});
	$effect(() => {
		const json = JSON.stringify(video);
		if (typeof localStorage !== 'undefined') localStorage.setItem(VIDEO_STORAGE_KEY, json);
	});

	//***************************************************************
	// 														IMAGE INPUT
	//***************************************************************

	// Start with a random sample so there is something to play with right
	// away — once. Later transitions through an empty input (switching from
	// video back to an image) must not race the user's own pick.
	let sampleOffered = false;
	$effect(() => {
		if (!inputImage && !videoSrc && !sampleOffered) {
			sampleOffered = true;
			const sample = SAMPLE_IMAGES[Math.floor(Math.random() * SAMPLE_IMAGES.length)];
			pic.inputImage = sample;
			pic.inputName = sample;
		}
	});

	const openFile = (files: ArrayLike<File> | null | undefined) => {
		const file = files?.[0];
		if (!file) return;
		inputError = null;
		if (file.type.startsWith('video/')) {
			openVideoFile(file);
			return;
		}
		if (!file.type.startsWith('image/')) {
			// dropped files bypass the picker's accept filter — say so instead
			// of silently ignoring them
			inputError = {
				title: `can't read "${file.name}"`,
				detail: `that file is neither an image nor a video the browser recognizes — try a different file.`,
				convert: false
			};
			return;
		}
		const reader = new FileReader();
		reader.onload = () => {
			// only drop a running video once the image is actually ready
			closeVideo();
			pic.inputImage = reader.result as string;
			pic.inputName = file.name;
		};
		reader.readAsDataURL(file);
	};

	const onDrop = (event: DragEvent) => {
		event.preventDefault();
		dragActive = false;
		const files = event.dataTransfer?.files;
		// on a plot of several pictures a dropped image joins them; a lone
		// picture is replaced, as it always was
		if (pictures.length > 1 && files?.length) addPictureFiles(files);
		else openFile(files);
	};

	//***************************************************************
	// 												SEVERAL PICTURES
	//***************************************************************

	// A plot can hold several pictures. They share one page, each at its own
	// size, spot and angle, each with its own crop, cut-out and look. The
	// strip at the top of the left pane picks the one the panes work on.

	let addInput: HTMLInputElement | undefined = $state();
	const KNOCK_OUT_TIP =
		'where this picture lies over the ones before it, their lines are left out, as if it were a paper cut-out. A cut-out or see-through image only hides where it is. Off: the lines of both are drawn, one over the other.';

	/**
	 * Several pictures need a page to sit on. When none is on, pick the
	 * smallest of the quick formats that holds the art at the size it has
	 * now, and put the picture in the middle of it at that size.
	 */
	const ensurePage = () => {
		if (resolvedFormat || !srcWidth) return;
		const wMm = outputWidthEff;
		const hMm = outputHeightEff;
		const long = Math.max(wMm, hMm);
		const short = Math.min(wMm, hMm);
		const fits =
			QUICK_FORMATS.find((format) => format.h >= long && format.w >= short) ??
			QUICK_FORMATS[QUICK_FORMATS.length - 1];
		outputFormatId = fits.id;
		formatOrientation = wMm > hMm ? 'landscape' : 'portrait';
		const page = currentPage();
		if (!page) return;
		const margin = clampMarginMm(params.fitMarginMm, page);
		const first = pictures[0];
		const room = containPlacement(first.srcWidth, first.srcHeight, page.wMm, page.hMm, margin);
		Object.assign(first.placement, room, { widthMm: Math.min(wMm, room.widthMm) });
		Object.assign(inspect, fitInspectView());
	};

	/** a new picture starts with the look of the one selected: same pens, same style */
	const newPicture = (from: Picture): Picture => {
		const picture = new Picture(
			`p${++pictureSeq}`,
			plainCopy({ params: from.params, layers: from.layers }),
			plainCopy(from.baseline)
		);
		return picture;
	};

	/** show a picture that just joined the plot: selected, ready to be placed */
	const showAdded = (picture: Picture) => {
		clearTimeout(cropIdleTimer);
		if (cropActive) commitView();
		cropInside = false;
		selectedId = picture.id;
		selectedPreset = '';
		Object.assign(inspect, fitInspectView());
		stageMode = 'reposition';
		showModeTip('reposition', MODE_TIP_MS);
	};

	const addPictureFiles = (files: ArrayLike<File> | null | undefined) => {
		const images = Array.from(files ?? []).filter((file) => file.type.startsWith('image/'));
		if (images.length === 0 || videoSrc || !srcWidth) {
			if (files?.length && images.length === 0) {
				inputError = {
					title: `can't add "${files[0].name}"`,
					detail: `only images can join a plot of several pictures.`,
					convert: false
				};
			}
			return;
		}
		inputError = null;
		for (const file of images) {
			const reader = new FileReader();
			reader.onload = () => {
				ensurePage();
				const picture = newPicture(pic);
				picture.inputName = file.name;
				picture.needsPlacement = true;
				picture.inputImage = reader.result as string;
				pictures.push(picture);
				showAdded(picture);
			};
			reader.readAsDataURL(file);
		}
	};

	/** a copy of a picture: same image, crop, cut-out and look, set a little to the side */
	const duplicatePicture = (id: string) => {
		const source = pictures.find((picture) => picture.id === id);
		if (!source || !source.srcWidth || videoSrc) return;
		ensurePage();
		const page = currentPage();
		if (!page) return;
		const copy = newPicture(source);
		copy.inputName = source.inputName;
		Object.assign(copy.view, source.view);
		copy.cutout.on = source.cutout.on;
		copy.cutout.edge = source.cutout.edge;
		copy.cutout.invert = source.cutout.invert;
		copy.knockOut = source.knockOut;
		if (source.matte) copy.setMatte(source.matte, source.matteSize);
		const step = Math.min(page.wMm, page.hMm) * 0.05;
		Object.assign(copy.placement, source.placement, {
			cxMm: source.placement.cxMm + step,
			cyMm: source.placement.cyMm + step
		});
		// its image loads like any other, but what it came with stays
		copy.keepStateOnLoad = true;
		copy.inputImage = source.inputImage;
		pictures.splice(pictures.indexOf(source) + 1, 0, copy);
		showAdded(copy);
	};

	const removePicture = (id: string) => {
		const index = pictures.findIndex((picture) => picture.id === id);
		// the last picture stays, and so does a subject whose background is the only other one
		const partner = index >= 0 ? partnerOf(pictures[index]) : null;
		const leaves = partner && !pictures[index].cutout.invert ? 2 : 1;
		if (index < 0 || pictures.length <= leaves) return;
		clearTimeout(cropIdleTimer);
		if (cropActive) commitView();
		// a subject takes its background part along; a part leaves its subject behind
		dropLink(pictures[index]);
		const at = pictures.findIndex((picture) => picture.id === id);
		const [gone] = pictures.splice(at, 1);
		cutoutJob.cancelFor(gone);
		cropInside = false;
		if (!pictures.some((picture) => picture.id === selectedId)) {
			selectedId = pictures[Math.min(at, pictures.length - 1)].id;
			selectedPreset = '';
		}
	};

	/** one step up or down in the stack: later pictures are drawn on top */
	const movePicture = (id: string, delta: number) => {
		const index = pictures.findIndex((picture) => picture.id === id);
		const target = index + delta;
		if (index < 0 || target < 0 || target >= pictures.length) return;
		const [picture] = pictures.splice(index, 1);
		pictures.splice(target, 0, picture);
	};

	// The output width and the page margin are about the sheet, not about one
	// picture: whatever the selected picture holds, the others take over.
	$effect(() => {
		const width = params.outputWidthMm;
		const margin = params.fitMarginMm;
		const others = pictures.filter((picture) => picture !== pic);
		untrack(() => {
			for (const picture of others) {
				picture.params.outputWidthMm = width;
				picture.params.fitMarginMm = margin;
			}
		});
	});

	//***************************************************************
	// 														VIDEO INPUT
	//***************************************************************

	const openVideoFile = (file: File) => {
		if (pictures.length > 1) {
			inputError = {
				title: `"${file.name}" is a video`,
				detail: `a video has the plot to itself. Remove the other pictures first, or pick an image.`,
				convert: false
			};
			return;
		}
		closeVideo();
		pic.inputImage = '';
		pic.hatchReady = false;
		videoName = file.name;
		videoSrc = URL.createObjectURL(file);
	};

	const closeVideo = () => {
		if (videoSrc) URL.revokeObjectURL(videoSrc);
		videoSrc = '';
		videoName = '';
		videoDuration = 0;
		currentFrame = 0;
		// the video element unmounts with videoSrc — nothing to draw from
		if (pic.sourceEl instanceof HTMLVideoElement) pic.sourceEl = null;
		resetViewState();
	};

	const onVideoMetadata = () => {
		const el = videoEl;
		if (!el) return;
		// Mobile browsers won't decode frames from a video that never played;
		// a muted inline play/pause kick makes drawImage deliver pixels there.
		el.play()
			.then(() => el.pause())
			.catch(() => {
				/* autoplay denied — desktop browsers decode without it */
			});
		if (!isFinite(el.duration)) {
			// screen/browser recordings (MediaRecorder webm) report Infinity
			// until the decoder is pushed to the end once — force that, then
			// read the real duration
			const fix = () => {
				el.removeEventListener('durationchange', fix);
				if (isFinite(el.duration)) applyVideoDuration(el.duration);
			};
			el.addEventListener('durationchange', fix);
			el.currentTime = Number.MAX_SAFE_INTEGER;
			return;
		}
		applyVideoDuration(el.duration);
	};

	const applyVideoDuration = (duration: number) => {
		videoDuration = duration;
		// land the playhead on the first exported frame
		currentFrame = exportFrameRange(duration, video).start;
	};

	// The decoder rejected the file — most often an HEVC (H.265) .mov straight
	// off a phone, which Firefox (and some others) can't decode. Without this
	// handler the failure is silent: metadata never arrives, so no video UI
	// ever shows and the studio just sits empty.
	const onVideoError = () => {
		if (!videoSrc) return;
		const name = videoName;
		const mediaError = videoEl?.error;
		// a sequence export mid-flight is grabbing frames off this element —
		// stop it at its next cancel check instead of letting it spin
		exporting.cancel = true;
		closeVideo();
		const looksHevc = /\.(mov|qt|hevc)$/i.test(name);
		inputError = {
			title: `can't play "${name}"`,
			detail: looksHevc
				? `this browser can't decode it — .mov recordings from phones are usually HEVC (H.265), which many browsers don't support.`
				: `this browser can't decode this video's format.`,
			convert: true
		};
		console.warn('video decode failed:', mediaError?.code, mediaError?.message);
	};

	const seekVideo = (el: HTMLVideoElement, t: number): Promise<void> =>
		new Promise((resolve) => {
			if (el.readyState >= 2 && Math.abs(el.currentTime - t) < 1e-3) {
				resolve();
				return;
			}
			const done = () => {
				el.removeEventListener('seeked', done);
				el.removeEventListener('error', done);
				el.removeEventListener('emptied', done);
				resolve();
			};
			el.addEventListener('seeked', done);
			// a decode failure (or the source being torn down) mid-seek must not
			// leave this promise — and the export loop awaiting it — hanging
			el.addEventListener('error', done);
			el.addEventListener('emptied', done);
			el.currentTime = t;
		});

	// scrub / fps change / new video -> current frame into the pipeline (the
	// same entry point a loaded image uses: pixels + preview base)
	let grabToken = 0;
	$effect(() => {
		const frame = currentFrame;
		void video.fps;
		const el = videoEl;
		// the export loop owns the video element while it runs; when it ends
		// this effect re-runs and restores the scrubbed frame
		if (!videoSrc || !el || !videoDuration || exporting.running) return;
		grabFrame(el, frame);
	});

	const grabFrame = async (el: HTMLVideoElement, frame: number) => {
		const token = ++grabToken;
		await seekVideo(el, frameTime(frame, video.fps, videoDuration));
		// bail if outrun by a newer grab or the video was swapped for an image
		if (token !== grabToken || !videoSrc || !el.videoWidth) return;
		pic.sourceEl = el;
		pic.srcWidth = el.videoWidth;
		pic.srcHeight = el.videoHeight;
		extractSourcePixels();
	};

	// keep the playhead and the start offset inside the video when the fps
	// (and with it the frame count) changes
	$effect(() => {
		const total = videoTotalFrames;
		if (!total) return;
		if (currentFrame > total - 1) currentFrame = total - 1;
		if (video.startFrame > total - 1) video.startFrame = total - 1;
	});

	// The export window is edited as [start, end] on a dual-range slider;
	// internally it stays start offset + frame cap, so a longer video (or a
	// higher fps) keeps growing the window until the cap bites again.
	const videoEndFrame = $derived(
		Math.min(video.startFrame + video.maxFrames - 1, Math.max(videoTotalFrames - 1, 0))
	);

	const setFrameWindow = (start: number, end: number) => {
		const last = Math.max(videoTotalFrames - 1, 0);
		const s = Math.min(Math.max(Math.floor(start), 0), last);
		const e = Math.min(Math.max(Math.floor(end), s), last);
		video.startFrame = s;
		video.maxFrames = Math.min(e - s + 1, MAX_SEQUENCE_FRAMES);
	};

	// dual-range slider for the export window, same setup as the spacing one
	let frameMinEl: HTMLInputElement | undefined = $state();
	let frameMaxEl: HTMLInputElement | undefined = $state();
	// $state so the sync effect below re-runs the moment the instance is created
	let frameDri: DualRangeInput | undefined = $state();

	$effect(() => {
		if (!frameMinEl || !frameMaxEl) return;
		const dri = new DualRangeInput(frameMinEl, frameMaxEl);
		frameDri = dri;
		return () => {
			dri.destroy();
			frameDri = undefined;
		};
	});

	// keep the track fill in sync when the window changes from the number
	// inputs or the frame count changes with the fps. reading `frameDri` (a
	// $state) as a dependency means the very first correct `max` — which only
	// arrives once the video metadata loads, after the slider is built — still
	// triggers an update() instead of leaving the thumbs mispositioned.
	$effect(() => {
		const dri = frameDri;
		// Sum of every bound that should re-sync the fill. This has to be a real
		// (used) read: a bare `void x` does not register as a dependency in this
		// Svelte version, which is why the slider stayed broken until the first
		// interaction — the correct `max` only arrives once the video metadata
		// loads, after the slider has already been built.
		const bound = video.startFrame + video.maxFrames + videoTotalFrames;
		if (dri && Number.isFinite(bound)) dri.update();
	});

	//***************************************************************
	// 											INSPECT / REPOSITION
	//***************************************************************

	// Direct manipulation on the stage, in two modes.
	//
	// Inspect, the default, zooms into the finished artwork: the wheel (or a
	// trackpad pinch, which browsers report as ctrl+wheel) zooms on the
	// cursor, drag pans, a double-click zooms in or goes back to the whole
	// sheet. Nothing re-renders.
	//
	// Reposition reframes the input: drag pans, the wheel zooms, ⌥+wheel
	// rotates, a double-click resets. The hatch render is far too slow to
	// follow that, so while a gesture is in flight the stage shows the
	// reframed source instead (same pattern as the adjust preview) and the
	// pipeline re-runs from the committed view.
	//
	// On touch both modes take two fingers (drag and pinch, plus a twist in
	// reposition) while one finger stays with the page scroll.

	const VIEW_WHEEL_ZOOM = 0.0015; // zoom feel per wheel px
	const VIEW_PINCH_ZOOM = 0.008; // trackpad pinches report far smaller deltas
	const VIEW_WHEEL_ROTATE = 0.002; // ⌥+wheel, radians per wheel px
	const VIEW_COMMIT_MS = 180; // wheel silence before the pipeline re-runs
	const STAGE_PAD_PX = 12; // how far a zoomed sheet's edge may come in: the stage's own padding
	const INSPECT_DBLCLICK_ZOOM = 3;
	const INSPECT_ANIM_MS = 180; // the .animating transition in the styles below
	const SHARP_DELAY_MS = 90; // view silence before the zoomed lines redraw
	const SHARP_MAX_DPR = 3;
	const SHARP_MAX_PX = 12e6; // cap on the sharp canvas's backing store
	const MODE_TIP_MS = 2600; // how long the label of a mode just set stays up

	// client coords by pointerId — gesture bookkeeping only, nothing renders
	// from it, so a plain Map avoids reactive overhead on every pointermove
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const activePointers = new Map<number, Point>();
	let gestureEngaged = $state(false); // an actual pan/pinch is in flight (not a mere click)
	let touchRawRotation = 0; // unsnapped angle accumulator for the touch gesture
	let cropIdleTimer: ReturnType<typeof setTimeout> | undefined;
	let cropRaf = 0;

	// the stage back to where it starts: the whole sheet, nothing in flight
	const resetStage = () => {
		Object.assign(inspect, fitInspectView());
		stageMode = 'inspect';
		cropInside = false;
		livePlacement = null;
		handleGrab = null;
		cropActive = false;
		cropPending = false;
		gestureEngaged = false;
		activePointers.clear();
		hideModeTip();
	};

	/** a picture's crop and cut-out belong to the source they were made on */
	const resetPictureView = (picture: Picture) => {
		// a pair is two cuts of one source
		dropLink(picture);
		cutoutJob.cancelFor(picture);
		if (picture === pic) cutoutJob.clearNotes();
		picture.clearMatte();
		Object.assign(picture.view, identityView());
	};

	// a crop (and a page format) belongs to the content it framed — new
	// sources start over; the output width setting itself is kept. A page
	// that holds several pictures stays: it is theirs, not this source's.
	const resetViewState = () => {
		resetPictureView(pic);
		resetStage();
		if (pictures.length === 1) {
			outputFormatId = '';
			formatOrientation = 'portrait';
		}
	};

	// several pictures need a page to be placed on: the format cannot go
	const pageRequired = $derived(pictures.length > 1);

	// format toggles: the sheet takes the page's shape and every picture gets
	// (or keeps) its place on it. The pipelines follow on their own.
	const applyFormatSelection = (id: string) => {
		if (id === outputFormatId || !srcWidth) return;
		if (!id && pageRequired) return;
		const before = resolvedFormat;
		if (id === CUSTOM_FORMAT_ID && resolvedFormat) {
			// start the custom page from whatever page was active
			customFormat.w = resolvedFormat.wMm;
			customFormat.h = resolvedFormat.hMm;
		}
		outputFormatId = id;
		// a page turns to match its only picture; one that holds several stays as it is
		if (id && id !== CUSTOM_FORMAT_ID && !pageRequired) {
			formatOrientation = autoOrientation(srcWidth, srcHeight);
		}
		pageChanged(before);
	};

	const toggleQuickFormat = (id: string) => applyFormatSelection(outputFormatId === id ? '' : id);

	const onMoreFormat = (event: Event) => {
		const select = event.currentTarget as HTMLSelectElement;
		applyFormatSelection(select.value);
		// a refused pick (no page while several pictures need one) must not stick
		select.value = moreFormatValue;
	};

	const flipOrientation = () => {
		const before = resolvedFormat;
		formatOrientation = formatOrientation === 'portrait' ? 'landscape' : 'portrait';
		// a turned page keeps the pictures' sizes
		pageChanged(before, 'short-side');
	};

	const setCustomDim = (axis: 'w' | 'h', value: number) => {
		const mm = sanitizeCustomMm(value);
		if (customFormat[axis] === mm) return;
		const before = resolvedFormat;
		customFormat[axis] = mm;
		pageChanged(before);
	};

	/** where a picture starts on a page: the first one fills it, later ones take a corner each */
	const startPlacement = (picture: Picture, page: ResolvedFormat): Placement => {
		const margin = clampMarginMm(params.fitMarginMm, page);
		const index = pictures.indexOf(picture);
		return index <= 0
			? containPlacement(picture.srcWidth, picture.srcHeight, page.wMm, page.hMm, margin)
			: defaultPlacement(picture.srcWidth, picture.srcHeight, page.wMm, page.hMm, margin, index);
	};

	/**
	 * The page came, went or changed size. A new page places every picture
	 * on it; a resized one keeps each picture where it was, relative to the
	 * page. Nothing is read from the sources again: the frames stay.
	 */
	const pageChanged = (before: ResolvedFormat | null, scaleBy: 'fit' | 'short-side' = 'fit') => {
		const after = resolvedFormat;
		// the sheet changes shape, so a zoomed view has nothing to hold on to
		Object.assign(inspect, fitInspectView());
		cropInside = false;
		livePlacement = null;
		if (!after) return;
		for (const picture of pictures) {
			if (!picture.srcWidth) {
				// still loading: placed when its image arrives
				picture.needsPlacement = true;
				continue;
			}
			Object.assign(
				picture.placement,
				before
					? rescalePlacement(picture.placement, before, after, scaleBy)
					: startPlacement(picture, after)
			);
		}
	};

	// the more-formats picker mirrors the selection unless a quick toggle owns it
	const moreFormatValue = $derived(
		outputFormatId && !QUICK_FORMATS.some((format) => format.id === outputFormatId)
			? outputFormatId
			: ''
	);

	const fmtMm = (value: number): string =>
		Number.isInteger(value) ? String(value) : value.toFixed(1);

	// reused pixel-extraction canvas: the source drawn into its frame
	const readFrame = createFrameReader();

	/**
	 * (Re)read the working pixels: the source drawn into its frame through
	 * the current view. Where the source does not reach, the frame stays
	 * transparent and the pipeline leaves the paper bare. The single entry
	 * point an image load, a video frame grab and every crop gesture funnel
	 * through.
	 */
	const extractSourcePixels = (picture: Picture = pic) => {
		const src = picture.sourceEl;
		// the frame is the source's own size: the crop moves the source inside it
		const w = picture.srcWidth;
		const h = picture.srcHeight;
		if (!src || !w || !h) return;
		const matte = picture.cutout.on ? picture.matteCanvas : null;
		const frame = readFrame(src, w, h, picture.view, w, h, matte);
		if (!frame) return;
		picture.framePixels = frame.pixels;
		picture.frameMatte = frame.matte;
		picture.pixelsW = w;
		picture.pixelsH = h;
		picture.pixels = frame.matte
			? cutPixels(
					frame.pixels,
					frame.matte,
					matteThreshold(picture.cutout.edge),
					picture.cutout.invert
				)
			: frame.pixels;
		picture.previewBase = frame.previewBase;
	};

	/**
	 * A picture's image finished loading (see PicturePipeline). A fresh
	 * source starts without the crop and cut-out of the one before it; a
	 * copy or a restored picture keeps what it came with.
	 */
	const onPictureSource = (picture: Picture, img: HTMLImageElement) => {
		const keep = picture.keepStateOnLoad;
		picture.keepStateOnLoad = false;
		if (!keep) {
			if (pictures.length === 1) {
				resetViewState();
			} else {
				// one of several: its own crop and cut-out start over, while the
				// page and the stage stay as they are (a picture that just
				// joined is about to be placed)
				resetPictureView(picture);
				if (picture === pic) {
					cropInside = false;
					livePlacement = null;
					cropActive = false;
					cropPending = false;
				}
			}
		}
		const hadWidth = picture.srcWidth;
		const hadHeight = picture.srcHeight;
		picture.sourceEl = img;
		picture.srcWidth = img.width;
		picture.srcHeight = img.height;
		const page = resolvedFormat;
		if (page && !keep) {
			if (picture.needsPlacement || !hadWidth) {
				Object.assign(picture.placement, startPlacement(picture, page));
			} else {
				// a new image in a placed picture: same spot and angle, fitted
				// into the box the old one took
				const boxH = (picture.placement.widthMm * hadHeight) / hadWidth;
				picture.placement.widthMm = Math.min(
					picture.placement.widthMm,
					(boxH * img.width) / img.height
				);
			}
		}
		picture.needsPlacement = false;
		extractSourcePixels(picture);
	};

	//***************************************************************
	// 											BACKGROUND REMOVAL
	//***************************************************************

	// A model finds the subject once per source and leaves a matte on the
	// picture. From then on the cut is cheap: the matte is read through the
	// same view as the source, and every pixel under the edge threshold goes
	// transparent before the cell grid is built, which makes the background
	// paper the picture does not cover. Moving the crop or the edge never
	// runs the model again.
	const cutoutJob = new CutoutJob();
	// once a picture is up, find out whether the model is already on this
	// device, so the switch can name the download when it is not
	$effect(() => {
		if (previewBase && !videoSrc) untrack(() => void cutoutJob.probe());
	});
	// what the first use downloads, for the label next to the switch
	const CUTOUT_DOWNLOAD_LABEL = cutoutSizeLabel();
	// stills only: a video would need the model on every frame
	const cutoutAvailable = $derived(!videoSrc && previewBase !== null);

	const setCutout = async (on: boolean) => {
		const picture = pic;
		if (!on) {
			cutoutJob.cancelFor(picture);
			if (!picture.cutout.on) return;
			// no cut, no background of its own
			dropLink(picture);
			picture.cutout.on = false;
			extractSourcePixels(picture);
			return;
		}
		if (!picture.matte && !(await cutoutJob.run(picture))) return;
		picture.cutout.on = true;
		extractSourcePixels(picture);
		// show what was cut for a moment, like an adjust slider would
		noteAdjust();
	};

	// the edge slider: re-cut the frame already read, once per animation frame
	let edgeRaf = 0;
	const noteCutoutEdge = () => {
		noteAdjust();
		if (edgeRaf) return;
		edgeRaf = requestAnimationFrame(() => {
			edgeRaf = 0;
			recut(pic);
			// a background part is cut along the same edge, from the other side
			const partner = partnerOf(pic);
			if (!partner) return;
			partner.cutout.edge = pic.cutout.edge;
			recut(partner);
		});
	};

	/** cut the frame already read again, after the edge moved */
	const recut = (picture: Picture) => {
		if (!picture.cutout.on || !picture.framePixels || !picture.frameMatte) return;
		picture.pixels = cutPixels(
			picture.framePixels,
			picture.frameMatte,
			matteThreshold(picture.cutout.edge),
			picture.cutout.invert
		);
	};

	// A cut-out leaves a subject and a background. "Its own style" keeps the
	// background as a second picture right under the subject: same source,
	// crop, edge and place on the page, cut from the other side, with a look
	// of its own. The two stay together until the background goes again.
	const addBackgroundPart = (subject: Picture) => {
		if (subject.linkId || !subject.matte || !subject.srcWidth || videoSrc) return;
		ensurePage();
		if (!currentPage()) return;
		const part = newPicture(subject);
		part.inputName = subject.inputName;
		Object.assign(part.view, subject.view);
		Object.assign(part.placement, subject.placement);
		part.cutout.on = true;
		part.cutout.edge = subject.cutout.edge;
		part.cutout.invert = true;
		part.setMatte(subject.matte, subject.matteSize);
		part.knockOut = subject.knockOut;
		// its image loads like any other, but what it came with stays
		part.keepStateOnLoad = true;
		part.linkId = subject.id;
		subject.linkId = part.id;
		part.inputImage = subject.inputImage;
		pictures.splice(pictures.indexOf(subject), 0, part);
		// its look is what there is to set next
		selectPicture(part.id);
	};

	/** undo the pair a picture is in: a subject loses its background part, a part becomes a picture of its own */
	const dropLink = (picture: Picture) => {
		const partner = partnerOf(picture);
		picture.linkId = null;
		if (!partner) return;
		partner.linkId = null;
		if (picture.cutout.invert) return;
		const index = pictures.indexOf(partner);
		if (index >= 0) pictures.splice(index, 1);
		if (selectedId === partner.id) selectedId = picture.id;
	};

	// the selected subject's background part, and the other way round
	const backgroundPart = $derived(pic.cutout.invert ? null : partnerOf(pic));
	const subjectOfPart = $derived(pic.cutout.invert ? partnerOf(pic) : null);
	const CUTOUT_BACKGROUND_TIP =
		'what happens to the part that was cut away. Blank paper draws nothing there. Its own style keeps the background as a second picture under the subject, with settings of its own: other pens, other lines, or the same ones at another angle.';

	const setBackgroundStyle = (own: boolean) => {
		if (own) addBackgroundPart(pic);
		else dropLink(pic);
	};

	// The halves of a pair share crop and place. Whichever is selected is the
	// one the gestures change; the other follows once a gesture has landed.
	$effect(() => {
		const partner = partnerOf(pic);
		if (!partner || cropActive) return;
		const placement = { ...pic.placement };
		const next = { ...pic.view };
		untrack(() => {
			if (!placementsEqual(partner.placement, placement)) {
				Object.assign(partner.placement, placement);
			}
			const moved = (Object.keys(next) as (keyof typeof next)[]).some(
				(key) => partner.view[key] !== next[key]
			);
			if (!moved) return;
			Object.assign(partner.view, next);
			extractSourcePixels(partner);
		});
	});

	const cutoutProgress = $derived.by(() => {
		if (cutoutJob.phase === 'download') {
			const mb = (bytes: number) => (bytes / 1e6).toFixed(0);
			return cutoutJob.total
				? `${mb(cutoutJob.loaded)} / ${mb(cutoutJob.total)} MB`
				: `${mb(cutoutJob.loaded)} MB`;
		}
		if (cutoutJob.phase === 'load') return 'starting the model…';
		if (cutoutJob.phase === 'run') return 'finding the subject…';
		return '';
	});
	const cutoutFraction = $derived(
		cutoutJob.phase === 'download'
			? cutoutJob.total
				? cutoutJob.loaded / cutoutJob.total
				: 0
			: cutoutJob.busy
				? 1
				: 0
	);
	const CUTOUT_TIP = $derived(
		`draw only the subject: a model that runs in your browser finds it and the background stays bare paper. Your image never leaves this device.${
			cutoutJob.cached === false
				? ` The model (${CUTOUT_DOWNLOAD_LABEL}) is fetched on first use and kept on this device.`
				: ''
		}`
	);
	const CUTOUT_EDGE_TIP =
		'where the cut runs through the soft edge of the subject: lower keeps more of the fringe (hair, fur, shadows), higher cuts closer in';

	/** live view of the reframed source on the stage while a gesture runs */
	const drawCropPreview = (withGrid: boolean) => {
		const canvas = cropCanvas;
		const src = pic.sourceEl;
		if (!canvas || !src || !imgWidth || !canvas.width) return;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;
		const w = canvas.width;
		const h = canvas.height;
		const out = w / imgWidth; // canvas px per sheet px
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		if (resolvedFormat) {
			drawPagePreview(ctx, src, w, h, out, withGrid);
			return;
		}
		ctx.fillStyle = '#FFFEF7'; // the render's warm paper white
		ctx.fillRect(0, 0, w, h);
		const m = viewMatrix(view, imgWidth, imgHeight, out);
		ctx.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
		ctx.drawImage(src, 0, 0, srcWidth, srcHeight);
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		if (!withGrid) return;
		const line = Math.max(1, w / 600);
		// accent border along the input's own edge, so where it starts and
		// ends stays visible even when its background is as white as the
		// paper — a white halo keeps it readable over dark content too
		ctx.beginPath();
		ctx.moveTo(m.e, m.f);
		ctx.lineTo(m.a * srcWidth + m.e, m.b * srcWidth + m.f);
		ctx.lineTo(m.a * srcWidth + m.c * srcHeight + m.e, m.b * srcWidth + m.d * srcHeight + m.f);
		ctx.lineTo(m.c * srcHeight + m.e, m.d * srcHeight + m.f);
		ctx.closePath();
		ctx.lineWidth = line * 3;
		ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
		ctx.stroke();
		ctx.lineWidth = line * 1.4;
		ctx.strokeStyle = '#60739f'; // house muted blue
		ctx.stroke();
		// the masked margin of an active page format: dim what ink will never
		// reach and outline the drawable area
		const inset = marginPx * out;
		if (inset > 0) {
			ctx.fillStyle = 'rgba(255, 254, 247, 0.72)';
			ctx.fillRect(0, 0, w, inset);
			ctx.fillRect(0, h - inset, w, inset);
			ctx.fillRect(0, inset, inset, h - 2 * inset);
			ctx.fillRect(w - inset, inset, inset, h - 2 * inset);
			ctx.lineWidth = line;
			ctx.strokeStyle = 'rgba(26, 32, 44, 0.45)';
			ctx.strokeRect(inset, inset, w - 2 * inset, h - 2 * inset);
		}
		// rule-of-thirds composition grid over the drawable area
		ctx.lineWidth = line;
		ctx.strokeStyle = 'rgba(26, 32, 44, 0.3)';
		ctx.beginPath();
		for (const t of [1 / 3, 2 / 3]) {
			ctx.moveTo(inset + (w - 2 * inset) * t, inset);
			ctx.lineTo(inset + (w - 2 * inset) * t, h - inset);
			ctx.moveTo(inset, inset + (h - 2 * inset) * t);
			ctx.lineTo(w - inset, inset + (h - 2 * inset) * t);
		}
		ctx.stroke();
		ctx.strokeRect(line / 2, line / 2, w - line, h - line);
	};

	// the other pictures of the page as they stand, drawn once per gesture
	let backdropCanvas: HTMLCanvasElement | null = null;
	const buildBackdrop = () => {
		const canvas = (backdropCanvas ??= document.createElement('canvas'));
		if (canvas.width !== imgWidth) canvas.width = imgWidth;
		if (canvas.height !== imgHeight) canvas.height = imgHeight;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;
		ctx.globalCompositeOperation = 'source-over';
		ctx.globalAlpha = 1;
		ctx.fillStyle = PAPER_COLOR;
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		setInkStyle(ctx);
		const held = heldPictures();
		const top = Math.max(...held.map((picture) => pictures.indexOf(picture)));
		for (const [index, picture] of pictures.entries()) {
			if (held.includes(picture)) continue;
			// what the held pictures hid comes back while they are on the move
			const hidden = index < top && picture.frameComplete && held.some((one) => one.knockOut);
			const lines = hidden
				? picture.placed.map((layer) =>
						finishLayer(
							layer,
							coversFor(picture, held),
							wobbleOptions(picture.params, sheetPxPerMm)
						)
					)
				: picture.lines;
			for (const layer of lines) strokeLayer(ctx, layer);
		}
	};

	/** what a gesture moves: the selected picture, with the other half of its pair, bottom first */
	const heldPictures = (): Picture[] => {
		const partner = partnerOf(pic);
		if (!partner) return [pic];
		return pictures.indexOf(partner) < pictures.indexOf(pic) ? [partner, pic] : [pic, partner];
	};

	// paper in the shape of a picture, to lay under its lines while it moves
	const shapePaperCache = new WeakMap<FrameShape, HTMLCanvasElement>();
	const shapePaper = (shape: FrameShape): HTMLCanvasElement => {
		const cached = shapePaperCache.get(shape);
		if (cached) return cached;
		const scale = Math.min(1, 1024 / Math.max(shape.w, shape.h));
		const canvas = document.createElement('canvas');
		canvas.width = Math.max(1, Math.round(shape.w * scale));
		canvas.height = Math.max(1, Math.round(shape.h * scale));
		const ctx = canvas.getContext('2d');
		if (ctx) {
			const image = ctx.createImageData(canvas.width, canvas.height);
			for (let y = 0, p = 0; y < canvas.height; y++) {
				const row = Math.min(shape.h - 1, Math.floor((y + 0.5) / scale)) * shape.w;
				for (let x = 0; x < canvas.width; x++, p += 4) {
					const a = shape.alpha[row + Math.min(shape.w - 1, Math.floor((x + 0.5) / scale))];
					image.data[p] = 255;
					image.data[p + 1] = 254;
					image.data[p + 2] = 247;
					image.data[p + 3] = a >= 128 ? 255 : 0;
				}
			}
			ctx.putImageData(image, 0, 0);
		}
		shapePaperCache.set(shape, canvas);
		return canvas;
	};

	/**
	 * The page while its selected picture is moved or cropped: the other
	 * pictures as they stand, and this one following the gesture. Moved, it
	 * shows its own lines, which were hatched in its frame and only need the
	 * new placement. Cropped, it shows the source inside its frame.
	 */
	const drawPagePreview = (
		ctx: CanvasRenderingContext2D,
		src: NonNullable<Picture['sourceEl']>,
		w: number,
		h: number,
		out: number,
		withGrid: boolean
	) => {
		if (backdropCanvas && backdropCanvas.width === imgWidth) {
			ctx.drawImage(backdropCanvas, 0, 0, w, h);
		} else {
			ctx.fillStyle = PAPER_COLOR;
			ctx.fillRect(0, 0, w, h);
		}
		const inset = marginPx * out;
		const m = placementMatrix(placementNow, srcWidth, srcHeight, sheetPxPerMm * out);
		const linesFit = pic.frameComplete && pic.frameLinesW === srcWidth;
		ctx.save();
		// what the page cuts off stays off
		ctx.beginPath();
		ctx.rect(inset, inset, w - 2 * inset, h - 2 * inset);
		ctx.clip();
		ctx.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
		if (cropInside || !linesFit) {
			ctx.beginPath();
			ctx.rect(0, 0, srcWidth, srcHeight);
			ctx.clip();
			const v = viewMatrix(view, srcWidth, srcHeight);
			ctx.transform(v.a, v.b, v.c, v.d, v.e, v.f);
			ctx.drawImage(src, 0, 0, srcWidth, srcHeight);
		} else {
			for (const [index, picture] of heldPictures().entries()) {
				// the first one down lays paper over what it hides
				if (index === 0 && picture.knockOut && pictures.indexOf(picture) > 0) {
					ctx.globalAlpha = 1;
					ctx.globalCompositeOperation = 'source-over';
					if (picture.shape) ctx.drawImage(shapePaper(picture.shape), 0, 0, srcWidth, srcHeight);
					else {
						ctx.fillStyle = PAPER_COLOR;
						ctx.fillRect(0, 0, srcWidth, srcHeight);
					}
				}
				if (!picture.frameComplete || picture.frameLinesW !== srcWidth) continue;
				setInkStyle(ctx);
				for (const layer of picture.frameLines) strokeLayer(ctx, layer);
			}
		}
		ctx.restore();
		if (!withGrid) return;
		const line = Math.max(1, w / 600);
		if (cropInside) {
			// rule-of-thirds over the picture's own frame
			ctx.save();
			ctx.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
			ctx.lineWidth = line / Math.hypot(m.a, m.b);
			ctx.strokeStyle = 'rgba(26, 32, 44, 0.3)';
			ctx.beginPath();
			for (const t of [1 / 3, 2 / 3]) {
				ctx.moveTo(srcWidth * t, 0);
				ctx.lineTo(srcWidth * t, srcHeight);
				ctx.moveTo(0, srcHeight * t);
				ctx.lineTo(srcWidth, srcHeight * t);
			}
			ctx.stroke();
			ctx.restore();
		}
		// the drawable area inside the page's margin
		if (inset > 0) {
			ctx.lineWidth = line;
			ctx.strokeStyle = 'rgba(26, 32, 44, 0.45)';
			ctx.strokeRect(inset, inset, w - 2 * inset, h - 2 * inset);
		}
	};

	/** client coords -> sheet px, via whichever render surface is laid out */
	const clientToSheet = (clientX: number, clientY: number): Point | null => {
		if (!imgWidth) return null;
		for (const el of [cropCanvas, hatchCanvas, adjustCanvas]) {
			if (!el) continue;
			const rect = el.getBoundingClientRect();
			if (!rect.width || !rect.height) continue;
			return {
				x: ((clientX - rect.left) / rect.width) * imgWidth,
				y: ((clientY - rect.top) / rect.height) * imgHeight
			};
		}
		return null;
	};

	/** client coords -> mm on the page; null without a page */
	const pageMm = (clientX: number, clientY: number): Point | null => {
		const q = sheetPxPerMm ? clientToSheet(clientX, clientY) : null;
		return q ? { x: q.x / sheetPxPerMm, y: q.y / sheetPxPerMm } : null;
	};

	/** client coords -> the selected picture's frame px (on a page: through its placement) */
	const clientToFrame = (clientX: number, clientY: number): Point | null => {
		const q = clientToSheet(clientX, clientY);
		if (!q || !sheetPxPerMm) return q;
		const m = placementMatrix(pic.placement, srcWidth, srcHeight, sheetPxPerMm);
		return applyAffine(invertAffine(m), q.x, q.y);
	};

	/** the topmost picture under a point of the page */
	const pictureAt = (at: Point): Picture | null => {
		for (let i = pictures.length - 1; i >= 0; i--) {
			const picture = pictures[i];
			if (!picture.srcWidth) continue;
			const placement = picture === pic ? placementNow : picture.placement;
			if (!pointInPlacement(placement, picture.srcWidth, picture.srcHeight, at.x, at.y)) continue;
			if (!picture.shape) return picture;
			// a picture with a shape is only there where it is
			const toFrame = invertAffine(
				placementMatrix(placement, picture.srcWidth, picture.srcHeight, 1)
			);
			const q = applyAffine(toFrame, at.x, at.y);
			if (shapeTest(picture.shape)(q.x, q.y)) return picture;
		}
		return null;
	};

	// The handles of the selected picture while it is being placed: one on
	// each corner to size it, one on a short arm above its top edge to turn
	// it. They are drawn by the overlay in the markup and found here.
	const HANDLE_PX = 5; // radius on screen
	const HANDLE_REACH_PX = 13; // how close a press has to land
	const ROTATE_ARM_PX = 26;
	type HandleGrab = { kind: 'corner'; corner: number } | { kind: 'rotate' } | { kind: 'body' };
	// what the press in flight took hold of; null on bare paper
	let handleGrab: HandleGrab | null = null;

	/** mm of page per css px on screen right now */
	const mmPerScreenPx = (): number => {
		const page = resolvedFormat;
		if (!page) return 0;
		for (const el of [cropCanvas, hatchCanvas, adjustCanvas]) {
			const width = el?.getBoundingClientRect().width;
			if (width) return page.wMm / width;
		}
		return 0;
	};

	const handlePoints = (placement: Placement, mmPerPx: number) => {
		const corners = placementCornersMm(placement, srcWidth, srcHeight);
		const top = { x: (corners[0].x + corners[1].x) / 2, y: (corners[0].y + corners[1].y) / 2 };
		const arm = ROTATE_ARM_PX * mmPerPx;
		// straight out of the top edge, away from the center
		const rotate = {
			x: top.x + Math.sin(placement.rotation) * arm,
			y: top.y - Math.cos(placement.rotation) * arm
		};
		return { corners, top, rotate };
	};

	const handleAt = (at: Point): HandleGrab | null => {
		const mmPerPx = mmPerScreenPx();
		if (!mmPerPx) return null;
		const reach = HANDLE_REACH_PX * mmPerPx;
		const { corners, rotate } = handlePoints(placementNow, mmPerPx);
		if (Math.hypot(at.x - rotate.x, at.y - rotate.y) <= reach) return { kind: 'rotate' };
		const corner = corners.findIndex((c) => Math.hypot(at.x - c.x, at.y - c.y) <= reach);
		return corner >= 0 ? { kind: 'corner', corner } : null;
	};

	const engageCrop = () => {
		if (cropActive) return;
		if (resolvedFormat) buildBackdrop();
		if (placing) livePlacement = { ...pic.placement };
		cropActive = true;
		// the crop canvas must be laid out before clientToFrame can measure it
		flushSync();
		drawCropPreview(true);
	};

	/** one step of a placement gesture, in page mm */
	const stepPlacement = (delta: { k: number; dphi: number; from: Point; to: Point }) => {
		const page = resolvedFormat;
		const base = livePlacement;
		if (!page || !base) return;
		livePlacement = applyPlacementGesture(base, delta, srcWidth, srcHeight, page.wMm, page.hMm);
	};

	/** a mouse or pen drag in placing mode: a handle, or the picture itself */
	const dragPlacement = (prev: Point, cur: Point) => {
		const from = pageMm(prev.x, prev.y);
		const to = pageMm(cur.x, cur.y);
		const base = livePlacement;
		if (!from || !to || !base || !handleGrab) return;
		if (handleGrab.kind === 'corner') {
			livePlacement = resizeFromCorner(base, srcWidth, srcHeight, handleGrab.corner, to.x, to.y);
		} else if (handleGrab.kind === 'rotate') {
			livePlacement = { ...base, rotation: snapAngle(rotationFromHandle(base, to.x, to.y)) };
		} else {
			stepPlacement({ k: 1, dphi: 0, from, to });
		}
		scheduleCropDraw();
	};

	/** arrow keys: move the selected picture by whole millimeters */
	const nudgePlacement = (dxMm: number, dyMm: number) => {
		const page = resolvedFormat;
		if (!page) return;
		Object.assign(
			pic.placement,
			applyPlacementGesture(
				pic.placement,
				{ k: 1, dphi: 0, from: { x: 0, y: 0 }, to: { x: dxMm, y: dyMm } },
				srcWidth,
				srcHeight,
				page.wMm,
				page.hMm
			)
		);
	};

	const scheduleCropDraw = () => {
		if (cropRaf) return;
		cropRaf = requestAnimationFrame(() => {
			cropRaf = 0;
			drawCropPreview(true);
		});
	};

	// gesture over -> into the pipeline: a moved picture takes its new
	// placement, a crop re-reads its pixels. The gridless preview stays
	// parked (cropPending) until the fresh render lands
	const commitView = () => {
		clearTimeout(cropIdleTimer);
		if (livePlacement) {
			commitPlacement();
			return;
		}
		cropPending = true;
		cropActive = false;
		extractSourcePixels();
		drawCropPreview(false);
	};

	const commitPlacement = () => {
		const next = livePlacement;
		livePlacement = null;
		handleGrab = null;
		cropActive = false;
		// nothing moved: the render on the sheet still stands
		if (!next || placementsEqual(next, pic.placement)) return;
		cropPending = true;
		Object.assign(pic.placement, next);
		drawCropPreview(false);
	};

	const resetView = () => {
		if (placing) {
			if (!fittedPlacement || placementIsDefault) return;
			livePlacement = null;
			gestureEngaged = false;
			Object.assign(pic.placement, fittedPlacement);
			return;
		}
		if (viewIsDefault) return;
		Object.assign(view, defaultView);
		gestureEngaged = false;
		commitView();
	};

	// a picture just picked on the stage shows its outline for a moment
	let selectionFlash = $state(false);
	let flashTimer: ReturnType<typeof setTimeout> | undefined;

	const selectPicture = (id: string) => {
		if (id === selectedId || !pictures.some((picture) => picture.id === id)) return;
		// a gesture still waiting out its pause belongs to the picture it moved
		clearTimeout(cropIdleTimer);
		if (cropActive) commitView();
		cropInside = false;
		adjustActive = false;
		previewHeld = false;
		selectedId = id;
		// the preset select says what the selected picture was set to: unknown here
		selectedPreset = '';
		selectionFlash = true;
		clearTimeout(flashTimer);
		flashTimer = setTimeout(() => (selectionFlash = false), 1400);
	};

	/**
	 * Where the fitted sheet sits in the stage, css px. All render surfaces
	 * share one layout box, so whichever is up will do. It is read back
	 * through the transform on screen right now, which keeps it exact (no
	 * rounded offsets) while an eased jump is still in flight.
	 */
	const stageGeometry = (): StageGeometry | null => {
		const stage = stageEl;
		if (!stage) return null;
		for (const el of [hatchCanvas, cropCanvas, adjustCanvas]) {
			if (!el) continue;
			const rect = el.getBoundingClientRect();
			if (!rect.width || !rect.height) continue;
			const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
			const z = m.a || 1;
			const box = stage.getBoundingClientRect();
			return {
				vw: stage.clientWidth,
				vh: stage.clientHeight,
				ox: rect.left - m.e - box.left - stage.clientLeft,
				oy: rect.top - m.f - box.top - stage.clientTop,
				w: rect.width / z,
				h: rect.height / z,
				pad: STAGE_PAD_PX
			};
		}
		return null;
	};

	/** client coords -> the stage box the inspect view is measured in */
	const clientToStage = (clientX: number, clientY: number): Point | null => {
		const stage = stageEl;
		if (!stage) return null;
		const box = stage.getBoundingClientRect();
		return {
			x: clientX - box.left - stage.clientLeft,
			y: clientY - box.top - stage.clientTop
		};
	};

	// the geometry the zoomed view was last set under: a resize refits from it
	let inspectGeo: StageGeometry | null = null;
	let viewAnimTimer: ReturnType<typeof setTimeout> | undefined;

	const setInspect = (next: InspectView, geo: StageGeometry | null, animate = false) => {
		if (geo) inspectGeo = geo;
		if (inspectViewsEqual(next, inspect)) return;
		clearTimeout(viewAnimTimer);
		viewAnimating = animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		if (viewAnimating) {
			viewAnimTimer = setTimeout(() => (viewAnimating = false), INSPECT_ANIM_MS + 40);
		}
		Object.assign(inspect, next);
	};

	const fitInspect = () => setInspect(fitInspectView(), null, true);

	const inspectBadge = $derived(
		`${inspect.z >= 10 ? inspect.z.toFixed(0) : inspect.z.toFixed(1)}×`
	);

	let modeTipTimer: ReturnType<typeof setTimeout> | undefined;
	const showModeTip = (mode: StageMode, ms = 0) => {
		clearTimeout(modeTipTimer);
		modeTip = mode;
		if (ms) modeTipTimer = setTimeout(() => (modeTip = null), ms);
	};
	const hideModeTip = () => {
		clearTimeout(modeTipTimer);
		modeTip = null;
	};

	const setStageMode = (mode: StageMode) => {
		if (!pic.sourceEl) return;
		// the icon buttons carry no text, so say what was just switched on
		showModeTip(mode, MODE_TIP_MS);
		if (mode === stageMode) return;
		activePointers.clear();
		gestureEngaged = false;
		if (mode === 'reposition') {
			// reframing works on the whole sheet
			fitInspect();
		} else {
			// a reframe still waiting out its wheel pause lands now
			clearTimeout(cropIdleTimer);
			if (cropActive) commitView();
			cropInside = false;
		}
		stageMode = mode;
	};

	/** on a page: hand reposition's gestures to the crop inside the picture, or back */
	const setCropInside = (on: boolean) => {
		if (!resolvedFormat || stageMode !== 'reposition' || on === cropInside) return;
		clearTimeout(cropIdleTimer);
		if (cropActive) commitView();
		activePointers.clear();
		gestureEngaged = false;
		cropInside = on;
	};

	const toggleStageMode = () => setStageMode(stageMode === 'inspect' ? 'reposition' : 'inspect');

	/** keys typed here are text (or pick an option), not shortcuts */
	const typingTarget = (target: EventTarget | null): boolean => {
		if (!(target instanceof HTMLElement)) return false;
		if (target.isContentEditable) return true;
		if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
		return (
			target instanceof HTMLInputElement &&
			!['range', 'checkbox', 'radio', 'button', 'color'].includes(target.type)
		);
	};

	const onWindowKeyDown = (event: KeyboardEvent) => {
		if (orderDialog !== 'closed') {
			if (event.key === 'Escape') closeOrderDialog();
			return;
		}
		if (!pic.sourceEl) return;
		if (event.key === 'Escape') {
			// one step back at a time: out of the crop, then out of reposition
			if (cropInside) setCropInside(false);
			else if (stageMode === 'reposition') setStageMode('inspect');
			return;
		}
		if (
			placing &&
			event.key.startsWith('Arrow') &&
			!event.ctrlKey &&
			!event.metaKey &&
			!event.altKey &&
			// arrows on a focused slider, select or text field belong to it
			!(event.target instanceof HTMLInputElement) &&
			!typingTarget(event.target)
		) {
			const step = event.shiftKey ? 10 : 1;
			const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
			const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
			event.preventDefault();
			nudgePlacement(dx, dy);
			return;
		}
		if (event.key !== 'r' && event.key !== 'R') return;
		if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
		if (typingTarget(event.target)) return;
		event.preventDefault();
		toggleStageMode();
	};

	/** overlays on the stage (timeline, chips…) keep their own interactions */
	const gestureTarget = (event: Event): boolean => {
		const target = event.target as HTMLElement | null;
		return !target?.closest('button, input, select, a, .timeline, .input-error-card');
	};

	const onStagePointerDown = (event: PointerEvent) => {
		if (!pic.sourceEl || !imgWidth || !gestureTarget(event)) return;
		if (event.pointerType === 'mouse' && event.button !== 0) return;
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
		clearTimeout(cropIdleTimer);
		press =
			activePointers.size === 1
				? { id: event.pointerId, x: event.clientX, y: event.clientY, picked: false }
				: null;
		if (placing && activePointers.size === 1 && event.pointerType !== 'touch') {
			grabForPlacing(event);
		}
		// two fingers engage immediately; mouse/pen wait for a real move so a
		// plain click stays a click. One finger alone belongs to page scroll.
		if (activePointers.size === 2) {
			gestureEngaged = true;
			if (stageMode === 'reposition') {
				touchRawRotation = placing ? placementNow.rotation : view.rotation;
				engageCrop();
			}
		}
	};

	// the press in flight, while it can still turn out to be a plain click
	let press: { id: number; x: number; y: number; picked: boolean } | null = null;

	/**
	 * A press in placing mode takes hold of a handle of the selected picture,
	 * of that picture itself, or of the topmost other picture under it,
	 * which it selects. On bare paper it holds nothing and a drag does nothing.
	 */
	const grabForPlacing = (event: PointerEvent) => {
		handleGrab = null;
		const at = pageMm(event.clientX, event.clientY);
		if (!at) return;
		handleGrab = handleAt(at);
		if (handleGrab) return;
		const onSelected = pointInPlacement(placementNow, srcWidth, srcHeight, at.x, at.y);
		const hit = onSelected ? pic : pictureAt(at);
		if (!hit) return;
		if (hit !== pic) {
			selectPicture(hit.id);
			if (press) press.picked = true;
		}
		handleGrab = { kind: 'body' };
	};

	/** a plain click on a page with several pictures picks the topmost one under it */
	const stageClick = (event: PointerEvent, picked: boolean) => {
		// a wheel gesture still waiting out its pause lands now
		if (cropActive && stageMode === 'reposition') commitView();
		if (!resolvedFormat || pictures.length < 2 || picked || cropInside) return;
		const at = pageMm(event.clientX, event.clientY);
		const top = at ? pictureAt(at) : null;
		if (top && top !== pic) selectPicture(top.id);
	};

	const onStagePointerMove = (event: PointerEvent) => {
		const prev = activePointers.get(event.pointerId);
		if (!prev) return;
		const cur = { x: event.clientX, y: event.clientY };

		if (activePointers.size >= 2) {
			const other = [...activePointers.entries()].find(([id]) => id !== event.pointerId);
			if (!other) return;
			activePointers.set(event.pointerId, cur);
			if (stageMode === 'inspect') {
				// two fingers: the sheet follows their midpoint and zooms with
				// their spread; a twist means nothing here
				const geo = stageGeometry();
				const b = other[1];
				const from = clientToStage((prev.x + b.x) / 2, (prev.y + b.y) / 2);
				const to = clientToStage((cur.x + b.x) / 2, (cur.y + b.y) / 2);
				const spread = Math.hypot(prev.x - b.x, prev.y - b.y);
				if (!geo || !from || !to || !spread) return;
				const k = Math.hypot(cur.x - b.x, cur.y - b.y) / spread;
				setInspect(pinchInspect(inspect, from, to, k, geo), geo);
				return;
			}
			if (placing) {
				// two fingers move, size and turn the picture on its page
				const a0 = pageMm(prev.x, prev.y);
				const b0 = pageMm(other[1].x, other[1].y);
				const a1 = pageMm(cur.x, cur.y);
				if (!a0 || !b0 || !a1 || !livePlacement) return;
				const delta = gestureBetween(a0, b0, a1, b0);
				stepPlacement(delta);
				touchRawRotation += delta.dphi;
				livePlacement = { ...livePlacement, rotation: snapAngle(touchRawRotation) };
				scheduleCropDraw();
				return;
			}
			// two fingers: pan + pinch zoom + twist in one similarity step
			const a0 = clientToFrame(prev.x, prev.y);
			const b0 = clientToFrame(other[1].x, other[1].y);
			const a1 = clientToFrame(cur.x, cur.y);
			if (!a0 || !b0 || !a1) return;
			const delta = gestureBetween(a0, b0, a1, b0);
			const next = applyGesture(view, delta, srcWidth, srcHeight, srcWidth, srcHeight);
			// touch rotation snaps near the quarter turns, but the raw angle
			// keeps accumulating so a deliberate tilt can escape the snap
			touchRawRotation += delta.dphi;
			next.rotation = snapAngle(touchRawRotation);
			Object.assign(view, next);
			scheduleCropDraw();
			return;
		}

		if (event.pointerType === 'touch') {
			// single finger: the page keeps scrolling; just track it so a
			// second finger can turn the pair into a pinch
			activePointers.set(event.pointerId, cur);
			return;
		}
		if (stageMode === 'inspect' && !inspectZoomed) {
			// the whole sheet is in view: nowhere to drag it
			activePointers.set(event.pointerId, cur);
			return;
		}
		if (!gestureEngaged && Math.hypot(cur.x - prev.x, cur.y - prev.y) < 2) return;
		if (placing && !handleGrab) {
			// the press landed on bare paper: nothing to drag
			activePointers.set(event.pointerId, cur);
			return;
		}
		if (!gestureEngaged) {
			gestureEngaged = true;
			press = null;
			if (stageMode === 'reposition') engageCrop();
		}
		activePointers.set(event.pointerId, cur);
		if (stageMode === 'inspect') {
			const geo = stageGeometry();
			if (geo) setInspect(panInspect(inspect, cur.x - prev.x, cur.y - prev.y, geo), geo);
			return;
		}
		if (placing) {
			dragPlacement(prev, cur);
			return;
		}
		const from = clientToFrame(prev.x, prev.y);
		const to = clientToFrame(cur.x, cur.y);
		if (!from || !to) return;
		Object.assign(
			view,
			applyGesture(view, { k: 1, dphi: 0, from, to }, srcWidth, srcHeight, srcWidth, srcHeight)
		);
		scheduleCropDraw();
	};

	const onStagePointerUp = (event: PointerEvent) => {
		if (!activePointers.delete(event.pointerId)) return;
		const ended =
			event.pointerType === 'touch' ? activePointers.size < 2 : activePointers.size === 0;
		const clicked =
			press !== null &&
			press.id === event.pointerId &&
			event.type === 'pointerup' &&
			Math.hypot(event.clientX - press.x, event.clientY - press.y) < 6;
		const picked = press?.picked ?? false;
		if (press?.id === event.pointerId) press = null;
		if (!gestureEngaged) {
			if (clicked) stageClick(event, picked);
			return;
		}
		if (!ended) return;
		gestureEngaged = false;
		if (stageMode === 'reposition') commitView();
		// the redraw skipped the moving view: it is due once this one rests
		else scheduleSharp();
	};

	const onStageDblClick = (event: MouseEvent) => {
		if (!pic.sourceEl || !gestureTarget(event)) return;
		if (stageMode === 'reposition') {
			if (placing) {
				// into the picture: the same gestures now crop it
				const at = pageMm(event.clientX, event.clientY);
				if (at && pointInPlacement(pic.placement, srcWidth, srcHeight, at.x, at.y)) {
					event.preventDefault();
					setCropInside(true);
				}
				return;
			}
			if (viewIsDefault) return;
			event.preventDefault();
			resetView();
			return;
		}
		const geo = stageGeometry();
		const q = clientToStage(event.clientX, event.clientY);
		if (!geo || !q) return;
		event.preventDefault();
		if (inspectZoomed) fitInspect();
		// from the whole sheet, zoom in on the spot that was hit
		else if (isOnSheet(inspect, q, geo)) {
			setInspect(zoomInspectAt(inspect, q, INSPECT_DBLCLICK_ZOOM, geo), geo, true);
		}
	};

	const onStageWheel = (event: WheelEvent) => {
		if (!pic.sourceEl || !imgWidth || !gestureTarget(event)) return;
		const pinch = event.ctrlKey || event.metaKey;
		// ⌥ + wheel turns the input, which only reposition does
		const rotate = stageMode === 'reposition' && event.altKey && !pinch;
		// in the stacked mobile layout the wheel belongs to the page scroll —
		// zooming there needs ctrl/cmd (a trackpad pinch reports exactly that)
		if (!pinch && !rotate && window.matchMedia('(max-width: 900px)').matches) return;
		event.preventDefault();
		// normalize line/page delta modes to px-ish units
		const raw = event.deltaY !== 0 ? event.deltaY : event.deltaX;
		const delta = event.deltaMode === 1 ? raw * 40 : event.deltaMode === 2 ? raw * 400 : raw;
		if (stageMode === 'inspect') {
			const geo = stageGeometry();
			const q = clientToStage(event.clientX, event.clientY);
			if (!geo || !q) return;
			const k = Math.exp(-delta * (pinch ? VIEW_PINCH_ZOOM : VIEW_WHEEL_ZOOM));
			setInspect(zoomInspectAt(inspect, q, k, geo), geo);
			return;
		}
		engageCrop();
		if (placing) {
			const center = { x: placementNow.cxMm, y: placementNow.cyMm };
			if (rotate) {
				// ⌥ + wheel turns the picture around its own center
				stepPlacement({ k: 1, dphi: -delta * VIEW_WHEEL_ROTATE, from: center, to: center });
			} else {
				// sized around the pointer while it is on the picture, else around its center
				const at = pageMm(event.clientX, event.clientY);
				const on = at && pointInPlacement(placementNow, srcWidth, srcHeight, at.x, at.y);
				const q = at && on ? at : center;
				const k = Math.exp(-delta * (pinch ? VIEW_PINCH_ZOOM : VIEW_WHEEL_ZOOM));
				stepPlacement({ k, dphi: 0, from: q, to: q });
			}
		} else if (rotate) {
			// ⌥ + wheel turns the image around the frame center
			const c = { x: srcWidth / 2, y: srcHeight / 2 };
			const dphi = -delta * VIEW_WHEEL_ROTATE;
			Object.assign(
				view,
				applyGesture(view, { k: 1, dphi, from: c, to: c }, srcWidth, srcHeight, srcWidth, srcHeight)
			);
		} else {
			const q = clientToFrame(event.clientX, event.clientY);
			if (!q) return;
			const k = Math.exp(-delta * (pinch ? VIEW_PINCH_ZOOM : VIEW_WHEEL_ZOOM));
			Object.assign(
				view,
				applyGesture(view, { k, dphi: 0, from: q, to: q }, srcWidth, srcHeight, srcWidth, srcHeight)
			);
		}
		scheduleCropDraw();
		clearTimeout(cropIdleTimer);
		cropIdleTimer = setTimeout(commitView, VIEW_COMMIT_MS);
	};

	// Safari-only trackpad pinch/rotate events; other browsers surface
	// pinches as ctrl+wheel. Guarded to stay out of the way when a two-finger
	// touch gesture (which Safari mirrors as gesture events too) owns the
	// screen. TS has no GestureEvent type — shape it locally.
	interface SafariGestureEvent extends Event {
		scale: number;
		rotation: number;
		clientX: number;
		clientY: number;
	}

	// Native listeners: Svelte marks wheel/touch handlers passive, and these
	// must preventDefault — wheel to keep the page/browser zoom still, touch
	// to keep a two-finger gesture from becoming a browser pinch-zoom while
	// single-finger page scrolling stays untouched.
	$effect(() => {
		const stage = stageEl;
		if (!stage) return;
		const onTouch = (event: TouchEvent) => {
			if (event.touches.length >= 2 && pic.sourceEl && gestureTarget(event)) event.preventDefault();
		};
		let lastScale = 1;
		let lastRotation = 0;
		const onGestureStart = (event: Event) => {
			event.preventDefault();
			lastScale = 1;
			lastRotation = 0;
			if (!pic.sourceEl || activePointers.size > 0 || !gestureTarget(event)) return;
			if (stageMode === 'reposition') engageCrop();
		};
		const onGestureChange = (event: Event) => {
			event.preventDefault();
			if (!pic.sourceEl || !imgWidth || activePointers.size > 0 || !gestureTarget(event)) return;
			const g = event as SafariGestureEvent;
			const k = g.scale / lastScale;
			const dphi = ((g.rotation - lastRotation) * Math.PI) / 180;
			lastScale = g.scale;
			lastRotation = g.rotation;
			if (stageMode === 'inspect') {
				const geo = stageGeometry();
				const at = clientToStage(g.clientX, g.clientY);
				if (geo && at) setInspect(zoomInspectAt(inspect, at, k, geo), geo);
				return;
			}
			if (stageMode === 'reposition') engageCrop();
			if (placing) {
				const q = pageMm(g.clientX, g.clientY) ?? { x: placementNow.cxMm, y: placementNow.cyMm };
				stepPlacement({ k, dphi, from: q, to: q });
			} else {
				const q = clientToFrame(g.clientX, g.clientY) ?? { x: srcWidth / 2, y: srcHeight / 2 };
				Object.assign(
					view,
					applyGesture(view, { k, dphi, from: q, to: q }, srcWidth, srcHeight, srcWidth, srcHeight)
				);
			}
			scheduleCropDraw();
			clearTimeout(cropIdleTimer);
			cropIdleTimer = setTimeout(commitView, VIEW_COMMIT_MS);
		};
		stage.addEventListener('wheel', onStageWheel, { passive: false });
		stage.addEventListener('touchstart', onTouch, { passive: false });
		stage.addEventListener('touchmove', onTouch, { passive: false });
		stage.addEventListener('gesturestart', onGestureStart);
		stage.addEventListener('gesturechange', onGestureChange);
		return () => {
			stage.removeEventListener('wheel', onStageWheel);
			stage.removeEventListener('touchstart', onTouch);
			stage.removeEventListener('touchmove', onTouch);
			stage.removeEventListener('gesturestart', onGestureStart);
			stage.removeEventListener('gesturechange', onGestureChange);
		};
	});

	const viewBadge = $derived.by(() => {
		// zoom reads relative to the default composition, so 1.0× is always
		// "the whole image" — also when a page format rescaled the fit
		const relative = view.scale / (defaultView.scale || 1);
		const zoom = `${relative >= 10 ? relative.toFixed(0) : relative.toFixed(1)}×`;
		const deg = Math.round(viewRotationDeg(view));
		return deg === 0 ? zoom : `${zoom} ∠${deg}°`;
	});

	const placementBadge = $derived.by(() => {
		const width = `${Math.round(placementNow.widthMm)} mm`;
		let deg = Math.round((placementNow.rotation * 180) / Math.PI) % 360;
		if (deg > 180) deg -= 360;
		if (deg <= -180) deg += 360;
		return deg === 0 ? width : `${width} ∠${deg}°`;
	});

	const INSPECT_TIP =
		'zoom into the artwork: scroll to zoom · drag to move around · double-click to zoom in or back out. On touch, pinch with two fingers. Nothing re-renders.';
	const CROP_TIP =
		'reframe the input: drag to move · scroll to zoom · ⌥ scroll to rotate · double-click for the full image. On touch, drag/pinch/twist with two fingers.';
	const PLACE_TIP =
		'place the picture on the page: drag to move · scroll or pull a corner to size · ⌥ scroll or pull the top handle to turn · arrow keys nudge · double-click to crop inside it. On touch, drag/pinch/twist with two fingers.';
	// no hint while zoomed in: it would pop up right over the spot being looked at
	const stageTip = $derived(
		stageMode === 'reposition'
			? placing
				? PLACE_TIP
				: CROP_TIP
			: inspectZoomed
				? null
				: INSPECT_TIP
	);
	const MODE_TIPS: Record<StageMode, string> = {
		inspect: 'inspect: zoom into the artwork',
		reposition: 'reposition: move, zoom and rotate the input'
	};
	const modeLabel = (mode: StageMode): string =>
		mode === 'reposition' && resolvedFormat
			? 'reposition: move, size and turn the picture on its page'
			: MODE_TIPS[mode];
	const CROP_INSIDE_TIP =
		'crop inside the picture: the gestures now move, zoom and rotate the image within its frame (Esc or this button to go back to placing it)';

	//***************************************************************
	// 													ZOOMED LINES
	//***************************************************************

	// Zooming scales the hatch canvas with a CSS transform, which follows a
	// gesture for free but blurs. Once the view rests, the lines in view are
	// redrawn from the lines the last hatch pass left on the picture, at
	// screen resolution, on a canvas that covers the stage. Until the next
	// redraw that canvas rides along with the gesture under a matching
	// transform. Segmentation and hatching never re-run for this, and the
	// hatch canvas itself is never touched: the PNG export reads it as before.

	// what the sharp canvas shows right now
	let sharpDrawn: { view: InspectView; geo: StageGeometry } | null = null;
	let sharpTimer: ReturnType<typeof setTimeout> | undefined;

	const sharpWanted = $derived(
		stageMode === 'inspect' && inspectZoomed && hatchReady && !showAdjustPreview && !showCropPreview
	);

	const hideSharp = () => {
		sharpShown = false;
		sharpDrawn = null;
		sharpRide = '';
	};

	const scheduleSharp = () => {
		clearTimeout(sharpTimer);
		sharpTimer = setTimeout(drawSharp, SHARP_DELAY_MS);
	};

	const drawSharp = () => {
		clearTimeout(sharpTimer);
		// a moving view is not worth a redraw: pointer-up and the end of an
		// eased jump both come back here
		if (gestureEngaged || viewAnimating) return;
		const canvas = sharpCanvas;
		const geo = sharpWanted ? stageGeometry() : null;
		// lines from before a re-render stay up if they already were, but are
		// not brought back over the render in progress
		// every picture's lines have to be made for the sheet as it is now
		const current = pictures.every((picture) => picture.linesW === imgWidth);
		const stale = pictures.some((picture) => picture.stale);
		if (!canvas || !geo || !imgWidth || !current || (stale && !sharpShown)) {
			hideSharp();
			return;
		}
		const dpr = Math.min(
			window.devicePixelRatio || 1,
			SHARP_MAX_DPR,
			Math.sqrt(SHARP_MAX_PX / (geo.vw * geo.vh))
		);
		const view: InspectView = { z: inspect.z, x: inspect.x, y: inspect.y };
		const map = sharpMapping(view, geo, imgWidth, dpr);
		// the bitmap still has a pixel or more for every screen pixel: a
		// redraw could not add detail
		if (map.scale <= 1) {
			hideSharp();
			return;
		}
		const w = Math.round(geo.vw * dpr);
		const h = Math.round(geo.vh * dpr);
		if (canvas.width !== w) canvas.width = w;
		if (canvas.height !== h) canvas.height = h;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.globalCompositeOperation = 'source-over';
		ctx.globalAlpha = 1;
		ctx.clearRect(0, 0, w, h);
		// from here on the context draws in frame px, like the pipeline
		ctx.setTransform(map.scale, 0, 0, map.scale, map.tx, map.ty);
		ctx.fillStyle = PAPER_COLOR;
		ctx.fillRect(0, 0, imgWidth, imgHeight);
		ctx.save();
		// the bitmap cuts its round caps off at the sheet's edge: same here
		ctx.beginPath();
		ctx.rect(0, 0, imgWidth, imgHeight);
		ctx.clip();
		setInkStyle(ctx);
		for (const picture of pictures) {
			for (const layer of picture.lines) {
				// a stroke reaches half a pen width beyond its own line
				const reach = layer.penWidthPx / 2;
				strokeLayerIn(ctx, layer, map.x0 - reach, map.y0 - reach, map.x1 + reach, map.y1 + reach);
			}
		}
		ctx.restore();
		sharpDrawn = { view, geo };
		sharpRide = '';
		sharpShown = true;
	};

	// what the last run of the effect below saw, to tell a moved view (wait
	// for it to rest) from fresh lines or a preview handing back (draw now)
	let sharpSeenView: InspectView = fitInspectView();
	let sharpSeenBox = { w: 0, h: 0 };

	$effect(() => {
		const wanted = sharpWanted;
		const view: InspectView = { z: inspect.z, x: inspect.x, y: inspect.y };
		const box = { w: stageBox.w, h: stageBox.h };
		void hatchVersion;
		void viewAnimating;
		untrack(() => {
			clearTimeout(sharpTimer);
			const moved = !inspectViewsEqual(view, sharpSeenView);
			const resized = box.w !== sharpSeenBox.w || box.h !== sharpSeenBox.h;
			sharpSeenView = view;
			sharpSeenBox = box;
			// a resized stage stretches the canvas: what it shows is no use
			if (!wanted || resized) hideSharp();
			if (!wanted) return;
			if (moved || resized) {
				if (sharpDrawn) sharpRide = rideAlongTransform(sharpDrawn.view, view, sharpDrawn.geo);
				scheduleSharp();
			} else {
				drawSharp();
			}
		});
	});

	// Where the fitted sheet sits in the stage, for the overlay that outlines
	// the selected picture. Measured off the surface on show, again whenever
	// the stage, the sheet's shape or that surface changes.
	let sheetBox: { ox: number; oy: number; w: number; h: number } | null = $state.raw(null);
	$effect(() => {
		const key = [
			stageBox.w,
			stageBox.h,
			imgWidth,
			imgHeight,
			hatchReady,
			showCropPreview,
			showAdjustPreview,
			stageMode
		].join();
		const geo = key && resolvedFormat ? untrack(stageGeometry) : null;
		sheetBox = geo ? { ox: geo.ox, oy: geo.oy, w: geo.w, h: geo.h } : null;
	});
	// the selected picture's outline and handles, in page mm
	const overlay = $derived.by(() => {
		const page = resolvedFormat;
		const box = sheetBox;
		if (!page || !box || !srcWidth || showAdjustPreview) return null;
		if (stageMode !== 'reposition' && !selectionFlash) return null;
		const mmPerPx = page.wMm / box.w;
		const { corners, top, rotate } = handlePoints(placementNow, mmPerPx);
		const points = (list: Point[]) => list.map((c) => `${c.x},${c.y}`).join(' ');
		return {
			page,
			box,
			outline: points(corners),
			corners,
			top,
			rotate,
			r: HANDLE_PX * mmPerPx,
			// the others, faintly, while pictures are being placed
			others: placing
				? pictures
						.filter((picture) => picture !== pic && picture.id !== pic.linkId && picture.srcWidth)
						.map((picture) => ({
							id: picture.id,
							outline: points(
								placementCornersMm(picture.placement, picture.srcWidth, picture.srcHeight)
							)
						}))
				: []
		};
	});

	// stage resized (window, pane, the mobile address bar): the fit changes
	// under a zoomed view, so move the view to where it was looking
	$effect(() => {
		const stage = stageEl;
		if (!stage) return;
		const observer = new ResizeObserver(() => {
			const geo = stageGeometry();
			if (geo && inspectGeo && isInspectZoomed(inspect)) {
				setInspect(refitInspectView(inspect, inspectGeo, geo), geo);
			}
			stageBox = { w: stage.clientWidth, h: stage.clientHeight };
		});
		observer.observe(stage);
		return () => observer.disconnect();
	});

	//***************************************************************
	// 														PIPELINE
	//***************************************************************

	// 1. image -> source drawable + pixels (through the crop view): every
	// picture's pipeline loads its own image and hands it to onPictureSource

	// how much of its color the removed background keeps in the preview
	const CUT_PREVIEW_KEEP = 0.22;
	// the adjusted picture as a bitmap, to draw at its place on a page
	let adjustScratch: HTMLCanvasElement | null = null;
	// the adjust preview's canvas: the picture's own preview size, or the
	// page in small when there is one
	const adjustSize = $derived.by(() => {
		if (!previewBase) return { w: 0, h: 0 };
		if (!resolvedFormat || !imgWidth) return { w: previewBase.w, h: previewBase.h };
		const w = Math.min(imgWidth, 1400);
		return { w, h: Math.max(1, Math.round((w * imgHeight) / imgWidth)) };
	});

	// 1b. adjust preview: draw the adjusted source while sliders are active
	// or the input thumb is held down
	$effect(() => {
		const adjustments = {
			brightness: params.brightness,
			contrast: params.contrast,
			gamma: params.imageGamma,
			saturation: params.saturation,
			vibrance: params.vibrance
		};
		const base = previewBase;
		const canvas = adjustCanvas;
		// real reads: on a page the preview is drawn where the picture sits
		const sheetW = resolvedFormat ? imgWidth : 0;
		const placement = resolvedFormat ? { ...pic.placement } : null;
		if (!showAdjustPreview || !base || !canvas) return;
		const { r, g, b } = isNeutralAdjustment(adjustments)
			? base
			: adjustColors(base.r, base.g, base.b, adjustments);
		const ctx = canvas.getContext('2d');
		if (!ctx) return;
		const imageData = ctx.createImageData(base.w, base.h);
		const data = imageData.data;
		const alpha = base.alpha;
		// real reads: the cut moves with the switch and the edge slider
		const matte = pic.cutout.on ? base.matte : null;
		const edge = pic.cutout.edge;
		const invert = pic.cutout.invert;
		for (let i = 0, p = 0; i < base.w * base.h; i++, p += 4) {
			// where the frame holds no picture the paper stays as it is:
			// the adjustments have nothing to change there
			if (alpha !== null && alpha[i] < 0.5) {
				data[p] = 255;
				data[p + 1] = 254;
				data[p + 2] = 247;
				data[p + 3] = 255;
				continue;
			}
			// what the cut-out removes stays visible, washed out towards paper
			const keep = matte !== null && matte[i] < edge !== invert ? CUT_PREVIEW_KEEP : 1;
			data[p] = (r[i] * keep + 1 - keep) * 255;
			data[p + 1] = (g[i] * keep + 1 - keep) * 255;
			data[p + 2] = (b[i] * keep + 1 - keep) * 255;
			data[p + 3] = 255;
		}
		if (!placement || !sheetW) {
			ctx.putImageData(imageData, 0, 0);
			return;
		}
		// the page in small, bare, with the adjusted picture at its place
		const scratch = (adjustScratch ??= document.createElement('canvas'));
		if (scratch.width !== base.w) scratch.width = base.w;
		if (scratch.height !== base.h) scratch.height = base.h;
		scratch.getContext('2d')?.putImageData(imageData, 0, 0);
		const out = canvas.width / sheetW;
		const inset = marginPx * out;
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.fillStyle = PAPER_COLOR;
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		ctx.save();
		ctx.beginPath();
		ctx.rect(inset, inset, canvas.width - 2 * inset, canvas.height - 2 * inset);
		ctx.clip();
		const m = placementMatrix(placement, base.w, base.h, sheetPxPerMm * out);
		ctx.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
		ctx.drawImage(scratch, 0, 0);
		ctx.restore();
	});

	// 2-4. cell grid, color adjust, segmentation and hatching run per picture,
	// in the PicturePipeline component at the top of the markup

	// 5. the pictures' lines -> the visible canvas, bottom of the stack
	// first. A hatch pass hands its layers over one at a time; every arrival
	// redraws the sheet from bare paper, so the render fills up layer by
	// layer and ends complete.
	$effect(() => {
		const canvas = hatchCanvas;
		const lines = pictures.flatMap((picture) => picture.lines);
		// real reads: a reshaped frame clears the canvas, so draw again
		const w = imgWidth;
		const h = imgHeight;
		const ctx = canvas?.getContext('2d');
		if (!canvas || !ctx || !w || !h) return;
		ctx.globalCompositeOperation = 'source-over';
		ctx.globalAlpha = 1;
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		ctx.fillStyle = PAPER_COLOR;
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		setInkStyle(ctx);
		for (const layer of lines) strokeLayer(ctx, layer);
	});

	// a finished hatch pass reflects the latest committed view: the parked
	// crop preview (if any) can hand back to the render
	$effect(() => {
		// a real read, also when nothing was pending
		if (hatchVersion >= 0) cropPending = false;
	});

	//***************************************************************
	// 														PLOT TIME
	//***************************************************************

	// The plotter profile is about the user's machine, not the artwork — it
	// lives in its own storage key and is deliberately not part of presets.
	const loadPlotterConfig = (): PlotterConfig => {
		if (typeof localStorage === 'undefined') return defaultPlotterConfig();
		return parseStoredPlotterConfig(localStorage.getItem(PLOTTER_STORAGE_KEY));
	};

	const plotter: PlotterConfig = $state(loadPlotterConfig());

	$effect(() => {
		const json = JSON.stringify(plotter);
		if (typeof localStorage !== 'undefined') localStorage.setItem(PLOTTER_STORAGE_KEY, json);
	});

	const resetPlotter = () => Object.assign(plotter, defaultPlotterConfig());

	interface PlotEstimate {
		seconds: number;
		perLayer: { name: string; seconds: number }[];
	}

	let plotEstimate: PlotEstimate | null = $state(null);

	// re-estimate whenever a hatch pass lands or the plotter profile changes
	$effect(() => {
		void status.hatchMs;
		void status.lines;
		const config: PlotterConfig = JSON.parse(JSON.stringify(plotter));
		if (!allHatched || !imgWidth) {
			plotEstimate = null;
			return;
		}
		const pxPerMm = imgWidth / outputWidthEff;
		const several = pictures.length > 1;
		const perLayer = pictures.flatMap((picture, index) =>
			picture.layers
				.filter((layer) => layer.enabled)
				.map((layer) => {
					const hatched = picture.lines.find((entry) => entry.layerId === layer.id);
					// wobbled lines are estimated on their real polyline geometry:
					// longer path, more corners, honest plot time
					const segmentLists = hatched
						? (hatched.polylines?.map(polylinesToSegments) ?? hatched.segments)
						: [];
					return {
						name: several ? `${index + 1}·${layer.name}` : layer.name,
						seconds: estimateLayerPlotTime(segmentLists, pxPerMm, config).seconds
					};
				})
		);
		plotEstimate = {
			seconds: perLayer.reduce((sum, layer) => sum + layer.seconds, 0),
			perLayer
		};
	});

	const plotTimeTip = $derived.by(() => {
		let tip =
			'estimated plotting time on an AxiDraw-style machine (saxi motion model): pen-down drawing, pen-up travel and pen lifts';
		if (plotEstimate && plotEstimate.perLayer.length > 1) {
			const breakdown = plotEstimate.perLayer
				.map((layer) => `${layer.name} ${formatPlotTime(layer.seconds)}`)
				.join(' · ');
			tip += ` — per ${pictures.length > 1 ? 'picture and pen' : 'pen'}: ${breakdown} (pen changes not included)`;
		}
		return tip + ' — tune the profile under plotter settings';
	});

	//***************************************************************
	// 														LAYERS
	//***************************************************************

	const addLayer = () => {
		layers.push(createLayer());
		markSettingsEdited();
	};

	const removeLayer = (id: string) => {
		pic.layers = layers.filter((layer) => layer.id !== id);
		markSettingsEdited();
	};

	const moveLayer = (id: string, delta: number) => {
		const index = layers.findIndex((layer) => layer.id === id);
		const target = index + delta;
		if (index < 0 || target < 0 || target >= layers.length) return;
		const [layer] = layers.splice(index, 1);
		layers.splice(target, 0, layer);
		markSettingsEdited();
	};

	const OVERRIDE_FIELDS = [
		'penWidthMm',
		'spacingMinMm',
		'spacingMaxMm',
		'thresholdLow',
		'thresholdHigh',
		'inkGamma',
		'inkBoost'
	] as const;

	const overrideCount = (layer: LayerConfig): number =>
		OVERRIDE_FIELDS.filter((field) => layer[field] !== null).length;

	const clearOverrides = (layer: LayerConfig): void => {
		for (const field of OVERRIDE_FIELDS) {
			layer[field] = null;
		}
	};

	//***************************************************************
	// 												PRESETS & SETTINGS
	//***************************************************************

	const BUILTIN_PRESETS = builtinPresets();

	const loadUserPresets = (): SettingsPreset[] => {
		if (typeof localStorage === 'undefined') return [];
		return parseStoredPresets(localStorage.getItem(PRESETS_STORAGE_KEY));
	};

	let userPresets: SettingsPreset[] = $state(loadUserPresets());
	// reflects the random built-in chosen on a fresh session (empty otherwise)
	let selectedPreset = $state(initialPresetName);
	let presetName = $state('');
	let settingsFileInput: HTMLInputElement | undefined = $state();
	let settingsNotice = $state('');
	let noticeTimer: ReturnType<typeof setTimeout> | undefined;

	$effect(() => {
		const json = JSON.stringify(userPresets);
		if (typeof localStorage !== 'undefined') localStorage.setItem(PRESETS_STORAGE_KEY, json);
	});

	const notice = (message: string) => {
		settingsNotice = message;
		clearTimeout(noticeTimer);
		noticeTimer = setTimeout(() => (settingsNotice = ''), 4000);
	};

	/** plain deep copy of the live (proxied) state, ready to store or export */
	const currentSettings = (): Rstr2Settings => plainCopy({ params, layers });

	// Deep-clone on apply so later edits never mutate the stored preset.
	const applySettings = (settings: Rstr2Settings) => {
		const clone = plainCopy(settings);
		// Output sizing is the user's own setup, not part of a look — presets,
		// imports and dice rolls leave the width and the mask margin exactly
		// where the user put them (stored values in old files are ignored).
		clone.params.outputWidthMm = params.outputWidthMm;
		clone.params.fitMarginMm = params.fitMarginMm;
		Object.assign(params, clone.params);
		pic.layers = clone.layers;
	};

	/**
	 * Apply settings as a new look: a preset, a settings file, an example.
	 * They become the baseline every section's reset goes back to.
	 */
	const applyLook = (settings: Rstr2Settings) => {
		applySettings(settings);
		pic.baseline = plainCopy(settings);
	};

	//***************************************************************
	// 										OPENING FROM THE LANDING PAGE
	//***************************************************************

	// The landing page can open the studio on something: a file picked there
	// (handed over in memory, see $lib/studioHandoff) or one of its examples
	// (/studio?example=milkmaid: a lossless source plus the exact settings of
	// the drawing shown there). Either one takes the random sample's place.
	// The example's look isn't saved until you edit something, like any
	// other preset.
	const handedOver = takeHandedOffFile();
	const example = handedOver ? null : exampleById(page.url.searchParams.get('example'));
	if (handedOver) {
		sampleOffered = true;
		openFile([handedOver]);
	} else if (example) {
		sampleOffered = true;
		pictures[0].inputImage = example.src;
		pictures[0].inputName = example.name;
		applyLook(example.settings);
		selectedPreset = '';
	}

	onMount(() => {
		// Drop ?example= from the address, so a reload keeps your edits. The
		// router only takes calls once it has finished starting up, which on a
		// fresh page load is just after this mounts: wait one turn.
		if (!page.url.searchParams.has('example')) return;
		const timer = setTimeout(() => replaceState('/studio', page.state));
		return () => clearTimeout(timer);
	});

	const isUserPreset = $derived(userPresets.some((preset) => preset.name === selectedPreset));

	//***************************************************************
	// 								SECTION DICE, RESET, UNDO AND LOCKS
	//***************************************************************

	// Every settings section has its own controls in its title: a dice that
	// rolls just that section, a reset back to the baseline, and an undo for
	// the two. The rolls live in $lib/rstr2/randomize.ts (gaussian by default;
	// the rng debug tool below can swap in a custom profile and source), the
	// bookkeeping in $lib/rstr2/sectionDice.ts.

	// Locked rows: the dice and reset leave them alone. Stored on their own,
	// apart from the look — a lock is about the user's setup (the pen in the
	// plotter), so presets and imports do not change it.
	const lockedRows = new SvelteSet<string>(
		typeof localStorage === 'undefined'
			? DEFAULT_LOCKS
			: parseLocks(localStorage.getItem(LOCKS_STORAGE_KEY))
	);
	const toggleLock = (row: DiceRow) => {
		if (!lockedRows.delete(row)) lockedRows.add(row);
		localStorage.setItem(LOCKS_STORAGE_KEY, serializeLocks(lockedRows));
	};
	const lockTitle = (row: DiceRow, tip: string) =>
		lockedRows.has(row)
			? `${tip} · locked: the dice and reset leave this alone. Click the name to unlock`
			: `${tip} · click the name to lock: the dice and reset then leave this alone`;

	// what the layers dice rolls; set in the little panel under its title
	const layersDice: LayersDiceConfig = $state(
		parseLayersDiceConfig(
			typeof localStorage === 'undefined' ? null : localStorage.getItem(LAYERS_DICE_STORAGE_KEY)
		)
	);
	let layersDiceOpen = $state(false);
	const setLayersDice = (key: keyof LayersDiceConfig, on: boolean) => {
		layersDice[key] = on;
		localStorage.setItem(LAYERS_DICE_STORAGE_KEY, JSON.stringify(layersDice));
	};
	const LAYER_PART_LABELS: Record<LayerDicePart, { label: string; tip: string }> = {
		inks: { label: 'inks', tip: 'the pens: a new ink colour for every layer' },
		channels: { label: 'channels', tip: 'which image channel each layer reads' },
		angles: { label: 'angles', tip: 'the hatch angle range of every layer' },
		overrides: {
			label: 'line overrides',
			tip: 'per-layer pen width, spacing, threshold, gamma and boost. Rows locked under lines stay as they are'
		},
		count: { label: 'layer count', tip: 'how many layers there are' }
	};
	// a pen set is a whole built-in stack, so only its angles are left to choose
	const layerPartApplies = (part: LayerDicePart) => !layersDice.penSets || part === 'angles';

	// Undo steps per section, see pushUndo: a roll or reset can be stepped
	// back until the section is edited by hand. Each picture keeps its own.
	const paramUndo = $derived(pic.paramUndo);
	const layerUndo = $derived(pic.layerUndo);

	const canUndo: Record<DiceSection, boolean> = $derived({
		image: undoTarget(paramUndo.image, sectionValues(params, 'image')) !== null,
		segmentation:
			undoTarget(paramUndo.segmentation, sectionValues(params, 'segmentation')) !== null,
		lines: undoTarget(paramUndo.lines, sectionValues(params, 'lines')) !== null,
		layers: undoTarget(layerUndo, layers) !== null
	});
	const canReset: Record<DiceSection, boolean> = $derived({
		image: sectionDiffers(params, baseline.params, 'image', lockedRows),
		segmentation: sectionDiffers(params, baseline.params, 'segmentation', lockedRows),
		lines: sectionDiffers(params, baseline.params, 'lines', lockedRows),
		layers: layersDiffer(layers, baseline.layers)
	});

	/** replace some of a section's values in one step that undo can take back */
	const changeParamSection = (section: ParamSection, values: Partial<Rstr2Params>) => {
		const before = sectionValues(params, section);
		Object.assign(params, values);
		pic.paramUndo = {
			...paramUndo,
			[section]: pushUndo(paramUndo[section], before, sectionValues(params, section))
		};
		markSettingsEdited();
	};

	/** replace the layer stack in one step that undo can take back */
	const changeLayers = (next: LayerConfig[]) => {
		const before = plainCopy(layers);
		pic.layers = plainCopy(next);
		pic.layerUndo = pushUndo(layerUndo, before, plainCopy(next));
		markSettingsEdited();
	};

	const rollSection = (section: RolledSection) => {
		const rolled = rollSectionSettings(currentSettings(), section, lockedRows, layersDice);
		if (section === 'layers') changeLayers(rolled.layers);
		else changeParamSection(section, sectionValues(rolled.params, section));
		// the look has left its preset: free the select to pick that one again
		selectedPreset = '';
	};

	const resetSectionToBaseline = (section: DiceSection) => {
		if (section === 'layers') changeLayers(baseline.layers);
		else changeParamSection(section, resetSection(baseline.params, section, lockedRows));
	};

	const undoSection = (section: DiceSection) => {
		if (section === 'layers') {
			const target = undoTarget(layerUndo, layers);
			if (!target) return;
			pic.layers = plainCopy(target);
			pic.layerUndo = layerUndo.slice(0, -1);
		} else {
			const target = undoTarget(paramUndo[section], sectionValues(params, section));
			if (!target) return;
			Object.assign(params, target);
			pic.paramUndo = { ...paramUndo, [section]: paramUndo[section].slice(0, -1) };
		}
		markSettingsEdited();
	};

	// the hand-drawn wobble has a dice of its own: a new pattern, any but the
	// one in place. It counts as a step of the lines section for undo.
	const rollWobbleSeed = () => {
		const pick = 1 + Math.min(Math.floor(activeRng()() * 98), 97);
		changeParamSection('lines', { wobbleSeed: pick >= params.wobbleSeed ? pick + 1 : pick });
	};

	// ─── rng debug tool (dev only) ───
	// Dev builds always offer the chip; a production build needs ?rngdebug in
	// the URL. The panel itself is lazy-loaded on first open so none of it
	// lands in the regular bundle path. It keeps the one roll the studio no
	// longer has a button for (the whole look at once) and repeats the
	// section dice, since the open panel covers the left pane.
	const rngDebugForced =
		typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('rngdebug');
	const rngDebugAvailable = rngDebugForced || import.meta.env.DEV;
	let rngDebugOpen = $state(rngDebugForced);
	hydrateRngDebug();

	const rollWholeLook = (stickToPresets: boolean) => {
		applySettings(rollRandomSettings(currentSettings(), stickToPresets));
		selectedPreset = '';
	};

	// only flag a NON-default profile (a dev pick) — the shipped default,
	// whichever profile the registry puts first, gets the plain tooltips
	const profileNote = $derived.by(() => {
		const profile = activeRngProfile();
		return profile.id === shippedDefaultRngProfileId() ? '' : ` — rng profile: ${profile.name}`;
	});

	const layersDiceTitle = $derived.by(() => {
		if (layersDice.penSets) {
			return `roll the layers: a built-in pen set${layersDice.angles ? ' with new angles' : ''}`;
		}
		const parts = LAYER_DICE_PARTS.filter((part) => layersDice[part]).map(
			(part) => LAYER_PART_LABELS[part].label
		);
		return parts.length > 0
			? `roll the layers: ${parts.join(', ')}`
			: 'nothing to roll: pick what the dice may change with the button next to it';
	});

	const SECTION_TOOLS: Record<DiceSection, { name: string; dice: string }> = {
		image: { name: 'image adjustments', dice: '' },
		segmentation: {
			name: 'segmentation',
			dice: 'roll the segmentation settings. Locked rows stay as they are'
		},
		lines: {
			name: 'lines',
			dice: 'roll the line settings. Locked rows stay as they are; hand-drawn has its own dice'
		},
		layers: { name: 'layers', dice: '' }
	};

	const applySelectedPreset = () => {
		const preset =
			BUILTIN_PRESETS.find((entry) => entry.name === selectedPreset) ??
			userPresets.find((entry) => entry.name === selectedPreset);
		if (preset) {
			applyLook(preset.settings);
			markSettingsEdited();
		}
	};

	const savePreset = () => {
		const name = presetName.trim();
		if (!name) return;
		if (BUILTIN_PRESETS.some((preset) => preset.name.toLowerCase() === name.toLowerCase())) {
			notice(`"${name}" is a built-in preset — pick another name`);
			return;
		}
		const preset: SettingsPreset = { name, settings: currentSettings() };
		const index = userPresets.findIndex((entry) => entry.name === name);
		if (index >= 0) userPresets[index] = preset;
		else userPresets.push(preset);
		// the look is this preset now, so that is what reset goes back to
		pic.baseline = plainCopy(preset.settings);
		selectedPreset = name;
		presetName = '';
		markSettingsEdited();
		notice(index >= 0 ? `updated preset "${name}"` : `saved preset "${name}"`);
	};

	const deleteSelectedPreset = () => {
		if (!isUserPreset) return;
		userPresets = userPresets.filter((preset) => preset.name !== selectedPreset);
		notice(`deleted preset "${selectedPreset}"`);
		selectedPreset = '';
	};

	const exportSettings = () => {
		const json = serializeSettings(currentSettings());
		// name the file after the preset if one is typed or selected, otherwise
		// fall back to the plain rstr-settings-<stamp>.json shape
		const preset = presetName.trim() || selectedPreset;
		downloadBlob(
			new Blob([json], { type: 'application/json' }),
			buildExportName(preset, 'settings', 'json', stamp())
		);
	};

	const importSettings = (files: FileList | null | undefined) => {
		const file = files?.[0];
		if (!file) return;
		file.text().then((text) => {
			const settings = parseSettingsFile(text);
			if (!settings) {
				notice(`could not read ${file.name} — not an RSTR settings file?`);
				return;
			}
			applyLook(settings);
			selectedPreset = '';
			markSettingsEdited();
			notice(`imported ${file.name}`);
		});
	};

	//***************************************************************
	// 														EXPORT
	//***************************************************************

	const downloadBlob = (blob: Blob, filename: string) => {
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = filename;
		a.click();
		URL.revokeObjectURL(url);
	};

	const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

	// Fold the current source's name into export file names — video takes
	// priority while one is loaded, otherwise the image.
	const exportName = (suffix: string, ext: string): string =>
		buildExportName(videoName || pictures[0].inputName, suffix, ext, stamp());

	// what an order or inquiry says the plot was made from
	const sourceNames = (): string =>
		pictures
			.map((picture) => picture.inputName)
			.filter(Boolean)
			.join(' + ');

	/** one picture's enabled layers with their finished lines, in sheet px */
	const exportLayersOf = (picture: Picture, pxPerMm: number): ExportLayer[] =>
		picture.layers
			.filter((layer) => layer.enabled)
			.map((layer): ExportLayer => {
				const hatched = picture.lines.find((entry) => entry.layerId === layer.id);
				return {
					layer,
					penWidthPx: effectiveHatch(layer, picture.params).penWidthMm * pxPerMm,
					segments: hatched?.segments ?? [],
					polylines: picture.params.handDrawn ? (hatched?.polylines ?? []) : undefined
				};
			});

	/** a picture's settings as they go into an export: with the size actually exported */
	const exportSettingsOf = (picture: Picture): Rstr2Settings => ({
		params: { ...picture.params, outputWidthMm: outputWidthEff },
		layers: picture.layers
	});

	/**
	 * Several pictures as one SVG: a plotter draws pen by pen, so their
	 * layers are sorted into one group per pen (ink and width), in the order
	 * the pens first appear. Each picture's settings go along as a comment.
	 */
	const buildDesignSvgText = (pxPerMm: number): string => {
		const lines = pictures.flatMap((picture) =>
			exportLayersOf(picture, pxPerMm).map(
				({ layer, penWidthPx, segments, polylines }): PenLines => ({
					name: layer.name,
					color: layer.color,
					penWidthMm: effectiveHatch(layer, picture.params).penWidthMm,
					penWidthPx,
					segments,
					polylines
				})
			)
		);
		return buildDesignSvg(
			groupByPen(lines),
			imgWidth,
			imgHeight,
			outputWidthEff,
			outputHeightEff,
			designSettingsComments(pictures.map(exportSettingsOf))
		);
	};

	/** assemble the current design as SVG text — shared by export and ordering */
	const buildSvgText = (): string | null => {
		if (!imgWidth) return null;
		const pxPerMm = imgWidth / outputWidthEff;
		if (pictures.length > 1) return buildDesignSvgText(pxPerMm);
		const exportLayers = exportLayersOf(pic, pxPerMm);
		return buildSvgDocument(
			exportLayers,
			imgWidth,
			imgHeight,
			outputWidthEff,
			// the embedded settings echo the size actually exported
			{ params: { ...params, outputWidthMm: outputWidthEff }, layers },
			resolvedFormat?.hMm
		);
	};

	const downloadSvgText = (svg: string) =>
		downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), exportName('', 'svg'));

	const downloadSvg = () => {
		const svg = buildSvgText();
		if (svg) downloadSvgText(svg);
	};

	// Raster exports carry the same small brand mark as /classic, but drawn
	// as live text in the house mono font instead of a bitmap, so it stays
	// crisp at any canvas resolution. The text sits on a paper-white plate in
	// the corner so it stays legible over dark renders. The mark only goes on
	// export copies — the on-screen render stays clean.
	// U+2665 like the classic mark (and the footer's &hearts;) — the trailing
	// variation selector pins text presentation so no platform swaps in the
	// color-emoji heart
	const WATERMARK_TEXT = 'rstr.d17e.dev ♥︎';

	// Owner's kill switch, deliberately not surfaced in the UI. In the console:
	//   localStorage.setItem('rstr:v2:watermark', 'off')   -> plain exports
	//   localStorage.removeItem('rstr:v2:watermark')       -> mark comes back
	// Checked per export, so flicking it needs no reload. Client code is
	// readable by anyone, so this hides the switch from casual users — it
	// doesn't protect it.
	const WATERMARK_STORAGE_KEY = 'rstr:v2:watermark';
	const watermarkEnabled = (): boolean =>
		typeof localStorage === 'undefined' || localStorage.getItem(WATERMARK_STORAGE_KEY) !== 'off';

	const drawWatermark = async (ctx: CanvasRenderingContext2D, w: number, h: number) => {
		if (!watermarkEnabled()) return;
		const fontSize = Math.max(11, Math.round(Math.min(w, h) * 0.018));
		try {
			await document.fonts.load(`${fontSize}px mono-bold`);
		} catch {
			// font unavailable — the monospace fallback below still renders
		}
		ctx.save();
		// the sequence renderer leaves the context in multiply/0.85 ink
		// simulation mode — the plate must paint over the art, not blend
		ctx.globalCompositeOperation = 'source-over';
		ctx.globalAlpha = 1;
		ctx.font = `${fontSize}px mono-bold, monospace`;
		ctx.textAlign = 'right';
		ctx.textBaseline = 'alphabetic';
		const pad = Math.round(fontSize * 0.5);
		const metrics = ctx.measureText(WATERMARK_TEXT);
		const ascent = metrics.actualBoundingBoxAscent || fontSize * 0.8;
		ctx.fillStyle = '#FFFEF7'; // plate in the render's warm paper white
		ctx.fillRect(
			w - metrics.width - 2 * pad,
			h - ascent - 2 * pad,
			metrics.width + 2 * pad,
			ascent + 2 * pad
		);
		ctx.fillStyle = 'rgba(26, 32, 44, 0.6)'; // house ink, kept subtle
		ctx.fillText(WATERMARK_TEXT, w - pad, h - pad);
		ctx.restore();
	};

	const downloadPng = async () => {
		const source = hatchCanvas;
		if (!source) return;
		const canvas = document.createElement('canvas');
		canvas.width = source.width;
		canvas.height = source.height;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;
		ctx.drawImage(source, 0, 0);
		await drawWatermark(ctx, canvas.width, canvas.height);
		canvas.toBlob((blob) => {
			if (blob) downloadBlob(blob, exportName('', 'png'));
		});
	};

	//***************************************************************
	// 												ORDER A PLOT
	//***************************************************************

	// The order flow hands off to a Tally form embedded in a studio-owned
	// modal. Everything stays in the browser until the customer deliberately
	// confirms; the only artifact that leaves is the exported plot SVG — sent
	// straight into my queue, or downloaded and attached by hand when that
	// upload fails — never the source image. The embed is a plain tally.so
	// iframe (see TallyEmbed.svelte for why, and for its blocked fallback).
	// Next to the instant order there's always a slower path: a free chat
	// about the plot through the inquiry form. Designs I can't take as they
	// are (inks I don't stock, larger than A3) lead there, and the order
	// summary offers it to anyone who'd rather talk first. An inquiry sends
	// the plot file along too, unless the customer unticks it.

	let orderDialog: 'closed' | 'summary' | 'unsupported' | 'ask' | 'form' = $state('closed');
	let orderCheck: OrderCheck | null = $state(null);
	let orderQuote: OrderQuote | null = $state(null);
	// the form the last step embeds and its payload, set by the step before
	let orderFormId = $state(ORDER_FORM_ID);
	let orderFields: Record<string, string> = $state({});
	let orderEmbedStatus: EmbedStatus = $state('loading');
	// the exact file name the order download used, echoed in the form modal
	let orderFileName = $state('');
	// silent upload into the plot queue: in flight / confirmed landed
	let orderUploading = $state(false);
	let orderUploaded = $state(false);
	// the inquiry's opt-out: the design goes along unless this is unticked
	let inquiryWithDesign = $state(true);

	const ORDER_FROM_EUR = PRICING.tiers.A6.base + PRICING.tiers.A6.shippingEur;

	// What the order must fit on paper is the drawn extent: the full art
	// size — or, while a page format is active, the drawable area inside the
	// masked margin (the ink never reaches beyond it).
	const orderCheckNow = (): OrderCheck => {
		const widthMm = outputWidthEff - 2 * marginMmEff;
		const heightMm = outputHeightEff - 2 * marginMmEff;
		// every pen of every picture, each with the width it really draws at
		const pens = pictures.flatMap((picture) =>
			picture.layers.map((layer) => ({
				...layer,
				penWidthMm: effectiveHatch(layer, picture.params).penWidthMm
			}))
		);
		return checkOrder({ ...params, outputWidthMm: widthMm }, pens, heightMm / widthMm);
	};

	// live quote for the order-button subtext: the same math the order dialog
	// runs, recomputed as the design changes. null (falling back to the
	// starting price) while the render is busy or the design isn't orderable.
	const orderLiveQuote = $derived.by(() => {
		if (!allHatched || status.busy || !imgWidth || !imgHeight) return null;
		return quoteOrder(orderCheckNow(), plotEstimate?.seconds ?? 0);
	});

	// the pens on my shelf, grouped by ink, for the unsupported dialog
	const ORDER_PEN_SHELF = (() => {
		const shelf: { color: string; name: string; widths: number[] }[] = [];
		for (const pen of allowedPens()) {
			const entry = shelf.find((item) => item.color === pen.color);
			if (entry) entry.widths.push(pen.widthMm);
			else shelf.push({ color: pen.color, name: pen.name, widths: [pen.widthMm] });
		}
		for (const entry of shelf) entry.widths.sort((a, b) => a - b);
		return shelf;
	})();

	// each step's heading, which doubles as the dialog's accessible name
	const orderDialogTitle = $derived.by(() => {
		if (orderDialog === 'ask') return 'talk it through first';
		if (orderDialog === 'unsupported')
			return orderCheck?.pens.length ? "let's talk about this one" : 'nothing to plot yet';
		if (orderDialog === 'form' && orderFormId === INQUIRY_FORM_ID) return 'plan a plot with me';
		return 'order this plot';
	});

	const orderPlot = () => {
		if (!allHatched || status.busy || !imgWidth || !imgHeight) return;
		const check = orderCheckNow();
		orderCheck = check;
		orderQuote = quoteOrder(check, plotEstimate?.seconds ?? 0);
		orderDialog = check.supported && orderQuote ? 'summary' : 'unsupported';
	};

	const closeOrderDialog = () => {
		orderDialog = 'closed';
	};

	// the last step: the given form, embedded with its payload
	const showOrderForm = (formId: string, fields: Record<string, string>) => {
		orderFormId = formId;
		orderFields = fields;
		orderEmbedStatus = 'loading';
		orderDialog = 'form';
	};

	// Fingerprint the SVG, send it into the plot queue, and swap the dialog
	// over to the embedded order form. The upload is best-effort: only when it
	// fails does the file download, because then the customer has to attach it
	// in the form themselves.
	const confirmOrder = async () => {
		const check = orderCheck;
		const quote = orderQuote;
		const svg = buildSvgText();
		if (!check || !quote || !svg || orderUploading) return;
		orderFileName = exportName('', 'svg');
		const designHash = await designFingerprint(svg);
		orderUploading = true;
		orderUploaded = await uploadOrderSvg(svg, designHash, orderFileName);
		orderUploading = false;
		// the customer may have closed the dialog while the upload ran
		if (orderDialog !== 'summary') return;
		// only the manual fallback needs the file on the customer's device —
		// an unconditional download stalls the flow on mobile (iOS pauses on
		// the native save sheet), so the happy path skips it entirely
		if (!orderUploaded) downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), orderFileName);
		showOrderForm(
			ORDER_FORM_ID,
			orderHiddenFields(check, quote, {
				plotSeconds: plotEstimate?.seconds ?? 0,
				lineCount: status.lines,
				sourceName: videoName || sourceNames(),
				presetName: selectedPreset,
				designHash,
				uploaded: orderUploaded
			})
		);
	};

	// The chat instead of the order: hand the design over to the inquiry
	// form, from the unsupported dialog or the ask step. The plot file goes
	// into the same queue an order's would, unless the customer unticked it.
	// That upload is best-effort as well, and nothing downloads when it
	// fails: an inquiry needs no attachment, so the form step just says so.
	const startInquiry = async () => {
		const check = orderCheck;
		const step = orderDialog;
		if (!check || orderUploading) return;
		const svg = inquiryWithDesign ? buildSvgText() : null;
		let designHash = '';
		orderUploaded = false;
		if (svg) {
			orderUploading = true;
			orderFileName = exportName('', 'svg');
			designHash = await designFingerprint(svg);
			orderUploaded = await uploadOrderSvg(svg, designHash, orderFileName);
			orderUploading = false;
		}
		// the customer may have closed the dialog while the upload ran
		if (orderDialog !== step) return;
		showOrderForm(
			INQUIRY_FORM_ID,
			inquiryHiddenFields(check, orderQuote, {
				plotSeconds: plotEstimate?.seconds ?? 0,
				sourceName: videoName || sourceNames(),
				presetName: selectedPreset,
				designHash,
				uploaded: orderUploaded
			})
		);
	};

	//***************************************************************
	// 												SEQUENCE EXPORT
	//***************************************************************

	const exporting = $state({ running: false, done: 0, total: 0, bytes: 0, cancel: false });

	const rasterExt = $derived(video.rasterFormat === 'jpeg' ? 'jpg' : video.rasterFormat);

	/** render export layers to a raster blob, mirroring the preview style */
	const renderRasterBlob = async (
		exportLayers: ExportLayer[],
		w: number,
		h: number
	): Promise<Blob | null> => {
		const canvas = document.createElement('canvas');
		canvas.width = Math.max(1, Math.round(w * video.rasterScale));
		canvas.height = Math.max(1, Math.round(h * video.rasterScale));
		const ctx = canvas.getContext('2d');
		if (!ctx) return null;
		ctx.scale(canvas.width / w, canvas.height / h);
		ctx.fillStyle = PAPER_COLOR;
		ctx.fillRect(0, 0, w, h);
		setInkStyle(ctx);
		for (const { layer, penWidthPx, segments, polylines } of exportLayers) {
			strokeLayer(ctx, { color: layer.color, penWidthPx, segments, polylines });
		}
		// the context is still scaled to the source coordinate space, so the
		// watermark lands proportionally regardless of the raster scale
		await drawWatermark(ctx, w, h);
		const mime =
			video.rasterFormat === 'png'
				? 'image/png'
				: video.rasterFormat === 'jpeg'
					? 'image/jpeg'
					: 'image/webp';
		return new Promise((resolve) => canvas.toBlob(resolve, mime, video.rasterQuality));
	};

	const exportSequence = async () => {
		const el = videoEl;
		if (!el || !videoDuration || exporting.running) return;
		if (!video.exportSvg && !video.exportRaster) return;
		const range = exportFrameRange(videoDuration, video);
		if (range.count === 0) return;
		exporting.running = true;
		exporting.cancel = false;
		exporting.done = 0;
		exporting.total = range.count;
		exporting.bytes = 0;

		const encoder = new TextEncoder();
		const entries: ZipEntry[] = [];
		// both formats in one archive get sorted into subfolders
		const both = video.exportSvg && video.exportRaster;
		// the grab canvas is the picture's frame: every video frame goes
		// through the crop view the preview shows. That view, the sheet and
		// the picture's place on it are snapshot once, so a mid-export gesture
		// can't shear the sequence
		const grabCanvas = document.createElement('canvas');
		grabCanvas.width = srcWidth;
		grabCanvas.height = srcHeight;
		const grabCtx = grabCanvas.getContext('2d', { willReadFrequently: true });
		const frameView = viewMatrix({ ...view }, grabCanvas.width, grabCanvas.height);
		const sheetW = imgWidth;
		const sheetH = imgHeight;
		const framePerMm = framePxPerMm(pic);
		const sheet = sheetFor(pic);
		const exportWidthMm = outputWidthEff;
		const exportHeightMm = resolvedFormat?.hMm;
		const exportSettings: Rstr2Settings = JSON.parse(
			JSON.stringify({ params: { ...params, outputWidthMm: exportWidthMm }, layers })
		);
		try {
			if (!grabCtx) return;
			for (let i = 0; i < range.count; i++) {
				if (exporting.cancel) return;
				const frame = range.start + i;
				await seekVideo(el, frameTime(frame, video.fps, videoDuration));
				// the seek may have resolved on a decode error rather than a frame
				if (exporting.cancel || el.error) return;
				drawSourceFrame(
					grabCtx,
					el,
					el.videoWidth,
					el.videoHeight,
					frameView,
					grabCanvas.width,
					grabCanvas.height
				);
				const px = grabCtx.getImageData(0, 0, grabCanvas.width, grabCanvas.height).data;
				const exportLayers = renderFrame(
					px,
					grabCanvas.width,
					grabCanvas.height,
					params,
					layers,
					framePerMm,
					0,
					sheet
				);
				const name = `frame-${String(frame).padStart(5, '0')}`;
				if (video.exportSvg) {
					const svg = buildSvgDocument(
						exportLayers,
						sheetW,
						sheetH,
						exportWidthMm,
						exportSettings,
						exportHeightMm
					);
					const data = encoder.encode(svg);
					entries.push({ name: `${both ? 'svg/' : ''}${name}.svg`, data });
					exporting.bytes += data.length;
				}
				if (video.exportRaster) {
					const blob = await renderRasterBlob(exportLayers, sheetW, sheetH);
					if (blob) {
						const data = new Uint8Array(await blob.arrayBuffer());
						entries.push({ name: `${both ? `${rasterExt}/` : ''}${name}.${rasterExt}`, data });
						exporting.bytes += data.length;
					}
				}
				exporting.done = i + 1;
				// let the progress bar paint between frames
				await nextFrame();
			}
			if (entries.length > 0) {
				const zip = buildZip(entries);
				downloadBlob(new Blob([zip], { type: 'application/zip' }), exportName('seq', 'zip'));
			}
		} finally {
			exporting.running = false;
		}
	};

	//***************************************************************
	// 														CONTROLS
	//***************************************************************

	type NumericKey = {
		[K in keyof Rstr2Params]: Rstr2Params[K] extends number ? K : never;
	}[keyof Rstr2Params];

	interface SliderDef {
		id: NumericKey;
		label: string;
		min: number;
		max: number;
		step: number;
		/** tooltip explaining what the control does */
		tip: string;
		/** only shown while one of these algorithms is selected (absent = always) */
		algorithms?: SegmentationAlgorithm[];
	}

	const ADJUST_SLIDERS: SliderDef[] = [
		{
			id: 'brightness',
			label: 'brightness',
			min: -0.5,
			max: 0.5,
			step: 0.01,
			tip: 'brighten (+) or darken (-) before segmentation'
		},
		{
			id: 'contrast',
			label: 'contrast',
			min: -1,
			max: 1,
			step: 0.02,
			tip: 'contrast around mid grey'
		},
		{
			id: 'imageGamma',
			label: 'gamma / key',
			min: 0.25,
			max: 3,
			step: 0.05,
			tip: 'midtone curve — above 1 lifts, below 1 keys down'
		},
		{
			id: 'saturation',
			label: 'saturation',
			min: 0,
			max: 2,
			step: 0.05,
			tip: 'uniform color saturation, 0 = greyscale'
		},
		{
			id: 'vibrance',
			label: 'vibrance',
			min: -1,
			max: 1,
			step: 0.02,
			tip: 'saturation boost weighted towards muted colors'
		}
	];

	const SEGMENTATION_SLIDERS: SliderDef[] = [
		{
			id: 'resolution',
			label: 'resolution',
			min: 8,
			max: 512,
			step: 1,
			tip: 'grid resolution (cells across) — more cells, more detail, slower'
		},
		{
			id: 'smoothing',
			label: 'smoothing',
			min: 0,
			max: 4,
			step: 1,
			tip: 'blur passes before segmentation — higher = fewer, larger regions'
		},
		{
			id: 'slicCellSize',
			label: 'superpixel size',
			min: 2,
			max: 64,
			step: 1,
			algorithms: ['slic'],
			tip: 'superpixel spacing in grid cells — smaller = more, finer superpixels'
		},
		{
			id: 'slicCompactness',
			label: 'compactness',
			min: 0,
			max: 1,
			step: 0.02,
			algorithms: ['slic'],
			tip: 'shape regularity — high keeps superpixels grid-like, low lets them follow image detail'
		},
		{
			id: 'tolerance',
			label: 'tolerance',
			min: 0,
			max: 0.5,
			step: 0.01,
			tip: 'max intensity difference for merging adjacent regions'
		},
		{
			id: 'minRegionSize',
			label: 'min region size',
			min: 1,
			max: 128,
			step: 1,
			tip: 'regions with fewer cells get absorbed into a neighbour'
		}
	];

	// sliders scoped to an algorithm (SLIC's size/compactness) only show while
	// that algorithm is selected
	const segmentationSliders = $derived(
		SEGMENTATION_SLIDERS.filter(
			(slider) => !slider.algorithms || slider.algorithms.includes(params.algorithm)
		)
	);

	const LINE_SLIDERS: SliderDef[] = [
		{
			id: 'penWidthMm',
			label: 'pen width (mm)',
			min: 0.05,
			max: 5,
			step: 0.05,
			tip: 'physical line width — layers can override'
		},
		{
			id: 'hatchGamma',
			label: 'ink gamma',
			min: 0.5,
			max: 4,
			step: 0.05,
			tip: 'perceptual weight on ink intensity before spacing'
		},
		{
			id: 'inkBoost',
			label: 'ink boost',
			min: 0.25,
			max: 4,
			step: 0.05,
			tip: 'coverage multiplier — above 1 pushes dark regions into overlapping lines'
		}
	];

	const ALGORITHM_TIP =
		'segmentation strategy — watershed follows tonal basins, posterize bands intensities, k-means clusters them, SLIC carves compact superpixels';

	const PEN_SETS_TIP =
		'take inks, channels and pen width from a built-in preset: the pen sets that physically exist, so the result can actually be plotted. The pen width goes on the layers, unless pen width is locked under lines';

	// stroke icons of the section tools, on a 16 × 16 grid
	const ICON_UNDO = ['M5.6 3.4 2.6 6.4l3 3', 'M2.9 6.4h6.3a3.6 3.6 0 0 1 0 7.2H7'];
	const ICON_RESET = ['M3 8a5 5 0 1 0 1.6-3.7', 'M3 2.4v2.6h2.6'];
	const ICON_TUNE = [
		'M2 5h6.4M12.6 5H14M2 11h1.4M7.6 11H14',
		'M12.4 5a1.9 1.9 0 1 1-3.8 0 1.9 1.9 0 0 1 3.8 0Z',
		'M7.4 11a1.9 1.9 0 1 1-3.8 0 1.9 1.9 0 0 1 3.8 0Z'
	];

	const HAND_DRAWN_TIP =
		'swap the perfectly straight hatch lines for organic, hand-drawn-looking ones — off keeps the classic ruler-straight output untouched';

	// only shown while hand-drawn is on
	const HAND_DRAWN_SLIDERS: SliderDef[] = [
		{
			id: 'wobbleAmplitudeMm',
			label: 'squiggle (mm)',
			min: 0.05,
			max: 2,
			step: 0.05,
			tip: 'how far a line may wander from perfectly straight — the squiggliness'
		},
		{
			id: 'wobbleWavelengthMm',
			label: 'wave (mm)',
			min: 1,
			max: 20,
			step: 0.5,
			tip: 'distance between direction changes — short = nervous scribble, long = lazy waves'
		},
		{
			id: 'wobbleSeed',
			label: 'variation',
			min: 1,
			max: 99,
			step: 1,
			tip: 'reroll the wobble pattern without changing its character'
		}
	];

	const THRESHOLD_TIP =
		'ink band that gets hatched — the low bound cuts faint regions (high-pass), the high bound cuts dense ones (low-pass); layers can override';

	const SPACING_TIP =
		'nominal min/max line spacing — each region lands in this range based on its ink; layers can override';

	interface PlotterFieldDef {
		id: keyof PlotterConfig;
		label: string;
		min: number;
		step: number;
		tip: string;
	}

	const PLOTTER_FIELDS: PlotterFieldDef[] = [
		{
			id: 'penDownMaxVelocity',
			label: 'pen-down speed',
			min: 1,
			step: 1,
			tip: 'max drawing speed (mm/s) — saxi default 50'
		},
		{
			id: 'penDownAcceleration',
			label: 'pen-down accel',
			min: 1,
			step: 10,
			tip: 'drawing acceleration (mm/s²) — saxi default 200'
		},
		{
			id: 'penDownCorneringFactor',
			label: 'cornering factor',
			min: 0,
			step: 0.001,
			tip: 'how fast corners are taken — saxi default 0.127'
		},
		{
			id: 'penUpMaxVelocity',
			label: 'pen-up speed',
			min: 1,
			step: 1,
			tip: 'max travel speed between lines (mm/s) — saxi default 200'
		},
		{
			id: 'penUpAcceleration',
			label: 'pen-up accel',
			min: 1,
			step: 10,
			tip: 'travel acceleration (mm/s²) — saxi default 400'
		},
		{
			id: 'penDropDuration',
			label: 'pen drop (s)',
			min: 0,
			step: 0.01,
			tip: 'pause to put the pen on the paper — saxi default 0.12'
		},
		{
			id: 'penLiftDuration',
			label: 'pen lift (s)',
			min: 0,
			step: 0.01,
			tip: 'pause to lift the pen off the paper — saxi default 0.12'
		},
		{
			id: 'pathJoinRadiusMm',
			label: 'join radius (mm)',
			min: 0,
			step: 0.1,
			tip: "lines closer than this are drawn without lifting the pen — saxi's join nearby paths, default 0.5"
		}
	];

	// Dual-range slider for the spacing bounds
	let spacingMinEl: HTMLInputElement | undefined = $state();
	let spacingMaxEl: HTMLInputElement | undefined = $state();
	// $state so the sync effect below re-runs the moment the instance is created
	let spacingDri: DualRangeInput | undefined = $state();

	$effect(() => {
		if (!spacingMinEl || !spacingMaxEl) return;
		const dri = new DualRangeInput(spacingMinEl, spacingMaxEl);
		spacingDri = dri;
		return () => {
			dri.destroy();
			spacingDri = undefined;
		};
	});

	// keep the track fill in sync when the values change from the number inputs
	$effect(() => {
		const dri = spacingDri;
		// real (used) read of both bounds — see the frame slider effect above for
		// why a bare `void x` is not enough to subscribe the effect here
		const bound = params.spacingMinMm + params.spacingMaxMm;
		if (dri && Number.isFinite(bound)) dri.update();
	});

	// Dual-range slider for the ink threshold band, same setup as the spacing one
	let thresholdLowEl: HTMLInputElement | undefined = $state();
	let thresholdHighEl: HTMLInputElement | undefined = $state();
	let thresholdDri: DualRangeInput | undefined = $state();

	$effect(() => {
		if (!thresholdLowEl || !thresholdHighEl) return;
		const dri = new DualRangeInput(thresholdLowEl, thresholdHighEl);
		thresholdDri = dri;
		return () => {
			dri.destroy();
			thresholdDri = undefined;
		};
	});

	$effect(() => {
		const dri = thresholdDri;
		const bound = params.hatchThresholdLow + params.hatchThresholdHigh;
		if (dri && Number.isFinite(bound)) dri.update();
	});
</script>

{#each pictures as picture (picture.id)}
	<PicturePipeline
		{picture}
		pxPerMm={framePxPerMm(picture)}
		sheet={sheetFor(picture)}
		sheetW={imgWidth}
		sheetH={imgHeight}
		covers={coversFor(picture)}
		onsource={onPictureSource}
	/>
{/each}

<svelte:head>
	<title>RSTR studio — turn your images into unique art</title>
</svelte:head>

<!-- the section tools: undo, reset, (layers: dice options) and the dice -->
{#snippet diceIcon()}
	<svg viewBox="0 0 16 16" aria-hidden="true">
		<rect
			x="1.5"
			y="1.5"
			width="13"
			height="13"
			rx="2.5"
			fill="none"
			stroke="currentColor"
			stroke-width="1.4"
		/>
		<circle cx="5.2" cy="5.2" r="1.15" fill="currentColor" />
		<circle cx="10.8" cy="5.2" r="1.15" fill="currentColor" />
		<circle cx="8" cy="8" r="1.15" fill="currentColor" />
		<circle cx="5.2" cy="10.8" r="1.15" fill="currentColor" />
		<circle cx="10.8" cy="10.8" r="1.15" fill="currentColor" />
	</svg>
{/snippet}

{#snippet strokeIcon(paths: string[])}
	<svg
		viewBox="0 0 16 16"
		aria-hidden="true"
		fill="none"
		stroke="currentColor"
		stroke-width="1.5"
		stroke-linecap="round"
		stroke-linejoin="round"
	>
		{#each paths as d (d)}
			<path {d} />
		{/each}
	</svg>
{/snippet}

{#snippet sectionTools(section: DiceSection)}
	{@const tool = SECTION_TOOLS[section]}
	<span class="group-tools">
		{#if canUndo[section]}
			<button
				class="tool-btn"
				onclick={() => undoSection(section)}
				title={`undo the last roll or reset of the ${tool.name}`}
				aria-label={`undo the last roll or reset of the ${tool.name}`}
			>
				{@render strokeIcon(ICON_UNDO)}
			</button>
		{/if}
		{#if canReset[section]}
			<button
				class="tool-btn"
				onclick={() => resetSectionToBaseline(section)}
				title={`reset the ${tool.name} to where this look started: the preset or settings file last applied${
					section === 'segmentation' || section === 'lines' ? '. Locked rows stay as they are' : ''
				}`}
				aria-label={`reset the ${tool.name}`}
			>
				{@render strokeIcon(ICON_RESET)}
			</button>
		{/if}
		{#if section === 'layers'}
			<button
				class="tool-btn"
				class:open={layersDiceOpen}
				onclick={() => (layersDiceOpen = !layersDiceOpen)}
				aria-expanded={layersDiceOpen}
				title="choose what the layers dice may change"
				aria-label="layers dice options"
			>
				{@render strokeIcon(ICON_TUNE)}
			</button>
			<button
				class="tool-btn dice"
				onclick={() => rollSection('layers')}
				title={layersDiceTitle + profileNote}
				aria-label="roll the layers"
			>
				{@render diceIcon()}
			</button>
		{:else if section !== 'image'}
			<button
				class="tool-btn dice"
				onclick={() => rollSection(section)}
				title={tool.dice + profileNote}
				aria-label={`roll the ${tool.name} settings`}
			>
				{@render diceIcon()}
			</button>
		{/if}
	</span>
{/snippet}

<!-- a row's name doubles as its lock: click it and the dice and reset skip the row -->
{#snippet lockLabel(row: DiceRow, label: string, tip: string)}
	{@const locked = lockedRows.has(row)}
	<button
		class="row-label"
		class:locked
		onclick={() => toggleLock(row)}
		aria-pressed={locked}
		aria-label={`lock ${label}`}
		title={lockTitle(row, tip)}
	>
		<svg
			class="lock-glyph"
			viewBox="0 0 16 16"
			aria-hidden="true"
			fill="none"
			stroke="currentColor"
			stroke-width="1.9"
			stroke-linecap="round"
			stroke-linejoin="round"
		>
			<rect x="3" y="7.5" width="10" height="7" rx="1.5" fill={locked ? 'currentColor' : 'none'} />
			<path d={locked ? 'M5.2 7.5V5a2.8 2.8 0 0 1 5.6 0v2.5' : 'M5.2 7.5V5a2.8 2.8 0 0 1 5.4-1'} />
		</svg>{label}
	</button>
{/snippet}

<!-- with several pictures, the sections that belong to one of them say which -->
{#snippet picChip()}
	{#if pictures.length > 1}
		<span class="pic-chip" title={`these settings belong to picture ${selectedIndex + 1}`}>
			{selectedIndex + 1}
		</span>
	{/if}
{/snippet}

{#snippet sliderInputs(slider: SliderDef)}
	<input
		type="range"
		min={slider.min}
		max={slider.max}
		step={slider.step}
		bind:value={params[slider.id]}
		use:inkRange={params[slider.id]}
		aria-label={slider.label}
	/>
	<input
		type="number"
		min={slider.min}
		max={slider.max}
		step={slider.step}
		bind:value={params[slider.id]}
		aria-label={slider.label}
	/>
{/snippet}

{#snippet lockableSlider(slider: SliderDef)}
	<div class="slider-row" title={slider.tip}>
		{@render lockLabel(slider.id as DiceRow, slider.label, slider.tip)}
		{@render sliderInputs(slider)}
	</div>
{/snippet}

<div class="app">
	<TopBar active="studio" sub="STUDIO" tagline="raster images to plottable svg" />

	<div class="workspace">
		<!-------------------------------------------------------------
			LEFT PANE — image + adjust, segmentation, lines
		-------------------------------------------------------------->
		<aside class="pane left" oninput={noteSettingsEdit} onchange={noteSettingsEdit}>
			<section class="panel-group picture-only">
				<div class="group-head">
					<div class="group-title">
						pictures <span class="group-sub">· in this plot</span>
					</div>
				</div>
				<PictureStrip
					{pictures}
					{selectedId}
					locked={videoSrc !== '' || !srcWidth}
					lockedTip={videoSrc
						? 'a video has the plot to itself'
						: 'once the first picture is there'}
					onselect={selectPicture}
					onadd={() => addInput?.click()}
					onduplicate={duplicatePicture}
					onremove={removePicture}
					onmove={movePicture}
				/>
				{#if pictures.length > 1}
					<label class="check-row" title={KNOCK_OUT_TIP}>
						<input type="checkbox" bind:checked={pic.knockOut} />
						<span>hides what lies under it</span>
					</label>
				{/if}
				<input
					bind:this={addInput}
					type="file"
					accept="image/*"
					multiple
					style="display: none;"
					onchange={(event) => {
						addPictureFiles(event.currentTarget.files);
						event.currentTarget.value = '';
					}}
				/>
			</section>
			<section class="panel-group">
				<div class="group-head">
					<div class="group-title">image {@render picChip()}</div>
					{@render sectionTools('image')}
				</div>
				<div class="image-picker">
					<button
						class="thumb current"
						onclick={() => {
							if (!previewBase) fileInput?.click();
						}}
						onpointerdown={holdPreview}
						onpointerup={releasePreview}
						onpointercancel={releasePreview}
						oncontextmenu={(event) => event.preventDefault()}
						title="hold to see the input with the image adjustments applied"
					>
						{#if inputImage}
							<img src={inputImage} alt="current input" />
						{:else if videoSrc}
							<span class="thumb-video" title={videoName}>🎞</span>
						{:else}
							+
						{/if}
					</button>
					<button
						class="browse-btn"
						onclick={() => fileInput?.click()}
						title="pick an image or video from your device — it never leaves the browser (ordering a plot sends only the drawn lines, never the image)"
					>
						browse image / video<span class="browse-sub">or drop one on the render</span>
					</button>
				</div>
				{#if videoSrc}
					<div class="video-name" title={videoName}>{videoName}</div>
				{:else if inputError}
					<div class="video-name input-error-note" title={inputError.detail}>
						{inputError.title}{inputError.convert ? ' — see the note in the render area' : ''}
					</div>
				{/if}
				{#each ADJUST_SLIDERS as slider (slider.id)}
					<label class="slider-row" title={slider.tip}>
						<span>{slider.label}</span>
						<input
							type="range"
							min={slider.min}
							max={slider.max}
							step={slider.step}
							bind:value={params[slider.id]}
							use:inkRange={params[slider.id]}
							onpointerdown={noteAdjust}
							oninput={noteAdjust}
						/>
						<input
							type="number"
							min={slider.min}
							max={slider.max}
							step={slider.step}
							bind:value={params[slider.id]}
							oninput={noteAdjust}
						/>
					</label>
				{/each}
				{#if pic.cutout.invert}
					<div class="cutout picture-only">
						<p class="cutout-note">
							{#if subjectOfPart}
								this is the background of picture {pictures.indexOf(subjectOfPart) + 1}: what its
								cut-out leaves. The two share crop, edge and place.
								<button class="link-btn" onclick={() => selectPicture(subjectOfPart.id)}>
									go to the subject
								</button>
							{:else}
								this is a background on its own: an image with its subject cut away.
							{/if}
						</p>
					</div>
				{:else}
					<div class="cutout picture-only">
						<label
							class="check-row"
							class:off={!cutoutAvailable}
							title={videoSrc
								? 'background removal works on still images, not on video'
								: CUTOUT_TIP}
						>
							<input
								type="checkbox"
								checked={pic.cutout.on || cutoutJob.busy}
								disabled={!cutoutAvailable}
								onchange={(event) => setCutout(event.currentTarget.checked)}
							/>
							<span>remove background</span>
							{#if cutoutAvailable && !pic.matte && !cutoutJob.busy && cutoutJob.cached === false}
								<span class="cutout-size">{CUTOUT_DOWNLOAD_LABEL}, once</span>
							{/if}
						</label>
						{#if cutoutJob.busy}
							<div class="seq-progress">
								<div class="seq-progress-bar" class:pulse={cutoutJob.phase !== 'download'}>
									<div class="seq-progress-fill" style={`width: ${cutoutFraction * 100}%`}></div>
								</div>
								<span class="seq-progress-text">{cutoutProgress}</span>
								<button
									class="icon-btn remove"
									onclick={() => cutoutJob.cancel()}
									title="stop: nothing half-done is kept"
									aria-label="stop removing the background">✕</button
								>
							</div>
							{#if cutoutJob.phase === 'download'}
								<p class="cutout-note">
									fetching the model{cutoutJob.source === 'upstream'
										? ' from huggingface.co and jsdelivr.net'
										: ''}, once. your image stays on this device.
								</p>
							{/if}
						{:else if cutoutJob.phase === 'error'}
							<p class="cutout-note cutout-error" role="alert">{cutoutJob.error}</p>
						{:else if pic.cutout.on && cutoutJob.unsure}
							<p class="cutout-note">
								the model found no clear subject in this image, so the cut may be patchy.
							</p>
						{/if}
						{#if pic.cutout.on}
							<label class="slider-row" title={CUTOUT_EDGE_TIP}>
								<span>edge</span>
								<input
									type="range"
									min="0.05"
									max="0.95"
									step="0.01"
									bind:value={pic.cutout.edge}
									use:inkRange={pic.cutout.edge}
									onpointerdown={noteCutoutEdge}
									oninput={noteCutoutEdge}
								/>
								<input
									type="number"
									min="0.05"
									max="0.95"
									step="0.01"
									bind:value={pic.cutout.edge}
									oninput={noteCutoutEdge}
								/>
							</label>
							<label class="select-row" title={CUTOUT_BACKGROUND_TIP}>
								<span>background</span>
								<select
									value={pic.linkId ? 'own' : 'paper'}
									onchange={(event) => setBackgroundStyle(event.currentTarget.value === 'own')}
								>
									<option value="paper">blank paper</option>
									<option value="own">its own style</option>
								</select>
							</label>
							{#if backgroundPart}
								<p class="cutout-note">
									the background is picture {pictures.indexOf(backgroundPart) + 1} now.
									<button class="link-btn" onclick={() => selectPicture(backgroundPart.id)}>
										edit its look
									</button>
								</p>
							{/if}
						{/if}
					</div>
				{/if}
			</section>

			{#if videoSrc}
				<section class="panel-group">
					<div class="group-title">video</div>
					<label
						class="slider-row"
						title="output frame rate the video is sampled at — fewer frames per second means fewer, smaller files"
					>
						<span>output fps</span>
						<input
							type="range"
							min="1"
							max="30"
							step="1"
							bind:value={video.fps}
							use:inkRange={video.fps}
						/>
						<input type="number" min="1" max="60" step="1" bind:value={video.fps} />
					</label>
					<div
						class="spacing-control"
						title="exported frame window — start frame offset and last frame; the timeline shades this range"
					>
						<div class="spacing-head">
							<span>frames</span>
							<input
								type="number"
								min="0"
								max={videoEndFrame}
								step="1"
								value={video.startFrame}
								oninput={(event) =>
									setFrameWindow(Number(event.currentTarget.value), videoEndFrame)}
								title="first exported frame — skips everything before it"
							/>
							<span class="spacing-dash">–</span>
							<input
								type="number"
								min={video.startFrame}
								max={Math.max(videoTotalFrames - 1, 0)}
								step="1"
								value={videoEndFrame}
								oninput={(event) =>
									setFrameWindow(video.startFrame, Number(event.currentTarget.value))}
								title="last exported frame"
							/>
						</div>
						<div class="dual-range-input">
							<input
								bind:this={frameMinEl}
								type="range"
								min="0"
								max={Math.max(videoTotalFrames - 1, 0)}
								step="1"
								value={video.startFrame}
								oninput={(event) =>
									setFrameWindow(Number(event.currentTarget.value), videoEndFrame)}
							/>
							<input
								bind:this={frameMaxEl}
								type="range"
								min="0"
								max={Math.max(videoTotalFrames - 1, 0)}
								step="1"
								value={videoEndFrame}
								oninput={(event) =>
									setFrameWindow(video.startFrame, Number(event.currentTarget.value))}
							/>
						</div>
					</div>
					<div
						class="video-summary"
						title="what the current fps, start frame and limit select out of the video"
					>
						→ {videoRange.count} frame{videoRange.count === 1 ? '' : 's'} · {(
							videoRange.count / video.fps
						).toFixed(1)}s of {videoDuration.toFixed(1)}s
					</div>
				</section>
			{/if}

			<section class="panel-group">
				<div class="group-head">
					<div class="group-title">segmentation {@render picChip()}</div>
					{@render sectionTools('segmentation')}
				</div>
				<div class="select-row" title={ALGORITHM_TIP}>
					{@render lockLabel('algorithm', 'algorithm', ALGORITHM_TIP)}
					<select bind:value={params.algorithm} aria-label="algorithm">
						<option value="watershed">Watershed</option>
						<option value="posterize">Posterize</option>
						<option value="kmeans">K-means</option>
						<option value="slic">SLIC superpixels</option>
					</select>
				</div>
				{#each segmentationSliders as slider (slider.id)}
					{@render lockableSlider(slider)}
				{/each}
			</section>

			<section class="panel-group">
				<div class="group-head">
					<div class="group-title">lines {@render picChip()}</div>
					{@render sectionTools('lines')}
				</div>
				{#each LINE_SLIDERS as slider (slider.id)}
					{@render lockableSlider(slider)}
				{/each}
				<div class="spacing-control" title={THRESHOLD_TIP}>
					<div class="spacing-head">
						{@render lockLabel('threshold', 'ink threshold', THRESHOLD_TIP)}
						<input
							type="number"
							min="0"
							max="1"
							step="0.01"
							bind:value={params.hatchThresholdLow}
							aria-label="ink threshold, low cut"
							title="regions with less ink are left empty — the band's high-pass cut"
						/>
						<span class="spacing-dash">–</span>
						<input
							type="number"
							min="0"
							max="1"
							step="0.01"
							bind:value={params.hatchThresholdHigh}
							aria-label="ink threshold, high cut"
							title="regions with more ink are left empty — the band's low-pass cut (1 = no cut)"
						/>
					</div>
					<div class="dual-range-input">
						<input
							bind:this={thresholdLowEl}
							type="range"
							min="0"
							max="1"
							step="0.01"
							bind:value={params.hatchThresholdLow}
							aria-label="ink threshold, low cut"
						/>
						<input
							bind:this={thresholdHighEl}
							type="range"
							min="0"
							max="1"
							step="0.01"
							bind:value={params.hatchThresholdHigh}
							aria-label="ink threshold, high cut"
						/>
					</div>
				</div>
				<div class="spacing-control" title={SPACING_TIP}>
					<div class="spacing-head">
						{@render lockLabel('spacing', 'spacing (mm)', SPACING_TIP)}
						<input
							type="number"
							min="0.05"
							max="10"
							step="0.05"
							bind:value={params.spacingMinMm}
							aria-label="densest spacing (mm)"
							title="densest allowed line spacing (mm)"
						/>
						<span class="spacing-dash">–</span>
						<input
							type="number"
							min="0.05"
							max="10"
							step="0.05"
							bind:value={params.spacingMaxMm}
							aria-label="sparsest spacing (mm)"
							title="sparsest line spacing before a region stays empty-ish (mm)"
						/>
					</div>
					<div class="dual-range-input">
						<input
							bind:this={spacingMinEl}
							type="range"
							min="0.05"
							max="10"
							step="0.05"
							bind:value={params.spacingMinMm}
							aria-label="densest spacing (mm)"
						/>
						<input
							bind:this={spacingMaxEl}
							type="range"
							min="0.05"
							max="10"
							step="0.05"
							bind:value={params.spacingMaxMm}
							aria-label="sparsest spacing (mm)"
						/>
					</div>
				</div>
				<label class="check-row" title={HAND_DRAWN_TIP}>
					<input type="checkbox" bind:checked={params.handDrawn} />
					<span>hand-drawn lines</span>
				</label>
				{#if params.handDrawn}
					{#each HAND_DRAWN_SLIDERS as slider (slider.id)}
						{#if slider.id === 'wobbleSeed'}
							<!-- a pattern number means nothing by itself: roll it -->
							<div class="slider-row" title={slider.tip}>
								<span class="label-with-dice">
									{slider.label}
									<button
										class="tool-btn dice mini"
										onclick={rollWobbleSeed}
										title="roll a new wobble pattern"
										aria-label="roll a new wobble pattern"
									>
										{@render diceIcon()}
									</button>
								</span>
								{@render sliderInputs(slider)}
							</div>
						{:else}
							<label class="slider-row" title={slider.tip}>
								<span>{slider.label}</span>
								{@render sliderInputs(slider)}
							</label>
						{/if}
					{/each}
				{/if}
			</section>
		</aside>

		<!-------------------------------------------------------------
			STAGE — the render is the centerpiece
		-------------------------------------------------------------->
		<main
			bind:this={stageEl}
			class="stage"
			class:drag-active={dragActive}
			class:inspect={stageMode === 'inspect'}
			class:reposition={stageMode === 'reposition'}
			class:zoomed={inspectZoomed}
			class:panning={gestureEngaged}
			style={`--stage-aspect: ${imgWidth && imgHeight ? imgHeight / imgWidth : 0.75}`}
			ondragover={(event) => {
				event.preventDefault();
				dragActive = true;
			}}
			ondragleave={() => (dragActive = false)}
			ondrop={onDrop}
			onpointerdown={onStagePointerDown}
			onpointermove={onStagePointerMove}
			onpointerup={onStagePointerUp}
			onpointercancel={onStagePointerUp}
			ondblclick={onStageDblClick}
		>
			{#snippet inputErrorContent(err: InputError)}
				<p class="hint-title">{err.title}</p>
				<p class="hint-sub">{err.detail}</p>
				{#if err.convert}
					<p class="hint-sub">
						try a different browser or convert it to MP4 (H.264) or WebM and load that instead —
						QuickTime (file → export as…), <a
							href="https://handbrake.fr"
							target="_blank"
							rel="noopener">HandBrake</a
						>, or
					</p>
					<code class="hint-code">ffmpeg -i input.mov -c:v libx264 -pix_fmt yuv420p output.mp4</code
					>
				{/if}
			{/snippet}
			<canvas
				bind:this={hatchCanvas}
				class="render grabbable"
				class:hidden={!hatchReady || showAdjustPreview || showCropPreview}
				class:animating={viewAnimating}
				style:transform={sheetTransform || null}
				width={imgWidth}
				height={imgHeight}
				title={stageTip}
			></canvas>
			<canvas
				bind:this={adjustCanvas}
				class="render"
				class:hidden={!showAdjustPreview || !previewBase}
				class:animating={viewAnimating}
				style:transform={sheetTransform || null}
				width={adjustSize.w}
				height={adjustSize.h}
			></canvas>
			<canvas
				bind:this={cropCanvas}
				class="render grabbable"
				class:hidden={!showCropPreview}
				class:animating={viewAnimating}
				style:transform={sheetTransform || null}
				width={imgWidth}
				height={imgHeight}
				title={stageTip}
			></canvas>
			{#if overlay}
				<!-- the selected picture on its page: an outline, and while it is
				     being placed the handles that size and turn it. Drawn only:
				     the stage's own pointer handling finds the handles -->
				<svg
					class="place-overlay"
					class:animating={viewAnimating}
					style={`left: ${overlay.box.ox}px; top: ${overlay.box.oy}px; width: ${overlay.box.w}px; height: ${overlay.box.h}px; transform: ${sheetTransform || 'none'}`}
					viewBox={`0 0 ${overlay.page.wMm} ${overlay.page.hMm}`}
					aria-hidden="true"
				>
					{#each overlay.others as other (other.id)}
						<polygon class="other" points={other.outline} />
					{/each}
					<polygon class="halo" points={overlay.outline} />
					<polygon class="frame" points={overlay.outline} />
					{#if placing}
						<line
							class="arm"
							x1={overlay.top.x}
							y1={overlay.top.y}
							x2={overlay.rotate.x}
							y2={overlay.rotate.y}
						/>
						{#each overlay.corners as corner, index (index)}
							<circle class="handle" cx={corner.x} cy={corner.y} r={overlay.r} />
						{/each}
						<circle class="handle turn" cx={overlay.rotate.x} cy={overlay.rotate.y} r={overlay.r} />
					{/if}
				</svg>
			{/if}
			<!-- the zoomed lines at screen resolution, over the scaled bitmap -->
			<canvas
				bind:this={sharpCanvas}
				class="sharp"
				class:hidden={!sharpShown}
				style:transform={sharpRide || null}
				aria-hidden="true"
			></canvas>
			{#if !showAdjustPreview && !showCropPreview && !hatchReady}
				{#if inputImage}
					<img
						class="render placeholder grabbable"
						src={inputImage}
						alt="input"
						title={stageTip}
						draggable="false"
					/>
				{:else if !videoSrc}
					<div class="dropzone-hint" class:dropzone-error={inputError !== null}>
						{#if inputError}
							{@render inputErrorContent(inputError)}
							<p class="hint-sub">…or drop a different image or video here</p>
						{:else}
							<p class="hint-title">drop an image or video here</p>
							<p class="hint-sub">your image stays in your browser — always</p>
						{/if}
					</div>
				{/if}
			{/if}
			{#if videoSrc && videoTotalFrames > 0}
				<div class="timeline">
					<div class="timeline-buttons">
						<button
							class="icon-btn"
							onclick={() => (currentFrame = Math.max(currentFrame - 1, 0))}
							disabled={exporting.running || currentFrame <= 0}
							title="previous frame">◂</button
						>
						<button
							class="icon-btn"
							onclick={() => (currentFrame = Math.min(currentFrame + 1, videoTotalFrames - 1))}
							disabled={exporting.running || currentFrame >= videoTotalFrames - 1}
							title="next frame">▸</button
						>
					</div>
					<div
						class="timeline-track"
						title="scrub through the video — the shaded band is the exported range"
					>
						<div
							class="timeline-window"
							style={`left: ${(videoRange.start / videoTotalFrames) * 100}%; width: ${(videoRange.count / videoTotalFrames) * 100}%`}
						></div>
						<input
							class="timeline-scrub"
							type="range"
							min="0"
							max={videoTotalFrames - 1}
							step="1"
							bind:value={currentFrame}
							use:inkRange={[currentFrame, videoTotalFrames]}
							disabled={exporting.running}
						/>
					</div>
					<div class="timeline-readout" title="frame index and time of the playhead">
						{currentFrame} / {videoTotalFrames - 1} · {frameTime(
							currentFrame,
							video.fps,
							videoDuration
						).toFixed(2)}s
					</div>
				</div>
			{/if}
			{#if (inputImage || videoSrc) && imgWidth}
				<!-- what the stage gestures do: icons only, each with its label
				     as a tooltip (hover, keyboard focus, and right after a switch) -->
				<div class="stage-modes" role="group" aria-label="canvas mode">
					{#each ['inspect', 'reposition'] as const as mode (mode)}
						<button
							class:active={stageMode === mode}
							class:reframed={mode === 'reposition' && !viewIsDefault}
							aria-pressed={stageMode === mode}
							aria-label={modeLabel(mode)}
							aria-keyshortcuts="R"
							onclick={() => setStageMode(mode)}
							onpointerenter={(event) => {
								if (event.pointerType === 'mouse') showModeTip(mode);
							}}
							onpointerleave={hideModeTip}
							onfocus={(event) => {
								if (event.currentTarget.matches(':focus-visible')) showModeTip(mode);
							}}
							onblur={hideModeTip}
						>
							<svg viewBox="0 0 16 16" aria-hidden="true">
								{#if mode === 'inspect'}
									<circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 4 4" />
								{:else}
									<path
										d="M8 1.5v13M1.5 8h13M8 1.5 6 3.5M8 1.5l2 2M8 14.5l-2-2M8 14.5l2-2M1.5 8l2-2M1.5 8l2 2M14.5 8l-2-2M14.5 8l-2 2"
									/>
								{/if}
							</svg>
						</button>
					{/each}
					{#if stageMode === 'reposition' && resolvedFormat}
						<!-- on a page reposition places the picture; this hands the
						     gestures to the crop inside it -->
						<button
							class:active={cropInside}
							aria-pressed={cropInside}
							aria-label="crop inside the picture"
							title={CROP_INSIDE_TIP}
							onclick={() => setCropInside(!cropInside)}
						>
							<svg viewBox="0 0 16 16" aria-hidden="true">
								<path d="M4.5 1.5v10h10M1.5 4.5h10v10" />
							</svg>
						</button>
					{/if}
					{#if modeTip}
						<span class="stage-tip" aria-hidden="true">
							{modeLabel(modeTip)}
							<kbd>R</kbd>
						</span>
					{/if}
				</div>
			{/if}
			{#if stageMode === 'inspect' && inspectZoomed}
				<button
					class="view-reset"
					onclick={fitInspect}
					title="zoomed in ({inspectBadge}): click to see the whole sheet again (double-clicking the render does the same)"
				>
					⛶ fit <span class="view-badge">{inspectBadge}</span>
				</button>
			{:else if placing && !placementIsDefault}
				<button
					class="view-reset"
					onclick={resetView}
					title="this picture is {placementBadge} on the page: click to fit it to the page again, whole and centered"
				>
					⛶ fit page <span class="view-badge">{placementBadge}</span>
				</button>
			{:else if stageMode === 'reposition' && !placing && !viewIsDefault}
				<button
					class="view-reset"
					onclick={resetView}
					title="the input is reframed ({viewBadge}): click to go back to the full image (double-clicking the render does the same)"
				>
					⛶ full image <span class="view-badge">{viewBadge}</span>
				</button>
			{/if}
			{#if inputError && (showAdjustPreview || hatchReady || inputImage || videoSrc)}
				<!-- the input died while something is still on stage (a video that
				     decoded a few frames before failing leaves its last render up) —
				     the empty-stage hint can't show, so float the error over it -->
				<div class="input-error-card" role="alert">
					<button
						class="error-close"
						onclick={() => (inputError = null)}
						title="dismiss this message">×</button
					>
					{@render inputErrorContent(inputError)}
				</div>
			{/if}
		</main>

		<!-------------------------------------------------------------
			RIGHT PANE — layers + export
		-------------------------------------------------------------->
		<aside class="pane right" oninput={noteSettingsEdit} onchange={noteSettingsEdit}>
			<section class="panel-group">
				<div class="group-title">presets {@render picChip()}</div>
				<div class="preset-row">
					<select
						bind:value={selectedPreset}
						onchange={applySelectedPreset}
						title="apply a preset — replaces all settings and layers"
					>
						<option value="" disabled>apply a preset…</option>
						<optgroup label="built-in">
							{#each BUILTIN_PRESETS as preset (preset.name)}
								<option value={preset.name}>{preset.name}</option>
							{/each}
						</optgroup>
						{#if userPresets.length > 0}
							<optgroup label="saved in this browser">
								{#each userPresets as preset (preset.name)}
									<option value={preset.name}>{preset.name}</option>
								{/each}
							</optgroup>
						{/if}
					</select>
					<button
						class="icon-btn remove"
						onclick={deleteSelectedPreset}
						disabled={!isUserPreset}
						title="delete the selected preset from this browser">✕</button
					>
				</div>
				<div class="preset-row">
					<input
						type="text"
						class="preset-name"
						placeholder="preset name"
						bind:value={presetName}
						onkeydown={(event) => event.key === 'Enter' && savePreset()}
						title="name for the current settings — saved in this browser"
					/>
					<button
						class="preset-save"
						onclick={savePreset}
						disabled={!presetName.trim()}
						title="save the current settings and layers as a preset in this browser">+ save</button
					>
				</div>
				<div class="settings-io">
					<button
						onclick={exportSettings}
						title="download all current settings and layers as a JSON file">↓ export .json</button
					>
					<button
						onclick={() => settingsFileInput?.click()}
						title="load settings and layers from a previously exported JSON file"
						>↑ import .json</button
					>
				</div>
				{#if settingsNotice}
					<div class="settings-notice">{settingsNotice}</div>
				{/if}
			</section>

			<section class="panel-group">
				<div class="group-head">
					<div class="group-title">
						layers
						{@render picChip()}
						<span class="group-sub">· one per pen</span>
					</div>
					{@render sectionTools('layers')}
				</div>
				{#if layersDiceOpen}
					<div class="dice-config" role="group" aria-label="what the layers dice changes">
						<div class="dice-config-title">the dice changes</div>
						<div class="dice-chips">
							{#each LAYER_DICE_PARTS as part (part)}
								<label
									class="dice-chip"
									class:off={!layerPartApplies(part)}
									title={layerPartApplies(part)
										? LAYER_PART_LABELS[part].tip
										: 'a pen set comes as a whole, so this is not rolled'}
								>
									<input
										type="checkbox"
										checked={layersDice[part]}
										disabled={!layerPartApplies(part)}
										onchange={(event) => setLayersDice(part, event.currentTarget.checked)}
									/>
									{LAYER_PART_LABELS[part].label}
								</label>
							{/each}
						</div>
						<label class="dice-config-check" title={PEN_SETS_TIP}>
							<input
								type="checkbox"
								checked={layersDice.penSets}
								onchange={(event) => setLayersDice('penSets', event.currentTarget.checked)}
							/>
							only pen sets that exist
						</label>
					</div>
				{/if}
				{#each layers as layer, index (layer.id)}
					<div class="layer-card" class:disabled={!layer.enabled}>
						<div class="layer-row">
							<input
								type="checkbox"
								bind:checked={layer.enabled}
								title="include this layer in the render and export"
							/>
							<InkSwatchPicker
								color={layer.color}
								onpick={(hex, ink) => {
									layer.color = hex;
									// a layer is named after the pen that draws it (same
									// convention as the dice) — a custom hex has no pen name
									if (ink) layer.name = ink.name;
								}}
							/>
							<input
								class="layer-name"
								type="text"
								bind:value={layer.name}
								title="layer name — becomes the layer label in the exported SVG"
							/>
							<button
								class="icon-btn"
								onclick={() => moveLayer(layer.id, -1)}
								disabled={index === 0}
								title="move up — layers draw top to bottom">▲</button
							>
							<button
								class="icon-btn"
								onclick={() => moveLayer(layer.id, 1)}
								disabled={index === layers.length - 1}
								title="move down — layers draw top to bottom">▼</button
							>
							<button
								class="icon-btn remove"
								onclick={() => removeLayer(layer.id)}
								disabled={layers.length <= 1}
								title="remove layer">✕</button
							>
						</div>
						<details class="layer-settings">
							<summary title="channel, hatch angles and per-layer overrides">
								settings
								{#if overrideCount(layer) > 0}
									<span class="override-count"
										>{overrideCount(layer)} override{overrideCount(layer) > 1 ? 's' : ''}</span
									>
								{/if}
							</summary>
							<div class="layer-row">
								<label title="which image channel drives this layer's ink amount">
									channel
									<select bind:value={layer.channel}>
										{#each Object.entries(CHANNEL_LABELS) as [value, label] (value)}
											<option {value}>{label}</option>
										{/each}
									</select>
								</label>
							</div>
							<div
								class="layer-row"
								title="hatch direction range — each region picks an angle in this range based on its own shape"
							>
								<label>
									angle min°
									<input type="number" bind:value={layer.angleMin} min="-360" max="360" step="5" />
								</label>
								<label>
									angle max°
									<input type="number" bind:value={layer.angleMax} min="-360" max="360" step="5" />
								</label>
							</div>
							<div class="override-hint">
								below: empty = inherits the global lines value (<em>grey italic</em>)
							</div>
							<div class="layer-row">
								<label title="physical line width for this pen — empty inherits the global value">
									pen (mm)
									<input
										type="number"
										class:overridden={layer.penWidthMm !== null}
										bind:value={layer.penWidthMm}
										placeholder={String(params.penWidthMm)}
										min="0.05"
										max="5"
										step="0.05"
									/>
								</label>
							</div>
							<div class="layer-row">
								<label
									title="regions with less ink are left empty — empty inherits the global value"
								>
									threshold low
									<input
										type="number"
										class:overridden={layer.thresholdLow !== null}
										bind:value={layer.thresholdLow}
										placeholder={String(params.hatchThresholdLow)}
										min="0"
										max="1"
										step="0.01"
									/>
								</label>
								<label
									title="regions with more ink are left empty (1 = no cut) — empty inherits the global value"
								>
									threshold high
									<input
										type="number"
										class:overridden={layer.thresholdHigh !== null}
										bind:value={layer.thresholdHigh}
										placeholder={String(params.hatchThresholdHigh)}
										min="0"
										max="1"
										step="0.01"
									/>
								</label>
							</div>
							<div class="layer-row">
								<label title="densest allowed line spacing — empty inherits the global value">
									spacing min
									<input
										type="number"
										class:overridden={layer.spacingMinMm !== null}
										bind:value={layer.spacingMinMm}
										placeholder={String(params.spacingMinMm)}
										min="0.05"
										max="20"
										step="0.05"
									/>
								</label>
								<label title="sparsest line spacing — empty inherits the global value">
									spacing max
									<input
										type="number"
										class:overridden={layer.spacingMaxMm !== null}
										bind:value={layer.spacingMaxMm}
										placeholder={String(params.spacingMaxMm)}
										min="0.05"
										max="20"
										step="0.05"
									/>
								</label>
							</div>
							<div class="layer-row">
								<label
									title="perceptual weight on ink intensity before spacing — empty inherits the global value"
								>
									ink gamma
									<input
										type="number"
										class:overridden={layer.inkGamma !== null}
										bind:value={layer.inkGamma}
										placeholder={String(params.hatchGamma)}
										min="0.5"
										max="4"
										step="0.05"
									/>
								</label>
								<label
									title="coverage multiplier — above 1 pushes dark regions into overlapping lines; empty inherits the global value"
								>
									ink boost
									<input
										type="number"
										class:overridden={layer.inkBoost !== null}
										bind:value={layer.inkBoost}
										placeholder={String(params.inkBoost)}
										min="0.25"
										max="4"
										step="0.05"
									/>
								</label>
							</div>
							{#if overrideCount(layer) > 0}
								<button
									class="clear-overrides"
									onclick={() => clearOverrides(layer)}
									title="clear all overrides — every value inherits the global lines settings again"
								>
									↺ clear overrides
								</button>
							{/if}
						</details>
					</div>
				{/each}
				<div class="layers-actions">
					<button onclick={addLayer} title="add a new pen layer">+ add layer</button>
				</div>
			</section>

			<section class="panel-group">
				<div class="group-title">export</div>
				<label
					class="slider-row"
					title={resolvedFormat
						? 'the output format below sets the size — turn it off to size freely (your width setting is kept)'
						: 'target output width in millimeters — the height follows the image aspect'}
				>
					<span>width (mm)</span>
					<input
						type="range"
						min="10"
						max="1000"
						step="1"
						bind:value={params.outputWidthMm}
						use:inkRange={params.outputWidthMm}
						disabled={resolvedFormat !== null}
					/>
					<input
						type="number"
						min="10"
						max="1000"
						step="1"
						bind:value={params.outputWidthMm}
						disabled={resolvedFormat !== null}
					/>
				</label>
				<div
					class="fit-title"
					title={pageRequired
						? 'the page these pictures are placed on. Several pictures need one, so it can change but not go'
						: 'compose onto a fixed page instead: the render takes the shape of the page, the picture is placed on it (reposition moves, sizes and turns it), and the margin below is masked — click the active size again (or pick nothing in the list) to turn it off'}
				>
					output format
				</div>
				<div class="fit-pages">
					{#each QUICK_FORMATS as format (format.id)}
						<button
							class:active={outputFormatId === format.id}
							aria-pressed={outputFormatId === format.id}
							onclick={() => toggleQuickFormat(format.id)}
							disabled={!srcWidth}
							title={outputFormatId === format.id
								? pageRequired
									? `several pictures need a page: pick another size to change it`
									: `stop composing on ${format.id} — back to the free output width`
								: pageRequired
									? `move the plot to ${format.label}: every picture keeps its place`
									: `compose on ${format.label}, turned to match the input`}
						>
							{format.id}
						</button>
					{/each}
				</div>
				<div class="format-row">
					<select
						value={moreFormatValue}
						onchange={onMoreFormat}
						disabled={!srcWidth}
						title="more page sizes — and a custom one; picking the top entry turns the format off"
					>
						<option value="">more formats…</option>
						{#each MORE_FORMATS as format (format.id)}
							<option value={format.id}>{format.label}</option>
						{/each}
						<option value={CUSTOM_FORMAT_ID}>custom…</option>
					</select>
				</div>
				{#if outputFormatId === CUSTOM_FORMAT_ID}
					<div
						class="custom-size"
						title="custom page size in millimeters, as typed — no auto-turning"
					>
						<input
							type="number"
							min="20"
							max="2000"
							step="1"
							value={customFormat.w}
							onchange={(event) => {
								setCustomDim('w', event.currentTarget.valueAsNumber);
								event.currentTarget.value = String(customFormat.w);
							}}
						/>
						<span>×</span>
						<input
							type="number"
							min="20"
							max="2000"
							step="1"
							value={customFormat.h}
							onchange={(event) => {
								setCustomDim('h', event.currentTarget.valueAsNumber);
								event.currentTarget.value = String(customFormat.h);
							}}
						/>
						<span>mm</span>
					</div>
				{/if}
				{#if resolvedFormat}
					<label
						class="slider-row"
						title="masked margin — a band this wide around the page edge is kept clear of ink, whatever the composition puts there"
					>
						<span>margin (mm)</span>
						<input
							type="range"
							min="0"
							max="50"
							step="1"
							bind:value={params.fitMarginMm}
							use:inkRange={params.fitMarginMm}
						/>
						<input type="number" min="0" max="50" step="1" bind:value={params.fitMarginMm} />
					</label>
					<div class="format-info">
						<span title="page size — and the drawable area the masked margin leaves">
							page {fmtMm(resolvedFormat.wMm)} × {fmtMm(resolvedFormat.hMm)}
							{#if marginMmEff > 0}
								· drawable {fmtMm(resolvedFormat.wMm - 2 * marginMmEff)} × {fmtMm(
									resolvedFormat.hMm - 2 * marginMmEff
								)}
							{/if}
							mm
						</span>
						{#if resolvedFormat.orientable}
							<button
								class="icon-btn"
								onclick={flipOrientation}
								title="turn the page (portrait ⇄ landscape)"
							>
								⇄
							</button>
						{/if}
					</div>
				{/if}
				<div class="export-actions">
					<button
						class="primary-btn"
						onclick={downloadSvg}
						disabled={!allHatched || status.busy}
						title="download a plottable SVG — one layer group per pen"
					>
						↓ SVG
					</button>
					<button
						class="primary-btn"
						onclick={downloadPng}
						disabled={!allHatched || status.busy}
						title="download the current render as a PNG"
					>
						↓ PNG
					</button>
				</div>
				{#if videoSrc}
					<div class="seq-block">
						<div
							class="seq-title"
							title="render every frame in the selected range and download them as one zip"
						>
							frame sequence
						</div>
						<div class="seq-formats">
							<label title="one plottable SVG per frame — filesize follows the line count">
								<input type="checkbox" bind:checked={video.exportSvg} /> svg
							</label>
							<label title="one rendered image per frame">
								<input type="checkbox" bind:checked={video.exportRaster} /> image
							</label>
							<select
								bind:value={video.rasterFormat}
								disabled={!video.exportRaster}
								title="image format — jpeg/webp trade quality for much smaller files, png is lossless"
							>
								<option value="png">png</option>
								<option value="jpeg">jpeg</option>
								<option value="webp">webp</option>
							</select>
						</div>
						{#if video.exportRaster}
							<label
								class="slider-row"
								title="jpeg/webp encoder quality — lower means smaller files; png ignores it"
							>
								<span>quality</span>
								<input
									type="range"
									min="0.05"
									max="1"
									step="0.05"
									bind:value={video.rasterQuality}
									use:inkRange={video.rasterQuality}
									disabled={video.rasterFormat === 'png'}
								/>
								<input
									type="number"
									min="0.05"
									max="1"
									step="0.05"
									bind:value={video.rasterQuality}
									disabled={video.rasterFormat === 'png'}
								/>
							</label>
							<label
								class="slider-row"
								title="image size relative to the video resolution — the main filesize lever"
							>
								<span>scale</span>
								<input
									type="range"
									min="0.1"
									max="1"
									step="0.05"
									bind:value={video.rasterScale}
									use:inkRange={video.rasterScale}
								/>
								<input type="number" min="0.1" max="1" step="0.05" bind:value={video.rasterScale} />
							</label>
						{/if}
						{#if exporting.running}
							<div class="seq-progress">
								<div class="seq-progress-bar">
									<div
										class="seq-progress-fill"
										style={`width: ${(exporting.done / Math.max(exporting.total, 1)) * 100}%`}
									></div>
								</div>
								<span class="seq-progress-text"
									>{exporting.done}/{exporting.total} · {(exporting.bytes / (1024 * 1024)).toFixed(
										1
									)}MB</span
								>
								<button
									class="icon-btn remove"
									onclick={() => (exporting.cancel = true)}
									title="stop the export — nothing is downloaded">✕</button
								>
							</div>
						{:else}
							<button
								class="primary-btn"
								onclick={exportSequence}
								disabled={!allHatched ||
									status.busy ||
									videoRange.count === 0 ||
									(!video.exportSvg && !video.exportRaster)}
								title="render every frame in the selected range with the current settings and download the sequence as one zip"
							>
								↓ export {videoRange.count} frame{videoRange.count === 1 ? '' : 's'} (.zip)
							</button>
						{/if}
					</div>
				{/if}
				<div class="stats">
					{#if status.busy}
						<div class="stat-row wide"><span class="busy-dot"></span> computing…</div>
					{:else if cellGrid}
						<div
							class="stat-row"
							title="sampling grid the image is reduced to (cells across × down)"
						>
							<svg viewBox="0 0 16 16" aria-hidden="true">
								<rect x="1.5" y="1.5" width="13" height="13" rx="1" />
								<path d="M5.8 1.5v13M10.2 1.5v13M1.5 5.8h13M1.5 10.2h13" />
							</svg>
							<span class="stat-label">grid</span>
							<span class="stat-value">{cellGrid.cols}×{cellGrid.rows}</span>
						</div>
						<div
							class="stat-row"
							title="tonal regions found by segmentation, across all enabled layers"
						>
							<svg viewBox="0 0 16 16" aria-hidden="true">
								<circle cx="6" cy="6.2" r="4.2" />
								<circle cx="10.8" cy="10.6" r="3.2" />
							</svg>
							<span class="stat-label">regions</span>
							<span class="stat-value">{status.regions}</span>
						</div>
						<div class="stat-row" title="hatch lines drawn, across all enabled layers">
							<svg viewBox="0 0 16 16" aria-hidden="true">
								<path d="M2 7 7 2M2 12 12 2M4.5 14.5 14.5 4.5M9.5 14.5 14.5 9.5" />
							</svg>
							<span class="stat-label">lines</span>
							<span class="stat-value">{status.lines}</span>
						</div>
						<div
							class="stat-row"
							title="time your browser needed to compute this render (segmentation + hatching) — not plotting time"
						>
							<svg viewBox="0 0 16 16" aria-hidden="true">
								<path d="M9 1.5 3.5 9h4L6.8 14.5 12.5 7h-4z" />
							</svg>
							<span class="stat-label">render</span>
							<span class="stat-value">{(status.segMs + status.hatchMs).toFixed(0)}ms</span>
						</div>
						<div class="stat-row wide" title={plotTimeTip}>
							<svg viewBox="0 0 16 16" aria-hidden="true">
								<circle cx="8" cy="8" r="6.3" />
								<path d="M8 4.4V8l2.6 1.6" />
							</svg>
							<span class="stat-label">plot time</span>
							<span class="stat-value">
								{#if plotEstimate}~{formatPlotTime(plotEstimate.seconds)}{:else}—{/if}
							</span>
						</div>
					{:else}
						<div class="stat-row wide">waiting for an image</div>
					{/if}
				</div>
				<details class="plotter-settings">
					<summary title="motion profile behind the plot time estimate — for power users">
						plotter settings
					</summary>
					<p class="plotter-hint">
						motion profile for the plot time estimate, mirroring saxi's plan options — match it to
						your machine setup
					</p>
					{#each PLOTTER_FIELDS as field (field.id)}
						<label class="plotter-row" title={field.tip}>
							<span>{field.label}</span>
							<input
								type="number"
								min={field.min}
								step={field.step}
								bind:value={plotter[field.id]}
							/>
						</label>
					{/each}
					<button
						class="plotter-reset"
						onclick={resetPlotter}
						title="restore the default plotter profile"
					>
						↺ default profile
					</button>
				</details>
				<div class="order-block">
					<button
						class="order-btn"
						onclick={orderPlot}
						disabled={!allHatched || status.busy || exporting.running}
						title="have this exact design plotted with real pens and shipped to you — I check every file before any ink hits paper"
					>
						⚡ order this plot
					</button>
					<div class="order-sub">
						real ink on paper, shipped to you —
						{#if orderLiveQuote}for <b>€{orderLiveQuote.totalEur}</b>{:else}from €{ORDER_FROM_EUR}{/if},
						shipping included
					</div>
				</div>
			</section>

			<div class="spacer"></div>
			<BrandFooter />
		</aside>
	</div>

	<input
		bind:this={fileInput}
		type="file"
		accept="image/*,video/*"
		style="display: none;"
		onchange={(event) => openFile(event.currentTarget.files)}
	/>

	{#if videoSrc}
		<!-- hidden decoder — frames are seeked out of it into the pipeline -->
		<video
			bind:this={videoEl}
			class="hidden-video"
			src={videoSrc}
			preload="auto"
			muted
			playsinline
			onloadedmetadata={onVideoMetadata}
			onerror={onVideoError}
		>
			<track kind="captions" />
		</video>
	{/if}

	<input
		bind:this={settingsFileInput}
		type="file"
		accept="application/json,.json"
		style="display: none;"
		onchange={(event) => {
			importSettings(event.currentTarget.files);
			event.currentTarget.value = '';
		}}
	/>

	<!-- the inquiry's opt-out, shown on both steps that start one -->
	{#snippet inquiryDesignOptIn()}
		<label class="order-optin">
			<input type="checkbox" bind:checked={inquiryWithDesign} disabled={orderUploading} />
			<span>
				send my design along
				<small>the plot file (.svg) with the lines to draw, never your image</small>
			</span>
		</label>
	{/snippet}

	{#if orderDialog !== 'closed' && orderCheck}
		<div class="order-overlay">
			<div
				class="order-dialog"
				class:order-dialog-form={orderDialog === 'form'}
				class:order-dialog-blocked={orderDialog === 'form' && orderEmbedStatus === 'blocked'}
				role="dialog"
				aria-modal="true"
				aria-label={orderDialogTitle}
			>
				{#if orderDialog === 'summary' && orderQuote}
					<div class="order-title">{orderDialogTitle}</div>
					<div class="order-rows">
						<div class="order-row">
							<span>design</span>
							<span
								>{Math.round(orderCheck.widthMm)} × {Math.round(orderCheck.heightMm)} mm on {orderQuote.tier}</span
							>
						</div>
						<div class="order-row">
							<span>pens</span>
							<span
								>{orderCheck.pens
									.map((pen) => `${pen.pen?.name} ${pen.widthMm}mm`)
									.join(' · ')}</span
							>
						</div>
						<div class="order-row">
							<span>plot time</span>
							<span>{plotEstimate ? `~${formatPlotTime(plotEstimate.seconds)}` : '—'}</span>
						</div>
						<div class="order-row total">
							<span>price</span>
							<span><b>{orderQuote.totalEur} €</b> — shipping included</span>
						</div>
					</div>
					{#if videoSrc}
						<p class="order-note">
							a video is loaded — this orders the current frame as a single plot.
						</p>
					{/if}
					<p class="order-note">
						ordering sends only the plot file (.svg) — the lines to draw — never your image. it goes
						straight into my plot queue. want your own copy? the ↓ SVG button exports the same file.
					</p>
					<div class="order-actions">
						<button onclick={closeOrderDialog}>not now</button>
						<button class="order-confirm" onclick={confirmOrder} disabled={orderUploading}
							>{orderUploading ? 'sending your plot…' : '⚡ continue to order'}</button
						>
					</div>
					<p class="order-note order-alt">
						not sure yet?
						<button
							class="order-link-btn"
							onclick={() => (orderDialog = 'ask')}
							disabled={orderUploading}>talk it through with me first</button
						>. it's free, and you can still order after.
					</p>
				{:else if orderDialog === 'ask'}
					<div class="order-title">{orderDialogTitle}</div>
					<p class="order-note">
						tell me what you'd like to change or ask about: inks, paper, size, the image itself,
						anything. I'll reply by email, and if you'd rather talk, we can set up a short call. the
						chat is free, and you can still order this design afterwards.
					</p>
					{@render inquiryDesignOptIn()}
					<div class="order-actions">
						<button onclick={() => (orderDialog = 'summary')} disabled={orderUploading}>back</button
						>
						<button class="order-confirm" onclick={startInquiry} disabled={orderUploading}
							>{orderUploading ? 'sending your design…' : '✉ continue'}</button
						>
					</div>
				{:else if orderDialog === 'form'}
					<div class="order-form-head">
						<div class="order-title">{orderDialogTitle}</div>
						<button class="order-close" onclick={closeOrderDialog} aria-label="close the form"
							>✕</button
						>
					</div>
					{#if orderFormId === ORDER_FORM_ID && !orderUploaded}
						<p class="order-note">
							the automatic upload didn't work here, so your plot file <b>{orderFileName}</b> just downloaded
							— attach it where the form asks for your .svg.
						</p>
					{:else if orderFormId === INQUIRY_FORM_ID && orderFields.design && !orderUploaded}
						<p class="order-note">
							your design didn't make it through this time. if it matters, export it with ↓ SVG and
							attach it in the form.
						</p>
					{/if}
					<TallyEmbed
						formId={orderFormId}
						fields={orderFields}
						title={orderFormId === INQUIRY_FORM_ID ? 'RSTR inquiry form' : 'RSTR order form'}
						onclose={closeOrderDialog}
						bind:status={orderEmbedStatus}
					/>
				{:else if orderCheck.pens.length === 0}
					<div class="order-title">{orderDialogTitle}</div>
					<p class="order-note">
						every layer is switched off, so there are no lines to draw. turn at least one back on,
						then order away.
					</p>
					<div class="order-actions">
						<button onclick={closeOrderDialog}>got it</button>
					</div>
				{:else}
					<div class="order-title">{orderDialogTitle}</div>
					<p class="order-note">
						instant orders stick to what my machine and pen shelf do out of the box:
					</p>
					<ul class="order-limits">
						<li class:issue={orderCheck.tier === null}>
							<b>up to A3</b> with a {ORDER_MARGIN_MM}mm margin — this design is
							{Math.round(orderCheck.widthMm)} × {Math.round(orderCheck.heightMm)} mm{orderCheck.tier ===
							null
								? ' (too big)'
								: ''}
						</li>
						<li class:issue={orderCheck.pens.some((pen) => !pen.pen)}>
							<b>inks I stock:</b>
							{ORDER_PEN_SHELF.map(
								(ink) => `${ink.name} (${ink.widths.map((w) => `${w}mm`).join(' / ')})`
							).join(' · ')}
							{#if orderCheck.pens.some((pen) => !pen.pen)}
								— no match for {orderCheck.pens
									.filter((pen) => !pen.pen)
									.map((pen) => `${pen.layerName} (${pen.color} @ ${pen.widthMm}mm)`)
									.join(', ')}
							{/if}
						</li>
					</ul>
					<p class="order-note">
						outside those limits I'm happy to see what I can do. tell me what you're after and we'll
						work it out together. the chat is free.
					</p>
					{@render inquiryDesignOptIn()}
					<div class="order-actions">
						<button onclick={closeOrderDialog} disabled={orderUploading}>not now</button>
						<button class="order-confirm" onclick={startInquiry} disabled={orderUploading}
							>{orderUploading ? 'sending your design…' : '✉ ask me about it'}</button
						>
					</div>
					<p class="order-note order-alt">
						rather fix it yourself? apply a built-in preset, or roll the dice with "stick to
						built-in presets" on, and pick an output format up to A3. then order away.
					</p>
				{/if}
			</div>
		</div>
	{/if}

	{#if rngDebugAvailable}
		<!-- rng debug (dev tool): chip + lazy-loaded panel, see $lib/components/rngdebug -->
		<button
			class="rng-debug-chip"
			onclick={() => (rngDebugOpen = !rngDebugOpen)}
			title="rng debug — dev tool: edit the dice's curves, strategies and profiles"
		>
			🎲 rng
		</button>
		{#if rngDebugOpen}
			{#await import('$lib/components/rngdebug/RngDebugPanel.svelte') then Panel}
				<Panel.default
					onclose={() => (rngDebugOpen = false)}
					onroll={rollWholeLook}
					onrollsection={rollSection}
					onapplysettings={(settings) => {
						applySettings(settings);
						selectedPreset = '';
					}}
				/>
			{/await}
		{/if}
	{/if}
</div>

<svelte:window onkeydown={onWindowKeyDown} />

<style>
	@font-face {
		font-family: 'mono-bold';
		src: url('/fonts/ibm-plex-mono-bold.woff2') format('woff2');
		font-weight: normal;
		font-style: normal;
		font-display: swap;
	}

	@font-face {
		font-family: 'mono-light';
		src: url('/fonts/ibm-plex-mono-light.woff2') format('woff2');
		font-weight: normal;
		font-style: normal;
		font-display: swap;
	}

	@font-face {
		font-family: 'serif-text';
		src: url('/fonts/ibm-plex-serif-regular.woff2') format('woff2');
		font-weight: normal;
		font-style: normal;
		font-display: swap;
	}

	/* Full-viewport app shell in the d17e.dev brand. The UI itself stays
	   neutral (inks and greys) so the art can shine; the brand CMY lives in
	   the artwork and the default pens. */
	.app {
		/* d17e.dev palette */
		--ink: #1a202c;
		--ink-soft: #2d3748;
		--bg: #fdfaff;
		--border: #e1e4e8;
		--muted: #60739f;
		--muted-light: #eef1f6;

		position: fixed;
		inset: 0;
		z-index: 200;
		display: flex;
		flex-direction: column;
		background: var(--bg);
		color: var(--ink);
		font-family: 'mono-light', monospace;
		font-size: 0.8rem;
	}

	/* neutralize the root layout's global button styling inside the app */
	.app button {
		font-family: 'mono-bold', monospace !important;
		font-size: 0.75rem !important;
		transition: all 0.1s ease;
	}

	.app button:hover:not(:disabled) {
		background-color: var(--muted-light) !important;
	}

	.app button:active:not(:disabled) {
		transform: scale(0.95);
	}

	.app :focus-visible {
		outline: var(--muted) dashed 1px;
	}

	/* neutral checkboxes; single-value sliders are custom-drawn via the
	   inkRange action (app.css) — accent-color stays as a fallback */
	.app input[type='range'],
	.app input[type='checkbox'] {
		accent-color: var(--ink);
	}

	.spacer {
		flex: 1;
	}

	/* ------------------------------------------------- workspace */

	.workspace {
		flex: 1;
		display: flex;
		min-height: 0;
		/* size container for the mobile stage height (cqw sees the true
		   content width, unlike 100vw which includes scrollbars) */
		container-type: inline-size;
	}

	.pane {
		width: 272px;
		flex-shrink: 0;
		overflow-y: auto;
		padding: 0.75rem;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.pane.left {
		border-right: 1px solid var(--border);
	}

	.pane.right {
		border-left: 1px solid var(--border);
	}

	.panel-group {
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
	}

	.panel-group + .panel-group {
		border-top: 1px solid var(--border);
		padding-top: 0.75rem;
	}

	.group-title {
		font-family: 'mono-bold', monospace;
		font-size: 0.72rem;
		text-transform: uppercase;
		letter-spacing: 0.08em;
	}

	/* ------------------------------------------------- section tools */

	/* a section title with its tools (undo, reset, dice) on the right */
	.group-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.4rem;
		/* the tools come and go: the title row keeps their height either way */
		min-height: 1.25rem;
	}

	/* the title gives way to the tools, never the other way round */
	.group-head .group-title {
		min-width: 0;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.group-sub {
		font-family: 'mono-light', monospace;
		font-size: 0.66rem;
		letter-spacing: 0.04em;
		color: var(--muted);
	}

	.group-tools {
		display: flex;
		align-items: center;
		gap: 0.1rem;
		flex-shrink: 0;
	}

	.tool-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 1.25rem;
		height: 1.25rem;
		flex-shrink: 0;
		padding: 0;
		border: none;
		border-radius: 4px;
		background: none;
		color: var(--muted);
		cursor: pointer;
	}

	.tool-btn.dice,
	.tool-btn:hover,
	.tool-btn.open {
		color: var(--ink);
	}

	.tool-btn.open {
		background: var(--muted-light);
	}

	.tool-btn svg {
		width: 14px;
		height: 14px;
	}

	/* a dice inside a row's label cell (hand-drawn variation) */
	.label-with-dice {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.2rem;
	}

	.tool-btn.mini svg {
		width: 12px;
		height: 12px;
	}

	/* a lockable row's name: a button that toggles the lock. The padlock sits
	   in the pane's left gutter so the names keep their column. */
	.row-label {
		position: relative;
		min-width: 0;
		padding: 0;
		border: none;
		background: none;
		color: var(--muted);
		text-align: left;
		line-height: inherit;
		cursor: pointer;
	}

	/* .app button sets the bold face and a hover fill on every button */
	.app .row-label {
		font-family: 'mono-light', monospace !important;
		font-size: 0.68rem !important;
	}

	.app .row-label:hover:not(:disabled) {
		background: none !important;
		color: var(--ink);
	}

	.app .row-label:active:not(:disabled) {
		transform: none;
	}

	.row-label.locked {
		color: var(--ink);
	}

	.lock-glyph {
		position: absolute;
		left: -0.66rem;
		top: 50%;
		width: 0.56rem;
		height: 0.56rem;
		transform: translateY(-50%);
		opacity: 0;
	}

	.row-label:hover .lock-glyph,
	.row-label:focus-visible .lock-glyph {
		opacity: 0.5;
	}

	.row-label.locked .lock-glyph {
		opacity: 1;
	}

	/* no hover to reveal it on touch: keep the open padlock faintly in view */
	@media (hover: none) {
		.row-label:not(.locked) .lock-glyph {
			opacity: 0.3;
		}
	}

	/* what the layers dice may change — opens under the section title */
	.dice-config {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		padding: 0.45rem 0.5rem;
		border: 1px solid var(--border);
		border-radius: 6px;
		background: #fff;
	}

	.dice-config-title {
		font-size: 0.66rem;
		color: var(--muted);
	}

	.dice-chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem;
	}

	.dice-chip {
		position: relative;
		padding: 0.08rem 0.45rem;
		border: 1px solid var(--border);
		border-radius: 999px;
		background: #fff;
		color: var(--muted);
		font-size: 0.66rem;
		cursor: pointer;
		user-select: none;
	}

	/* the checkbox carries state and keyboard focus; the pill is its face */
	.dice-chip input {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: 0;
		opacity: 0;
		pointer-events: none;
	}

	.dice-chip:has(input:checked) {
		border-color: var(--ink);
		background: var(--ink);
		color: #fff;
	}

	.dice-chip:has(input:focus-visible) {
		outline: var(--muted) dashed 1px;
		outline-offset: 1px;
	}

	/* not in play (a pen set is rolled whole): shown unticked whatever it holds */
	.dice-chip.off {
		border-color: var(--border);
		background: #fff;
		color: var(--muted);
		opacity: 0.4;
		cursor: default;
	}

	.dice-config-check {
		display: flex;
		align-items: center;
		gap: 0.3rem;
		font-size: 0.66rem;
		color: var(--muted);
		cursor: pointer;
		line-height: 1.25;
	}

	/* ------------------------------------------------- stage */

	.stage {
		position: relative;
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 0.75rem;
		overflow: hidden;
		/* keep one-finger page scrolling and drop only double-tap zoom, so a
		   double-tap reaches the stage (zoom in or out, reset the crop);
		   two-finger gestures are claimed in JS (non-passive touchstart)
		   before the browser pinch-zooms */
		touch-action: manipulation;
		/* size container so the render surfaces below can contain-fit the
		   available space (cqw/cqh measure the content box, padding already
		   excluded); the stage's own size never depends on its contents */
		container-type: size;
	}

	.stage.drag-active {
		outline: 2px dashed var(--muted);
		outline-offset: -6px;
	}

	.render {
		max-width: 100%;
		max-height: 100%;
		width: auto;
		height: auto;
		background: #fffef7;
		box-shadow:
			0 2px 6px rgba(96, 115, 159, 0.25),
			0 8px 24px rgba(96, 115, 159, 0.2);
	}

	/* Fill the stage: without this, a small input sits at its native pixel
	   size in a sea of empty stage (max-width/height only ever shrink).
	   Contain-fit against the stage's content box instead, upscaling small
	   sources too. Sizing the element itself (height keeps the intrinsic
	   ratio) — rather than object-fit letterboxing — keeps the element box
	   equal to the visible render, so the paper shadow hugs it and the crop
	   gestures' clientToFrame mapping stays a plain rect scale. */
	@supports (width: 1cqh) {
		.render {
			max-width: none;
			max-height: none;
			width: min(100cqw, calc(100cqh / var(--stage-aspect, 0.75)));
		}
	}

	.render.hidden {
		display: none;
	}

	/* inspect zoom: every render surface takes the same translate + scale
	   from its fitted box's corner, and the stage clips what leaves it */
	.render {
		transform-origin: 0 0;
	}

	/* an eased jump (fit, double-click zoom); gestures move it directly */
	.render.animating {
		transition: transform 0.18s ease-out;
	}

	@media (prefers-reduced-motion: reduce) {
		.render.animating {
			transition: none;
		}
	}

	/* the zoomed lines redrawn at screen resolution: covers the stage, sits
	   over the render surfaces and under the chips */
	.sharp {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		z-index: 1;
		transform-origin: 0 0;
		pointer-events: none;
	}

	.sharp.hidden {
		display: none;
	}

	.render.placeholder {
		border-radius: 0;
		opacity: 0.9;
	}

	/* the render is directly manipulable, and the cursor says how: zoom in
	   on the whole sheet, drag a zoomed one around (anywhere on the stage),
	   move the input in reposition mode */
	.stage.inspect .render.grabbable {
		cursor: zoom-in;
	}

	.stage.inspect.zoomed,
	.stage.inspect.zoomed .render.grabbable {
		cursor: grab;
	}

	.stage.reposition .render.grabbable {
		cursor: move;
	}

	/* spelled out per mode so it outranks the mode cursors above */
	.stage.inspect.zoomed.panning,
	.stage.inspect.zoomed.panning .render.grabbable,
	.stage.reposition.panning,
	.stage.reposition.panning .render.grabbable {
		cursor: grabbing;
	}

	/* inspect | reposition: a pair of icon keys, the mode that is on pressed
	   in like the page-format toggles */
	.stage-modes {
		position: absolute;
		top: 1rem;
		left: 1rem;
		z-index: 2;
		display: flex;
		border-radius: 8px;
		box-shadow: 0 2px 6px rgba(96, 115, 159, 0.15);
	}

	.stage-modes button {
		position: relative;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 0.45rem 0.6rem;
		border: 1px solid var(--border);
		background: rgba(255, 255, 255, 0.88);
		-webkit-backdrop-filter: blur(6px);
		backdrop-filter: blur(6px);
		color: var(--ink);
		cursor: pointer;
	}

	.stage-modes button:first-of-type {
		border-radius: 8px 0 0 8px;
	}

	.stage-modes button:not(:first-of-type) {
		border-left: none;
	}

	.stage-modes button:last-of-type {
		border-radius: 0 8px 8px 0;
	}

	/* the selected picture on its page: outline and handles, drawn over the
	   render surface on show and under the chips */
	.place-overlay {
		position: absolute;
		z-index: 1;
		overflow: visible;
		pointer-events: none;
		transform-origin: 0 0;
	}

	.place-overlay.animating {
		transition: transform 0.18s ease-out;
	}

	.place-overlay polygon,
	.place-overlay line,
	.place-overlay circle {
		fill: none;
		vector-effect: non-scaling-stroke;
	}

	.place-overlay .halo {
		stroke: rgba(255, 255, 255, 0.85);
		stroke-width: 3.5px;
	}

	.place-overlay .frame,
	.place-overlay .arm {
		stroke: var(--muted);
		stroke-width: 1.5px;
	}

	.place-overlay .other {
		stroke: var(--muted);
		stroke-width: 1px;
		stroke-dasharray: 3 3;
		opacity: 0.7;
	}

	.place-overlay .handle {
		fill: #fff;
		stroke: var(--ink);
		stroke-width: 1.5px;
	}

	.place-overlay .handle.turn {
		fill: var(--ink);
	}

	.pic-chip {
		display: inline-block;
		min-width: 1.05rem;
		padding: 0 0.25rem;
		margin-left: 0.15rem;
		border-radius: 999px;
		background: var(--ink);
		color: #fff;
		font-family: 'mono-bold', monospace;
		font-size: 0.6rem;
		line-height: 1.05rem;
		letter-spacing: 0;
		text-align: center;
		vertical-align: 0.08em;
	}

	.stage-modes button:hover {
		background: var(--muted-light);
	}

	.stage-modes button.active {
		background: var(--ink);
		border-color: var(--ink);
		color: var(--bg);
	}

	.stage-modes button.active:hover {
		background: var(--ink-soft);
	}

	.stage-modes svg {
		width: 1rem;
		height: 1rem;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.4;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	/* the input is reframed: a dot on the key that leads to the crop */
	.stage-modes button.reframed::after {
		content: '';
		position: absolute;
		top: 0.22rem;
		right: 0.22rem;
		width: 0.32rem;
		height: 0.32rem;
		border-radius: 50%;
		background: var(--muted);
	}

	.stage-modes button.reframed.active::after {
		background: var(--bg);
	}

	/* the icon keys' label: under the pair, left edges aligned */
	.stage-tip {
		position: absolute;
		top: calc(100% + 0.4rem);
		left: 0;
		display: flex;
		align-items: baseline;
		gap: 0.45rem;
		width: max-content;
		max-width: min(22rem, calc(100cqw - 0.5rem));
		padding: 0.3rem 0.55rem;
		border-radius: 6px;
		background: var(--ink);
		color: var(--bg);
		font-size: 0.72rem;
		line-height: 1.35;
		pointer-events: none;
		box-shadow: 0 2px 6px rgba(26, 32, 44, 0.25);
	}

	.stage-tip kbd {
		padding: 0 0.3rem;
		border: 1px solid rgba(253, 250, 255, 0.4);
		border-radius: 3px;
		font-family: 'mono-light', monospace;
		font-size: 0.66rem;
	}

	/* a key hint is no use without keys */
	@media (hover: none) {
		.stage-tip kbd {
			display: none;
		}
	}

	/* shows while zoomed in (back to the whole sheet) or, in reposition
	   mode, while the input is reframed (back to the full image) */
	.view-reset {
		position: absolute;
		top: 1rem;
		right: 1rem;
		z-index: 2;
		display: flex;
		align-items: center;
		gap: 0.4rem;
		padding: 0.35rem 0.6rem;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: rgba(255, 255, 255, 0.88);
		-webkit-backdrop-filter: blur(6px);
		backdrop-filter: blur(6px);
		box-shadow: 0 2px 6px rgba(96, 115, 159, 0.15);
		color: var(--ink);
		cursor: pointer;
	}

	.view-badge {
		font-family: 'mono-light', monospace;
		color: var(--muted);
	}

	.dropzone-hint {
		text-align: center;
		color: var(--muted);
		padding: 4rem 2rem;
		border: 2px dashed var(--border);
		border-radius: 8px;
	}

	.hint-title {
		font-family: 'mono-bold', monospace;
		font-size: 1.3rem;
		margin: 0;
	}

	.hint-sub {
		font-family: 'serif-text', serif;
		font-size: 0.85rem;
		margin: 0.4rem 0 0;
	}

	.dropzone-error {
		border-color: #e63946;
		max-width: 34rem;
	}

	.dropzone-error .hint-title {
		color: #e63946;
		overflow-wrap: anywhere;
	}

	.dropzone-error a {
		color: inherit;
	}

	.hint-code {
		display: inline-block;
		margin-top: 0.5rem;
		padding: 0.2rem 0.5rem;
		font-family: 'mono-light', monospace;
		font-size: 0.7rem;
		background: rgba(26, 32, 44, 0.04);
		border: 1px solid var(--border);
		border-radius: 4px;
		user-select: all;
		overflow-wrap: anywhere;
	}

	/* same overlay treatment as the timeline, anchored top instead of bottom */
	.input-error-card {
		position: absolute;
		top: 0.75rem;
		left: 50%;
		transform: translateX(-50%);
		z-index: 3;
		max-width: min(34rem, calc(100% - 1.5rem));
		padding: 0.7rem 2rem 0.8rem;
		text-align: center;
		border: 1px solid #e63946;
		border-radius: 8px;
		background: rgba(255, 255, 255, 0.92);
		-webkit-backdrop-filter: blur(6px);
		backdrop-filter: blur(6px);
		box-shadow: 0 2px 6px rgba(96, 115, 159, 0.15);
	}

	.input-error-card .hint-title {
		color: #e63946;
		font-size: 0.95rem;
		overflow-wrap: anywhere;
	}

	.input-error-card .hint-sub {
		font-size: 0.78rem;
	}

	.input-error-card a {
		color: inherit;
	}

	.error-close {
		position: absolute;
		top: 0.2rem;
		right: 0.2rem;
		width: 1.4rem;
		height: 1.4rem;
		padding: 0;
		border: none;
		background: none;
		color: var(--muted);
		font-family: 'mono-bold', monospace;
		font-size: 0.9rem;
		line-height: 1;
		cursor: pointer;
	}

	.error-close:hover {
		color: var(--ink);
	}

	/* ------------------------------------------------- image picker */

	.image-picker {
		display: flex;
		gap: 0.5rem;
		align-items: stretch;
	}

	.thumb {
		padding: 0;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: #fff;
		cursor: pointer;
		overflow: hidden;
		width: 64px;
		height: 64px;
		flex-shrink: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		font-size: 1.2rem !important;
		color: var(--muted);
		/* held down to preview — no scroll grab, text select or long-press
		   image callout while the finger stays on it */
		touch-action: none;
		user-select: none;
		-webkit-user-select: none;
		-webkit-touch-callout: none;
	}

	.thumb img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		border-radius: 0;
		pointer-events: none;
	}

	.browse-btn {
		flex: 1;
		min-width: 0;
		border: 1px dashed var(--border);
		border-radius: 8px;
		background: #fff;
		cursor: pointer;
		color: var(--ink);
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 0.2rem;
		padding: 0.4rem;
	}

	.browse-btn:hover {
		border-color: var(--muted);
	}

	.browse-sub {
		font-family: 'serif-text', serif;
		font-size: 0.66rem;
		color: var(--muted);
		font-weight: normal;
	}

	/* ------------------------------------------------- controls */

	.slider-row {
		display: grid;
		grid-template-columns: 6rem 1fr 3.2rem;
		align-items: center;
		gap: 0.35rem;
		color: var(--muted);
	}

	.slider-row > span {
		font-size: 0.68rem;
	}

	.slider-row input[type='range'] {
		width: 100%;
		min-width: 0;
	}

	.slider-row input[type='number'] {
		width: 100%;
		box-sizing: border-box;
		padding: 0.1rem 0.2rem;
		border: 1px solid var(--border);
		border-radius: 4px;
		background: #fff;
		color: var(--ink);
		font-family: 'mono-light', monospace;
		font-size: 0.68rem;
	}

	.cutout {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
	}
	.cutout .check-row.off {
		opacity: 0.5;
		cursor: default;
	}
	.cutout-size {
		margin-left: auto;
		font-family: 'mono-bold', monospace;
		font-size: 0.6rem;
		white-space: nowrap;
	}
	.cutout-note {
		margin: 0;
		font-family: 'serif-text', serif;
		font-size: 0.66rem;
		line-height: 1.35;
		color: var(--muted);
	}
	.cutout-error {
		color: #c53030;
	}
	/* an inline action that reads as a link; .app button forces the font */
	.cutout-note .link-btn {
		display: inline;
		padding: 0;
		border: 0;
		background: none;
		color: var(--ink);
		font-family: inherit !important;
		font-size: inherit !important;
		text-decoration: underline;
		cursor: pointer;
	}
	.cutout .select-row > span {
		width: 6rem;
		flex-shrink: 0;
		font-size: 0.68rem;
	}
	.seq-progress-bar.pulse .seq-progress-fill {
		animation: cutout-pulse 1.1s ease-in-out infinite alternate;
	}
	@keyframes cutout-pulse {
		from {
			opacity: 0.35;
		}
		to {
			opacity: 0.9;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.seq-progress-bar.pulse .seq-progress-fill {
			animation: none;
			opacity: 0.6;
		}
	}
	.check-row {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		color: var(--muted);
		font-size: 0.68rem;
		cursor: pointer;
		line-height: 1.7;
		margin-top: 0.5rem;
	}

	.select-row {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		color: var(--muted);
	}

	.select-row > .row-label {
		width: 6rem;
		flex-shrink: 0;
	}

	.select-row select {
		flex: 1;
		min-width: 0;
		padding: 0.15rem 0.25rem;
		border: 1px solid var(--border);
		border-radius: 4px;
		background: #fff;
		color: var(--ink);
		font-family: inherit;
		font-size: 0.72rem;
	}

	/* ------------------------------------------------- spacing dual range */

	.spacing-control {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		color: var(--muted);
	}

	.spacing-head {
		display: grid;
		grid-template-columns: 1fr 3.2rem auto 3.2rem;
		align-items: center;
		gap: 0.25rem;
	}

	.spacing-head > span:first-child {
		font-size: 0.68rem;
	}

	.spacing-dash {
		text-align: center;
	}

	.spacing-head input[type='number'] {
		width: 100%;
		box-sizing: border-box;
		padding: 0.1rem 0.2rem;
		border: 1px solid var(--border);
		border-radius: 4px;
		background: #fff;
		color: var(--ink);
		font-family: 'mono-light', monospace;
		font-size: 0.68rem;
	}

	/* neutral theme for @stanko/dual-range-input — tuned to match the native
	   accent-color range inputs used everywhere else (chunky rounded track, a
	   light-gray gutter and a ~15px ink thumb) so the two read as one control */
	.app :global(.dual-range-input) {
		--dri-height: 1.3rem;
		--dri-thumb-width: 0.94rem;
		--dri-thumb-height: 0.94rem;
		--dri-thumb-color: var(--ink);
		--dri-thumb-hover-color: var(--ink-soft);
		--dri-thumb-active-color: var(--ink-soft);
		--dri-thumb-border-color: transparent;
		--dri-thumb-border-radius: 999px;
		--dri-track-height: 0.5rem;
		--dri-track-color: #efefef;
		--dri-track-filled-color: var(--ink);
	}

	/* 1px gutter outline. box-sizing is border-box in the library CSS, so this
	   keeps the track at its --dri-track-height. The track is two abutting halves
	   (one input each); bordering top/bottom throughout but the sides only on the
	   outer caps avoids a seam where the halves meet in the middle. */
	.app :global(.dual-range-input input::-webkit-slider-runnable-track) {
		border-top: 1px solid #b2b2b2;
		border-bottom: 1px solid #b2b2b2;
	}
	.app :global(.dual-range-input input::-moz-range-track) {
		border-top: 1px solid #b2b2b2;
		border-bottom: 1px solid #b2b2b2;
	}
	.app :global(.dual-range-input input:first-child::-webkit-slider-runnable-track) {
		border-left: 1px solid #b2b2b2;
	}
	.app :global(.dual-range-input input:first-child::-moz-range-track) {
		border-left: 1px solid #b2b2b2;
	}
	.app :global(.dual-range-input input:last-child::-webkit-slider-runnable-track) {
		border-right: 1px solid #b2b2b2;
	}
	.app :global(.dual-range-input input:last-child::-moz-range-track) {
		border-right: 1px solid #b2b2b2;
	}

	/* The two halves get fractional widths (the split follows the values), and
	   Firefox can leave a subpixel hairline where their tracks abut. Slide the
	   right half 1px under the left one: both sides of the junction are always
	   painted the same color, so the overlap itself is invisible. */
	.app :global(.dual-range-input input:last-child) {
		margin-inline-start: -1px;
	}

	/* ------------------------------------------------- rng debug (dev tool) */

	.rng-debug-chip {
		position: fixed;
		left: 0.6rem;
		bottom: 0.6rem;
		z-index: 440;
		border: 1px solid var(--border);
		border-radius: 999px;
		background: #fff;
		padding: 0.25rem 0.6rem;
		cursor: pointer;
		box-shadow: 0 2px 8px rgba(26, 32, 44, 0.14);
	}

	/* ------------------------------------------------- presets */

	.preset-row {
		display: flex;
		gap: 0.3rem;
		align-items: stretch;
	}

	.preset-row select {
		flex: 1;
		min-width: 0;
		padding: 0.15rem 0.25rem;
		border: 1px solid var(--border);
		border-radius: 4px;
		background: #fff;
		color: var(--ink);
		font-family: inherit;
		font-size: 0.72rem;
	}

	.preset-name {
		flex: 1;
		min-width: 0;
		box-sizing: border-box;
		padding: 0.15rem 0.25rem;
		border: 1px solid var(--border);
		border-radius: 4px;
		background: #fff;
		color: var(--ink);
		font-family: 'mono-light', monospace;
		font-size: 0.72rem;
	}

	.preset-save {
		border: 1px solid var(--border);
		background: #fff;
		border-radius: 4px;
		cursor: pointer;
		padding: 0.1rem 0.5rem;
		color: var(--ink);
	}

	.preset-save:disabled {
		opacity: 0.35;
		cursor: default;
	}

	.settings-io {
		display: flex;
		gap: 0.4rem;
	}

	.settings-io button {
		flex: 1;
		padding: 0.2rem;
		border: 1px solid var(--border);
		background: #fff;
		border-radius: 4px;
		cursor: pointer;
		color: var(--ink);
	}

	/* preset actions are secondary — keep them compact (the .app button rule
	   sets its size with !important, so this needs to as well) */
	.pane .preset-save,
	.pane .settings-io button {
		font-size: 0.66rem !important;
	}

	.settings-notice {
		font-family: 'serif-text', serif;
		font-size: 0.68rem;
		color: var(--muted);
		text-align: center;
	}

	/* ------------------------------------------------- layer cards */

	.layer-card {
		border: 1px solid var(--border);
		border-radius: 8px;
		padding: 0.4rem;
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
		background: #fff;
	}

	.layer-card.disabled {
		opacity: 0.55;
	}

	.layer-row {
		display: flex;
		gap: 0.3rem;
		align-items: center;
	}

	details.layer-settings {
		border-top: 1px dashed var(--border);
		padding-top: 0.25rem;
	}

	details.layer-settings summary {
		cursor: pointer;
		font-size: 0.66rem;
		color: var(--muted);
		user-select: none;
		display: flex;
		align-items: center;
		gap: 0.35rem;
	}

	details.layer-settings summary::before {
		content: '▸';
		font-size: 0.6rem;
	}

	details.layer-settings[open] summary::before {
		content: '▾';
	}

	details.layer-settings summary::-webkit-details-marker {
		display: none;
	}

	details.layer-settings summary::marker {
		content: '';
	}

	details.layer-settings > .layer-row {
		margin-top: 0.3rem;
	}

	.override-count {
		background: var(--muted-light);
		color: var(--ink);
		border-radius: 999px;
		padding: 0 0.4rem;
		font-size: 0.6rem;
		font-family: 'mono-bold', monospace;
	}

	.override-hint {
		font-family: 'serif-text', serif;
		font-size: 0.62rem;
		color: var(--muted);
		margin: 0.3rem 0 0;
	}

	/* inherited (placeholder) values read clearly as "not set here" */
	details.layer-settings input::placeholder {
		color: #c3c9d4;
		font-style: italic;
	}

	/* an active override stands out from inherited fields */
	details.layer-settings input.overridden {
		border-color: var(--ink);
		background: var(--muted-light);
	}

	.clear-overrides {
		margin-top: 0.3rem;
		width: 100%;
		border: 1px solid var(--border);
		background: #fff;
		border-radius: 4px;
		cursor: pointer;
		padding: 0.2rem;
		color: var(--muted);
	}

	.layer-row label {
		display: flex;
		flex-direction: column;
		gap: 0.1rem;
		flex: 1;
		color: var(--muted);
		font-size: 0.66rem;
	}

	.layer-row input[type='number'],
	.layer-row input[type='text'],
	.layer-row select {
		width: 100%;
		box-sizing: border-box;
		padding: 0.15rem 0.25rem;
		border: 1px solid var(--border);
		border-radius: 4px;
		background: #fff;
		color: var(--ink);
		font-family: 'mono-light', monospace;
		font-size: 0.72rem;
	}

	.layer-name {
		flex: 1;
		min-width: 0;
	}

	.icon-btn {
		border: 1px solid var(--border);
		background: #fff;
		border-radius: 4px;
		cursor: pointer;
		padding: 0.1rem 0.3rem;
		color: var(--ink);
	}

	.icon-btn:disabled {
		opacity: 0.35;
		cursor: default;
	}

	.icon-btn.remove:hover:not(:disabled) {
		border-color: var(--muted);
	}

	.layers-actions {
		display: flex;
		gap: 0.4rem;
	}

	.layers-actions button {
		flex: 1;
		padding: 0.3rem;
		border: 1px solid var(--border);
		background: #fff;
		border-radius: 4px;
		cursor: pointer;
		color: var(--ink);
	}

	/* ------------------------------------------------- export */

	.export-actions {
		display: flex;
		gap: 0.4rem;
	}

	.fit-title {
		font-size: 0.68rem;
		color: var(--muted);
	}

	.fit-pages {
		display: flex;
		gap: 0.4rem;
	}

	.fit-pages button {
		flex: 1;
		padding: 0.3rem;
		border: 1px solid var(--border);
		background: #fff;
		border-radius: 4px;
		cursor: pointer;
		color: var(--ink);
	}

	.fit-pages button:hover:not(:disabled) {
		border-color: var(--ink);
	}

	.fit-pages button:disabled {
		opacity: 0.35;
		cursor: default;
	}

	/* the toggled-on page format — filled like a pressed key */
	.fit-pages button.active {
		background: var(--ink) !important;
		border-color: var(--ink);
		color: var(--bg);
	}

	.fit-pages button.active:hover:not(:disabled) {
		background: var(--ink-soft) !important;
		border-color: var(--ink-soft);
	}

	.format-row select {
		width: 100%;
		padding: 0.3rem;
		border: 1px solid var(--border);
		border-radius: 4px;
		background: #fff;
		color: var(--ink);
		font: inherit;
	}

	.custom-size {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		color: var(--muted);
	}

	.custom-size input {
		flex: 1;
		min-width: 0;
		padding: 0.25rem 0.35rem;
		border: 1px solid var(--border);
		border-radius: 4px;
		font: inherit;
	}

	.format-info {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.4rem;
		font-size: 0.68rem;
		color: var(--muted);
	}

	.primary-btn {
		flex: 1;
		padding: 0.45rem;
		border: 1px solid var(--ink);
		background: var(--ink);
		color: var(--bg);
		border-radius: 8px;
		cursor: pointer;
	}

	.primary-btn:hover:not(:disabled) {
		background: var(--ink-soft) !important;
		border-color: var(--ink-soft);
		color: #fff;
	}

	.primary-btn:disabled {
		opacity: 0.35;
		cursor: default;
	}

	/* ------------------------------------------------- order a plot */

	.order-block {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
		margin-top: 0.35rem;
		padding-top: 0.6rem;
		border-top: 1px solid var(--border);
	}

	.order-btn {
		width: 100%;
		padding: 0.5rem;
		border: 1px solid var(--ink);
		background: var(--ink);
		color: var(--bg);
		border-radius: 8px;
		cursor: pointer;
	}

	.order-btn:hover:not(:disabled) {
		background: var(--ink-soft) !important;
		border-color: var(--ink-soft);
		color: #fff;
	}

	.order-btn:disabled {
		opacity: 0.35;
		cursor: default;
	}

	.order-sub {
		font-size: 0.68rem;
		color: var(--muted);
		text-align: center;
	}

	.order-overlay {
		position: fixed;
		inset: 0;
		z-index: 300;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 1rem;
		background: rgba(26, 32, 44, 0.45);
	}

	.order-dialog {
		width: min(420px, 100%);
		max-height: calc(100dvh - 2rem);
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		padding: 1rem;
		background: var(--bg);
		border: 1px solid var(--ink);
		border-radius: 10px;
		box-shadow: 0 12px 40px rgba(26, 32, 44, 0.25);
	}

	.order-title {
		font-family: 'mono-bold', monospace;
		font-size: 0.9rem;
	}

	.order-rows {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
		padding: 0.55rem;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: #fff;
	}

	.order-row {
		display: flex;
		justify-content: space-between;
		gap: 0.8rem;
	}

	.order-row > span:first-child {
		color: var(--muted);
		flex-shrink: 0;
	}

	.order-row > span:last-child {
		text-align: right;
	}

	.order-row.total {
		border-top: 1px solid var(--border);
		padding-top: 0.35rem;
		margin-top: 0.15rem;
	}

	.order-fine {
		font-size: 0.68rem;
		color: var(--muted);
	}

	.order-note {
		margin: 0;
		font-size: 0.72rem;
		color: var(--ink-soft);
		line-height: 1.45;
	}

	.order-limits {
		margin: 0;
		padding-left: 1.1rem;
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		font-size: 0.72rem;
		line-height: 1.45;
	}

	.order-limits li.issue {
		color: #b3261e;
	}

	/* the other way forward, under a step's own actions */
	.order-alt {
		padding-top: 0.55rem;
		border-top: 1px dashed var(--border);
	}

	/* an inline action that reads as a link; .app button forces the font */
	.order-note .order-link-btn {
		display: inline;
		padding: 0;
		border: 0;
		background: none;
		color: var(--ink);
		font-size: inherit !important;
		text-decoration: underline;
		cursor: pointer;
	}

	.order-optin {
		display: flex;
		align-items: flex-start;
		gap: 0.5rem;
		padding: 0.5rem 0.55rem;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: #fff;
		font-size: 0.72rem;
		line-height: 1.4;
		cursor: pointer;
	}

	.order-optin input {
		margin: 0.1rem 0 0;
		accent-color: var(--ink);
	}

	.order-optin small {
		display: block;
		font-size: 0.68rem;
		color: var(--muted);
	}

	.order-actions {
		display: flex;
		justify-content: flex-end;
		gap: 0.5rem;
	}

	.order-actions button {
		padding: 0.4rem 0.7rem;
		border: 1px solid var(--border);
		background: #fff;
		border-radius: 8px;
		cursor: pointer;
		color: var(--ink);
	}

	.order-actions button:disabled {
		opacity: 0.6;
		cursor: default;
	}

	.order-actions .order-confirm {
		border-color: var(--ink);
		background: var(--ink);
		color: var(--bg);
	}

	.order-actions .order-confirm:hover:not(:disabled) {
		background: var(--ink-soft) !important;
		color: #fff;
	}

	/* The embedded-form step is a taller card built around the iframe. It
	   takes a fixed (viewport-capped) height and never scrolls as a whole —
	   the iframe flexes to fill, so the only scrollbar is the form's own.
	   The blocked fallback has no frame to fill and shrinks back to fit. */
	.order-dialog-form {
		width: min(42rem, 100%);
		height: min(50rem, calc(100dvh - 2rem));
		overflow: hidden;
	}

	.order-dialog-blocked {
		height: auto;
	}

	.order-form-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
	}

	.order-close {
		padding: 0.15rem 0.5rem;
		border: 1px solid var(--border);
		background: #fff;
		border-radius: 8px;
		cursor: pointer;
		color: var(--ink);
	}

	.order-close:hover {
		border-color: var(--ink);
	}

	/* details readout below the export buttons */
	.stats {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.35rem 0.6rem;
		padding: 0.45rem 0.55rem;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: #fff;
		color: var(--muted);
		font-size: 0.65rem;
	}

	.stat-row {
		display: flex;
		align-items: center;
		gap: 0.3rem;
		min-width: 0;
	}

	.stat-row.wide {
		grid-column: 1 / -1;
	}

	.stat-row svg {
		width: 0.8rem;
		height: 0.8rem;
		flex-shrink: 0;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.stat-label {
		white-space: nowrap;
	}

	.stat-value {
		margin-left: auto;
		color: var(--ink);
		font-family: 'mono-bold', monospace;
		white-space: nowrap;
	}

	/* the plot estimate is the headline number for plotter users */
	.stat-row.wide:not(:first-child) {
		border-top: 1px dashed var(--border);
		padding-top: 0.35rem;
	}

	/* ------------------------------------------------- plotter settings */

	/* deliberately unassuming — a power-user corner, collapsed by default */
	details.plotter-settings summary {
		cursor: pointer;
		font-size: 0.66rem;
		color: var(--muted);
		user-select: none;
		display: flex;
		align-items: center;
		gap: 0.35rem;
	}

	details.plotter-settings summary::before {
		content: '▸';
		font-size: 0.6rem;
	}

	details.plotter-settings[open] summary::before {
		content: '▾';
	}

	details.plotter-settings summary::-webkit-details-marker {
		display: none;
	}

	details.plotter-settings summary::marker {
		content: '';
	}

	.plotter-hint {
		font-family: 'serif-text', serif;
		font-size: 0.62rem;
		color: var(--muted);
		margin: 0.3rem 0;
	}

	.plotter-row {
		display: grid;
		grid-template-columns: 1fr 4rem;
		align-items: center;
		gap: 0.35rem;
		color: var(--muted);
		font-size: 0.66rem;
		margin-top: 0.25rem;
	}

	.plotter-row input[type='number'] {
		width: 100%;
		box-sizing: border-box;
		padding: 0.1rem 0.2rem;
		border: 1px solid var(--border);
		border-radius: 4px;
		background: #fff;
		color: var(--ink);
		font-family: 'mono-light', monospace;
		font-size: 0.68rem;
	}

	.plotter-reset {
		margin-top: 0.35rem;
		width: 100%;
		border: 1px solid var(--border);
		background: #fff;
		border-radius: 4px;
		cursor: pointer;
		padding: 0.2rem;
		color: var(--muted);
	}

	.busy-dot {
		width: 0.5rem;
		height: 0.5rem;
		flex-shrink: 0;
		border-radius: 50%;
		background: var(--muted);
		animation: pulse 1s ease-in-out infinite;
	}

	@keyframes pulse {
		0%,
		100% {
			opacity: 0.3;
		}
		50% {
			opacity: 1;
		}
	}

	/* ------------------------------------------------- video */

	/* parked offscreen rather than display:none — mobile browsers refuse to
	   decode frames from an unrendered video element */
	.hidden-video {
		position: fixed;
		right: 0;
		bottom: 0;
		width: 2px;
		height: 2px;
		opacity: 0.01;
		pointer-events: none;
	}

	.thumb-video {
		font-size: 1.5rem;
	}

	.video-name {
		font-family: 'serif-text', serif;
		font-size: 0.66rem;
		color: var(--muted);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.input-error-note {
		color: #e63946;
		white-space: normal;
	}

	.video-summary {
		font-family: 'serif-text', serif;
		font-size: 0.68rem;
		color: var(--muted);
	}

	/* floating scrubber over the bottom edge of the stage */
	.timeline {
		position: absolute;
		left: 0.75rem;
		right: 0.75rem;
		bottom: 0.75rem;
		z-index: 2;
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.35rem 0.6rem;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: rgba(255, 255, 255, 0.88);
		-webkit-backdrop-filter: blur(6px);
		backdrop-filter: blur(6px);
		box-shadow: 0 2px 6px rgba(96, 115, 159, 0.15);
	}

	.timeline-buttons {
		display: flex;
		gap: 0.25rem;
	}

	.timeline-track {
		position: relative;
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		height: 1.3rem;
	}

	/* the exported range shows as a shaded band under the scrubber */
	.timeline-window {
		position: absolute;
		top: 50%;
		transform: translateY(-50%);
		height: 0.77rem;
		background: var(--color-accent);
		border: 1px solid var(--border);
		border-radius: 4px;
		pointer-events: none;
	}

	.timeline-scrub {
		position: relative;
		width: 100%;
		min-width: 0;
		margin: 0;
	}

	.timeline-readout {
		font-family: 'mono-bold', monospace;
		font-size: 0.65rem;
		color: var(--ink);
		white-space: nowrap;
	}

	/* ------------------------------------------------- sequence export */

	.seq-block {
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
		border-top: 1px dashed var(--border);
		padding-top: 0.45rem;
	}

	.seq-title {
		font-size: 0.68rem;
		color: var(--muted);
	}

	.seq-formats {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		color: var(--muted);
		font-size: 0.7rem;
	}

	.seq-formats label {
		display: flex;
		align-items: center;
		gap: 0.25rem;
		cursor: pointer;
	}

	.seq-formats select {
		flex: 1;
		min-width: 0;
		padding: 0.15rem 0.25rem;
		border: 1px solid var(--border);
		border-radius: 4px;
		background: #fff;
		color: var(--ink);
		font-family: inherit;
		font-size: 0.72rem;
	}

	.seq-formats select:disabled {
		opacity: 0.45;
	}

	.seq-progress {
		display: flex;
		align-items: center;
		gap: 0.4rem;
	}

	.seq-progress-bar {
		flex: 1;
		min-width: 0;
		height: 0.45rem;
		border: 1px solid var(--border);
		border-radius: 999px;
		background: #fff;
		overflow: hidden;
	}

	.seq-progress-fill {
		height: 100%;
		background: var(--ink);
		transition: width 0.15s ease;
	}

	.seq-progress-text {
		font-family: 'mono-bold', monospace;
		font-size: 0.62rem;
		color: var(--muted);
		white-space: nowrap;
	}

	/* ------------------------------------------------- responsive */

	@media (max-width: 900px) {
		.workspace {
			flex-direction: column;
			overflow-y: auto;
		}

		/* finger-sized section tools */
		.group-head {
			min-height: 2rem;
		}

		.tool-btn {
			width: 2rem;
			height: 2rem;
		}

		.tool-btn svg {
			width: 18px;
			height: 18px;
		}

		.tool-btn.mini {
			width: 1.6rem;
			height: 1.6rem;
		}

		.tool-btn.mini svg {
			width: 15px;
			height: 15px;
		}

		.dice-chip {
			padding: 0.3rem 0.65rem;
			font-size: 0.74rem;
		}

		/* The render stays pinned at the top while the control panes scroll
		   over it on a translucent, blurred backdrop (same overlay trick as
		   the v1 page) — the effect of every tweak stays visible. */
		.stage {
			position: sticky;
			top: 0;
			order: 1;
			/* the base rule's flex: 1 means flex-basis: 0%, which would
			   collapse the height in the column layout */
			flex: none;
			/* Follow the content's aspect so the render always spans the full
			   width (portrait content used to letterbox inside a fixed-height
			   band). Clamped: at 80svh a 9:16 phone video still fits the full
			   width and the controls keep peeking in (they scroll over the
			   sticky stage anyway); panoramas keep a usable drop target. The
			   1.5rem compensates the stage's own padding. */
			height: clamp(25vh, calc((100vw - 1.5rem) * var(--stage-aspect, 0.75) + 1.5rem), 80vh);
			height: clamp(25svh, calc((100vw - 1.5rem) * var(--stage-aspect, 0.75) + 1.5rem), 80svh);
			/* exact fit where container units are supported — 100cqw is the
			   workspace's content width, scrollbars already excluded */
			height: clamp(25svh, calc((100cqw - 1.5rem) * var(--stage-aspect, 0.75) + 1.5rem), 80svh);
			z-index: 0;
		}

		.pane {
			width: auto;
			overflow-y: visible;
			position: relative;
			z-index: 1;
			background: rgba(253, 250, 255, 0.82);
			-webkit-backdrop-filter: blur(6px);
			backdrop-filter: blur(6px);
		}

		.pane.left {
			border-right: none;
			border-top: 1px solid var(--border);
			order: 2;
		}

		.pane.right {
			border-left: none;
			border-top: 1px solid var(--border);
			order: 3;
		}

		/* let the render shimmer through the cards too */
		.layer-card,
		.stats {
			background: rgba(255, 255, 255, 0.55);
		}

		/* Mobile browsers zoom the whole page when a focused control renders
		   under 16px — keep every text-editable control at 16px on small
		   screens (also easier to hit), and widen the value columns to fit. */
		.slider-row input[type='number'],
		.spacing-head input[type='number'],
		.layer-row input[type='number'],
		.layer-row input[type='text'],
		.layer-row select,
		.plotter-row input[type='number'],
		.select-row select,
		.preset-row select,
		.format-row select,
		.custom-size input,
		.preset-name {
			font-size: 16px;
		}

		.slider-row {
			grid-template-columns: 5.4rem 1fr 4.4rem;
		}

		.spacing-head {
			grid-template-columns: 1fr 4.4rem auto 4.4rem;
		}

		.plotter-row {
			grid-template-columns: 1fr 5rem;
		}
	}
</style>
