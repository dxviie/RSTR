// Inspect view: zooming into the finished artwork on the stage. Display
// only. It decides where the sheet sits on screen and never reaches the
// pipeline or an export. The crop, which does both, lives in viewTransform.ts.
//
// The sheet is the render surface as CSS fits it into the stage. A
// sheet-local point s (css px, 0..w × 0..h) lands on the stage at
//
//   o + t + z·s
//
// with o the fitted sheet's corner, t the pan offset (x, y) and z the zoom
// (1 = fitted). That is `translate(x, y) scale(z)` around the fitted
// element's top-left corner, which is how the stage applies it.

import type { Point } from './viewTransform';

export interface InspectView {
	/** zoom relative to the fitted sheet; 1 = the whole sheet */
	z: number;
	/** pan offset of the sheet's corner, css px */
	x: number;
	y: number;
}

/** where the fitted sheet sits inside the stage box that clips it, css px */
export interface StageGeometry {
	/** the stage box */
	vw: number;
	vh: number;
	/** the fitted sheet's corner inside that box */
	ox: number;
	oy: number;
	/** the fitted sheet's size */
	w: number;
	h: number;
	/** how far a zoomed sheet's edge may come in from the stage edge */
	pad: number;
}

export const INSPECT_ZOOM_MAX = 32;

/** above this the view counts as zoomed in, so float noise stays "fitted" */
const ZOOMED_THRESHOLD = 1.001;

export const fitInspectView = (): InspectView => ({ z: 1, x: 0, y: 0 });

export const isInspectZoomed = (view: InspectView): boolean => view.z > ZOOMED_THRESHOLD;

export const inspectViewsEqual = (a: InspectView, b: InspectView): boolean =>
	a.z === b.z && a.x === b.x && a.y === b.y;

const clamp = (value: number, min: number, max: number): number =>
	Math.min(Math.max(value, min), max);

/**
 * Keep the zoom in range and the sheet in view: an axis that still fits
 * inside the stage stays centered (nothing to pan there), a larger one may
 * be panned until its edge comes in by the stage padding. A view that isn't
 * zoomed comes back as the exact fit, so the fitted stage carries no
 * transform at all.
 */
export const clampInspectView = (view: InspectView, geo: StageGeometry): InspectView => {
	const z = clamp(view.z, 1, INSPECT_ZOOM_MAX);
	if (!(z > ZOOMED_THRESHOLD) || !geo.w || !geo.h) return fitInspectView();
	const axis = (t: number, o: number, size: number, viewSize: number): number => {
		const scaled = size * z;
		if (scaled <= viewSize - 2 * geo.pad) return (viewSize - scaled) / 2 - o;
		return clamp(t, viewSize - geo.pad - scaled - o, geo.pad - o);
	};
	return {
		z,
		x: axis(view.x, geo.ox, geo.w, geo.vw),
		y: axis(view.y, geo.oy, geo.h, geo.vh)
	};
};

/**
 * Zoom by `k` around the stage point `q`: the sheet point under it stays put
 * (the pivot math uses the factor that survives the zoom clamp), until the
 * pan clamp has to move it.
 */
export const zoomInspectAt = (
	view: InspectView,
	q: Point,
	k: number,
	geo: StageGeometry
): InspectView => {
	const z = clamp(view.z * k, 1, INSPECT_ZOOM_MAX);
	const kk = z / view.z;
	return clampInspectView(
		{
			z,
			x: q.x - geo.ox - kk * (q.x - geo.ox - view.x),
			y: q.y - geo.oy - kk * (q.y - geo.oy - view.y)
		},
		geo
	);
};

/** drag: move the sheet by a stage-space delta */
export const panInspect = (
	view: InspectView,
	dx: number,
	dy: number,
	geo: StageGeometry
): InspectView => clampInspectView({ z: view.z, x: view.x + dx, y: view.y + dy }, geo);

/**
 * One two-finger step: the sheet point under the fingers' midpoint `from`
 * follows it to `to` while the view zooms by `k`. A twist has no meaning
 * here, because rotating is a crop gesture.
 */
export const pinchInspect = (
	view: InspectView,
	from: Point,
	to: Point,
	k: number,
	geo: StageGeometry
): InspectView =>
	zoomInspectAt({ z: view.z, x: view.x + to.x - from.x, y: view.y + to.y - from.y }, to, k, geo);

/**
 * The stage was resized: keep the zoom, and keep the sheet point that sat at
 * the center of the stage there under the new fit.
 */
export const refitInspectView = (
	view: InspectView,
	from: StageGeometry,
	to: StageGeometry
): InspectView => {
	if (!isInspectZoomed(view) || !from.w || !from.h) return fitInspectView();
	// the centered point as a fraction of the sheet, which survives the resize
	const u = (from.vw / 2 - from.ox - view.x) / (view.z * from.w);
	const v = (from.vh / 2 - from.oy - view.y) / (view.z * from.h);
	return clampInspectView(
		{
			z: view.z,
			x: to.vw / 2 - to.ox - view.z * u * to.w,
			y: to.vh / 2 - to.oy - view.z * v * to.h
		},
		to
	);
};

/** is a stage point on the sheet as the view shows it? */
export const isOnSheet = (view: InspectView, q: Point, geo: StageGeometry): boolean => {
	const sx = (q.x - geo.ox - view.x) / view.z;
	const sy = (q.y - geo.oy - view.y) / view.z;
	return sx >= 0 && sx <= geo.w && sy >= 0 && sy <= geo.h;
};

/** the CSS transform for the fitted sheet, empty while fitted */
export const inspectTransform = (view: InspectView): string =>
	view.z === 1 && view.x === 0 && view.y === 0
		? ''
		: `translate(${view.x}px, ${view.y}px) scale(${view.z})`;

/** frame px -> device px of a stage-sized canvas, plus the frame rect in view */
export interface SharpMapping {
	/** device px per frame px */
	scale: number;
	tx: number;
	ty: number;
	/** the part of the frame that is on the canvas, frame px (unclamped) */
	x0: number;
	y0: number;
	x1: number;
	y1: number;
}

/**
 * How to draw frame-space lines onto a canvas that covers the stage box at
 * `dpr` device px per css px so they land exactly on the transformed sheet:
 * ctx.setTransform(scale, 0, 0, scale, tx, ty).
 */
export const sharpMapping = (
	view: InspectView,
	geo: StageGeometry,
	frameW: number,
	dpr: number
): SharpMapping => {
	const scale = (geo.w / frameW) * view.z * dpr;
	const tx = (geo.ox + view.x) * dpr;
	const ty = (geo.oy + view.y) * dpr;
	return {
		scale,
		tx,
		ty,
		x0: -tx / scale,
		y0: -ty / scale,
		x1: (geo.vw * dpr - tx) / scale,
		y1: (geo.vh * dpr - ty) / scale
	};
};

/**
 * The CSS transform that keeps a stage-sized canvas drawn for the view
 * `drawn` registered with the sheet under the view `now`. It rides along
 * with a gesture until the next redraw replaces it. Top-left origin.
 */
export const rideAlongTransform = (
	drawn: InspectView,
	now: InspectView,
	geo: StageGeometry
): string => {
	const k = now.z / drawn.z;
	const dx = geo.ox + now.x - k * (geo.ox + drawn.x);
	const dy = geo.oy + now.y - k * (geo.oy + drawn.y);
	return k === 1 && dx === 0 && dy === 0 ? '' : `translate(${dx}px, ${dy}px) scale(${k})`;
};
