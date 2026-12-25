import { describe, it, expect } from 'vitest';
import {
	applyAffine,
	applyPlacementGesture,
	composeAffine,
	containPlacement,
	defaultPlacement,
	invertAffine,
	placementCornersMm,
	placementHeightMm,
	placementMatrix,
	placementsEqual,
	pointInPlacement,
	rescalePlacement,
	resizeFromCorner,
	rotationFromHandle,
	sanitizePlacement,
	transformSegments,
	PLACEMENT_MAX_MM,
	PLACEMENT_MIN_MM,
	type Placement
} from './placement';
import { gestureBetween, type Point } from './viewTransform';

const FW = 800;
const FH = 600;
const PAGE_W = 210;
const PAGE_H = 297;

const turned: Placement = { cxMm: 90, cyMm: 140, widthMm: 120, rotation: 0.7 };

const expectPoint = (got: Point, want: Point, digits = 6) => {
	expect(got.x).toBeCloseTo(want.x, digits);
	expect(got.y).toBeCloseTo(want.y, digits);
};

describe('placementMatrix', () => {
	it('maps the frame corners onto the placed corners', () => {
		for (const pxPerMm of [1, 3.5, 11.81]) {
			const m = placementMatrix(turned, FW, FH, pxPerMm);
			const corners = placementCornersMm(turned, FW, FH);
			const frame = [
				[0, 0],
				[FW, 0],
				[FW, FH],
				[0, FH]
			];
			frame.forEach(([x, y], i) => {
				expectPoint(applyAffine(m, x, y), {
					x: corners[i].x * pxPerMm,
					y: corners[i].y * pxPerMm
				});
			});
		}
	});

	it('puts the frame center on the placement center and scales to the width', () => {
		const m = placementMatrix(turned, FW, FH, 4);
		expectPoint(applyAffine(m, FW / 2, FH / 2), { x: 90 * 4, y: 140 * 4 });
		// one frame px is widthMm / frameW mm wide, whatever the rotation
		expect(Math.hypot(m.a, m.b)).toBeCloseTo((120 * 4) / FW, 9);
	});

	it('is a plain scale and shift when unrotated', () => {
		const p: Placement = { cxMm: 50, cyMm: 40, widthMm: 80, rotation: 0 };
		const m = placementMatrix(p, FW, FH, 2);
		expectPoint(applyAffine(m, 0, 0), { x: (50 - 40) * 2, y: (40 - 30) * 2 });
		expect(m.b).toBeCloseTo(0, 12);
		expect(m.c).toBeCloseTo(0, 12);
	});

	it('turns clockwise on screen for a positive rotation', () => {
		const p: Placement = { cxMm: 100, cyMm: 100, widthMm: 80, rotation: Math.PI / 2 };
		const corners = placementCornersMm(p, FW, FH);
		// the top-left corner swings to the top-right
		expect(corners[0].x).toBeGreaterThan(p.cxMm);
		expect(corners[0].y).toBeLessThan(p.cyMm);
	});
});

describe('affine helpers', () => {
	it('invert undoes a matrix', () => {
		const m = placementMatrix(turned, FW, FH, 3.2);
		const inv = invertAffine(m);
		const there = applyAffine(m, 123, 456);
		expectPoint(applyAffine(inv, there.x, there.y), { x: 123, y: 456 });
		const round = composeAffine(inv, m);
		expect(round.a).toBeCloseTo(1, 9);
		expect(round.d).toBeCloseTo(1, 9);
		expect(round.b).toBeCloseTo(0, 9);
		expect(round.c).toBeCloseTo(0, 9);
		expect(round.e).toBeCloseTo(0, 6);
		expect(round.f).toBeCloseTo(0, 6);
	});

	it('compose applies the inner matrix first', () => {
		const inner = placementMatrix(turned, FW, FH, 2);
		const outer = { a: 2, b: 0, c: 0, d: 2, e: 10, f: -5 };
		const both = composeAffine(outer, inner);
		const step = applyAffine(inner, 31, 77);
		expectPoint(applyAffine(both, 31, 77), applyAffine(outer, step.x, step.y));
	});

	it('gives identity back for a matrix without an inverse', () => {
		expect(invertAffine({ a: 0, b: 0, c: 0, d: 0, e: 4, f: 5 })).toEqual({
			a: 1,
			b: 0,
			c: 0,
			d: 1,
			e: 0,
			f: 0
		});
	});

	it('transforms flat segment lists point by point into a new list', () => {
		const m = placementMatrix(turned, FW, FH, 2);
		const segments = [0, 0, FW, FH, 10, 20, 30, 40];
		const out = transformSegments(segments, m);
		expect(out).not.toBe(segments);
		expect(out).toHaveLength(segments.length);
		for (let k = 0; k < segments.length; k += 2) {
			expectPoint({ x: out[k], y: out[k + 1] }, applyAffine(m, segments[k], segments[k + 1]));
		}
		expect(transformSegments([], m)).toEqual([]);
	});
});

describe('pointInPlacement', () => {
	it('follows the turned outline', () => {
		const corners = placementCornersMm(turned, FW, FH);
		expect(pointInPlacement(turned, FW, FH, turned.cxMm, turned.cyMm)).toBe(true);
		for (const corner of corners) {
			// a point just inside each corner is in, one just outside is out
			const inX = corner.x + (turned.cxMm - corner.x) * 0.02;
			const inY = corner.y + (turned.cyMm - corner.y) * 0.02;
			const outX = corner.x - (turned.cxMm - corner.x) * 0.02;
			const outY = corner.y - (turned.cyMm - corner.y) * 0.02;
			expect(pointInPlacement(turned, FW, FH, inX, inY)).toBe(true);
			expect(pointInPlacement(turned, FW, FH, outX, outY)).toBe(false);
		}
	});

	it('uses the height from the frame aspect', () => {
		const p: Placement = { cxMm: 100, cyMm: 100, widthMm: 80, rotation: 0 };
		expect(placementHeightMm(p, FW, FH)).toBeCloseTo(60);
		expect(pointInPlacement(p, FW, FH, 100, 129)).toBe(true);
		expect(pointInPlacement(p, FW, FH, 100, 131)).toBe(false);
	});
});

describe('containPlacement', () => {
	it('fits a landscape picture to the width of a portrait page', () => {
		const p = containPlacement(FW, FH, PAGE_W, PAGE_H, 10);
		expect(p.widthMm).toBeCloseTo(190);
		expect(p.cxMm).toBeCloseTo(105);
		expect(p.cyMm).toBeCloseTo(148.5);
		expect(p.rotation).toBe(0);
	});

	it('fits a portrait picture to the height of a landscape page', () => {
		const p = containPlacement(600, 800, 297, 210, 10);
		// 190 mm of height, at 3:4
		expect(placementHeightMm(p, 600, 800)).toBeCloseTo(190);
		expect(p.widthMm).toBeCloseTo(142.5);
		expect(p.cxMm).toBeCloseTo(148.5);
		expect(p.cyMm).toBeCloseTo(105);
	});

	it('stays inside the drawable area for every corner', () => {
		for (const [w, h] of [
			[800, 600],
			[600, 800],
			[500, 500],
			[2000, 300]
		]) {
			const p = containPlacement(w, h, PAGE_W, PAGE_H, 15);
			for (const corner of placementCornersMm(p, w, h)) {
				expect(corner.x).toBeGreaterThanOrEqual(15 - 1e-9);
				expect(corner.x).toBeLessThanOrEqual(PAGE_W - 15 + 1e-9);
				expect(corner.y).toBeGreaterThanOrEqual(15 - 1e-9);
				expect(corner.y).toBeLessThanOrEqual(PAGE_H - 15 + 1e-9);
			}
		}
	});

	it('survives a margin wider than the page and missing frame sizes', () => {
		expect(containPlacement(FW, FH, PAGE_W, PAGE_H, 500).widthMm).toBeGreaterThanOrEqual(
			PLACEMENT_MIN_MM
		);
		const blank = containPlacement(0, 0, PAGE_W, PAGE_H);
		expect(Number.isFinite(blank.widthMm)).toBe(true);
		expect(blank.widthMm).toBeCloseTo(PAGE_W);
	});
});

describe('applyPlacementGesture', () => {
	/** where a page point ends up when the picture it sits on changes placement */
	const carry = (before: Placement, after: Placement, point: Point): Point => {
		const frame = applyAffine(invertAffine(placementMatrix(before, FW, FH, 1)), point.x, point.y);
		return applyAffine(placementMatrix(after, FW, FH, 1), frame.x, frame.y);
	};

	it('drags the picture along with the pointer', () => {
		const next = applyPlacementGesture(
			turned,
			{ k: 1, dphi: 0, from: { x: 80, y: 120 }, to: { x: 95, y: 110 } },
			FW,
			FH,
			PAGE_W,
			PAGE_H
		);
		expect(next.cxMm).toBeCloseTo(turned.cxMm + 15);
		expect(next.cyMm).toBeCloseTo(turned.cyMm - 10);
		expect(next.widthMm).toBe(turned.widthMm);
		expect(next.rotation).toBe(turned.rotation);
	});

	it('keeps the pivot under the pointer while scaling and turning', () => {
		const pivot = { x: 70, y: 160 };
		const next = applyPlacementGesture(
			turned,
			{ k: 1.4, dphi: 0.3, from: pivot, to: pivot },
			FW,
			FH,
			PAGE_W,
			PAGE_H
		);
		expectPoint(carry(turned, next, pivot), pivot);
		expect(next.widthMm).toBeCloseTo(turned.widthMm * 1.4);
		expect(next.rotation).toBeCloseTo(turned.rotation + 0.3);
	});

	it('follows a two-finger move', () => {
		const a0 = { x: 60, y: 120 };
		const b0 = { x: 120, y: 150 };
		const a1 = { x: 70, y: 100 };
		const b1 = { x: 140, y: 170 };
		const next = applyPlacementGesture(
			turned,
			gestureBetween(a0, b0, a1, b1),
			FW,
			FH,
			PAGE_W,
			PAGE_H
		);
		// both fingers keep the picture points they started on
		expectPoint(carry(turned, next, a0), a1);
		expectPoint(carry(turned, next, b0), b1);
	});

	it('clamps the width and keeps the pivot where the surviving factor puts it', () => {
		const pivot = { x: 90, y: 140 };
		const tiny = applyPlacementGesture(
			turned,
			{ k: 0.001, dphi: 0, from: pivot, to: pivot },
			FW,
			FH,
			PAGE_W,
			PAGE_H
		);
		expect(tiny.widthMm).toBe(PLACEMENT_MIN_MM);
		expectPoint(carry(turned, tiny, pivot), pivot);
		const huge = applyPlacementGesture(
			turned,
			{ k: 1000, dphi: 0, from: pivot, to: pivot },
			FW,
			FH,
			PAGE_W,
			PAGE_H
		);
		expect(huge.widthMm).toBe(4 * PAGE_H);
	});

	it('never lets the picture leave the page for good', () => {
		const band = PAGE_W * 0.1;
		const bounds = (p: Placement) => {
			const corners = placementCornersMm(p, FW, FH);
			return {
				minX: Math.min(...corners.map((c) => c.x)),
				maxX: Math.max(...corners.map((c) => c.x)),
				minY: Math.min(...corners.map((c) => c.y)),
				maxY: Math.max(...corners.map((c) => c.y))
			};
		};
		const push = (dx: number, dy: number) =>
			applyPlacementGesture(
				turned,
				{ k: 1, dphi: 0, from: { x: 0, y: 0 }, to: { x: dx, y: dy } },
				FW,
				FH,
				PAGE_W,
				PAGE_H
			);
		expect(bounds(push(-5000, 0)).maxX).toBeCloseTo(band);
		expect(bounds(push(5000, 0)).minX).toBeCloseTo(PAGE_W - band);
		expect(bounds(push(0, -5000)).maxY).toBeCloseTo(band);
		expect(bounds(push(0, 5000)).minY).toBeCloseTo(PAGE_H - band);
	});
});

describe('rescalePlacement', () => {
	it('keeps the relative position and scales with the page', () => {
		const p: Placement = { cxMm: 52.5, cyMm: 222.75, widthMm: 100, rotation: 0.4 };
		const next = rescalePlacement(p, { wMm: 210, hMm: 297 }, { wMm: 297, hMm: 420 });
		expect(next.cxMm / 297).toBeCloseTo(p.cxMm / 210);
		expect(next.cyMm / 420).toBeCloseTo(p.cyMm / 297);
		// A3 is not exactly A4 scaled: the smaller of the two ratios wins
		expect(next.widthMm).toBeCloseTo(100 * (420 / 297));
		expect(next.rotation).toBe(0.4);
	});

	it('scales by the smaller side ratio so nothing grows out of the page', () => {
		const p: Placement = { cxMm: 105, cyMm: 148.5, widthMm: 190, rotation: 0 };
		const next = rescalePlacement(p, { wMm: 210, hMm: 297 }, { wMm: 297, hMm: 210 });
		expect(next.widthMm).toBeCloseTo(190 * (210 / 297));
		expect(next.cxMm).toBeCloseTo(148.5);
		expect(next.cyMm).toBeCloseTo(105);
	});

	it('can keep the size on an orientation flip instead', () => {
		const p: Placement = { cxMm: 105, cyMm: 148.5, widthMm: 120, rotation: 0 };
		const flipped = rescalePlacement(
			p,
			{ wMm: 210, hMm: 297 },
			{ wMm: 297, hMm: 210 },
			'short-side'
		);
		expect(flipped.widthMm).toBeCloseTo(120);
		const back = rescalePlacement(
			flipped,
			{ wMm: 297, hMm: 210 },
			{ wMm: 210, hMm: 297 },
			'short-side'
		);
		expect(back.cxMm).toBeCloseTo(p.cxMm);
		expect(back.cyMm).toBeCloseTo(p.cyMm);
		expect(back.widthMm).toBeCloseTo(p.widthMm);
	});

	it('leaves the placement alone when a page size is unusable', () => {
		const p: Placement = { cxMm: 10, cyMm: 20, widthMm: 30, rotation: 1 };
		expect(rescalePlacement(p, { wMm: 0, hMm: 297 }, { wMm: 297, hMm: 420 })).toBe(p);
		expect(rescalePlacement(p, { wMm: 210, hMm: 297 }, { wMm: NaN, hMm: 420 })).toBe(p);
	});
});

describe('defaultPlacement', () => {
	it('starts centered at half the shorter drawable side', () => {
		const p = defaultPlacement(FW, FH, PAGE_W, PAGE_H, 10, 0);
		expect(p.cxMm).toBeCloseTo(105);
		expect(p.cyMm).toBeCloseTo(148.5);
		expect(p.widthMm).toBeCloseTo(95);
		expect(p.rotation).toBe(0);
	});

	it('gives a portrait picture the same box by its height', () => {
		const p = defaultPlacement(600, 800, PAGE_W, PAGE_H, 10, 0);
		expect(placementHeightMm(p, 600, 800)).toBeCloseTo(95);
	});

	it('steps each further picture aside, and stays inside the drawable area', () => {
		const seen = new Set<string>();
		for (let index = 0; index < 8; index++) {
			const p = defaultPlacement(FW, FH, PAGE_W, PAGE_H, 10, index);
			seen.add(`${p.cxMm.toFixed(3)},${p.cyMm.toFixed(3)}`);
			for (const corner of placementCornersMm(p, FW, FH)) {
				expect(corner.x).toBeGreaterThanOrEqual(10 - 1e-9);
				expect(corner.x).toBeLessThanOrEqual(PAGE_W - 10 + 1e-9);
				expect(corner.y).toBeGreaterThanOrEqual(10 - 1e-9);
				expect(corner.y).toBeLessThanOrEqual(PAGE_H - 10 + 1e-9);
			}
		}
		expect(seen.size).toBe(8);
		// the cascade starts over instead of walking off the page
		expect(defaultPlacement(FW, FH, PAGE_W, PAGE_H, 10, 8)).toEqual(
			defaultPlacement(FW, FH, PAGE_W, PAGE_H, 10, 0)
		);
	});
});

describe('sanitizePlacement', () => {
	const fallback: Placement = { cxMm: 1, cyMm: 2, widthMm: 30, rotation: 0.5 };

	it('passes a valid placement through', () => {
		expect(sanitizePlacement({ cxMm: 10, cyMm: 20, widthMm: 40, rotation: 1 }, fallback)).toEqual({
			cxMm: 10,
			cyMm: 20,
			widthMm: 40,
			rotation: 1
		});
	});

	it('rejects junk', () => {
		for (const junk of [null, undefined, 'x', 12, [], true]) {
			expect(sanitizePlacement(junk, fallback)).toEqual(fallback);
		}
		// a copy, so the caller can change it without touching the fallback
		expect(sanitizePlacement(null, fallback)).not.toBe(fallback);
	});

	it('replaces broken fields one by one and clamps the width', () => {
		expect(
			sanitizePlacement({ cxMm: 'a', cyMm: NaN, widthMm: Infinity, rotation: null }, fallback)
		).toEqual(fallback);
		expect(sanitizePlacement({ cxMm: 5, widthMm: -3 }, fallback)).toEqual({
			cxMm: 5,
			cyMm: 2,
			widthMm: 30,
			rotation: 0.5
		});
		expect(sanitizePlacement({ widthMm: 0.5 }, fallback).widthMm).toBe(PLACEMENT_MIN_MM);
		expect(sanitizePlacement({ widthMm: 1e9 }, fallback).widthMm).toBe(PLACEMENT_MAX_MM);
	});
});

describe('placementsEqual', () => {
	it('compares field by field', () => {
		expect(placementsEqual(turned, { ...turned })).toBe(true);
		expect(placementsEqual(turned, { ...turned, rotation: turned.rotation + 1e-9 })).toBe(false);
		expect(placementsEqual(turned, { ...turned, widthMm: 121 })).toBe(false);
	});
});

describe('resizeFromCorner', () => {
	it('keeps the opposite corner fixed, also when rotated', () => {
		for (const base of [{ ...turned, rotation: 0 }, turned, { ...turned, rotation: -2.1 }]) {
			const before = placementCornersMm(base, FW, FH);
			for (let corner = 0; corner < 4; corner++) {
				const opposite = (corner + 2) % 4;
				// drag the corner outward along the diagonal, and a bit off it
				const target = {
					x: before[corner].x + (before[corner].x - before[opposite].x) * 0.25 + 3,
					y: before[corner].y + (before[corner].y - before[opposite].y) * 0.25 - 2
				};
				const next = resizeFromCorner(base, FW, FH, corner, target.x, target.y);
				const after = placementCornersMm(next, FW, FH);
				expectPoint(after[opposite], before[opposite]);
				expect(next.rotation).toBe(base.rotation);
				expect(next.widthMm).toBeGreaterThan(base.widthMm);
			}
		}
	});

	it('lands the corner on a pointer that sits on the diagonal', () => {
		const before = placementCornersMm(turned, FW, FH);
		const target = {
			x: before[0].x + (before[2].x - before[0].x) * 0.3,
			y: before[0].y + (before[2].y - before[0].y) * 0.3
		};
		const next = resizeFromCorner(turned, FW, FH, 0, target.x, target.y);
		expectPoint(placementCornersMm(next, FW, FH)[0], target);
		expect(next.widthMm).toBeCloseTo(turned.widthMm * 0.7);
	});

	it('stops at the smallest width when dragged past the fixed corner', () => {
		const before = placementCornersMm(turned, FW, FH);
		const next = resizeFromCorner(turned, FW, FH, 2, before[0].x - 50, before[0].y - 50);
		expect(next.widthMm).toBeCloseTo(PLACEMENT_MIN_MM);
		expectPoint(placementCornersMm(next, FW, FH)[0], before[0]);
	});
});

describe('rotationFromHandle', () => {
	const level: Placement = { cxMm: 100, cyMm: 100, widthMm: 80, rotation: 0 };

	it('reads zero straight above the center and a quarter turn to its right', () => {
		expect(rotationFromHandle(level, 100, 40)).toBeCloseTo(0);
		expect(rotationFromHandle(level, 160, 100)).toBeCloseTo(Math.PI / 2);
		expect(rotationFromHandle(level, 40, 100)).toBeCloseTo(-Math.PI / 2);
	});

	it('agrees with where the top edge points', () => {
		// the handle of a turned picture sits beyond the middle of its top edge
		const corners = placementCornersMm(turned, FW, FH);
		const topX = (corners[0].x + corners[1].x) / 2;
		const topY = (corners[0].y + corners[1].y) / 2;
		const handleX = topX + (topX - turned.cxMm) * 0.5;
		const handleY = topY + (topY - turned.cyMm) * 0.5;
		expect(rotationFromHandle(turned, handleX, handleY)).toBeCloseTo(turned.rotation);
	});

	it('stays next to the current rotation instead of jumping a full turn', () => {
		const wound: Placement = { ...level, rotation: 4 * Math.PI + 3 };
		const next = rotationFromHandle(wound, 100, 160); // straight below: half a turn
		expect(Math.abs(next - wound.rotation)).toBeLessThan(Math.PI);
		expect(Math.cos(next)).toBeCloseTo(-1);
		expect(rotationFromHandle(wound, 100, 100)).toBe(wound.rotation);
	});
});
