// Placement: where a picture sits on the page.
//
// A picture is hatched in its own frame (frameW × frameH px) and then placed:
// its center lands on a point of the page, it gets a physical width, and it
// turns around its center. Moving or turning a picture only changes this
// mapping, so the lines it already has can be reused. Page coordinates are
// mm from the page's top-left corner; the page itself is rendered at
// pagePxPerMm.
//
// The matrix layout and the gesture vocabulary are the crop view's
// (viewTransform.ts), so the stage can feed both with the same events.

import type { HatchSegments } from './hatchTools';
import type { GestureDelta, Point, ViewMatrix } from './viewTransform';

export interface Placement {
	/** the picture's center on the page, mm from the page's top-left */
	cxMm: number;
	cyMm: number;
	/** physical width of the picture's frame; the height follows its aspect */
	widthMm: number;
	/** rotation around the picture's center, radians, clockwise on screen */
	rotation: number;
}

/** x' = a·x + c·y + e, y' = b·x + d·y + f */
export type Affine = ViewMatrix;

/** below this a picture can no longer be grabbed or plotted cleanly */
export const PLACEMENT_MIN_MM = 10;

/** a stored design can ask for any width: nothing sane is wider than this */
export const PLACEMENT_MAX_MM = 5000;

/** how many pictures cascade before a fresh one starts at the center again */
const NUDGE_CYCLE = 8;

/** the largest cascade step and the keep-on-page band, as a share of the shorter page side */
const NUDGE_FRACTION = 0.05;
const KEEP_ON_PAGE_FRACTION = 0.1;

const clamp = (value: number, min: number, max: number): number =>
	Math.min(Math.max(value, min), max);

const aspect = (frameW: number, frameH: number): number =>
	frameW > 0 && frameH > 0 ? frameH / frameW : 1;

export const placementHeightMm = (p: Placement, frameW: number, frameH: number): number =>
	p.widthMm * aspect(frameW, frameH);

/** frame px -> page px */
export const placementMatrix = (
	p: Placement,
	frameW: number,
	frameH: number,
	pagePxPerMm: number
): Affine => {
	const scale = frameW > 0 ? (p.widthMm * pagePxPerMm) / frameW : 1;
	const a = Math.cos(p.rotation) * scale;
	const b = Math.sin(p.rotation) * scale;
	const hw = frameW / 2;
	const hh = frameH / 2;
	// the frame's center lands on the placement's center
	return {
		a,
		b,
		c: -b,
		d: a,
		e: p.cxMm * pagePxPerMm - (a * hw - b * hh),
		f: p.cyMm * pagePxPerMm - (b * hw + a * hh)
	};
};

/** the reverse mapping. A matrix that flattens everything has none: identity comes back */
export const invertAffine = (m: Affine): Affine => {
	const det = m.a * m.d - m.b * m.c;
	if (!Number.isFinite(det) || Math.abs(det) < 1e-12) {
		return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
	}
	return {
		a: m.d / det,
		b: -m.b / det,
		c: -m.c / det,
		d: m.a / det,
		e: (m.c * m.f - m.d * m.e) / det,
		f: (m.b * m.e - m.a * m.f) / det
	};
};

export const applyAffine = (m: Affine, x: number, y: number): Point => ({
	x: m.a * x + m.c * y + m.e,
	y: m.b * x + m.d * y + m.f
});

/** the matrix that applies `inner` first, then `outer` */
export const composeAffine = (outer: Affine, inner: Affine): Affine => ({
	a: outer.a * inner.a + outer.c * inner.b,
	b: outer.b * inner.a + outer.d * inner.b,
	c: outer.a * inner.c + outer.c * inner.d,
	d: outer.b * inner.c + outer.d * inner.d,
	e: outer.a * inner.e + outer.c * inner.f + outer.e,
	f: outer.b * inner.e + outer.d * inner.f + outer.f
});

/** map a flat segment list through a matrix. Returns a new list */
export const transformSegments = (segments: HatchSegments, m: Affine): HatchSegments => {
	const out: HatchSegments = new Array(segments.length);
	for (let k = 0; k + 1 < segments.length; k += 2) {
		const x = segments[k];
		const y = segments[k + 1];
		out[k] = m.a * x + m.c * y + m.e;
		out[k + 1] = m.b * x + m.d * y + m.f;
	}
	return out;
};

/** the picture's four corners on the page in mm: top-left, top-right, bottom-right, bottom-left */
export const placementCornersMm = (p: Placement, frameW: number, frameH: number): Point[] => {
	const hw = p.widthMm / 2;
	const hh = placementHeightMm(p, frameW, frameH) / 2;
	const cos = Math.cos(p.rotation);
	const sin = Math.sin(p.rotation);
	const corner = (lx: number, ly: number): Point => ({
		x: p.cxMm + lx * cos - ly * sin,
		y: p.cyMm + lx * sin + ly * cos
	});
	return [corner(-hw, -hh), corner(hw, -hh), corner(hw, hh), corner(-hw, hh)];
};

export const pointInPlacement = (
	p: Placement,
	frameW: number,
	frameH: number,
	xMm: number,
	yMm: number
): boolean => {
	const dx = xMm - p.cxMm;
	const dy = yMm - p.cyMm;
	const cos = Math.cos(p.rotation);
	const sin = Math.sin(p.rotation);
	// the point in the picture's own, unrotated axes
	const lx = dx * cos + dy * sin;
	const ly = -dx * sin + dy * cos;
	return Math.abs(lx) <= p.widthMm / 2 && Math.abs(ly) <= placementHeightMm(p, frameW, frameH) / 2;
};

/** centered, unrotated, as large as fits inside the page minus the margin */
export const containPlacement = (
	frameW: number,
	frameH: number,
	pageWMm: number,
	pageHMm: number,
	marginMm = 0
): Placement => {
	// a margin that eats the whole page still leaves a tenth of it, as containView does
	const availW = Math.max(pageWMm - 2 * marginMm, pageWMm * 0.1);
	const availH = Math.max(pageHMm - 2 * marginMm, pageHMm * 0.1);
	const widthMm = Math.min(availW, availH / aspect(frameW, frameH));
	return {
		cxMm: pageWMm / 2,
		cyMm: pageHMm / 2,
		widthMm: clamp(widthMm, PLACEMENT_MIN_MM, PLACEMENT_MAX_MM),
		rotation: 0
	};
};

/**
 * Nudge the center so the picture can never be pushed off the page for good:
 * its bounding box always reaches a tenth of the page's shorter side in from
 * every edge it could leave over.
 */
const keepOnPage = (
	p: Placement,
	frameW: number,
	frameH: number,
	pageWMm: number,
	pageHMm: number
): Placement => {
	const hw = p.widthMm / 2;
	const hh = placementHeightMm(p, frameW, frameH) / 2;
	const cos = Math.abs(Math.cos(p.rotation));
	const sin = Math.abs(Math.sin(p.rotation));
	// half extents of the turned picture's bounding box
	const ex = hw * cos + hh * sin;
	const ey = hw * sin + hh * cos;
	const band = Math.min(pageWMm, pageHMm) * KEEP_ON_PAGE_FRACTION;
	let { cxMm, cyMm } = p;
	if (cxMm + ex < band) cxMm = band - ex;
	if (cxMm - ex > pageWMm - band) cxMm = pageWMm - band + ex;
	if (cyMm + ey < band) cyMm = band - ey;
	if (cyMm - ey > pageHMm - band) cyMm = pageHMm - band + ey;
	if (cxMm === p.cxMm && cyMm === p.cyMm) return p;
	return { ...p, cxMm, cyMm };
};

/**
 * One gesture step in page mm: `from` lands on `to` while the picture scales
 * by k and turns by dphi around it, the same meaning applyGesture gives a
 * step of the crop view. The width clamps to PLACEMENT_MIN_MM .. 4 × the
 * longer page side (the pivot math uses the factor that survives the clamp)
 * and the center clamps so the picture keeps a foothold on the page.
 * Returns a new placement.
 */
export const applyPlacementGesture = (
	p: Placement,
	delta: GestureDelta,
	frameW: number,
	frameH: number,
	pageWMm: number,
	pageHMm: number
): Placement => {
	const maxWidth = Math.max(4 * Math.max(pageWMm, pageHMm), PLACEMENT_MIN_MM);
	const widthMm = clamp(p.widthMm * delta.k, PLACEMENT_MIN_MM, maxWidth);
	const k = p.widthMm > 0 ? widthMm / p.widthMm : 1;
	const cos = Math.cos(delta.dphi) * k;
	const sin = Math.sin(delta.dphi) * k;
	// keep the point under `from` under `to`: c' = to + k·R(dphi)·(c − from)
	const dx = p.cxMm - delta.from.x;
	const dy = p.cyMm - delta.from.y;
	return keepOnPage(
		{
			cxMm: delta.to.x + cos * dx - sin * dy,
			cyMm: delta.to.y + sin * dx + cos * dy,
			widthMm,
			rotation: p.rotation + delta.dphi
		},
		frameW,
		frameH,
		pageWMm,
		pageHMm
	);
};

/**
 * The page changed size: keep each picture's relative position. 'fit' scales
 * by the smaller of the two side ratios, so whatever was inside the page
 * stays inside. Flipping a page to landscape and back shrinks twice that
 * way; 'short-side' scales by the ratio of the shorter sides instead, which
 * leaves the size alone on a flip and agrees with 'fit' between formats of
 * the same shape.
 */
export const rescalePlacement = (
	p: Placement,
	from: { wMm: number; hMm: number },
	to: { wMm: number; hMm: number },
	scaleBy: 'fit' | 'short-side' = 'fit'
): Placement => {
	if (!(from.wMm > 0) || !(from.hMm > 0) || !(to.wMm > 0) || !(to.hMm > 0)) return p;
	const rx = to.wMm / from.wMm;
	const ry = to.hMm / from.hMm;
	const scale =
		scaleBy === 'short-side'
			? Math.min(to.wMm, to.hMm) / Math.min(from.wMm, from.hMm)
			: Math.min(rx, ry);
	return {
		cxMm: p.cxMm * rx,
		cyMm: p.cyMm * ry,
		widthMm: clamp(p.widthMm * scale, PLACEMENT_MIN_MM, PLACEMENT_MAX_MM),
		rotation: p.rotation
	};
};

/**
 * Where a picture added to a page starts: it fits a box half the page's
 * shorter drawable side, centered, and each further one (`index`) steps
 * down and to the right so copies do not sit exactly on top of each other.
 */
export const defaultPlacement = (
	frameW: number,
	frameH: number,
	pageWMm: number,
	pageHMm: number,
	marginMm: number,
	index: number
): Placement => {
	const drawW = Math.max(pageWMm - 2 * marginMm, pageWMm * 0.1);
	const drawH = Math.max(pageHMm - 2 * marginMm, pageHMm * 0.1);
	const box = Math.min(drawW, drawH) / 2;
	const ratio = aspect(frameW, frameH);
	// the longer side of the picture takes the box
	const widthMm = ratio > 1 ? box / ratio : box;
	const width = clamp(widthMm, PLACEMENT_MIN_MM, PLACEMENT_MAX_MM);
	const steps = Number.isFinite(index)
		? ((Math.trunc(index) % NUDGE_CYCLE) + NUDGE_CYCLE) % NUDGE_CYCLE
		: 0;
	// the last step of the cascade still has to end inside the drawable area
	const roomX = Math.max((drawW - width) / 2, 0);
	const roomY = Math.max((drawH - width * ratio) / 2, 0);
	const step = Math.min(
		Math.min(pageWMm, pageHMm) * NUDGE_FRACTION,
		roomX / (NUDGE_CYCLE - 1),
		roomY / (NUDGE_CYCLE - 1)
	);
	return {
		cxMm: pageWMm / 2 + steps * step,
		cyMm: pageHMm / 2 + steps * step,
		widthMm: width,
		rotation: 0
	};
};

const finite = (value: unknown): value is number =>
	typeof value === 'number' && Number.isFinite(value);

/**
 * A placement read back from storage. Each field falls back on its own, so
 * one broken number does not throw the rest of a placement away.
 */
export const sanitizePlacement = (value: unknown, fallback: Placement): Placement => {
	if (typeof value !== 'object' || value === null) return { ...fallback };
	const record = value as Record<string, unknown>;
	return {
		cxMm: finite(record.cxMm) ? record.cxMm : fallback.cxMm,
		cyMm: finite(record.cyMm) ? record.cyMm : fallback.cyMm,
		widthMm:
			finite(record.widthMm) && record.widthMm > 0
				? clamp(record.widthMm, PLACEMENT_MIN_MM, PLACEMENT_MAX_MM)
				: fallback.widthMm,
		rotation: finite(record.rotation) ? record.rotation : fallback.rotation
	};
};

/** exact-field compare, like viewsEqual */
export const placementsEqual = (a: Placement, b: Placement): boolean =>
	a.cxMm === b.cxMm && a.cyMm === b.cyMm && a.widthMm === b.widthMm && a.rotation === b.rotation;

/**
 * Resize handle math: the corner `corner` (0..3 as in placementCornersMm) is
 * dragged to (xMm, yMm). The opposite corner stays put and the aspect ratio
 * and rotation stay as they are, so the dragged corner follows the pointer
 * along the picture's diagonal.
 */
export const resizeFromCorner = (
	p: Placement,
	frameW: number,
	frameH: number,
	corner: number,
	xMm: number,
	yMm: number
): Placement => {
	const index = ((Math.trunc(corner) % 4) + 4) % 4;
	const w = p.widthMm;
	const h = placementHeightMm(p, frameW, frameH);
	const diagonal = Math.hypot(w, h);
	if (!(diagonal > 0)) return p;
	const anchor = placementCornersMm(p, frameW, frameH)[(index + 2) % 4];
	const cos = Math.cos(p.rotation);
	const sin = Math.sin(p.rotation);
	// unit vector from the fixed corner to the dragged one, in the picture's own axes
	const ux = ((index === 1 || index === 2 ? 1 : -1) * w) / diagonal;
	const uy = ((index >= 2 ? 1 : -1) * h) / diagonal;
	// the pointer in the same axes, measured from the fixed corner
	const dx = xMm - anchor.x;
	const dy = yMm - anchor.y;
	const lx = dx * cos + dy * sin;
	const ly = -dx * sin + dy * cos;
	const scale = diagonal / w;
	const length = clamp(lx * ux + ly * uy, PLACEMENT_MIN_MM * scale, PLACEMENT_MAX_MM * scale);
	// the new center sits halfway along the diagonal
	const mx = (ux * length) / 2;
	const my = (uy * length) / 2;
	return {
		cxMm: anchor.x + mx * cos - my * sin,
		cyMm: anchor.y + mx * sin + my * cos,
		widthMm: length / scale,
		rotation: p.rotation
	};
};

/**
 * Rotate handle math: the rotation that points the handle above the top edge
 * at (xMm, yMm). A pointer straight above the center gives 0, one to its
 * right a quarter turn. The result is the equivalent angle closest to the
 * current rotation, so a drag never jumps by a full turn.
 */
export const rotationFromHandle = (p: Placement, xMm: number, yMm: number): number => {
	const dx = xMm - p.cxMm;
	const dy = yMm - p.cyMm;
	if (dx === 0 && dy === 0) return p.rotation;
	const angle = Math.atan2(dx, -dy);
	const turn = 2 * Math.PI;
	return angle + Math.round((p.rotation - angle) / turn) * turn;
};
