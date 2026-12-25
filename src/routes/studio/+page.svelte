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
	import { computeCellGrid, type CellGrid } from '$lib/rstr2/grid';
	import { adjustColors, isNeutralAdjustment } from '$lib/rstr2/imageAdjust';
	import {
		CHANNEL_LABELS,
		createLayer,
		defaultCmyLayers,
		extractChannel,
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
		type ParamSection,
		type UndoStep
	} from '$lib/rstr2/sectionDice';
	import { segmentGrid } from '$lib/rstr2/segmentation';
	import { buildRegionGeometries } from '$lib/rstr2/regionTools';
	import {
		clipSegmentsToRect,
		hatchPolygon,
		spacingForInk,
		type HatchSegments
	} from '$lib/rstr2/hatchTools';
	import {
		handDrawnPolylines,
		polylinesToSegments,
		type HandDrawnOptions,
		type HatchPolyline
	} from '$lib/rstr2/handDrawn';
	import { buildSvgDocument, type ExportLayer } from '$lib/rstr2/svgExport';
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
		containView,
		gestureBetween,
		identityView,
		snapAngle,
		viewMatrix,
		viewRotationDeg,
		viewsEqual,
		type InputView,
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
		sanitizeCustomMm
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
	/** cap on the adjust-preview resolution — display only, keeps sliders fluid */
	const PREVIEW_MAX_PX = 1024;

	interface RenderRegion {
		loops: Float64Array[];
		/** mean channel intensity, 0..1 */
		ink: number;
		/** bounding box dimensions in px, drives the per-region hatch angle */
		boundsW: number;
		boundsH: number;
		hatchSegments?: HatchSegments;
		/** hand-drawn variants of the same lines — only set while wobble is on */
		hatchPolylines?: HatchPolyline[];
	}

	interface LayerResult {
		layerId: string;
		regions: RenderRegion[];
	}

	/** one layer's finished lines, as the zoomed stage redraws them */
	interface SharpLayer {
		color: string;
		penWidthPx: number;
		segments: HatchSegments[];
		/** the hand-drawn variants, drawn in place of the segments while wobble is on */
		polylines: HatchPolyline[][] | null;
	}

	interface PreviewBase {
		w: number;
		h: number;
		r: Float32Array;
		g: Float32Array;
		b: Float32Array;
	}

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

	/** a plain deep copy — also unwraps $state proxies, which structuredClone refuses */
	const plainCopy = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

	const initialSettings = loadInitialSettings();
	// The baseline is where the current look started: the preset or settings
	// file last applied, or — for a session that never applied one — what it
	// opened on. The reset button of each section goes back to it.
	let baseline: Rstr2Settings = $state.raw(storedBaseline ?? plainCopy(initialSettings));
	const params: Rstr2Params = $state(initialSettings.params);
	let layers: LayerConfig[] = $state(initialSettings.layers);

	let inputImage = $state('');
	// filename of the current image source (for export names); '' when none
	let inputName = $state('');
	// source natural dimensions — the working frame (imgWidth/imgHeight,
	// derived below) follows them, reshaped to the page aspect while an
	// output format is active
	let srcWidth = $state(0);
	let srcHeight = $state(0);
	// Grids hold typed arrays, which Svelte leaves unproxied — plain $state
	// only tracks the reassignment of these variables, which is what we want.
	let pixels: Uint8ClampedArray | null = $state(null);
	let cellGrid: CellGrid | null = $state(null);
	let adjustedGrid: CellGrid | null = $state(null);
	let layerResults: LayerResult[] = $state([]);
	let previewBase: PreviewBase | null = $state(null);

	let hatchCanvas: HTMLCanvasElement | undefined = $state();
	let adjustCanvas: HTMLCanvasElement | undefined = $state();
	let hatchReady = $state(false);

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
	// the working frame all pipeline stages and canvases live in: the
	// source's own size — reshaped to the page aspect while a format is on
	const imgWidth = $derived(srcWidth);
	const imgHeight = $derived(
		resolvedFormat && srcWidth ? frameHeightFor(srcWidth, resolvedFormat) : srcHeight
	);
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
	const view: InputView = $state(identityView());
	// what the reset chip returns to: the image exactly as loaded — or, on a
	// page format, the whole image fitted inside the drawable area
	const defaultView = $derived(
		resolvedFormat
			? containView(srcWidth, srcHeight, imgWidth, imgHeight, marginPx)
			: identityView()
	);
	const viewIsDefault = $derived(viewsEqual(view, defaultView));
	// the current source drawable (image element or the video element), kept
	// outside $state so gestures and re-extraction can draw it at will
	let sourceEl: HTMLImageElement | HTMLVideoElement | null = null;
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
	// counts finished hatch passes: the lines on stage changed
	let hatchVersion = $state(0);
	// the stage's own size, so a resize can refit the zoomed view
	let stageBox = $state({ w: 0, h: 0 });
	// the label under the mode buttons: the hovered one, or the mode just set
	let modeTip: StageMode | null = $state(null);

	const status = $state({ busy: false, segMs: 0, hatchMs: 0, regions: 0, lines: 0 });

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
			inputImage = sample;
			inputName = sample;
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
			inputImage = reader.result as string;
			inputName = file.name;
		};
		reader.readAsDataURL(file);
	};

	const onDrop = (event: DragEvent) => {
		event.preventDefault();
		dragActive = false;
		openFile(event.dataTransfer?.files);
	};

	//***************************************************************
	// 														VIDEO INPUT
	//***************************************************************

	const openVideoFile = (file: File) => {
		closeVideo();
		inputImage = '';
		hatchReady = false;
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
		if (sourceEl instanceof HTMLVideoElement) sourceEl = null;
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
		sourceEl = el;
		srcWidth = el.videoWidth;
		srcHeight = el.videoHeight;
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

	// a crop (and a page format) belongs to the content it framed — new
	// sources start over; the output width setting itself is kept
	const resetViewState = () => {
		Object.assign(view, identityView());
		Object.assign(inspect, fitInspectView());
		stageMode = 'inspect';
		outputFormatId = '';
		formatOrientation = 'portrait';
		cropActive = false;
		cropPending = false;
		gestureEngaged = false;
		activePointers.clear();
		hideModeTip();
	};

	// format toggles: reshape the frame, recompose the input into it (the
	// whole image fitted inside the drawable area) and re-run the pipeline
	const applyFormatSelection = (id: string) => {
		if (id === outputFormatId || !srcWidth) return;
		if (id === CUSTOM_FORMAT_ID && resolvedFormat) {
			// start the custom page from whatever page was active
			customFormat.w = resolvedFormat.wMm;
			customFormat.h = resolvedFormat.hMm;
		}
		outputFormatId = id;
		if (id && id !== CUSTOM_FORMAT_ID) formatOrientation = autoOrientation(srcWidth, srcHeight);
		reframeToFormat();
	};

	const toggleQuickFormat = (id: string) => applyFormatSelection(outputFormatId === id ? '' : id);

	const onMoreFormat = (event: Event) =>
		applyFormatSelection((event.currentTarget as HTMLSelectElement).value);

	const flipOrientation = () => {
		formatOrientation = formatOrientation === 'portrait' ? 'landscape' : 'portrait';
		reframeToFormat();
	};

	const setCustomDim = (axis: 'w' | 'h', value: number) => {
		const mm = sanitizeCustomMm(value);
		if (customFormat[axis] === mm) return;
		customFormat[axis] = mm;
		reframeToFormat();
	};

	const reframeToFormat = () => {
		if (!sourceEl || !srcWidth) return;
		// the frame changes shape, so a zoomed view has nothing to hold on to
		Object.assign(inspect, fitInspectView());
		// the canvases must take the new frame size before anything draws
		flushSync();
		Object.assign(view, defaultView);
		commitView();
	};

	// the more-formats picker mirrors the selection unless a quick toggle owns it
	const moreFormatValue = $derived(
		outputFormatId && !QUICK_FORMATS.some((format) => format.id === outputFormatId)
			? outputFormatId
			: ''
	);

	const fmtMm = (value: number): string =>
		Number.isInteger(value) ? String(value) : value.toFixed(1);

	// reused pixel-extraction canvas — the source drawn into its frame
	let frameCanvas: HTMLCanvasElement | null = null;

	/**
	 * (Re)read the working pixels: the source drawn into its frame through
	 * the current view, white-backed so off-frame area reads as bare paper.
	 * The single entry point an image load, a video frame grab and every
	 * crop gesture funnel through.
	 */
	const extractSourcePixels = () => {
		const src = sourceEl;
		const w = imgWidth;
		const h = imgHeight;
		if (!src || !w || !h) return;
		frameCanvas ??= document.createElement('canvas');
		if (frameCanvas.width !== w) frameCanvas.width = w;
		if (frameCanvas.height !== h) frameCanvas.height = h;
		const ctx = frameCanvas.getContext('2d', { willReadFrequently: true });
		if (!ctx) return;
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.fillStyle = '#fff';
		ctx.fillRect(0, 0, w, h);
		const m = viewMatrix(view, w, h);
		ctx.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
		ctx.drawImage(src, 0, 0, srcWidth, srcHeight);
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		pixels = ctx.getImageData(0, 0, w, h).data;
		previewBase = buildPreviewBase(frameCanvas, w, h);
	};

	/** live view of the reframed source on the stage while a gesture runs */
	const drawCropPreview = (withGrid: boolean) => {
		const canvas = cropCanvas;
		const src = sourceEl;
		if (!canvas || !src || !imgWidth || !canvas.width) return;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;
		const w = canvas.width;
		const h = canvas.height;
		const out = w / imgWidth; // canvas px per frame px
		ctx.setTransform(1, 0, 0, 1, 0, 0);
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

	/** client coords -> frame coords, via the crop canvas's on-screen box */
	const clientToFrame = (clientX: number, clientY: number): Point | null => {
		const el = cropCanvas;
		if (!el || !imgWidth) return null;
		const rect = el.getBoundingClientRect();
		if (!rect.width || !rect.height) return null;
		return {
			x: ((clientX - rect.left) / rect.width) * imgWidth,
			y: ((clientY - rect.top) / rect.height) * imgHeight
		};
	};

	const engageCrop = () => {
		if (cropActive) return;
		cropActive = true;
		// the crop canvas must be laid out before clientToFrame can measure it
		flushSync();
		drawCropPreview(true);
	};

	const scheduleCropDraw = () => {
		if (cropRaf) return;
		cropRaf = requestAnimationFrame(() => {
			cropRaf = 0;
			drawCropPreview(true);
		});
	};

	// gesture over -> reframed pixels into the pipeline; the gridless crop
	// preview stays parked (cropPending) until the fresh render lands
	const commitView = () => {
		clearTimeout(cropIdleTimer);
		cropPending = true;
		cropActive = false;
		extractSourcePixels();
		drawCropPreview(false);
	};

	const resetView = () => {
		if (viewIsDefault) return;
		Object.assign(view, defaultView);
		gestureEngaged = false;
		commitView();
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
		if (!sourceEl) return;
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
		}
		stageMode = mode;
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
		if (!sourceEl) return;
		if (event.key === 'Escape') {
			if (stageMode === 'reposition') setStageMode('inspect');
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
		if (!sourceEl || !imgWidth || !gestureTarget(event)) return;
		if (event.pointerType === 'mouse' && event.button !== 0) return;
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
		clearTimeout(cropIdleTimer);
		// two fingers engage immediately; mouse/pen wait for a real move so a
		// plain click stays a click. One finger alone belongs to page scroll.
		if (activePointers.size === 2) {
			gestureEngaged = true;
			if (stageMode === 'reposition') {
				touchRawRotation = view.rotation;
				engageCrop();
			}
		}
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
			// two fingers: pan + pinch zoom + twist in one similarity step
			const a0 = clientToFrame(prev.x, prev.y);
			const b0 = clientToFrame(other[1].x, other[1].y);
			const a1 = clientToFrame(cur.x, cur.y);
			if (!a0 || !b0 || !a1) return;
			const delta = gestureBetween(a0, b0, a1, b0);
			const next = applyGesture(view, delta, imgWidth, imgHeight, srcWidth, srcHeight);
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
		if (!gestureEngaged) {
			gestureEngaged = true;
			if (stageMode === 'reposition') engageCrop();
		}
		activePointers.set(event.pointerId, cur);
		if (stageMode === 'inspect') {
			const geo = stageGeometry();
			if (geo) setInspect(panInspect(inspect, cur.x - prev.x, cur.y - prev.y, geo), geo);
			return;
		}
		const from = clientToFrame(prev.x, prev.y);
		const to = clientToFrame(cur.x, cur.y);
		if (!from || !to) return;
		Object.assign(
			view,
			applyGesture(view, { k: 1, dphi: 0, from, to }, imgWidth, imgHeight, srcWidth, srcHeight)
		);
		scheduleCropDraw();
	};

	const onStagePointerUp = (event: PointerEvent) => {
		if (!activePointers.delete(event.pointerId)) return;
		const ended =
			event.pointerType === 'touch' ? activePointers.size < 2 : activePointers.size === 0;
		if (!ended || !gestureEngaged) return;
		gestureEngaged = false;
		if (stageMode === 'reposition') commitView();
		// the redraw skipped the moving view: it is due once this one rests
		else scheduleSharp();
	};

	const onStageDblClick = (event: MouseEvent) => {
		if (!sourceEl || !gestureTarget(event)) return;
		if (stageMode === 'reposition') {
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
		if (!sourceEl || !imgWidth || !gestureTarget(event)) return;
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
		if (rotate) {
			// ⌥ + wheel turns the image around the frame center
			const c = { x: imgWidth / 2, y: imgHeight / 2 };
			const dphi = -delta * VIEW_WHEEL_ROTATE;
			Object.assign(
				view,
				applyGesture(view, { k: 1, dphi, from: c, to: c }, imgWidth, imgHeight, srcWidth, srcHeight)
			);
		} else {
			const q = clientToFrame(event.clientX, event.clientY);
			if (!q) return;
			const k = Math.exp(-delta * (pinch ? VIEW_PINCH_ZOOM : VIEW_WHEEL_ZOOM));
			Object.assign(
				view,
				applyGesture(view, { k, dphi: 0, from: q, to: q }, imgWidth, imgHeight, srcWidth, srcHeight)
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
			if (event.touches.length >= 2 && sourceEl && gestureTarget(event)) event.preventDefault();
		};
		let lastScale = 1;
		let lastRotation = 0;
		const onGestureStart = (event: Event) => {
			event.preventDefault();
			lastScale = 1;
			lastRotation = 0;
			if (!sourceEl || activePointers.size > 0 || !gestureTarget(event)) return;
			if (stageMode === 'reposition') engageCrop();
		};
		const onGestureChange = (event: Event) => {
			event.preventDefault();
			if (!sourceEl || !imgWidth || activePointers.size > 0 || !gestureTarget(event)) return;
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
			const q = clientToFrame(g.clientX, g.clientY) ?? { x: imgWidth / 2, y: imgHeight / 2 };
			Object.assign(
				view,
				applyGesture(view, { k, dphi, from: q, to: q }, imgWidth, imgHeight, srcWidth, srcHeight)
			);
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

	const INSPECT_TIP =
		'zoom into the artwork: scroll to zoom · drag to move around · double-click to zoom in or back out. On touch, pinch with two fingers. Nothing re-renders.';
	const CROP_TIP =
		'reframe the input: drag to move · scroll to zoom · ⌥ scroll to rotate · double-click for the full image. On touch, drag/pinch/twist with two fingers.';
	// no hint while zoomed in: it would pop up right over the spot being looked at
	const stageTip = $derived(
		stageMode === 'reposition' ? CROP_TIP : inspectZoomed ? null : INSPECT_TIP
	);
	const MODE_TIPS: Record<StageMode, string> = {
		inspect: 'inspect: zoom into the artwork',
		reposition: 'reposition: move, zoom and rotate the input'
	};

	//***************************************************************
	// 													ZOOMED LINES
	//***************************************************************

	// Zooming scales the hatch canvas with a CSS transform, which follows a
	// gesture for free but blurs. Once the view rests, the lines in view are
	// redrawn from the segments the last hatch pass left behind, at screen
	// resolution, on a canvas that covers the stage. Until the next redraw
	// that canvas rides along with the gesture under a matching transform.
	// Segmentation and hatching never re-run for this, and the hatch canvas
	// itself is never touched: the PNG export reads it as before.

	let sharpLayers: SharpLayer[] = [];
	let sharpFrameW = 0; // the frame the lines were hatched for
	let sharpFrameH = 0;
	// a re-render is under way: sharpLayers still holds the lines before it
	let sharpStale = false;
	let hatchPasses = 0;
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
		if (!canvas || !geo || !sharpFrameW || (sharpStale && !sharpShown)) {
			hideSharp();
			return;
		}
		const dpr = Math.min(
			window.devicePixelRatio || 1,
			SHARP_MAX_DPR,
			Math.sqrt(SHARP_MAX_PX / (geo.vw * geo.vh))
		);
		const view: InspectView = { z: inspect.z, x: inspect.x, y: inspect.y };
		const map = sharpMapping(view, geo, sharpFrameW, dpr);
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
		ctx.fillStyle = '#FFFEF7'; // warm paper white
		ctx.fillRect(0, 0, sharpFrameW, sharpFrameH);
		ctx.save();
		// the bitmap cuts its round caps off at the sheet's edge: same here
		ctx.beginPath();
		ctx.rect(0, 0, sharpFrameW, sharpFrameH);
		ctx.clip();
		setInkStyle(ctx);
		for (const layer of sharpLayers) {
			// a stroke reaches half a pen width beyond its own line
			const reach = layer.penWidthPx / 2;
			const x0 = map.x0 - reach;
			const y0 = map.y0 - reach;
			const x1 = map.x1 + reach;
			const y1 = map.y1 + reach;
			ctx.strokeStyle = layer.color;
			ctx.lineWidth = layer.penWidthPx;
			ctx.beginPath();
			if (layer.polylines) {
				for (const lines of layer.polylines) tracePolylinesIn(ctx, lines, x0, y0, x1, y1);
			} else {
				for (const segments of layer.segments) traceSegmentsIn(ctx, segments, x0, y0, x1, y1);
			}
			ctx.stroke();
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

	// 1. image -> source drawable + pixels (through the crop view)
	$effect(() => {
		const src = inputImage;
		if (!src || typeof window === 'undefined') return;
		hatchReady = false;
		const img = new Image();
		img.onload = () => {
			// a newer source (another image, or a video frame) won the race
			if (inputImage !== src) return;
			resetViewState();
			sourceEl = img;
			srcWidth = img.width;
			srcHeight = img.height;
			extractSourcePixels();
		};
		img.src = src;
	});

	const buildPreviewBase = (
		source: HTMLImageElement | HTMLCanvasElement,
		width: number,
		height: number
	): PreviewBase | null => {
		const scale = Math.min(1, PREVIEW_MAX_PX / Math.max(width, height));
		const w = Math.max(1, Math.round(width * scale));
		const h = Math.max(1, Math.round(height * scale));
		const canvas = document.createElement('canvas');
		canvas.width = w;
		canvas.height = h;
		const ctx = canvas.getContext('2d');
		if (!ctx) return null;
		ctx.drawImage(source, 0, 0, w, h);
		const data = ctx.getImageData(0, 0, w, h).data;
		const n = w * h;
		const r = new Float32Array(n);
		const g = new Float32Array(n);
		const b = new Float32Array(n);
		for (let i = 0, p = 0; i < n; i++, p += 4) {
			r[i] = data[p] / 255;
			g[i] = data[p + 1] / 255;
			b[i] = data[p + 2] / 255;
		}
		return { w, h, r, g, b };
	};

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
		if (!showAdjustPreview || !base || !canvas) return;
		const { r, g, b } = isNeutralAdjustment(adjustments)
			? base
			: adjustColors(base.r, base.g, base.b, adjustments);
		const ctx = canvas.getContext('2d');
		if (!ctx) return;
		const imageData = ctx.createImageData(base.w, base.h);
		const data = imageData.data;
		for (let i = 0, p = 0; i < base.w * base.h; i++, p += 4) {
			data[p] = r[i] * 255;
			data[p + 1] = g[i] * 255;
			data[p + 2] = b[i] * 255;
			data[p + 3] = 255;
		}
		ctx.putImageData(imageData, 0, 0);
	});

	// 2. pixels + resolution -> cell grid (single pass over the pixel buffer)
	$effect(() => {
		const px = pixels;
		const resolution = params.resolution;
		if (!px || !imgWidth || !imgHeight || !resolution) return;
		cellGrid = computeCellGrid(px, imgWidth, imgHeight, resolution);
	});

	// 2b. cell grid + adjustments -> adjusted grid (cheap, O(cells))
	$effect(() => {
		const grid = cellGrid;
		const adjustments = {
			brightness: params.brightness,
			contrast: params.contrast,
			gamma: params.imageGamma,
			saturation: params.saturation,
			vibrance: params.vibrance
		};
		if (!grid) {
			adjustedGrid = null;
			return;
		}
		if (isNeutralAdjustment(adjustments)) {
			adjustedGrid = grid;
			return;
		}
		const { r, g, b } = adjustColors(grid.r, grid.g, grid.b, adjustments);
		adjustedGrid = { ...grid, r, g, b };
	});

	// Per-layer dependency reads for the segmentation and hatch effects. These
	// MUST be called directly inside the effect body: routing the reads
	// through a $derived key string doesn't re-trigger the effects on deep
	// per-layer mutations in the pinned Svelte 5 prerelease. The field lists
	// stay deliberately narrow — segmentation only cares about channel/enabled
	// (mapping tweaks must not retrigger the watershed), hatching about
	// everything that shapes or colors the lines. The one exception: a
	// pen-matched ('ink') layer extracts FROM its color, so there color is a
	// segmentation input too, not just a stroke style.
	const trackSegLayerDeps = () => {
		for (const layer of layers) {
			void layer.channel;
			void layer.enabled;
			if (layer.channel === 'ink') void layer.color;
		}
	};
	const trackHatchLayerDeps = () => {
		for (const layer of layers) {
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

	/** the pipeline's ink on a 2D context: translucent, multiplied, round-capped */
	const setInkStyle = (ctx: CanvasRenderingContext2D) => {
		ctx.lineCap = 'round';
		ctx.globalCompositeOperation = 'multiply';
		ctx.globalAlpha = 0.85; // translucent-ink simulation
	};

	/** add straight hatch lines to the current path */
	const traceSegments = (ctx: CanvasRenderingContext2D, segments: HatchSegments) => {
		for (let k = 0; k < segments.length; k += 4) {
			ctx.moveTo(segments[k], segments[k + 1]);
			ctx.lineTo(segments[k + 2], segments[k + 3]);
		}
	};

	/** add hand-drawn hatch lines to the current path */
	const tracePolylines = (ctx: CanvasRenderingContext2D, polylines: HatchPolyline[]) => {
		for (const line of polylines) {
			ctx.moveTo(line[0], line[1]);
			for (let k = 2; k + 1 < line.length; k += 2) ctx.lineTo(line[k], line[k + 1]);
		}
	};

	/** traceSegments, minus the lines that stay outside a frame rect */
	const traceSegmentsIn = (
		ctx: CanvasRenderingContext2D,
		segments: HatchSegments,
		x0: number,
		y0: number,
		x1: number,
		y1: number
	) => {
		for (let k = 0; k < segments.length; k += 4) {
			const ax = segments[k];
			const ay = segments[k + 1];
			const bx = segments[k + 2];
			const by = segments[k + 3];
			if ((ax < x0 && bx < x0) || (ax > x1 && bx > x1)) continue;
			if ((ay < y0 && by < y0) || (ay > y1 && by > y1)) continue;
			ctx.moveTo(ax, ay);
			ctx.lineTo(bx, by);
		}
	};

	/** tracePolylines, minus the lines whose bounding box misses a frame rect */
	const tracePolylinesIn = (
		ctx: CanvasRenderingContext2D,
		polylines: HatchPolyline[],
		x0: number,
		y0: number,
		x1: number,
		y1: number
	) => {
		for (const line of polylines) {
			let minX = Infinity;
			let minY = Infinity;
			let maxX = -Infinity;
			let maxY = -Infinity;
			for (let k = 0; k + 1 < line.length; k += 2) {
				if (line[k] < minX) minX = line[k];
				if (line[k] > maxX) maxX = line[k];
				if (line[k + 1] < minY) minY = line[k + 1];
				if (line[k + 1] > maxY) maxY = line[k + 1];
			}
			if (maxX < x0 || minX > x1 || maxY < y0 || minY > y1) continue;
			ctx.moveTo(line[0], line[1]);
			for (let k = 2; k + 1 < line.length; k += 2) ctx.lineTo(line[k], line[k + 1]);
		}
	};

	// Hand-drawn wobble options in pixel space — null while the effect is off,
	// so every consumer keeps the untouched straight-line path. Shared by the
	// interactive hatch pass and the off-screen frame exporter so preview and
	// export wobble identically.
	const wobbleOptions = (pxPerMm: number): HandDrawnOptions | null =>
		params.handDrawn
			? {
					amplitudePx: params.wobbleAmplitudeMm * pxPerMm,
					wavelengthPx: params.wobbleWavelengthMm * pxPerMm,
					seed: params.wobbleSeed
				}
			: null;

	// Per-layer overrides fall back to the global parameters
	const effectiveHatch = (layer: LayerConfig) => ({
		penWidthMm: layer.penWidthMm ?? params.penWidthMm,
		spacingMinMm: layer.spacingMinMm ?? params.spacingMinMm,
		spacingMaxMm: layer.spacingMaxMm ?? params.spacingMaxMm,
		thresholdLow: layer.thresholdLow ?? params.hatchThresholdLow,
		thresholdHigh: layer.thresholdHigh ?? params.hatchThresholdHigh,
		gamma: layer.inkGamma ?? params.hatchGamma,
		inkBoost: layer.inkBoost ?? params.inkBoost
	});

	// 3. adjusted grid + layers -> segmentation per layer
	let segGeneration = 0;
	$effect(() => {
		// reactive dependencies
		trackSegLayerDeps();
		void params.algorithm;
		void params.tolerance;
		void params.smoothing;
		void params.minRegionSize;
		void params.slicCellSize;
		void params.slicCompactness;
		const grid = adjustedGrid;
		if (!grid) return;
		recomputeSegmentation(grid);
	});

	const recomputeSegmentation = async (grid: CellGrid) => {
		const generation = ++segGeneration;
		sharpStale = true;
		status.busy = true;
		const t0 = performance.now();
		const results: LayerResult[] = [];
		let totalRegions = 0;

		for (const layer of layers) {
			if (!layer.enabled) continue;
			const values = extractChannel(grid.r, grid.g, grid.b, layer.channel, layer.color);
			const seg = segmentGrid(values, grid.cols, grid.rows, {
				algorithm: params.algorithm,
				tolerance: params.tolerance,
				smoothing: params.smoothing,
				minRegionSize: params.minRegionSize,
				slicCellSize: params.slicCellSize,
				slicCompactness: params.slicCompactness
			});
			const geometries = buildRegionGeometries(
				seg.labels,
				seg.regionCount,
				grid.cols,
				grid.rows,
				grid.cellW,
				grid.cellH
			);
			results.push({
				layerId: layer.id,
				regions: geometries.map((geometry) => ({
					loops: geometry.loops,
					ink: seg.regionMean[geometry.id],
					boundsW: geometry.maxX - geometry.minX,
					boundsH: geometry.maxY - geometry.minY
				}))
			});
			totalRegions += seg.regionCount;
			// yield between layers so the UI stays responsive; bail if stale
			await nextFrame();
			if (generation !== segGeneration) return;
		}

		layerResults = results;
		status.segMs = performance.now() - t0;
		status.regions = totalRegions;
		status.busy = false;
	};

	// 4. segmentation + mapping config -> hatch lines on the visible canvas
	let hatchGeneration = 0;
	$effect(() => {
		trackHatchLayerDeps();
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
		// real reads — deriveds only register as dependencies when used
		const pxPerMm = imgWidth / outputWidthEff;
		const maskInsetPx = marginPx;
		const results = layerResults;
		if (results.length === 0 || !imgWidth || !hatchCanvas) {
			// no pass is coming: what the canvas holds is all there is
			sharpStale = false;
			return;
		}
		recomputeHatching(results, pxPerMm, maskInsetPx);
	});

	// Pick a hatch angle within the layer's range based on the region's own
	// shape (bbox diagonal): wide regions and tall regions get different
	// directions within the same layer.
	const angleForRegion = (
		layer: LayerConfig,
		region: Pick<RenderRegion, 'boundsW' | 'boundsH'>
	): number => {
		const base = Math.atan2(region.boundsH, region.boundsW) * (180 / Math.PI); // 0..90
		return layer.angleMin + (base / 90) * (layer.angleMax - layer.angleMin);
	};

	const recomputeHatching = async (
		results: LayerResult[],
		pxPerMm: number,
		maskInsetPx: number
	) => {
		const generation = ++hatchGeneration;
		const canvas = hatchCanvas;
		const ctx = canvas?.getContext('2d');
		if (!canvas || !ctx) return;
		const t0 = performance.now();
		sharpStale = true;

		ctx.globalCompositeOperation = 'source-over';
		ctx.globalAlpha = 1;
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		ctx.fillStyle = '#FFFEF7'; // warm paper white
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		setInkStyle(ctx);

		const wobble = wobbleOptions(pxPerMm);
		let totalLines = 0;
		// the same lines, kept for the zoomed stage to redraw
		const drawn: SharpLayer[] = [];

		for (const layer of layers) {
			if (!layer.enabled) continue;
			const result = results.find((res) => res.layerId === layer.id);
			if (!result) continue;

			const hatch = effectiveHatch(layer);
			// 'coverage' recreates the true tone: inked fraction matches the
			// perceptually weighted channel value
			const spacingOptions = {
				curve: 'coverage' as const,
				gamma: hatch.gamma,
				inkBoost: hatch.inkBoost
			};
			const penWidthPx = hatch.penWidthMm * pxPerMm;
			// Nominal spacing bounds: a minimum below the pen width is allowed
			// and produces overlapping lines on purpose.
			const minSpacingPx = Math.max(hatch.spacingMinMm * pxPerMm, 0.1);
			const maxSpacingPx = Math.max(hatch.spacingMaxMm * pxPerMm, minSpacingPx);
			const thresholdHigh = Math.max(hatch.thresholdHigh, hatch.thresholdLow);

			const layerSegments: HatchSegments[] = [];
			const layerPolylines: HatchPolyline[][] = [];
			ctx.strokeStyle = layer.color;
			ctx.lineWidth = penWidthPx;
			ctx.beginPath();
			for (const region of result.regions) {
				region.hatchSegments = undefined;
				region.hatchPolylines = undefined;
				if (region.ink < hatch.thresholdLow || region.ink > thresholdHigh) continue;
				const spacing = spacingForInk(
					region.ink,
					penWidthPx,
					minSpacingPx,
					maxSpacingPx,
					spacingOptions
				);
				let segments = hatchPolygon(
					region.loops,
					angleForRegion(layer, region),
					spacing,
					penWidthPx
				);
				// an active page format masks its margin: no ink beyond the
				// drawable area, exactly
				if (maskInsetPx > 0) {
					segments = clipSegmentsToRect(
						segments,
						maskInsetPx,
						maskInsetPx,
						canvas.width - maskInsetPx,
						canvas.height - maskInsetPx
					);
				}
				region.hatchSegments = segments;
				totalLines += segments.length / 4;
				layerSegments.push(segments);
				if (wobble) {
					const polylines = handDrawnPolylines(segments, wobble);
					region.hatchPolylines = polylines;
					layerPolylines.push(polylines);
					tracePolylines(ctx, polylines);
				} else {
					traceSegments(ctx, segments);
				}
			}
			ctx.stroke();
			drawn.push({
				color: layer.color,
				penWidthPx,
				segments: layerSegments,
				polylines: wobble ? layerPolylines : null
			});
			await nextFrame();
			if (generation !== hatchGeneration) return;
		}

		hatchReady = true;
		// this render reflects the latest committed view — the parked crop
		// preview (if any) can hand back to it
		cropPending = false;
		sharpLayers = drawn;
		sharpFrameW = canvas.width;
		sharpFrameH = canvas.height;
		sharpStale = false;
		// written from a plain counter: with no layer to await, this still
		// runs inside the hatch effect, which must not come to depend on it
		hatchVersion = ++hatchPasses;
		status.hatchMs = performance.now() - t0;
		status.lines = totalLines;
	};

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
		if (!hatchReady || !imgWidth) {
			plotEstimate = null;
			return;
		}
		const pxPerMm = imgWidth / outputWidthEff;
		const perLayer = layers
			.filter((layer) => layer.enabled)
			.map((layer) => {
				const result = layerResults.find((res) => res.layerId === layer.id);
				// wobbled lines are estimated on their real polyline geometry —
				// longer path, more corners, honest plot time
				const segmentLists =
					result?.regions.map((region) =>
						region.hatchPolylines
							? polylinesToSegments(region.hatchPolylines)
							: (region.hatchSegments ?? [])
					) ?? [];
				return {
					name: layer.name,
					seconds: estimateLayerPlotTime(segmentLists, pxPerMm, config).seconds
				};
			});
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
			tip += ` — per pen: ${breakdown} (pen changes not included)`;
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
		layers = layers.filter((layer) => layer.id !== id);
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
		layers = clone.layers;
	};

	/**
	 * Apply settings as a new look: a preset, a settings file, an example.
	 * They become the baseline every section's reset goes back to.
	 */
	const applyLook = (settings: Rstr2Settings) => {
		applySettings(settings);
		baseline = plainCopy(settings);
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
		inputImage = example.src;
		inputName = example.name;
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
	// back until the section is edited by hand.
	let paramUndo: Record<ParamSection, UndoStep<Partial<Rstr2Params>>[]> = $state.raw({
		image: [],
		segmentation: [],
		lines: []
	});
	let layerUndo: UndoStep<LayerConfig[]>[] = $state.raw([]);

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
		paramUndo = {
			...paramUndo,
			[section]: pushUndo(paramUndo[section], before, sectionValues(params, section))
		};
		markSettingsEdited();
	};

	/** replace the layer stack in one step that undo can take back */
	const changeLayers = (next: LayerConfig[]) => {
		const before = plainCopy(layers);
		layers = plainCopy(next);
		layerUndo = pushUndo(layerUndo, before, plainCopy(next));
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
			layers = plainCopy(target);
			layerUndo = layerUndo.slice(0, -1);
		} else {
			const target = undoTarget(paramUndo[section], sectionValues(params, section));
			if (!target) return;
			Object.assign(params, target);
			paramUndo = { ...paramUndo, [section]: paramUndo[section].slice(0, -1) };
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
		baseline = plainCopy(preset.settings);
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
		buildExportName(videoName || inputName, suffix, ext, stamp());

	/** assemble the current design as SVG text — shared by export and ordering */
	const buildSvgText = (): string | null => {
		if (!imgWidth) return null;
		const pxPerMm = imgWidth / outputWidthEff;
		const exportLayers = layers
			.filter((layer) => layer.enabled)
			.map((layer) => {
				const result = layerResults.find((res) => res.layerId === layer.id);
				return {
					layer,
					penWidthPx: effectiveHatch(layer).penWidthMm * pxPerMm,
					segments: result?.regions.map((region) => region.hatchSegments ?? []) ?? [],
					polylines: params.handDrawn
						? (result?.regions.map((region) => region.hatchPolylines ?? []) ?? [])
						: undefined
				};
			});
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
		return checkOrder({ ...params, outputWidthMm: widthMm }, layers, heightMm / widthMm);
	};

	// live quote for the order-button subtext: the same math the order dialog
	// runs, recomputed as the design changes. null (falling back to the
	// starting price) while the render is busy or the design isn't orderable.
	const orderLiveQuote = $derived.by(() => {
		if (!hatchReady || status.busy || !imgWidth || !imgHeight) return null;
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
		if (!hatchReady || status.busy || !imgWidth || !imgHeight) return;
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
				sourceName: videoName || inputName,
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
				sourceName: videoName || inputName,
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

	/**
	 * Run one frame through the full pipeline off-screen: grid -> adjust ->
	 * per-layer segmentation -> hatching. Same math as the interactive
	 * effects, but synchronous and without touching any reactive state.
	 */
	const computeExportLayers = (px: Uint8ClampedArray, w: number, h: number): ExportLayer[] => {
		const adjustments = {
			brightness: params.brightness,
			contrast: params.contrast,
			gamma: params.imageGamma,
			saturation: params.saturation,
			vibrance: params.vibrance
		};
		const grid = computeCellGrid(px, w, h, params.resolution);
		const adjusted = isNeutralAdjustment(adjustments)
			? grid
			: { ...grid, ...adjustColors(grid.r, grid.g, grid.b, adjustments) };
		const pxPerMm = w / outputWidthEff;
		const maskInsetPx = marginPx;
		const wobble = wobbleOptions(pxPerMm);
		return layers
			.filter((layer) => layer.enabled)
			.map((layer) => {
				const values = extractChannel(
					adjusted.r,
					adjusted.g,
					adjusted.b,
					layer.channel,
					layer.color
				);
				const seg = segmentGrid(values, adjusted.cols, adjusted.rows, {
					algorithm: params.algorithm,
					tolerance: params.tolerance,
					smoothing: params.smoothing,
					minRegionSize: params.minRegionSize,
					slicCellSize: params.slicCellSize,
					slicCompactness: params.slicCompactness
				});
				const geometries = buildRegionGeometries(
					seg.labels,
					seg.regionCount,
					adjusted.cols,
					adjusted.rows,
					adjusted.cellW,
					adjusted.cellH
				);
				const hatch = effectiveHatch(layer);
				const penWidthPx = hatch.penWidthMm * pxPerMm;
				const minSpacingPx = Math.max(hatch.spacingMinMm * pxPerMm, 0.1);
				const maxSpacingPx = Math.max(hatch.spacingMaxMm * pxPerMm, minSpacingPx);
				const thresholdHigh = Math.max(hatch.thresholdHigh, hatch.thresholdLow);
				const spacingOptions = {
					curve: 'coverage' as const,
					gamma: hatch.gamma,
					inkBoost: hatch.inkBoost
				};
				const segments = geometries.map((geometry) => {
					const ink = seg.regionMean[geometry.id];
					if (ink < hatch.thresholdLow || ink > thresholdHigh) return [];
					const spacing = spacingForInk(
						ink,
						penWidthPx,
						minSpacingPx,
						maxSpacingPx,
						spacingOptions
					);
					const angle = angleForRegion(layer, {
						boundsW: geometry.maxX - geometry.minX,
						boundsH: geometry.maxY - geometry.minY
					});
					const lines = hatchPolygon(geometry.loops, angle, spacing, penWidthPx);
					return maskInsetPx > 0
						? clipSegmentsToRect(lines, maskInsetPx, maskInsetPx, w - maskInsetPx, h - maskInsetPx)
						: lines;
				});
				return {
					layer,
					penWidthPx,
					segments,
					polylines: wobble
						? segments.map((segmentList) => handDrawnPolylines(segmentList, wobble))
						: undefined
				};
			});
	};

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
		ctx.fillStyle = '#FFFEF7'; // warm paper white
		ctx.fillRect(0, 0, w, h);
		setInkStyle(ctx);
		for (const { layer, penWidthPx, segments, polylines } of exportLayers) {
			ctx.strokeStyle = layer.color;
			ctx.lineWidth = penWidthPx;
			ctx.beginPath();
			if (polylines) {
				for (const lineList of polylines) tracePolylines(ctx, lineList);
			} else {
				for (const segmentList of segments) traceSegments(ctx, segmentList);
			}
			ctx.stroke();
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
		// the grab canvas is the working frame (page-shaped while a format is
		// active), not the raw video size — every frame goes through the crop
		// view the preview shows, snapshot once so a mid-export gesture can't
		// shear the sequence
		const grabCanvas = document.createElement('canvas');
		grabCanvas.width = imgWidth;
		grabCanvas.height = imgHeight;
		const grabCtx = grabCanvas.getContext('2d', { willReadFrequently: true });
		const frameView = viewMatrix({ ...view }, grabCanvas.width, grabCanvas.height);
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
				grabCtx.setTransform(1, 0, 0, 1, 0, 0);
				grabCtx.fillStyle = '#fff';
				grabCtx.fillRect(0, 0, grabCanvas.width, grabCanvas.height);
				grabCtx.setTransform(
					frameView.a,
					frameView.b,
					frameView.c,
					frameView.d,
					frameView.e,
					frameView.f
				);
				grabCtx.drawImage(el, 0, 0, el.videoWidth, el.videoHeight);
				grabCtx.setTransform(1, 0, 0, 1, 0, 0);
				const px = grabCtx.getImageData(0, 0, grabCanvas.width, grabCanvas.height).data;
				const exportLayers = computeExportLayers(px, grabCanvas.width, grabCanvas.height);
				const name = `frame-${String(frame).padStart(5, '0')}`;
				if (video.exportSvg) {
					const svg = buildSvgDocument(
						exportLayers,
						grabCanvas.width,
						grabCanvas.height,
						exportWidthMm,
						exportSettings,
						exportHeightMm
					);
					const data = encoder.encode(svg);
					entries.push({ name: `${both ? 'svg/' : ''}${name}.svg`, data });
					exporting.bytes += data.length;
				}
				if (video.exportRaster) {
					const blob = await renderRasterBlob(exportLayers, grabCanvas.width, grabCanvas.height);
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
			<section class="panel-group">
				<div class="group-head">
					<div class="group-title">image</div>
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
					<div class="group-title">segmentation</div>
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
					<div class="group-title">lines</div>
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
				width={previewBase?.w ?? 0}
				height={previewBase?.h ?? 0}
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
							aria-label={MODE_TIPS[mode]}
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
					{#if modeTip}
						<span class="stage-tip" aria-hidden="true">
							{MODE_TIPS[modeTip]}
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
			{:else if stageMode === 'reposition' && !viewIsDefault}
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
				<div class="group-title">presets</div>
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
					<div class="group-title">layers <span class="group-sub">· one per pen</span></div>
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
					title="compose onto a fixed page instead: the render takes the page's shape, the input crops into it, and the margin below is masked — click the active size again (or pick nothing in the list) to turn it off"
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
								? `stop composing on ${format.id} — back to the free output width`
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
						disabled={!hatchReady || status.busy}
						title="download a plottable SVG — one layer group per pen"
					>
						↓ SVG
					</button>
					<button
						class="primary-btn"
						onclick={downloadPng}
						disabled={!hatchReady || status.busy}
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
								disabled={!hatchReady ||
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
						disabled={!hatchReady || status.busy || exporting.running}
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

	.stage-modes button:last-of-type {
		border-left: none;
		border-radius: 0 8px 8px 0;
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
