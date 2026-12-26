import { describe, it, expect } from 'vitest';
import {
	alphaAt,
	clipSegmentsToQuad,
	clipSegmentsWhere,
	insideQuad,
	keepSegmentsInside,
	knockOutSegments,
	quadBounds,
	throughAffine,
	type PointTest
} from './lineClip';
import { invertAffine, placementCornersMm, placementMatrix, type Placement } from './placement';
import type { HatchSegments } from './hatchTools';
import type { Point } from './viewTransform';

const totalLength = (segments: HatchSegments): number => {
	let sum = 0;
	for (let k = 0; k < segments.length; k += 4) {
		sum += Math.hypot(segments[k + 2] - segments[k], segments[k + 3] - segments[k + 1]);
	}
	return sum;
};

/** horizontal lines across a w × h field, one every `gap` px */
const ruled = (w: number, h: number, gap: number): HatchSegments => {
	const segments: HatchSegments = [];
	for (let y = gap / 2; y < h; y += gap) segments.push(0, y, w, y);
	return segments;
};

const disc =
	(cx: number, cy: number, r: number): PointTest =>
	(x, y) =>
		(x - cx) ** 2 + (y - cy) ** 2 <= r * r;

describe('clipSegmentsWhere', () => {
	it('returns a fully kept segment with the same numbers', () => {
		const segments = [0.123456789, 1 / 3, 97.000001, 55.5, 4, 4, 4, 9];
		const out = clipSegmentsWhere(segments, () => true);
		expect(out).toEqual(segments);
		expect(out).not.toBe(segments);
		// also when shorter than the minimum piece length: nothing was cut
		expect(clipSegmentsWhere([0, 0, 0.2, 0], () => true, 0.75, 5)).toEqual([0, 0, 0.2, 0]);
	});

	it('drops a segment that is kept nowhere', () => {
		expect(clipSegmentsWhere([0, 0, 50, 50, 3, 3, 3, 3], () => false)).toEqual([]);
	});

	it('cuts at a half plane to within a tenth of a pixel', () => {
		const keep: PointTest = (x) => x < 50;
		const out = clipSegmentsWhere([10, 0, 90, 60], keep);
		expect(out).toHaveLength(4);
		expect(out[0]).toBe(10);
		expect(out[1]).toBe(0);
		// the crossing of x = 50 on this line is at y = 30
		expect(Math.hypot(out[2] - 50, out[3] - 30)).toBeLessThan(0.1);
		// the end stays on the kept side
		expect(out[2]).toBeLessThan(50);
		// the far half, walking the other way
		const far = clipSegmentsWhere([90, 60, 10, 0], (x) => x >= 50);
		expect(far[0]).toBe(90);
		expect(far[1]).toBe(60);
		expect(Math.hypot(far[2] - 50, far[3] - 30)).toBeLessThan(0.1);
		expect(far[2]).toBeGreaterThanOrEqual(50);
	});

	it('knocks a disc out of ruled lines', () => {
		const lines = ruled(200, 200, 7);
		const out = knockOutSegments(lines, disc(100, 100, 60));
		for (let k = 0; k < out.length; k += 4) {
			// both ends of every piece sit on or outside the circle
			for (const [x, y] of [
				[out[k], out[k + 1]],
				[out[k + 2], out[k + 3]]
			]) {
				expect(Math.hypot(x - 100, y - 100)).toBeGreaterThanOrEqual(60 - 1e-9);
			}
			// and each cut end is within a tenth of a pixel of the true crossing
			const y = out[k + 1];
			const reach = 60 * 60 - (y - 100) ** 2;
			if (reach > 0) {
				const cut = out[k] === 0 ? out[k + 2] : out[k];
				const truth = out[k] === 0 ? 100 - Math.sqrt(reach) : 100 + Math.sqrt(reach);
				expect(Math.abs(cut - truth)).toBeLessThan(0.1);
			}
		}
		// lines above and below the disc are untouched
		expect(out.slice(0, 4)).toEqual(lines.slice(0, 4));
	});

	it('splits every line into what stays and what goes, with nothing lost', () => {
		const lines = ruled(200, 200, 3);
		const inside = disc(90, 110, 70);
		const kept = keepSegmentsInside(lines, inside);
		const gone = knockOutSegments(lines, inside);
		const pieces = (kept.length + gone.length) / 4;
		// each cut may fall short by the crossing tolerance
		expect(totalLength(lines) - totalLength(kept) - totalLength(gone)).toBeGreaterThanOrEqual(0);
		expect(totalLength(lines) - totalLength(kept) - totalLength(gone)).toBeLessThan(pieces * 0.1);
		// the chords add up to the disc's area: line spacing × total length
		expect(totalLength(kept) * 3).toBeCloseTo(Math.PI * 70 * 70, -2);
	});

	it('keeps several runs of one segment apart', () => {
		// two holes on one line
		const holes: PointTest = (x) => (x > 20 && x < 30) || (x > 60 && x < 75);
		const out = knockOutSegments([0, 5, 100, 5], holes);
		expect(out).toHaveLength(12);
		const xs = out.filter((_, i) => i % 2 === 0);
		[0, 20, 30, 60, 75, 100].forEach((want, i) => expect(Math.abs(xs[i] - want)).toBeLessThan(0.1));
		expect(xs[0]).toBe(0);
		expect(xs[5]).toBe(100);
	});

	it('drops cut pieces under the minimum length', () => {
		// keeps 0..2 and 50..100 of the line
		const keep: PointTest = (x) => x < 2 || x > 50;
		expect(clipSegmentsWhere([0, 0, 100, 0], keep, 0.75, 0)).toHaveLength(8);
		const out = clipSegmentsWhere([0, 0, 100, 0], keep, 0.75, 5);
		expect(out).toHaveLength(4);
		expect(out[2]).toBe(100);
	});

	it('answers for a zero-length segment with one look', () => {
		expect(clipSegmentsWhere([5, 5, 5, 5], (x) => x < 10)).toEqual([5, 5, 5, 5]);
		expect(clipSegmentsWhere([15, 5, 15, 5], (x) => x < 10)).toEqual([]);
	});

	it('skips lines outside the bounds of a knock-out without asking', () => {
		const lines = ruled(400, 400, 5);
		const shape = disc(300, 300, 40);
		const bounds = { x0: 260, y0: 260, x1: 340, y1: 340 };
		let asked = 0;
		const counted: PointTest = (x, y) => {
			asked++;
			return shape(x, y);
		};
		const fast = knockOutSegments(lines, counted, bounds);
		const withBounds = asked;
		asked = 0;
		const slow = knockOutSegments(lines, counted);
		// the same cut, for a fraction of the looks
		expect(fast.length).toBe(slow.length);
		for (let k = 0; k < fast.length; k++) expect(Math.abs(fast[k] - slow[k])).toBeLessThan(0.1);
		expect(withBounds).toBeLessThan(asked / 10);
		// a line that misses the bounds is the very same numbers
		expect(fast.slice(0, 4)).toEqual(lines.slice(0, 4));
	});

	it('drops lines outside the bounds of a mask', () => {
		const lines = ruled(400, 400, 5);
		const shape = disc(300, 300, 40);
		const bounds = { x0: 260, y0: 260, x1: 340, y1: 340 };
		const fast = keepSegmentsInside(lines, shape, bounds);
		const slow = keepSegmentsInside(lines, shape);
		expect(fast.length).toBe(slow.length);
		for (let k = 0; k < fast.length; k++) expect(Math.abs(fast[k] - slow[k])).toBeLessThan(0.1);
		expect(fast.length).toBeGreaterThan(0);
		expect(totalLength(fast) * 5).toBeCloseTo(Math.PI * 40 * 40, -2);
	});

	it('keeps a shape that fills its bounds cut at the bounds', () => {
		// a mask that is true all over its own box: the cut is the box
		const bounds = { x0: 10, y0: 0, x1: 30, y1: 10 };
		expect(keepSegmentsInside([0, 5, 100, 5], () => true, bounds)).toEqual([10, 5, 30, 5]);
		expect(knockOutSegments([0, 5, 100, 5], () => true, bounds)).toEqual([
			0, 5, 10, 5, 30, 5, 100, 5
		]);
	});
});

describe('insideQuad', () => {
	const quad: Point[] = [
		{ x: 10, y: 0 },
		{ x: 60, y: 20 },
		{ x: 50, y: 70 },
		{ x: 0, y: 40 }
	];

	it('answers the same whichever way the corners run', () => {
		const forward = insideQuad(quad);
		const backward = insideQuad([...quad].reverse());
		for (const [x, y, want] of [
			[30, 30, true],
			[10, 0, true], // a corner counts as inside
			[35, 10, true], // on an edge
			[-1, 40, false],
			[58, 60, false],
			[30, -5, false]
		] as [number, number, boolean][]) {
			expect(forward(x, y)).toBe(want);
			expect(backward(x, y)).toBe(want);
		}
	});

	it('holds nothing when the quad has no area', () => {
		const flat = insideQuad([
			{ x: 0, y: 0 },
			{ x: 10, y: 0 },
			{ x: 20, y: 0 },
			{ x: 5, y: 0 }
		]);
		expect(flat(5, 0)).toBe(false);
	});

	it('bounds the quad', () => {
		expect(quadBounds(quad)).toEqual({ x0: 0, y0: 0, x1: 60, y1: 70 });
	});
});

describe('clipSegmentsToQuad', () => {
	const placed: Placement = { cxMm: 100, cyMm: 90, widthMm: 80, rotation: 0.6 };
	const quad = placementCornersMm(placed, 400, 300);
	const lines = ruled(200, 180, 4);

	it('agrees with the sampled cut, and lands exactly on the edges', () => {
		const inside = insideQuad(quad);
		for (const keepInside of [true, false]) {
			const exact = clipSegmentsToQuad(lines, quad, keepInside);
			const sampled = keepInside
				? keepSegmentsInside(lines, inside, quadBounds(quad))
				: knockOutSegments(lines, inside, quadBounds(quad));
			expect(exact.length).toBe(sampled.length);
			for (let k = 0; k < exact.length; k++) {
				expect(Math.abs(exact[k] - sampled[k])).toBeLessThan(0.1);
			}
		}
		// the area of the turned frame: 80 × 60
		expect(totalLength(clipSegmentsToQuad(lines, quad, true)) * 4).toBeCloseTo(4800, -2);
	});

	it('leaves untouched lines as they are and loses no length', () => {
		const kept = clipSegmentsToQuad(lines, quad, true);
		const gone = clipSegmentsToQuad(lines, quad, false);
		expect(totalLength(kept) + totalLength(gone)).toBeCloseTo(totalLength(lines), 6);
		expect(gone.slice(0, 4)).toEqual(lines.slice(0, 4));
		// a line wholly inside survives the keep and vanishes from the knock-out
		const inner = [95, 88, 105, 92];
		expect(clipSegmentsToQuad(inner, quad, true)).toEqual(inner);
		expect(clipSegmentsToQuad(inner, quad, false)).toEqual([]);
	});

	it('treats a quad without area as not there', () => {
		const flat = [
			{ x: 0, y: 0 },
			{ x: 10, y: 0 },
			{ x: 20, y: 0 },
			{ x: 5, y: 0 }
		];
		expect(clipSegmentsToQuad(lines, flat, false)).toEqual(lines);
		expect(clipSegmentsToQuad(lines, flat, true)).toEqual([]);
	});

	it('drops slivers under the minimum length', () => {
		const square = [
			{ x: 0, y: 0 },
			{ x: 10, y: 0 },
			{ x: 10, y: 10 },
			{ x: 0, y: 10 }
		];
		// 0.5 px sticks out on the left, 20 px on the right
		expect(clipSegmentsToQuad([-0.5, 5, 30, 5], square, false, 1)).toEqual([10, 5, 30, 5]);
	});
});

describe('alphaAt', () => {
	// 4 × 3 map: the right half is opaque
	const alpha = new Uint8Array([0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255]);

	it('puts the edge halfway between a clear and an opaque pixel', () => {
		const test = alphaAt(alpha, 4, 3, 128);
		// pixel centers sit at 1.5 (clear) and 2.5 (opaque): the blend crosses at 2
		expect(test(1.9, 1.5)).toBe(false);
		expect(test(2.1, 1.5)).toBe(true);
		expect(test(3.2, 1.5)).toBe(true);
		expect(test(0.5, 1.5)).toBe(false);
	});

	it('moves the edge with the threshold', () => {
		expect(alphaAt(alpha, 4, 3, 26)(1.65, 1.5)).toBe(true);
		expect(alphaAt(alpha, 4, 3, 230)(2.35, 1.5)).toBe(false);
		expect(alphaAt(alpha, 4, 3, 230)(2.48, 1.5)).toBe(true);
	});

	it('counts everything beyond the map as clear', () => {
		const test = alphaAt(alpha, 4, 3, 128);
		expect(test(4.1, 1.5)).toBe(false);
		expect(test(3.5, -0.1)).toBe(false);
		expect(test(3.5, 3.1)).toBe(false);
		expect(test(-50, -50)).toBe(false);
		// the opaque half fades out over the last half pixel: the edge is the map's border
		expect(test(3.99, 1.5)).toBe(true);
		expect(test(3.5, 0.01)).toBe(true);
		// nothing passes on alpha 0, even with a threshold of 0
		expect(alphaAt(alpha, 4, 3, 0)(0.5, 1.5)).toBe(false);
		expect(alphaAt(alpha, 4, 3, 0)(9, 9)).toBe(false);
	});

	it('cuts lines along a mask edge', () => {
		const out = keepSegmentsInside([0, 1.5, 4, 1.5], alphaAt(alpha, 4, 3, 128));
		expect(out).toHaveLength(4);
		expect(Math.abs(out[0] - 2)).toBeLessThan(0.1);
		expect(Math.abs(out[2] - 4)).toBeLessThan(0.1);
	});
});

describe('throughAffine', () => {
	it('lets a test written for a frame answer for points on the page', () => {
		// a 100 × 100 frame whose left half is opaque, placed turned on the page
		const alpha = new Uint8Array(100 * 100);
		for (let y = 0; y < 100; y++) for (let x = 0; x < 50; x++) alpha[y * 100 + x] = 255;
		const placed: Placement = { cxMm: 60, cyMm: 60, widthMm: 50, rotation: Math.PI / 2 };
		const toPage = placementMatrix(placed, 100, 100, 2);
		const onPage = throughAffine(alphaAt(alpha, 100, 100, 128), invertAffine(toPage));
		// a quarter turn clockwise swings the frame's left half to the top
		expect(onPage(120, 80)).toBe(true);
		expect(onPage(120, 160)).toBe(false);
		// outside the placed frame altogether
		expect(onPage(10, 10)).toBe(false);
		// a vertical line through the picture keeps its upper half only
		const out = keepSegmentsInside([120, 0, 120, 240], onPage);
		expect(out).toHaveLength(4);
		expect(Math.abs(out[1] - 70)).toBeLessThan(0.1);
		expect(Math.abs(out[3] - 120)).toBeLessThan(0.1);
	});
});
