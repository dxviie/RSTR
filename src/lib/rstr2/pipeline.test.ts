import { describe, expect, it } from 'vitest';
import { computeCellGrid } from './grid';
import { defaultCmyLayers, type LayerConfig } from './layers';
import { defaultParams } from './params';
import { placementMatrix, type Placement } from './placement';
import {
	adjustGrid,
	angleForRegion,
	coverOf,
	edgeLayer,
	effectiveHatch,
	finishLayer,
	frameShape,
	hatchLayer,
	marginClip,
	placeLayer,
	renderFrame,
	segmentLayer,
	toExportLayer,
	wobbleOptions
} from './pipeline';

/** a w×h test picture: a dark disc on a diagonal color gradient */
const testPixels = (w: number, h: number): Uint8ClampedArray => {
	const px = new Uint8ClampedArray(w * h * 4);
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const p = (y * w + x) * 4;
			const inDisc = Math.hypot(x - w / 2, y - h / 2) < Math.min(w, h) / 4;
			px[p] = inDisc ? 30 : Math.round((x / w) * 255);
			px[p + 1] = inDisc ? 40 : Math.round((y / h) * 255);
			px[p + 2] = inDisc ? 60 : 200;
			px[p + 3] = 255;
		}
	}
	return px;
};

const W = 120;
const H = 90;
const PX_PER_MM = W / 100;

describe('adjustGrid', () => {
	it('hands back the same grid while the adjustments are neutral', () => {
		const grid = computeCellGrid(testPixels(W, H), W, H, 30);
		expect(adjustGrid(grid, defaultParams())).toBe(grid);
	});

	it('returns new channels once an adjustment is set', () => {
		const grid = computeCellGrid(testPixels(W, H), W, H, 30);
		const adjusted = adjustGrid(grid, { ...defaultParams(), brightness: 0.2 });
		expect(adjusted).not.toBe(grid);
		expect(adjusted.cols).toBe(grid.cols);
		expect(adjusted.r).not.toEqual(grid.r);
	});
});

describe('effectiveHatch', () => {
	it('prefers a layer override over the global parameter', () => {
		const params = defaultParams();
		const layer: LayerConfig = { ...defaultCmyLayers()[0], penWidthMm: 0.8 };
		expect(effectiveHatch(layer, params).penWidthMm).toBe(0.8);
		expect(effectiveHatch(layer, params).spacingMinMm).toBe(params.spacingMinMm);
	});
});

describe('wobbleOptions', () => {
	it('is null while hand-drawn is off', () => {
		expect(wobbleOptions({ ...defaultParams(), handDrawn: false }, 3)).toBeNull();
	});

	it('scales the wobble into px', () => {
		const params = { ...defaultParams(), handDrawn: true, wobbleAmplitudeMm: 0.5 };
		expect(wobbleOptions(params, 4)?.amplitudePx).toBe(2);
	});
});

describe('angleForRegion', () => {
	it('spreads the layer range over the bounding box diagonal', () => {
		const layer = { ...defaultCmyLayers()[0], angleMin: 10, angleMax: 100 };
		expect(angleForRegion(layer, { boundsW: 10, boundsH: 0 })).toBe(10);
		expect(angleForRegion(layer, { boundsW: 0, boundsH: 10 })).toBe(100);
		expect(angleForRegion(layer, { boundsW: 5, boundsH: 5 })).toBeCloseTo(55);
	});
});

describe('hatchLayer', () => {
	const params = defaultParams();
	const layer = defaultCmyLayers()[0];
	const grid = computeCellGrid(testPixels(W, H), W, H, params.resolution);
	const { result, regionCount } = segmentLayer(grid, layer, params);

	it('keeps one line list per region, empty for regions outside the threshold band', () => {
		expect(result.regions.length).toBe(regionCount);
		const narrow = { ...params, hatchThresholdLow: 0.6, hatchThresholdHigh: 1 };
		const hatched = hatchLayer(layer, result, narrow, PX_PER_MM, null, null);
		expect(hatched.segments.length).toBe(result.regions.length);
		result.regions.forEach((region, index) => {
			if (region.ink < 0.6) expect(hatched.segments[index]).toEqual([]);
		});
		expect(hatched.segments.some((lines) => lines.length > 0)).toBe(true);
		expect(hatched.lineCount).toBe(hatched.segments.reduce((sum, l) => sum + l.length / 4, 0));
		expect(hatched.polylines).toBeNull();
	});

	it('keeps every line inside the clip rect', () => {
		const clip = marginClip(12, W, H);
		const hatched = hatchLayer(layer, result, params, PX_PER_MM, clip, null);
		for (const lines of hatched.segments) {
			for (let k = 0; k < lines.length; k += 2) {
				expect(lines[k]).toBeGreaterThanOrEqual(12 - 1e-9);
				expect(lines[k]).toBeLessThanOrEqual(W - 12 + 1e-9);
				expect(lines[k + 1]).toBeGreaterThanOrEqual(12 - 1e-9);
				expect(lines[k + 1]).toBeLessThanOrEqual(H - 12 + 1e-9);
			}
		}
	});

	it('adds a polyline list per region when wobble is on, and keeps the segments', () => {
		const wobbly = { ...params, handDrawn: true };
		const straight = hatchLayer(layer, result, params, PX_PER_MM, null, null);
		const hatched = hatchLayer(
			layer,
			result,
			wobbly,
			PX_PER_MM,
			null,
			wobbleOptions(wobbly, PX_PER_MM)
		);
		expect(hatched.segments).toEqual(straight.segments);
		expect(hatched.polylines?.length).toBe(result.regions.length);
		hatched.segments.forEach((lines, index) => {
			expect(hatched.polylines?.[index].length).toBe(lines.length / 4);
		});
	});
});

describe('marginClip', () => {
	it('is null without a margin', () => {
		expect(marginClip(0, W, H)).toBeNull();
	});
});

describe('renderFrame', () => {
	it('gives the same lines as walking the stages one by one', () => {
		const params = { ...defaultParams(), contrast: 0.15 };
		const layers = defaultCmyLayers();
		layers[1].enabled = false;
		const px = testPixels(W, H);

		const grid = adjustGrid(computeCellGrid(px, W, H, params.resolution), params);
		const stepwise = layers
			.filter((layer) => layer.enabled)
			.map((layer) => {
				const { result } = segmentLayer(grid, layer, params);
				return toExportLayer(layer, hatchLayer(layer, result, params, PX_PER_MM, null, null));
			});

		const frame = renderFrame(px, W, H, params, layers, PX_PER_MM, 0);
		expect(frame.map((entry) => entry.layer.id)).toEqual([layers[0].id, layers[2].id]);
		expect(frame).toEqual(stepwise);
		expect(frame[0].polylines).toBeUndefined();
	});

	it('wobbles every enabled layer when hand-drawn is on', () => {
		const params = { ...defaultParams(), handDrawn: true };
		const frame = renderFrame(testPixels(W, H), W, H, params, defaultCmyLayers(), PX_PER_MM, 6);
		expect(frame.length).toBe(3);
		for (const entry of frame) expect(entry.polylines?.length).toBe(entry.segments.length);
	});
});

describe('placeLayer', () => {
	const params = defaultParams();
	const layer = defaultCmyLayers()[0];
	const grid = adjustGrid(computeCellGrid(testPixels(W, H), W, H, params.resolution), params);
	const { result } = segmentLayer(grid, layer, params);
	const raw = hatchLayer(layer, result, params, PX_PER_MM, null, null);
	// a 200 × 150 mm page at 4 px per mm
	const SHEET_PX_PER_MM = 4;
	const place = (placement: Placement, clip: { x0: number; y0: number; x1: number; y1: number }) =>
		placeLayer(
			raw,
			{
				matrix: placementMatrix(placement, W, H, SHEET_PX_PER_MM),
				clip,
				pxPerMm: SHEET_PX_PER_MM
			},
			null
		);
	const whole = { x0: 0, y0: 0, x1: 800, y1: 600 };

	it('puts every line where the placement says, pen width included', () => {
		// 100 mm wide in the middle of the page: frame px × 400 / 120, shifted
		const placed = place({ cxMm: 100, cyMm: 75, widthMm: 100, rotation: 0 }, whole);
		const scale = 400 / W;
		expect(placed.lineCount).toBe(raw.lineCount);
		expect(placed.penWidthPx).toBeCloseTo(raw.penWidthPx * scale, 9);
		const from = raw.segments.find((list) => list.length > 0)!;
		const to = placed.segments[raw.segments.indexOf(from)];
		expect(to[0]).toBeCloseTo(200 + from[0] * scale, 6);
		expect(to[1]).toBeCloseTo(150 + from[1] * scale, 6);
	});

	it('keeps line lengths when the picture is turned', () => {
		const length = (lists: ArrayLike<number>[]) => {
			let sum = 0;
			for (const list of lists) {
				for (let k = 0; k < list.length; k += 4) {
					sum += Math.hypot(list[k + 2] - list[k], list[k + 3] - list[k + 1]);
				}
			}
			return sum;
		};
		const straight = place({ cxMm: 100, cyMm: 75, widthMm: 60, rotation: 0 }, whole);
		const turned = place({ cxMm: 100, cyMm: 75, widthMm: 60, rotation: 0.6 }, whole);
		expect(length(turned.segments)).toBeCloseTo(length(straight.segments), 3);
		expect(turned.penWidthPx).toBeCloseTo(straight.penWidthPx, 9);
	});

	it('cuts off what leaves the drawable area', () => {
		const clip = { x0: 40, y0: 40, x1: 400, y1: 560 };
		// centered on the clip's right edge: about half of it is lost
		const placed = place({ cxMm: 100, cyMm: 75, widthMm: 100, rotation: 0 }, clip);
		expect(placed.lineCount).toBeGreaterThan(0);
		expect(placed.lineCount).toBeLessThan(raw.lineCount);
		for (const list of placed.segments) {
			for (let k = 0; k < list.length; k += 2) {
				expect(list[k]).toBeGreaterThanOrEqual(clip.x0 - 1e-6);
				expect(list[k]).toBeLessThanOrEqual(clip.x1 + 1e-6);
			}
		}
	});

	it('wobbles at the scale of the sheet', () => {
		const handDrawn = { ...params, handDrawn: true };
		const placed = placeLayer(
			raw,
			{
				matrix: placementMatrix({ cxMm: 100, cyMm: 75, widthMm: 100, rotation: 0 }, W, H, 4),
				clip: whole,
				pxPerMm: SHEET_PX_PER_MM
			},
			wobbleOptions(handDrawn, SHEET_PX_PER_MM)
		);
		expect(placed.polylines?.length).toBe(placed.segments.length);
	});
});

/** total length of a layer's straight lines */
const lineLength = (lists: ArrayLike<number>[]) => {
	let sum = 0;
	for (const list of lists) {
		for (let k = 0; k < list.length; k += 4) {
			sum += Math.hypot(list[k + 2] - list[k], list[k + 3] - list[k + 1]);
		}
	}
	return sum;
};

describe("the picture's own edge", () => {
	// a disc of picture in the middle of a see-through frame
	const R = 30;
	const discPixels = () => {
		const px = testPixels(W, H);
		for (let y = 0; y < H; y++) {
			for (let x = 0; x < W; x++) {
				if (Math.hypot(x + 0.5 - W / 2, y + 0.5 - H / 2) > R) px[(y * W + x) * 4 + 3] = 0;
			}
		}
		return px;
	};

	it('has no shape for a frame that is covered everywhere', () => {
		expect(frameShape(testPixels(W, H), W, H)).toBeNull();
	});

	it('reads the shape of a frame with see-through parts', () => {
		const shape = frameShape(discPixels(), W, H)!;
		expect(shape.w).toBe(W);
		expect(shape.alpha[0]).toBe(0);
		expect(shape.alpha[(H / 2) * W + W / 2]).toBe(255);
	});

	it('trims the lines to the pixels, not to the cells', () => {
		const px = discPixels();
		const params = { ...defaultParams(), hatchThresholdLow: 0, hatchThresholdHigh: 1 };
		const layer = { ...defaultCmyLayers()[0], channel: 'luma' as const };
		// 12 px cells: the regions overshoot the disc by up to a cell
		const grid = adjustGrid(computeCellGrid(px, W, H, 10), params);
		const { result } = segmentLayer(grid, layer, params);
		const raw = hatchLayer(layer, result, params, PX_PER_MM, null, null);
		const edged = edgeLayer(raw, frameShape(px, W, H)!);
		const farthest = (lists: ArrayLike<number>[]) => {
			let far = 0;
			for (const list of lists) {
				for (let k = 0; k < list.length; k += 2) {
					far = Math.max(far, Math.hypot(list[k] - W / 2, list[k + 1] - H / 2));
				}
			}
			return far;
		};
		expect(farthest(raw.segments)).toBeGreaterThan(R + 3);
		expect(farthest(edged.segments)).toBeLessThanOrEqual(R + 1);
		expect(edged.lineCount).toBeGreaterThan(0);
		expect(lineLength(edged.segments)).toBeLessThan(lineLength(raw.segments));
	});

	it('goes into a frame render: the export and the stage cut alike', () => {
		const px = discPixels();
		const params = { ...defaultParams(), resolution: 10 };
		const frame = renderFrame(px, W, H, params, defaultCmyLayers(), PX_PER_MM, 0);
		for (const entry of frame) {
			for (const list of entry.segments) {
				for (let k = 0; k < list.length; k += 2) {
					expect(Math.hypot(list[k] - W / 2, list[k + 1] - H / 2)).toBeLessThanOrEqual(R + 1);
				}
			}
		}
	});
});

describe('finishLayer', () => {
	const params = defaultParams();
	const layer = defaultCmyLayers()[0];
	const grid = adjustGrid(computeCellGrid(testPixels(W, H), W, H, params.resolution), params);
	const { result } = segmentLayer(grid, layer, params);
	const below = hatchLayer(layer, result, params, PX_PER_MM, null, null);
	// the picture above: a 40 × 30 frame put in the middle of this one, turned
	const above = placementMatrix({ cxMm: 60, cyMm: 45, widthMm: 40, rotation: 0.4 }, 40, 30, 1);
	const insideAbove = (x: number, y: number) => {
		const dx = x - 60;
		const dy = y - 45;
		const u = dx * Math.cos(0.4) + dy * Math.sin(0.4);
		const v = -dx * Math.sin(0.4) + dy * Math.cos(0.4);
		return Math.abs(u) < 20 - 0.01 && Math.abs(v) < 15 - 0.01;
	};
	const anyInside = (lists: ArrayLike<number>[], test: (x: number, y: number) => boolean) => {
		for (const list of lists) {
			for (let k = 0; k < list.length; k += 4) {
				// ends and middle of every line
				if (test(list[k], list[k + 1]) || test(list[k + 2], list[k + 3])) return true;
				if (test((list[k] + list[k + 2]) / 2, (list[k + 1] + list[k + 3]) / 2)) return true;
			}
		}
		return false;
	};

	it('leaves the lines alone when nothing lies above', () => {
		const done = finishLayer(below, [], null);
		expect(done.segments).toEqual(below.segments);
		expect(done.lineCount).toBe(below.lineCount);
	});

	it('takes out everything under a plain picture, exactly', () => {
		expect(anyInside(below.segments, insideAbove)).toBe(true);
		const done = finishLayer(below, [coverOf(above, 40, 30, null, 'a')], null);
		expect(anyInside(done.segments, insideAbove)).toBe(false);
		expect(lineLength(done.segments)).toBeLessThan(lineLength(below.segments));
		// the frame is 40 × 30 px of a 120 × 90 one: a ninth, give or take the tone
		const gone = 1 - lineLength(done.segments) / lineLength(below.segments);
		expect(gone).toBeGreaterThan(0.03);
		expect(gone).toBeLessThan(0.35);
	});

	it('takes out only where a picture with a shape is', () => {
		// the left half of the picture above is see-through
		const alpha = new Uint8Array(40 * 30);
		for (let y = 0; y < 30; y++) for (let x = 20; x < 40; x++) alpha[y * 40 + x] = 255;
		const shape = { alpha, w: 40, h: 30 };
		const whole = finishLayer(below, [coverOf(above, 40, 30, null, 'a')], null);
		const half = finishLayer(below, [coverOf(above, 40, 30, shape, 'b')], null);
		expect(lineLength(half.segments)).toBeGreaterThan(lineLength(whole.segments));
		expect(lineLength(half.segments)).toBeLessThan(lineLength(below.segments));
	});

	it('wobbles what is left', () => {
		const wobble = wobbleOptions({ ...params, handDrawn: true }, PX_PER_MM);
		const done = finishLayer(below, [coverOf(above, 40, 30, null, 'a')], wobble);
		expect(done.polylines?.length).toBe(done.segments.length);
	});
});

describe('renderFrame on a sheet', () => {
	it('hatches in the frame, then places the lines on the sheet', () => {
		const params = defaultParams();
		const layers = defaultCmyLayers();
		const px = testPixels(W, H);
		const sheet = {
			matrix: placementMatrix({ cxMm: 60, cyMm: 50, widthMm: 80, rotation: 0.3 }, W, H, 4),
			clip: { x0: 20, y0: 20, x1: 780, y1: 580 },
			pxPerMm: 4
		};
		const inFrame = renderFrame(px, W, H, params, layers, W / 80, 0);
		const onSheet = renderFrame(px, W, H, params, layers, W / 80, 0, sheet);
		expect(onSheet.length).toBe(inFrame.length);
		const count = (frame: typeof inFrame) =>
			frame.reduce((sum, entry) => sum + entry.segments.reduce((n, l) => n + l.length / 4, 0), 0);
		// the picture sits inside the clip whole: no line is lost or added
		expect(count(onSheet)).toBe(count(inFrame));
		expect(onSheet[0].penWidthPx).toBeCloseTo(inFrame[0].penWidthPx * (320 / W), 9);
	});
});

describe('coverage', () => {
	it('draws nothing where the frame holds no picture, on any channel', () => {
		const px = testPixels(W, H);
		// the right half of the frame is see-through
		for (let y = 0; y < H; y++) {
			for (let x = W / 2; x < W; x++) px[(y * W + x) * 4 + 3] = 0;
		}
		const params = { ...defaultParams(), hatchThresholdLow: 0, hatchThresholdHigh: 1 };
		const layers = defaultCmyLayers();
		// light reads as ink on this one: bare paper used to come out solid
		layers[0].channel = 'luma';
		const frame = renderFrame(px, W, H, params, layers, PX_PER_MM, 0);
		let lines = 0;
		for (const entry of frame) {
			for (const list of entry.segments) {
				lines += list.length / 4;
				for (let k = 0; k < list.length; k += 2) {
					expect(list[k]).toBeLessThanOrEqual(W / 2 + 1e-9);
				}
			}
		}
		expect(lines).toBeGreaterThan(0);
	});

	it('leaves an opaque frame exactly as it was', () => {
		const params = defaultParams();
		const grid = computeCellGrid(testPixels(W, H), W, H, params.resolution);
		expect(grid.coverage).toBeUndefined();
	});
});
