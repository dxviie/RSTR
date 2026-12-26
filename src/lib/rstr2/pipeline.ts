// The engine's stages as plain functions: cell grid -> color adjust ->
// per-layer segmentation -> hatch lines -> the picture's own edge -> its
// place on a page -> what the pictures above it hide. The studio's live
// render walks them one stage and one layer at a time so the UI can breathe
// in between; the frame-sequence export runs them back to back
// (renderFrame). Both get the same lines from the same code.
//
// Nothing in here touches the DOM or reactive state.

import { computeCellGrid, insideMask, type CellGrid } from './grid';
import { handDrawnPolylines, type HandDrawnOptions, type HatchPolyline } from './handDrawn';
import { clipSegmentsToRect, hatchPolygon, spacingForInk, type HatchSegments } from './hatchTools';
import { adjustColors, isNeutralAdjustment, type ImageAdjustments } from './imageAdjust';
import { extractChannel, type LayerConfig } from './layers';
import {
	alphaAt,
	clipSegmentsToQuad,
	keepSegmentsInside,
	knockOutSegments,
	quadBounds,
	throughAffine,
	type Bounds,
	type PointTest
} from './lineClip';
import type { Rstr2Params } from './params';
import { applyAffine, invertAffine, transformSegments, type Affine } from './placement';
import { buildRegionGeometries } from './regionTools';
import { segmentGrid, type SegmentationOptions } from './segmentation';
import type { ExportLayer } from './svgExport';
import type { Point } from './viewTransform';

/** one tonal region of a layer, ready to hatch */
export interface RenderRegion {
	loops: Float64Array[];
	/** mean channel intensity, 0..1 */
	ink: number;
	/** bounding box dimensions in px, drives the per-region hatch angle */
	boundsW: number;
	boundsH: number;
}

/** a layer's segmentation: its regions, in the order the lines keep */
export interface LayerResult {
	layerId: string;
	regions: RenderRegion[];
}

/**
 * A layer's finished lines. `segments` and `polylines` hold one list per
 * region of the layer's LayerResult, in the same order; a region the
 * threshold band skips keeps an empty list, so the lists line up with the
 * regions everywhere they are used (canvas, SVG, plot time).
 */
export interface HatchedLayer {
	layerId: string;
	color: string;
	penWidthPx: number;
	segments: HatchSegments[];
	/** the hand-drawn variants, drawn in place of the segments while wobble is on */
	polylines: HatchPolyline[][] | null;
	lineCount: number;
}

/** the area lines may reach, in frame px */
export interface ClipRect {
	x0: number;
	y0: number;
	x1: number;
	y1: number;
}

export const imageAdjustments = (params: Rstr2Params): ImageAdjustments => ({
	brightness: params.brightness,
	contrast: params.contrast,
	gamma: params.imageGamma,
	saturation: params.saturation,
	vibrance: params.vibrance
});

/** the grid with the image adjustments applied; the same grid when they are neutral */
export const adjustGrid = (grid: CellGrid, params: Rstr2Params): CellGrid => {
	const adjustments = imageAdjustments(params);
	if (isNeutralAdjustment(adjustments)) return grid;
	const { r, g, b } = adjustColors(grid.r, grid.g, grid.b, adjustments);
	return { ...grid, r, g, b };
};

export const segmentationOptions = (params: Rstr2Params): SegmentationOptions => ({
	algorithm: params.algorithm,
	tolerance: params.tolerance,
	smoothing: params.smoothing,
	minRegionSize: params.minRegionSize,
	slicCellSize: params.slicCellSize,
	slicCompactness: params.slicCompactness
});

/** one layer's channel out of the grid, split into tonal regions */
export const segmentLayer = (
	grid: CellGrid,
	layer: LayerConfig,
	params: Rstr2Params
): { result: LayerResult; regionCount: number } => {
	const values = extractChannel(grid.r, grid.g, grid.b, layer.channel, layer.color);
	// cells the picture does not cover are no region's business: no
	// contour runs around them and no line is drawn into them
	const seg = segmentGrid(values, grid.cols, grid.rows, {
		...segmentationOptions(params),
		mask: insideMask(grid)
	});
	const geometries = buildRegionGeometries(
		seg.labels,
		seg.regionCount,
		grid.cols,
		grid.rows,
		grid.cellW,
		grid.cellH
	);
	return {
		result: {
			layerId: layer.id,
			regions: geometries.map((geometry) => ({
				loops: geometry.loops,
				ink: seg.regionMean[geometry.id],
				boundsW: geometry.maxX - geometry.minX,
				boundsH: geometry.maxY - geometry.minY
			}))
		},
		regionCount: seg.regionCount
	};
};

/** per-layer overrides fall back to the global parameters */
export const effectiveHatch = (layer: LayerConfig, params: Rstr2Params) => ({
	penWidthMm: layer.penWidthMm ?? params.penWidthMm,
	spacingMinMm: layer.spacingMinMm ?? params.spacingMinMm,
	spacingMaxMm: layer.spacingMaxMm ?? params.spacingMaxMm,
	thresholdLow: layer.thresholdLow ?? params.hatchThresholdLow,
	thresholdHigh: layer.thresholdHigh ?? params.hatchThresholdHigh,
	gamma: layer.inkGamma ?? params.hatchGamma,
	inkBoost: layer.inkBoost ?? params.inkBoost
});

/**
 * Hand-drawn wobble options in pixel space; null while the effect is off, so
 * every consumer keeps the untouched straight-line path.
 */
export const wobbleOptions = (params: Rstr2Params, pxPerMm: number): HandDrawnOptions | null =>
	params.handDrawn
		? {
				amplitudePx: params.wobbleAmplitudeMm * pxPerMm,
				wavelengthPx: params.wobbleWavelengthMm * pxPerMm,
				seed: params.wobbleSeed
			}
		: null;

/**
 * Pick a hatch angle within the layer's range from the region's own shape
 * (bbox diagonal): wide regions and tall regions get different directions
 * within the same layer.
 */
export const angleForRegion = (
	layer: LayerConfig,
	region: Pick<RenderRegion, 'boundsW' | 'boundsH'>
): number => {
	const base = Math.atan2(region.boundsH, region.boundsW) * (180 / Math.PI); // 0..90
	return layer.angleMin + (base / 90) * (layer.angleMax - layer.angleMin);
};

/**
 * Hatch one layer's regions. `clip` masks the margin of a page format: no
 * ink beyond the drawable area, exactly. `wobble` turns the straight lines
 * into hand-drawn polylines on top; the segments are kept either way.
 */
export const hatchLayer = (
	layer: LayerConfig,
	result: LayerResult,
	params: Rstr2Params,
	pxPerMm: number,
	clip: ClipRect | null,
	wobble: HandDrawnOptions | null
): HatchedLayer => {
	const hatch = effectiveHatch(layer, params);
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

	let lineCount = 0;
	const segments = result.regions.map((region): HatchSegments => {
		if (region.ink < hatch.thresholdLow || region.ink > thresholdHigh) return [];
		const spacing = spacingForInk(
			region.ink,
			penWidthPx,
			minSpacingPx,
			maxSpacingPx,
			spacingOptions
		);
		let lines = hatchPolygon(region.loops, angleForRegion(layer, region), spacing, penWidthPx);
		if (clip) lines = clipSegmentsToRect(lines, clip.x0, clip.y0, clip.x1, clip.y1);
		lineCount += lines.length / 4;
		return lines;
	});
	return {
		layerId: layer.id,
		color: layer.color,
		penWidthPx,
		segments,
		polylines: wobble ? segments.map((lines) => handDrawnPolylines(lines, wobble)) : null,
		lineCount
	};
};

/** hand-drawn variants for a layer of straight lines; none without a wobble */
export const wobbleLayer = (
	layer: HatchedLayer,
	wobble: HandDrawnOptions | null
): HatchedLayer => ({
	...layer,
	polylines: wobble ? layer.segments.map((lines) => handDrawnPolylines(lines, wobble)) : null
});

/**
 * Where a frame holds picture: its alpha, one byte per pixel. Only frames
 * with see-through parts have one (a transparent image, a crop that leaves
 * paper bare, a cut-out).
 */
export interface FrameShape {
	alpha: Uint8Array;
	w: number;
	h: number;
}

/** alpha from here up counts as picture, the same mark the cell grid uses */
export const SHAPE_ALPHA = 128;

/** the shape of a frame with see-through parts; null for one that is covered everywhere */
export const frameShape = (px: Uint8ClampedArray, w: number, h: number): FrameShape | null => {
	const n = w * h;
	let open = false;
	for (let p = 3; p < n * 4; p += 4) {
		if (px[p] < SHAPE_ALPHA) {
			open = true;
			break;
		}
	}
	if (!open) return null;
	const alpha = new Uint8Array(n);
	for (let i = 0, p = 3; i < n; i++, p += 4) alpha[i] = px[p];
	return { alpha, w, h };
};

/** true inside a shape, in the frame's own px */
export const shapeTest = (shape: FrameShape): PointTest =>
	alphaAt(shape.alpha, shape.w, shape.h, SHAPE_ALPHA);

/**
 * The picture's own edge: keep only the parts of a layer's straight lines
 * that lie on the picture. The regions come from whole cells, so their
 * lines reach past a see-through edge by up to a cell; this trims them back
 * to the pixels.
 */
export const edgeLayer = (raw: HatchedLayer, shape: FrameShape): HatchedLayer => {
	const inside = shapeTest(shape);
	let lineCount = 0;
	const segments = raw.segments.map((lines): HatchSegments => {
		if (lines.length === 0) return lines;
		const kept = keepSegmentsInside(lines, inside);
		lineCount += kept.length / 4;
		return kept;
	});
	return { ...raw, segments, polylines: null, lineCount };
};

/** what a picture hides of the pictures under it, in sheet px */
export interface Cover {
	/** the picture's frame on the sheet, corner by corner */
	quad: Point[];
	bounds: Bounds;
	/** true where the picture is, for one with a shape; null hides the whole quad */
	inside: PointTest | null;
	/** changes whenever the cover does */
	key: string;
}

/** the cover of a picture placed by `matrix` (frame px -> sheet px) */
export const coverOf = (
	matrix: Affine,
	frameW: number,
	frameH: number,
	shape: FrameShape | null,
	key: string
): Cover => {
	const quad = [
		applyAffine(matrix, 0, 0),
		applyAffine(matrix, frameW, 0),
		applyAffine(matrix, frameW, frameH),
		applyAffine(matrix, 0, frameH)
	];
	return {
		quad,
		bounds: quadBounds(quad),
		inside: shape ? throughAffine(shapeTest(shape), invertAffine(matrix)) : null,
		key
	};
};

/**
 * The last step for a layer on a sheet: take out what the pictures above
 * hide, then make the lines hand-drawn. A plain picture hides its whole
 * frame, cut exactly; one with a shape hides where it is.
 */
export const finishLayer = (
	placed: HatchedLayer,
	covers: Cover[],
	wobble: HandDrawnOptions | null
): HatchedLayer => {
	if (covers.length === 0) return wobbleLayer(placed, wobble);
	let lineCount = 0;
	const segments = placed.segments.map((lines): HatchSegments => {
		let left = lines;
		for (const cover of covers) {
			if (left.length === 0) break;
			left = cover.inside
				? knockOutSegments(left, cover.inside, cover.bounds)
				: clipSegmentsToQuad(left, cover.quad, false);
		}
		lineCount += left.length / 4;
		return left;
	});
	return wobbleLayer({ ...placed, segments, lineCount }, wobble);
};

/**
 * Where a picture that was hatched in its own frame goes on the sheet. A
 * page holds each picture at a size, a spot and an angle of its own: the
 * lines are made at the picture's own scale first and placed after.
 */
export interface SheetPlacement {
	/** frame px -> sheet px */
	matrix: Affine;
	/** what the sheet's lines are cut to: the page inside its margin */
	clip: ClipRect | null;
	/** sheet px per mm of paper: sizes the wobble */
	pxPerMm: number;
}

/**
 * Put a layer hatched in its own frame (straight lines, nothing clipped) on
 * the sheet: through the placement, cut to the drawable area, and only then
 * made hand-drawn, so the wobble runs at the sheet's scale and a cut line
 * keeps a clean end.
 */
export const placeLayer = (
	raw: HatchedLayer,
	sheet: SheetPlacement,
	wobble: HandDrawnOptions | null
): HatchedLayer => {
	const { matrix, clip } = sheet;
	let lineCount = 0;
	const segments = raw.segments.map((lines): HatchSegments => {
		if (lines.length === 0) return lines;
		let placed = transformSegments(lines, matrix);
		if (clip) placed = clipSegmentsToRect(placed, clip.x0, clip.y0, clip.x1, clip.y1);
		lineCount += placed.length / 4;
		return placed;
	});
	return {
		layerId: raw.layerId,
		color: raw.color,
		// a placement turns and scales evenly: one factor for every direction
		penWidthPx: raw.penWidthPx * Math.hypot(matrix.a, matrix.b),
		segments,
		polylines: wobble ? segments.map((lines) => handDrawnPolylines(lines, wobble)) : null,
		lineCount
	};
};

/** the margin band of a page format as a clip rect; null when there is none */
export const marginClip = (maskInsetPx: number, w: number, h: number): ClipRect | null =>
	maskInsetPx > 0
		? { x0: maskInsetPx, y0: maskInsetPx, x1: w - maskInsetPx, y1: h - maskInsetPx }
		: null;

/** a layer's finished lines in the shape the SVG and raster writers take */
export const toExportLayer = (layer: LayerConfig, hatched: HatchedLayer): ExportLayer => ({
	layer,
	penWidthPx: hatched.penWidthPx,
	segments: hatched.segments,
	polylines: hatched.polylines ?? undefined
});

/**
 * Run one frame through the whole pipeline in one go: grid -> adjust ->
 * per-layer segmentation -> hatching. What the frame-sequence export calls
 * for every frame of a video. With `sheet` the frame is the picture's own
 * and its lines come back placed on the sheet.
 */
export const renderFrame = (
	px: Uint8ClampedArray,
	w: number,
	h: number,
	params: Rstr2Params,
	layers: LayerConfig[],
	pxPerMm: number,
	maskInsetPx: number,
	sheet: SheetPlacement | null = null
): ExportLayer[] => {
	const grid = adjustGrid(computeCellGrid(px, w, h, params.resolution), params);
	const clip = marginClip(maskInsetPx, w, h);
	const wobble = wobbleOptions(params, sheet ? sheet.pxPerMm : pxPerMm);
	// a frame the picture does not fill gets its lines trimmed to the picture
	const shape = grid.coverage ? frameShape(px, w, h) : null;
	return layers
		.filter((layer) => layer.enabled)
		.map((layer) => {
			const { result } = segmentLayer(grid, layer, params);
			if (!sheet && !shape) {
				return toExportLayer(layer, hatchLayer(layer, result, params, pxPerMm, clip, wobble));
			}
			let raw = hatchLayer(layer, result, params, pxPerMm, sheet ? null : clip, null);
			if (shape) raw = edgeLayer(raw, shape);
			return toExportLayer(
				layer,
				sheet ? placeLayer(raw, sheet, wobble) : wobbleLayer(raw, wobble)
			);
		});
};
