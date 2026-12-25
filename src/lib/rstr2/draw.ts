// How finished lines go onto a 2D canvas: the stage render, the zoomed
// redraw and the raster frames of a sequence all draw through here, so they
// agree on the paper, the ink and the order of strokes.

import type { HatchPolyline } from './handDrawn';
import type { HatchSegments } from './hatchTools';

/** warm paper white, the sheet every render starts from */
export const PAPER_COLOR = '#FFFEF7';

/** what a canvas needs to stroke one layer */
export interface DrawLayer {
	color: string;
	penWidthPx: number;
	segments: HatchSegments[];
	/** drawn in place of the segments when present */
	polylines?: HatchPolyline[][] | null;
}

/** the pipeline's ink on a 2D context: translucent, multiplied, round-capped */
export const setInkStyle = (ctx: CanvasRenderingContext2D) => {
	ctx.lineCap = 'round';
	ctx.globalCompositeOperation = 'multiply';
	ctx.globalAlpha = 0.85; // translucent-ink simulation
};

/** add straight hatch lines to the current path */
export const traceSegments = (ctx: CanvasRenderingContext2D, segments: HatchSegments) => {
	for (let k = 0; k < segments.length; k += 4) {
		ctx.moveTo(segments[k], segments[k + 1]);
		ctx.lineTo(segments[k + 2], segments[k + 3]);
	}
};

/** add hand-drawn hatch lines to the current path */
export const tracePolylines = (ctx: CanvasRenderingContext2D, polylines: HatchPolyline[]) => {
	for (const line of polylines) {
		ctx.moveTo(line[0], line[1]);
		for (let k = 2; k + 1 < line.length; k += 2) ctx.lineTo(line[k], line[k + 1]);
	}
};

/** traceSegments, minus the lines that stay outside a frame rect */
export const traceSegmentsIn = (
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
export const tracePolylinesIn = (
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

/** stroke one layer: all of its lines as a single path */
export const strokeLayer = (ctx: CanvasRenderingContext2D, layer: DrawLayer) => {
	ctx.strokeStyle = layer.color;
	ctx.lineWidth = layer.penWidthPx;
	ctx.beginPath();
	if (layer.polylines) {
		for (const lines of layer.polylines) tracePolylines(ctx, lines);
	} else {
		for (const segments of layer.segments) traceSegments(ctx, segments);
	}
	ctx.stroke();
};

/** strokeLayer for a zoomed view: only the lines that can reach the visible frame rect */
export const strokeLayerIn = (
	ctx: CanvasRenderingContext2D,
	layer: DrawLayer,
	x0: number,
	y0: number,
	x1: number,
	y1: number
) => {
	ctx.strokeStyle = layer.color;
	ctx.lineWidth = layer.penWidthPx;
	ctx.beginPath();
	if (layer.polylines) {
		for (const lines of layer.polylines) tracePolylinesIn(ctx, lines, x0, y0, x1, y1);
	} else {
		for (const segments of layer.segments) traceSegmentsIn(ctx, segments, x0, y0, x1, y1);
	}
	ctx.stroke();
};
