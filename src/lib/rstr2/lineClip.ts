// Cutting finished hatch lines against a shape.
//
// Two jobs share this module. A knock-out removes the parts of a lower
// picture's lines that fall under the picture above it. A pixel edge keeps
// only the parts of a picture's own lines that fall inside its cut-out
// mask. Both come down to one question per point, "does the line survive
// here?", so the cutter takes that question as a function and walks each
// line asking it. The shape can then be anything: a turned frame, an alpha
// mask, or a mask seen through a placement.
//
// A frame is a convex quad, and for that case clipSegmentsToQuad computes
// the cut exactly instead of sampling.

import type { HatchSegments } from './hatchTools';
import type { Affine } from './placement';
import type { Point } from './viewTransform';

/** true where a point counts as inside a shape */
export type PointTest = (x: number, y: number) => boolean;

export interface Bounds {
	x0: number;
	y0: number;
	x1: number;
	y1: number;
}

export interface ClipRegion {
	/** the only area where `keep` can answer differently from `outsideKeeps` */
	bounds: Bounds;
	/** what holds everywhere else: lines stay (a knock-out) or go (a mask) */
	outsideKeeps: boolean;
}

/** distance between two looks at a line. Features thinner than this can slip through */
export const CLIP_STEP_PX = 0.75;

/** how close a cut end lands to the true edge of the shape */
const CROSSING_TOLERANCE_PX = 0.05;

/**
 * Keep the parts of each segment where keep(x, y) is true. Walks the
 * segment in steps of stepPx and finds each crossing by bisection to within
 * 0.05 px, always ending on the kept side. Cut pieces shorter than
 * minLengthPx are dropped. A segment that survives whole comes back
 * unchanged, with the same numbers, whatever its length.
 *
 * `region` is a shortcut for shapes with a known extent: the walk only
 * covers the stretch of each segment inside region.bounds, and everything
 * outside it is kept or dropped in one go.
 */
export const clipSegmentsWhere = (
	segments: HatchSegments,
	keep: PointTest,
	stepPx = CLIP_STEP_PX,
	minLengthPx = 0,
	region?: ClipRegion
): HatchSegments => {
	const out: HatchSegments = [];
	const step = stepPx > 0 ? stepPx : CLIP_STEP_PX;
	const outside = region ? region.outsideKeeps : false;

	for (let s = 0; s + 3 < segments.length; s += 4) {
		const ax = segments[s];
		const ay = segments[s + 1];
		const bx = segments[s + 2];
		const by = segments[s + 3];
		const dx = bx - ax;
		const dy = by - ay;

		// the stretch of the segment that runs through the bounds (Liang-Barsky)
		let tA = 0;
		let tB = 1;
		if (region) {
			const { x0, y0, x1, y1 } = region.bounds;
			let hit = true;
			for (let side = 0; side < 4 && hit; side++) {
				const p = side === 0 ? -dx : side === 1 ? dx : side === 2 ? -dy : dy;
				const q = side === 0 ? ax - x0 : side === 1 ? x1 - ax : side === 2 ? ay - y0 : y1 - ay;
				if (p === 0) {
					if (q < 0) hit = false;
				} else {
					const t = q / p;
					if (p < 0) {
						if (t > tB) hit = false;
						else if (t > tA) tA = t;
					} else if (t < tA) hit = false;
					else if (t < tB) tB = t;
				}
			}
			if (!hit) {
				if (outside) out.push(ax, ay, bx, by);
				continue;
			}
		}

		const length = Math.hypot(dx, dy);
		if (length === 0) {
			// a dot: one question settles it
			if (keep(ax, ay)) out.push(ax, ay, bx, by);
			continue;
		}

		// the kept run being built, as a start parameter
		let open = tA > 0 && outside;
		let start = 0;
		let prevT = tA;
		let prevKeep = keep(ax + dx * tA, ay + dy * tA);
		if (prevKeep !== open) {
			if (open) {
				pushPiece(out, ax, ay, bx, by, start, tA, length, minLengthPx);
				open = false;
			} else {
				open = true;
				start = tA;
			}
		}

		const samples = Math.max(1, Math.ceil(((tB - tA) * length) / step));
		for (let i = 1; i <= samples; i++) {
			const t = i === samples ? tB : tA + ((tB - tA) * i) / samples;
			const kept = keep(ax + dx * t, ay + dy * t);
			if (kept !== prevKeep) {
				// close in on the crossing between the last two looks
				let lo = prevT;
				let hi = t;
				while ((hi - lo) * length > CROSSING_TOLERANCE_PX) {
					const mid = (lo + hi) / 2;
					if (keep(ax + dx * mid, ay + dy * mid) === prevKeep) lo = mid;
					else hi = mid;
				}
				if (prevKeep) {
					pushPiece(out, ax, ay, bx, by, start, lo, length, minLengthPx);
					open = false;
				} else {
					open = true;
					start = hi;
				}
			}
			prevT = t;
			prevKeep = kept;
		}

		if (tB < 1 && prevKeep !== outside) {
			if (prevKeep) {
				pushPiece(out, ax, ay, bx, by, start, tB, length, minLengthPx);
				open = false;
			} else {
				open = true;
				start = tB;
			}
		}
		if (open) pushPiece(out, ax, ay, bx, by, start, 1, length, minLengthPx);
	}
	return out;
};

/** add the piece t0..t1 of a segment. The untouched ends keep their exact numbers */
const pushPiece = (
	out: HatchSegments,
	ax: number,
	ay: number,
	bx: number,
	by: number,
	t0: number,
	t1: number,
	length: number,
	minLengthPx: number
): void => {
	if (t0 <= 0 && t1 >= 1) {
		out.push(ax, ay, bx, by);
		return;
	}
	const pieceLength = (t1 - t0) * length;
	if (!(pieceLength > 0) || pieceLength < minLengthPx) return;
	const dx = bx - ax;
	const dy = by - ay;
	out.push(
		t0 <= 0 ? ax : ax + dx * t0,
		t0 <= 0 ? ay : ay + dy * t0,
		t1 >= 1 ? bx : ax + dx * t1,
		t1 >= 1 ? by : ay + dy * t1
	);
};

/**
 * Knock-out: remove the parts of the lines that fall inside a shape. Pass
 * the shape's bounding box when it has one, and lines that pass it by cost
 * nothing.
 */
export const knockOutSegments = (
	segments: HatchSegments,
	inside: PointTest,
	bounds?: Bounds,
	stepPx = CLIP_STEP_PX,
	minLengthPx = 0
): HatchSegments =>
	clipSegmentsWhere(
		segments,
		(x, y) => !inside(x, y),
		stepPx,
		minLengthPx,
		bounds ? { bounds, outsideKeeps: true } : undefined
	);

/**
 * Pixel edge: keep only the parts of the lines that fall inside a shape.
 * With a bounding box, lines that miss it are dropped without a look.
 */
export const keepSegmentsInside = (
	segments: HatchSegments,
	inside: PointTest,
	bounds?: Bounds,
	stepPx = CLIP_STEP_PX,
	minLengthPx = 0
): HatchSegments =>
	clipSegmentsWhere(
		segments,
		inside,
		stepPx,
		minLengthPx,
		bounds ? { bounds, outsideKeeps: false } : undefined
	);

/** twice the signed area of a polygon: its sign tells which way the corners run */
const signedArea2 = (corners: Point[]): number => {
	let area = 0;
	for (let i = 0; i < corners.length; i++) {
		const a = corners[i];
		const b = corners[(i + 1) % corners.length];
		area += a.x * b.y - b.x * a.y;
	}
	return area;
};

/**
 * True inside the convex quad given by 4 corners in order, either way
 * round. The edge itself counts as inside. A quad without area holds
 * nothing.
 */
export const insideQuad = (corners: Point[]): PointTest => {
	const turn = Math.sign(signedArea2(corners));
	if (turn === 0) return () => false;
	const n = corners.length;
	const px = corners.map((corner) => corner.x);
	const py = corners.map((corner) => corner.y);
	const ex = px.map((x, i) => (px[(i + 1) % n] - x) * turn);
	const ey = py.map((y, i) => (py[(i + 1) % n] - y) * turn);
	return (x, y) => {
		for (let i = 0; i < n; i++) {
			if (ex[i] * (y - py[i]) - ey[i] * (x - px[i]) < 0) return false;
		}
		return true;
	};
};

/** axis-aligned bounding box of a quad, so callers can skip lines that cannot touch it */
export const quadBounds = (corners: Point[]): Bounds => {
	let x0 = Infinity;
	let y0 = Infinity;
	let x1 = -Infinity;
	let y1 = -Infinity;
	for (const corner of corners) {
		if (corner.x < x0) x0 = corner.x;
		if (corner.x > x1) x1 = corner.x;
		if (corner.y < y0) y0 = corner.y;
		if (corner.y > y1) y1 = corner.y;
	}
	return { x0, y0, x1, y1 };
};

/**
 * Cut lines against a convex quad, exactly: no sampling, the ends land on
 * the quad's edges. keepInside true keeps what is inside the quad, false
 * knocks it out. Lines the cut does not touch come back with the same
 * numbers; cut pieces shorter than minLengthPx are dropped.
 */
export const clipSegmentsToQuad = (
	segments: HatchSegments,
	corners: Point[],
	keepInside: boolean,
	minLengthPx = 0
): HatchSegments => {
	const out: HatchSegments = [];
	const turn = Math.sign(signedArea2(corners));
	if (turn === 0) return keepInside ? out : segments.slice();
	const n = corners.length;

	for (let s = 0; s + 3 < segments.length; s += 4) {
		const ax = segments[s];
		const ay = segments[s + 1];
		const bx = segments[s + 2];
		const by = segments[s + 3];
		const dx = bx - ax;
		const dy = by - ay;
		// the stretch of the segment inside the quad (Cyrus-Beck)
		let tIn = 0;
		let tOut = 1;
		let hit = true;
		for (let i = 0; i < n && hit; i++) {
			const c = corners[i];
			const d = corners[(i + 1) % n];
			const ex = (d.x - c.x) * turn;
			const ey = (d.y - c.y) * turn;
			// how far inside this edge the start lies, and how that changes along the line
			const from = ex * (ay - c.y) - ey * (ax - c.x);
			const rate = ex * dy - ey * dx;
			if (rate === 0) {
				if (from < 0) hit = false;
			} else {
				const t = -from / rate;
				if (rate > 0) {
					if (t > tOut) hit = false;
					else if (t > tIn) tIn = t;
				} else if (t < tIn) hit = false;
				else if (t < tOut) tOut = t;
			}
		}
		if (hit && tOut - tIn <= 0) hit = false;
		const length = Math.hypot(dx, dy);
		if (keepInside) {
			if (hit) pushPiece(out, ax, ay, bx, by, tIn, tOut, length, minLengthPx);
			continue;
		}
		if (!hit) {
			out.push(ax, ay, bx, by);
			continue;
		}
		if (tIn > 0) pushPiece(out, ax, ay, bx, by, 0, tIn, length, minLengthPx);
		if (tOut < 1) pushPiece(out, ax, ay, bx, by, tOut, 1, length, minLengthPx);
	}
	return out;
};

/**
 * A point test from an 8-bit alpha map (w × h, row-major): true where the
 * map, sampled bilinearly at (x, y) in map px, reaches `threshold`
 * (0..255). Pixel i covers i..i+1, so its value sits at i + 0.5, the way a
 * canvas draws it. Beyond the map everything counts as 0, and alpha 0
 * never passes, whatever the threshold.
 */
export const alphaAt = (
	alpha: Uint8Array | Uint8ClampedArray,
	w: number,
	h: number,
	threshold: number
): PointTest => {
	const limit = Math.max(threshold, 1e-6);
	return (x, y) => {
		const fx = x - 0.5;
		const fy = y - 0.5;
		const x0 = Math.floor(fx);
		const y0 = Math.floor(fy);
		if (x0 < -1 || y0 < -1 || x0 >= w || y0 >= h) return false;
		const left = x0 >= 0;
		const right = x0 + 1 < w;
		const top = y0 >= 0;
		const bottom = y0 + 1 < h;
		const row0 = y0 * w + x0;
		const row1 = row0 + w;
		const v00 = top && left ? alpha[row0] : 0;
		const v10 = top && right ? alpha[row0 + 1] : 0;
		const v01 = bottom && left ? alpha[row1] : 0;
		const v11 = bottom && right ? alpha[row1 + 1] : 0;
		// the blend lies between the four values: when they agree, skip it
		if (v00 >= limit && v10 >= limit && v01 >= limit && v11 >= limit) return true;
		if (v00 < limit && v10 < limit && v01 < limit && v11 < limit) return false;
		const tx = fx - x0;
		const ty = fy - y0;
		const upper = v00 + (v10 - v00) * tx;
		const lower = v01 + (v11 - v01) * tx;
		return upper + (lower - upper) * ty >= limit;
	};
};

/**
 * A point test in one space from a test in another: the point goes through
 * `m` first. With the inverse of a placement matrix, a test written for a
 * picture's own frame answers for points on the page.
 */
export const throughAffine =
	(test: PointTest, m: Affine): PointTest =>
	(x, y) =>
		test(m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f);
