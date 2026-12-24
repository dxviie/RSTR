import { describe, it, expect } from 'vitest';
import {
	clampInspectView,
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
	INSPECT_ZOOM_MAX,
	type InspectView,
	type StageGeometry
} from './inspectView';
import type { Point } from './viewTransform';

// a 400×500 portrait sheet fitted into a 1000×524 stage with 12 px padding
const GEO: StageGeometry = { vw: 1000, vh: 524, ox: 300, oy: 12, w: 400, h: 500, pad: 12 };

/** where a sheet-local point lands on the stage */
const onStage = (view: InspectView, s: Point, geo = GEO): Point => ({
	x: geo.ox + view.x + view.z * s.x,
	y: geo.oy + view.y + view.z * s.y
});

/** the sheet-local point under a stage point */
const onSheet = (view: InspectView, q: Point, geo = GEO): Point => ({
	x: (q.x - geo.ox - view.x) / view.z,
	y: (q.y - geo.oy - view.y) / view.z
});

const expectPoint = (got: Point, want: Point) => {
	expect(got.x).toBeCloseTo(want.x, 6);
	expect(got.y).toBeCloseTo(want.y, 6);
};

describe('fitInspectView', () => {
	it('is the sheet exactly where CSS put it', () => {
		const fit = fitInspectView();
		expectPoint(onStage(fit, { x: 0, y: 0 }), { x: 300, y: 12 });
		expectPoint(onStage(fit, { x: 400, y: 500 }), { x: 700, y: 512 });
		expect(isInspectZoomed(fit)).toBe(false);
		expect(inspectTransform(fit)).toBe('');
	});
});

describe('clampInspectView', () => {
	it('returns the exact fit for anything that is not zoomed in', () => {
		expect(clampInspectView({ z: 1, x: 40, y: -20 }, GEO)).toEqual(fitInspectView());
		expect(clampInspectView({ z: 0.4, x: 0, y: 0 }, GEO)).toEqual(fitInspectView());
		expect(clampInspectView({ z: 1.0005, x: 3, y: 3 }, GEO)).toEqual(fitInspectView());
	});

	it('caps the zoom', () => {
		expect(clampInspectView({ z: 500, x: 0, y: 0 }, GEO).z).toBe(INSPECT_ZOOM_MAX);
	});

	it('keeps an axis that still fits the stage centered', () => {
		// 1.5× makes the sheet 600 wide: still narrower than the stage
		const view = clampInspectView({ z: 1.5, x: 250, y: 0 }, GEO);
		const left = onStage(view, { x: 0, y: 0 }).x;
		const right = onStage(view, { x: 400, y: 0 }).x;
		expect(left).toBeCloseTo(200, 6);
		expect(right).toBeCloseTo(800, 6);
	});

	it('lets a larger axis pan until its edge comes in by the padding', () => {
		// 4× makes the sheet 1600×2000: larger than the stage both ways
		const farRight = clampInspectView({ z: 4, x: 99999, y: 99999 }, GEO);
		expectPoint(onStage(farRight, { x: 0, y: 0 }), { x: 12, y: 12 });
		const farLeft = clampInspectView({ z: 4, x: -99999, y: -99999 }, GEO);
		expectPoint(onStage(farLeft, { x: 400, y: 500 }), { x: 1000 - 12, y: 524 - 12 });
	});

	it('falls back to the fit without a measured sheet', () => {
		expect(clampInspectView({ z: 3, x: 5, y: 5 }, { ...GEO, w: 0, h: 0 })).toEqual(
			fitInspectView()
		);
	});
});

describe('zoomInspectAt', () => {
	it('keeps the sheet point under the cursor in place', () => {
		// zoomed in far enough that neither axis is centered or clamped
		const start: InspectView = { z: 4, x: -600, y: -700 };
		const q = { x: 520, y: 260 };
		const before = onSheet(start, q);
		const after = zoomInspectAt(start, q, 1.7, GEO);
		expect(after.z).toBeCloseTo(6.8, 6);
		expectPoint(onSheet(after, q), before);
	});

	it('uses the factor that survives the zoom cap for the pivot', () => {
		const start: InspectView = { z: 20, x: -4000, y: -5000 };
		const q = { x: 500, y: 262 };
		const before = onSheet(start, q);
		const after = zoomInspectAt(start, q, 10, GEO);
		expect(after.z).toBe(INSPECT_ZOOM_MAX);
		expectPoint(onSheet(after, q), before);
	});

	it('zooming all the way out lands on the exact fit', () => {
		const zoomed = zoomInspectAt(fitInspectView(), { x: 400, y: 100 }, 5, GEO);
		expect(isInspectZoomed(zoomed)).toBe(true);
		expect(zoomInspectAt(zoomed, { x: 900, y: 500 }, 0.01, GEO)).toEqual(fitInspectView());
	});
});

describe('panInspect', () => {
	it('moves the sheet by the drag and stops at the edge', () => {
		const start: InspectView = { z: 4, x: -600, y: -700 };
		const moved = panInspect(start, 30, -40, GEO);
		expect(moved).toEqual({ z: 4, x: -570, y: -740 });
		const stuck = panInspect(start, 5000, 0, GEO);
		expect(onStage(stuck, { x: 0, y: 0 }).x).toBeCloseTo(12, 6);
	});

	it('does nothing on the fitted sheet', () => {
		expect(panInspect(fitInspectView(), 80, 80, GEO)).toEqual(fitInspectView());
	});
});

describe('pinchInspect', () => {
	it('carries the point under the midpoint along while it zooms', () => {
		const start: InspectView = { z: 4, x: -600, y: -700 };
		const from = { x: 480, y: 250 };
		const to = { x: 510, y: 240 };
		const held = onSheet(start, from);
		const after = pinchInspect(start, from, to, 1.25, GEO);
		expect(after.z).toBeCloseTo(5, 6);
		expectPoint(onSheet(after, to), held);
	});
});

describe('refitInspectView', () => {
	// the same stage, half as tall: the sheet fits at 200×250
	const SMALL: StageGeometry = { vw: 1000, vh: 274, ox: 400, oy: 12, w: 200, h: 250, pad: 12 };

	it('keeps the zoom and the sheet point at the center of the stage', () => {
		const view: InspectView = { z: 6, x: -900, y: -1300 };
		const held = onSheet(view, { x: 500, y: 262 });
		const after = refitInspectView(view, GEO, SMALL);
		expect(after.z).toBe(6);
		const now = onSheet(after, { x: 500, y: 137 }, SMALL);
		// the same spot as a fraction of the sheet
		expect(now.x / SMALL.w).toBeCloseTo(held.x / GEO.w, 6);
		expect(now.y / SMALL.h).toBeCloseTo(held.y / GEO.h, 6);
	});

	it('leaves the fit alone', () => {
		expect(refitInspectView(fitInspectView(), GEO, SMALL)).toEqual(fitInspectView());
	});
});

describe('isOnSheet', () => {
	it('tells the sheet from the stage around it', () => {
		const fit = fitInspectView();
		expect(isOnSheet(fit, { x: 500, y: 262 }, GEO)).toBe(true);
		expect(isOnSheet(fit, { x: 100, y: 262 }, GEO)).toBe(false);
		// zoomed in, the same stage point is on the sheet
		expect(isOnSheet({ z: 4, x: -600, y: -700 }, { x: 100, y: 262 }, GEO)).toBe(true);
	});
});

describe('inspectTransform', () => {
	it('is translate then scale around the top-left corner', () => {
		expect(inspectTransform({ z: 2, x: -10, y: 5 })).toBe('translate(-10px, 5px) scale(2)');
	});
});

describe('sharpMapping', () => {
	it('lands frame points where the transformed sheet shows them', () => {
		const view: InspectView = { z: 4, x: -600, y: -700 };
		const frameW = 1200; // 3 frame px per css px on the fitted sheet
		const dpr = 2;
		const m = sharpMapping(view, GEO, frameW, dpr);
		// frame (600, 750) is the sheet's center (200, 250)
		const want = onStage(view, { x: 200, y: 250 });
		expect(m.scale * 600 + m.tx).toBeCloseTo(want.x * dpr, 6);
		expect(m.scale * 750 + m.ty).toBeCloseTo(want.y * dpr, 6);
	});

	it('reports the frame rect the stage shows', () => {
		const view: InspectView = { z: 4, x: -600, y: -700 };
		const m = sharpMapping(view, GEO, 1200, 2);
		// the stage's corners, mapped back to the sheet and on to frame px
		const topLeft = onSheet(view, { x: 0, y: 0 });
		const bottomRight = onSheet(view, { x: 1000, y: 524 });
		expect(m.x0).toBeCloseTo(topLeft.x * 3, 6);
		expect(m.y0).toBeCloseTo(topLeft.y * 3, 6);
		expect(m.x1).toBeCloseTo(bottomRight.x * 3, 6);
		expect(m.y1).toBeCloseTo(bottomRight.y * 3, 6);
	});
});

describe('rideAlongTransform', () => {
	const parse = (css: string) => {
		const match = /translate\((.+)px, (.+)px\) scale\((.+)\)/.exec(css);
		if (!match) throw new Error(`not a transform: ${css}`);
		return { dx: Number(match[1]), dy: Number(match[2]), k: Number(match[3]) };
	};

	it('is empty while the view has not moved', () => {
		const view: InspectView = { z: 3, x: -200, y: -300 };
		expect(rideAlongTransform(view, { ...view }, GEO)).toBe('');
	});

	it('keeps a drawn pixel on its sheet point through a pan and a zoom', () => {
		const drawn: InspectView = { z: 4, x: -600, y: -700 };
		const now: InspectView = { z: 6, x: -1100, y: -1250 };
		const s = { x: 180, y: 240 };
		const { dx, dy, k } = parse(rideAlongTransform(drawn, now, GEO));
		const was = onStage(drawn, s);
		expectPoint({ x: dx + k * was.x, y: dy + k * was.y }, onStage(now, s));
	});
});

describe('inspectViewsEqual', () => {
	it('compares every field', () => {
		const view: InspectView = { z: 2, x: 1, y: 2 };
		expect(inspectViewsEqual(view, { ...view })).toBe(true);
		expect(inspectViewsEqual(view, { ...view, z: 2.5 })).toBe(false);
		expect(inspectViewsEqual(view, { ...view, y: 3 })).toBe(false);
	});
});
