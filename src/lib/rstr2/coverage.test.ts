// Coverage through the engine: see-through pixels in the cell grid, masked
// segmentation, and region geometry that stops at the mask's edge.

import { describe, it, expect } from 'vitest';
import { COVERAGE_INSIDE, computeCellGrid, insideMask } from './grid';
import { buildRegionGeometries, meanPerRegion } from './regionTools';
import { segmentGrid, type SegmentationOptions, type Segmentation } from './segmentation';

const ALGORITHMS = ['watershed', 'posterize', 'kmeans', 'slic'] as const;

/** tiny seeded PRNG (mulberry32), so the fixtures never change between runs */
const mulberry32 = (seed: number): (() => number) => {
	let a = seed | 0;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
};

const W = 48;
const H = 36;

/** gradients, a disc and seeded noise: enough structure for every algorithm */
const synthetic = (seed = 1234): Float32Array => {
	const rand = mulberry32(seed);
	const values = new Float32Array(W * H);
	for (let y = 0; y < H; y++) {
		for (let x = 0; x < W; x++) {
			let v = 0.15 + 0.6 * (x / (W - 1)) * (0.5 + (0.5 * y) / (H - 1));
			const dx = x - W * 0.62;
			const dy = y - H * 0.45;
			if (dx * dx + dy * dy < (H * 0.28) ** 2) v = 0.85 - (0.2 * y) / H;
			v += (rand() - 0.5) * 0.06;
			values[y * W + x] = Math.min(1, Math.max(0, v));
		}
	}
	return values;
};

/** FNV-1a over the whole result: labels, sizes and means rounded to 1e-6 */
const hashSegmentation = (seg: Segmentation): string => {
	let h = 0x811c9dc5;
	const mix = (v: number) => {
		for (let k = 0; k < 4; k++) {
			h ^= (v >>> (k * 8)) & 0xff;
			h = Math.imul(h, 0x01000193);
		}
	};
	mix(seg.regionCount);
	for (let i = 0; i < seg.labels.length; i++) mix(seg.labels[i]);
	for (let r = 0; r < seg.regionCount; r++) {
		mix(seg.regionSize[r]);
		mix(Math.round(seg.regionMean[r] * 1e6));
	}
	return (h >>> 0).toString(16).padStart(8, '0');
};

type Tuning = Omit<SegmentationOptions, 'algorithm' | 'mask'>;

const TUNINGS: Record<string, Tuning> = {
	fine: { tolerance: 0.05, smoothing: 0, minRegionSize: 1 },
	studio: {
		tolerance: 0.12,
		smoothing: 1,
		minRegionSize: 6,
		slicCellSize: 8,
		slicCompactness: 0.5
	},
	coarse: {
		tolerance: 0.2,
		smoothing: 2,
		minRegionSize: 12,
		slicCellSize: 5,
		slicCompactness: 0.2
	},
	raw: { tolerance: 0, smoothing: 0, minRegionSize: 1, slicCellSize: 6, slicCompactness: 0.8 }
};

// Recorded with the code as it was before masks existed. An unmasked run
// must keep producing exactly these, and so must a run under a mask that
// leaves nothing out.
const RECORDED: Record<string, string> = {
	'watershed/fine': '9cb031b3 18',
	'watershed/studio': '3696fe7f 5',
	'watershed/coarse': '1b9d8d24 2',
	'watershed/raw': 'dc82d37d 72',
	'posterize/fine': '998158e1 236',
	'posterize/studio': 'b9ba31e9 11',
	'posterize/coarse': '71d16bd3 5',
	'posterize/raw': '6806a1cf 853',
	'kmeans/fine': '13a2ad64 129',
	'kmeans/studio': 'fe9e2ba7 5',
	'kmeans/coarse': '1025a484 3',
	'kmeans/raw': 'f128beb8 340',
	'slic/fine': 'f400dffe 10',
	'slic/studio': '2df46477 5',
	'slic/coarse': '3401f857 2',
	'slic/raw': '018c277a 48'
};

const CASES = ALGORITHMS.flatMap((algorithm) =>
	Object.entries(TUNINGS).map(([name, tuning]) => ({
		id: `${algorithm}/${name}`,
		options: { algorithm, ...tuning } as SegmentationOptions
	}))
);

/** an ellipse with a notch cut out of it, plus one stray cell far away */
const blobMask = (): Uint8Array => {
	const mask = new Uint8Array(W * H);
	for (let y = 0; y < H; y++) {
		for (let x = 0; x < W; x++) {
			const dx = (x - W * 0.5) / (W * 0.4);
			const dy = (y - H * 0.5) / (H * 0.42);
			const notch = x > W * 0.55 && y > H * 0.4 && y < H * 0.55;
			mask[y * W + x] = dx * dx + dy * dy < 1 && !notch ? 1 : 0;
		}
	}
	mask[0] = 1; // the island: the top left corner, on its own
	return mask;
};

/** everything inside except one column of cells down the middle */
const stripeMask = (): Uint8Array => {
	const mask = new Uint8Array(W * H).fill(1);
	for (let y = 0; y < H; y++) mask[y * W + W / 2] = 0;
	return mask;
};

const countInside = (mask: Uint8Array): number => mask.reduce((sum, v) => sum + v, 0);

/** overwrite the cells outside the mask, leaving the inside untouched */
const withOutside = (
	values: Float32Array,
	mask: Uint8Array,
	fill: (i: number) => number
): Float32Array => {
	const out = values.slice();
	for (let i = 0; i < out.length; i++) if (!mask[i]) out[i] = fill(i);
	return out;
};

/** true when every region is one 4-connected piece */
const regionsConnected = (seg: Segmentation): boolean => {
	const seen = new Uint8Array(seg.labels.length);
	const started = new Uint8Array(seg.regionCount);
	for (let i = 0; i < seg.labels.length; i++) {
		const label = seg.labels[i];
		if (label < 0 || seen[i]) continue;
		if (started[label]) return false; // a second piece of the same region
		started[label] = 1;
		const stack = [i];
		seen[i] = 1;
		while (stack.length > 0) {
			const c = stack.pop()!;
			const x = c % W;
			const next = [];
			if (x > 0) next.push(c - 1);
			if (x < W - 1) next.push(c + 1);
			if (c >= W) next.push(c - W);
			if (c < seg.labels.length - W) next.push(c + W);
			for (const nb of next) {
				if (!seen[nb] && seg.labels[nb] === label) {
					seen[nb] = 1;
					stack.push(nb);
				}
			}
		}
	}
	return true;
};

/** shoelace area of a flat [x0, y0, x1, y1, ...] loop; clockwise on screen is positive */
const signedArea = (loop: Float64Array): number => {
	let area = 0;
	for (let k = 0; k < loop.length; k += 2) {
		const j = (k + 2) % loop.length;
		area += loop[k] * loop[j + 1] - loop[j] * loop[k + 1];
	}
	return area / 2;
};

describe('computeCellGrid coverage', () => {
	/** the averaging loop as it was before coverage, kept here as the reference */
	const referenceGrid = (px: Uint8ClampedArray, width: number, height: number, res: number) => {
		const cols = Math.max(1, Math.min(Math.round(res), width));
		const cellW = width / cols;
		const rows = Math.max(1, Math.round(height / cellW));
		const n = cols * rows;
		const sumR = new Float64Array(n);
		const sumG = new Float64Array(n);
		const sumB = new Float64Array(n);
		const count = new Uint32Array(n);
		for (let y = 0; y < height; y++) {
			const cy = Math.min(rows - 1, (y * rows) / height) | 0;
			const rowBase = cy * cols;
			let p = y * width * 4;
			for (let x = 0; x < width; x++, p += 4) {
				const cx = Math.min(cols - 1, (x * cols) / width) | 0;
				const c = rowBase + cx;
				sumR[c] += px[p];
				sumG[c] += px[p + 1];
				sumB[c] += px[p + 2];
				count[c]++;
			}
		}
		const r = new Float32Array(n);
		const g = new Float32Array(n);
		const b = new Float32Array(n);
		for (let i = 0; i < n; i++) {
			const cnt = count[i] || 1;
			r[i] = sumR[i] / cnt / 255;
			g[i] = sumG[i] / cnt / 255;
			b[i] = sumB[i] / cnt / 255;
		}
		return { cols, rows, r, g, b };
	};

	const randomImage = (width: number, height: number, alpha: (i: number) => number) => {
		const rand = mulberry32(99);
		const px = new Uint8ClampedArray(width * height * 4);
		for (let i = 0; i < width * height; i++) {
			px[i * 4] = rand() * 256;
			px[i * 4 + 1] = rand() * 256;
			px[i * 4 + 2] = rand() * 256;
			px[i * 4 + 3] = alpha(i);
		}
		return px;
	};

	it.each([
		[37, 23, 9],
		[64, 48, 64],
		[5, 40, 3]
	])('an opaque %ix%i image at %i cells is unchanged and has no coverage', (w, h, res) => {
		const px = randomImage(w, h, () => 255);
		const grid = computeCellGrid(px, w, h, res);
		const reference = referenceGrid(px, w, h, res);
		expect(grid.cols).toBe(reference.cols);
		expect(grid.rows).toBe(reference.rows);
		expect(grid.r).toEqual(reference.r);
		expect(grid.g).toEqual(reference.g);
		expect(grid.b).toEqual(reference.b);
		expect(grid.coverage).toBeUndefined();
		expect(insideMask(grid)).toBeUndefined();
	});

	it('leaves uncovered pixels out of a cell and records its coverage', () => {
		// 4x2 image, two 2x2 cells. left cell: two red pixels covered, two
		// blue ones see-through. right cell: nothing covered.
		const red = [255, 0, 0, 255];
		const ghostBlue = [0, 0, 255, 0];
		const ghostGreen = [0, 255, 0, 10];
		const px = new Uint8ClampedArray([
			...red,
			...ghostBlue,
			...ghostGreen,
			...ghostGreen,
			...ghostBlue,
			...red,
			...ghostGreen,
			...ghostGreen
		]);
		const grid = computeCellGrid(px, 4, 2, 2);
		expect(grid.cols).toBe(2);
		expect(grid.rows).toBe(1);
		expect(Array.from(grid.coverage!)).toEqual([0.5, 0]);
		// the see-through blue left no trace in the left cell
		expect([grid.r[0], grid.g[0], grid.b[0]]).toEqual([1, 0, 0]);
		// nothing to average on the right: white
		expect([grid.r[1], grid.g[1], grid.b[1]]).toEqual([1, 1, 1]);
	});

	it('counts alpha at the threshold as covered, and takes a custom threshold', () => {
		const pixel = (alpha: number) => [40, 80, 120, alpha];
		const px = new Uint8ClampedArray([...pixel(128), ...pixel(127), ...pixel(100), ...pixel(63)]);
		// one cell over all four pixels
		expect(computeCellGrid(px, 4, 1, 1).coverage![0]).toBeCloseTo(0.25);
		expect(computeCellGrid(px, 4, 1, 1, 64).coverage![0]).toBeCloseTo(0.75);
		// every pixel passes a threshold of 0: fully covered, so no coverage array
		expect(computeCellGrid(px, 4, 1, 1, 0).coverage).toBeUndefined();
	});

	it('handles cells of uneven pixel counts', () => {
		// 5 px across 2 cells: one cell spans 3 columns, the other 2
		const w = 5;
		const h = 2;
		const px = randomImage(w, h, (i) => (i % w === 0 ? 0 : 255));
		const grid = computeCellGrid(px, w, h, 2);
		const spans = [0, 0];
		for (let x = 0; x < w; x++) spans[Math.min(1, (x * 2) / w) | 0]++;
		// column 0 is see-through and sits in the first cell
		expect(grid.coverage![0]).toBeCloseTo((spans[0] - 1) / spans[0]);
		expect(grid.coverage![1]).toBe(1);
	});

	it('counts a cell as inside from its first covered pixel', () => {
		expect(COVERAGE_INSIDE).toBeGreaterThan(0);
		expect(COVERAGE_INSIDE).toBeLessThan(1e-6);
		const grid = {
			cols: 4,
			rows: 1,
			cellW: 1,
			cellH: 1,
			r: new Float32Array(4),
			g: new Float32Array(4),
			b: new Float32Array(4),
			coverage: new Float32Array([0, 0.01, 0.5, 1])
		};
		expect(Array.from(insideMask(grid)!)).toEqual([0, 1, 1, 1]);
	});
});

describe('segmentGrid without a mask', () => {
	it.each(CASES)('$id is what it was before masks', ({ id, options }) => {
		const seg = segmentGrid(synthetic(), W, H, options);
		expect(`${hashSegmentation(seg)} ${seg.regionCount}`).toBe(RECORDED[id]);
	});

	it.each(CASES)('$id under a mask that leaves nothing out is the same', ({ id, options }) => {
		const plain = segmentGrid(synthetic(), W, H, options);
		const masked = segmentGrid(synthetic(), W, H, {
			...options,
			mask: new Uint8Array(W * H).fill(1)
		});
		expect(masked.labels).toEqual(plain.labels);
		expect(masked.regionCount).toBe(plain.regionCount);
		expect(masked.regionMean).toEqual(plain.regionMean);
		expect(masked.regionSize).toEqual(plain.regionSize);
		expect(`${hashSegmentation(masked)} ${masked.regionCount}`).toBe(RECORDED[id]);
	});

	it.each(CASES)('$id keeps every region in one piece', ({ options }) => {
		expect(regionsConnected(segmentGrid(synthetic(), W, H, options))).toBe(true);
	});
});

describe('segmentGrid with a mask', () => {
	it.each(CASES)('$id labels the inside and only the inside', ({ options }) => {
		const mask = blobMask();
		const seg = segmentGrid(synthetic(), W, H, { ...options, mask });
		const used = new Uint8Array(seg.regionCount);
		for (let i = 0; i < W * H; i++) {
			if (mask[i]) {
				expect(seg.labels[i]).toBeGreaterThanOrEqual(0);
				expect(seg.labels[i]).toBeLessThan(seg.regionCount);
				used[seg.labels[i]] = 1;
			} else {
				expect(seg.labels[i]).toBe(-1);
			}
		}
		// dense: every label up to regionCount is in use
		expect(Array.from(used).every((v) => v === 1)).toBe(true);
		expect(seg.regionMean).toHaveLength(seg.regionCount);
		expect(Array.from(seg.regionSize).reduce((a, b) => a + b, 0)).toBe(countInside(mask));
		expect(regionsConnected(seg)).toBe(true);
	});

	it.each(ALGORITHMS)('%s reports means and sizes over inside cells only', (algorithm) => {
		const mask = blobMask();
		// no smoothing: the means are then plain means of the input values
		const values = withOutside(synthetic(), mask, () => 0.999);
		const seg = segmentGrid(values, W, H, {
			algorithm,
			tolerance: 0.12,
			smoothing: 0,
			minRegionSize: 4,
			mask
		});
		const sum = new Float64Array(seg.regionCount);
		const size = new Int32Array(seg.regionCount);
		for (let i = 0; i < W * H; i++) {
			if (seg.labels[i] < 0) continue;
			sum[seg.labels[i]] += values[i];
			size[seg.labels[i]]++;
		}
		expect(Array.from(seg.regionSize)).toEqual(Array.from(size));
		for (let r = 0; r < seg.regionCount; r++) {
			expect(seg.regionMean[r]).toBeCloseTo(sum[r] / size[r], 5);
		}
		expect(Array.from(meanPerRegion(values, seg.labels, seg.regionCount))).toEqual(
			Array.from(seg.regionMean)
		);
	});

	it.each(CASES)('$id pays no attention to what is outside', ({ options }) => {
		const mask = blobMask();
		const rand = mulberry32(7);
		const a = segmentGrid(
			withOutside(synthetic(), mask, () => (rand() - 0.5) * 2e6),
			W,
			H,
			{ ...options, mask }
		);
		const b = segmentGrid(
			withOutside(synthetic(), mask, (i) => (i % 3 === 0 ? NaN : i % 3 === 1 ? -7 : 0.5)),
			W,
			H,
			{ ...options, mask }
		);
		// and with ordinary values outside, the kind a real picture has there
		const c = segmentGrid(synthetic(), W, H, { ...options, mask });
		for (const other of [b, c]) {
			expect(other.labels).toEqual(a.labels);
			expect(other.regionCount).toBe(a.regionCount);
			expect(other.regionMean).toEqual(a.regionMean);
			expect(other.regionSize).toEqual(a.regionSize);
		}
		for (let r = 0; r < a.regionCount; r++) {
			expect(a.regionMean[r]).toBeGreaterThanOrEqual(0);
			expect(a.regionMean[r]).toBeLessThanOrEqual(1);
		}
	});

	it.each(CASES)('$id has no region reaching across a gap in the mask', ({ options }) => {
		const mask = stripeMask();
		const seg = segmentGrid(synthetic(), W, H, { ...options, mask });
		const left = new Set<number>();
		const right = new Set<number>();
		for (let i = 0; i < W * H; i++) {
			if (seg.labels[i] < 0) continue;
			(i % W < W / 2 ? left : right).add(seg.labels[i]);
		}
		expect(left.size).toBeGreaterThan(0);
		expect(right.size).toBeGreaterThan(0);
		for (const label of left) expect(right.has(label)).toBe(false);
		expect(regionsConnected(seg)).toBe(true);
	});

	// The mask's edge is meant to act like the edge of the grid. So a grid
	// segmented on its own, and the same grid set into a larger one with a
	// mask around it, must come out the same. (Not slic: its seeds sit on a
	// lattice over the whole grid, so the larger grid seeds differently.)
	it.each(CASES.filter(({ options }) => options.algorithm !== 'slic'))(
		'$id treats the mask edge like the grid border',
		({ options }) => {
			// a wide margin, so anything sized by the whole grid would show
			const padLeft = 30;
			const padTop = 25;
			const bigW = W + 61;
			const bigH = H + 50;
			const rand = mulberry32(21);
			const values = synthetic();
			const bigValues = new Float32Array(bigW * bigH);
			for (let i = 0; i < bigValues.length; i++) bigValues[i] = rand() * 50 - 25;
			const mask = new Uint8Array(bigW * bigH);
			for (let y = 0; y < H; y++) {
				for (let x = 0; x < W; x++) {
					const i = (y + padTop) * bigW + x + padLeft;
					bigValues[i] = values[y * W + x];
					mask[i] = 1;
				}
			}
			const alone = segmentGrid(values, W, H, options);
			const framed = segmentGrid(bigValues, bigW, bigH, { ...options, mask });
			const cropped = new Int32Array(W * H);
			for (let y = 0; y < H; y++) {
				for (let x = 0; x < W; x++) {
					cropped[y * W + x] = framed.labels[(y + padTop) * bigW + x + padLeft];
				}
			}
			expect(cropped).toEqual(alone.labels);
			expect(framed.regionCount).toBe(alone.regionCount);
			expect(framed.regionMean).toEqual(alone.regionMean);
			expect(framed.regionSize).toEqual(alone.regionSize);
		}
	);

	it('slic still seeds a cluster whose lattice spot is masked out', () => {
		// 24x24 at cell size 8: a 3x3 lattice of seeds. The middle block is a
		// shade darker than the rest, and the mask punches out the 3x3 cells
		// around its seed. Stiff superpixels follow position more than tone,
		// and the neighbours' search windows reach all of the middle block: if
		// its own cluster were dropped, the darker cells would be shared out
		// among the neighbours and come back in mixed regions.
		const w = 24;
		const values = new Float32Array(w * w);
		const mask = new Uint8Array(w * w).fill(1);
		for (let y = 0; y < w; y++) {
			for (let x = 0; x < w; x++) {
				const middle = x >= 8 && x < 16 && y >= 8 && y < 16;
				values[y * w + x] = middle ? 0.4 : 0.6;
				if (x >= 11 && x <= 13 && y >= 11 && y <= 13) mask[y * w + x] = 0;
			}
		}
		const options = {
			algorithm: 'slic' as const,
			tolerance: 0,
			smoothing: 0,
			minRegionSize: 1,
			slicCellSize: 8,
			slicCompactness: 0.9
		};
		const nearPure = (seg: Segmentation, slack: number) => {
			for (let r = 0; r < seg.regionCount; r++) {
				const mean = seg.regionMean[r];
				expect(Math.min(Math.abs(mean - 0.4), Math.abs(mean - 0.6))).toBeLessThan(slack);
			}
		};
		// the yardstick, without a mask: no tile is mixed, so tiles of the same
		// tone merge and leave the middle block and its surroundings
		const plain = segmentGrid(values, w, w, options);
		expect(plain.regionCount).toBe(2);
		nearPure(plain, 1e-6);
		// with the hole the middle cluster starts off-center and may trade a
		// cell or two with a neighbour, but the block is still one region
		const masked = segmentGrid(values, w, w, { ...options, mask });
		nearPure(masked, 0.02);
		const dark = Array.from(masked.regionMean.keys()).filter((r) => masked.regionMean[r] < 0.5);
		expect(dark).toHaveLength(1);
		expect(masked.regionSize[dark[0]]).toBeGreaterThanOrEqual(50); // of 55 darker cells
	});

	it.each(ALGORITHMS)('%s splits a flat field the mask cuts in two', (algorithm) => {
		// one tone everywhere: only the mask can be the reason for two regions
		const seg = segmentGrid(new Float32Array(W * H).fill(0.4), W, H, {
			algorithm,
			tolerance: 0.3,
			smoothing: 1,
			minRegionSize: 8,
			slicCellSize: 64,
			mask: stripeMask()
		});
		expect(seg.regionCount).toBe(2);
		expect(seg.labels[0]).not.toBe(seg.labels[W - 1]);
	});

	it.each(ALGORITHMS)('%s leaves a stray inside cell as its own region', (algorithm) => {
		// the island at cell 0 is far below the minimum size, but its only
		// neighbours are outside: it must not be absorbed into them
		const mask = blobMask();
		const seg = segmentGrid(synthetic(), W, H, {
			algorithm,
			tolerance: 0.12,
			smoothing: 1,
			minRegionSize: 6,
			mask
		});
		const island = seg.labels[0];
		expect(island).toBeGreaterThanOrEqual(0);
		expect(seg.regionSize[island]).toBe(1);
	});

	it.each(ALGORITHMS)('%s returns no regions when everything is outside', (algorithm) => {
		const seg = segmentGrid(synthetic(), W, H, {
			algorithm,
			tolerance: 0.12,
			smoothing: 1,
			minRegionSize: 6,
			mask: new Uint8Array(W * H)
		});
		expect(seg.regionCount).toBe(0);
		expect(seg.regionMean).toHaveLength(0);
		expect(seg.regionSize).toHaveLength(0);
		expect(Array.from(seg.labels).every((label) => label === -1)).toBe(true);
		expect(buildRegionGeometries(seg.labels, seg.regionCount, W, H, 4, 4)).toEqual([]);
	});

	it.each(ALGORITHMS)('%s copes with a single inside cell', (algorithm) => {
		const mask = new Uint8Array(W * H);
		mask[5 * W + 7] = 1;
		const seg = segmentGrid(synthetic(), W, H, {
			algorithm,
			tolerance: 0.12,
			smoothing: 2,
			minRegionSize: 6,
			mask
		});
		expect(seg.regionCount).toBe(1);
		expect(seg.labels[5 * W + 7]).toBe(0);
		expect(seg.regionSize[0]).toBe(1);
	});

	it('rejects a mask of the wrong size', () => {
		expect(() =>
			segmentGrid(synthetic(), W, H, {
				algorithm: 'watershed',
				tolerance: 0.1,
				smoothing: 0,
				minRegionSize: 1,
				mask: new Uint8Array(3)
			})
		).toThrow(RangeError);
	});
});

describe('buildRegionGeometries with outside cells', () => {
	it('builds geometry for inside regions only', () => {
		// 4x2 grid: region 0 on the left, outside in the middle, region 1 on the right
		const labels = new Int32Array([0, -1, -1, 1, 0, -1, -1, 1]);
		const geometries = buildRegionGeometries(labels, 2, 4, 2, 10, 10);
		expect(geometries).toHaveLength(2);
		expect(geometries.map((geometry) => geometry.size)).toEqual([2, 2]);
		expect(geometries[0].maxX).toBe(10);
		expect(geometries[1].minX).toBe(30);
		for (const geometry of geometries) expect(geometry.loops).toHaveLength(1);
	});

	it('traces a masked hole in the middle of a region as a hole loop', () => {
		const labels = new Int32Array(25).fill(0);
		labels[12] = -1;
		const [geometry] = buildRegionGeometries(labels, 1, 5, 5, 2, 2);
		expect(geometry.size).toBe(24);
		expect(geometry.loops).toHaveLength(2);
		const areas = geometry.loops.map(signedArea).sort((a, b) => a - b);
		// the hole runs the other way round and is one 2x2 cell
		expect(areas[0]).toBeCloseTo(-4);
		expect(areas[1]).toBeCloseTo(100);
	});

	it.each(CASES)('$id: the loops enclose exactly the inside cells', ({ options }) => {
		const mask = blobMask();
		const cellW = 3;
		const cellH = 2.5;
		const seg = segmentGrid(synthetic(), W, H, { ...options, mask });
		const geometries = buildRegionGeometries(seg.labels, seg.regionCount, W, H, cellW, cellH);
		expect(geometries).toHaveLength(seg.regionCount);
		let area = 0;
		let cells = 0;
		for (const geometry of geometries) {
			cells += geometry.size;
			let regionArea = 0;
			for (const loop of geometry.loops) regionArea += signedArea(loop);
			expect(regionArea).toBeCloseTo(geometry.size * cellW * cellH, 6);
			area += regionArea;
		}
		expect(cells).toBe(countInside(mask));
		expect(area).toBeCloseTo(countInside(mask) * cellW * cellH, 6);
	});

	it('meanPerRegion skips outside cells', () => {
		const labels = new Int32Array([0, -1, 1, 1]);
		const values = new Float32Array([0.25, 9, 0.5, 1]);
		expect(Array.from(meanPerRegion(values, labels, 2))).toEqual([0.25, 0.75]);
	});
});

describe('coverage from pixels to regions', () => {
	it('a picture with a see-through border is hatched inside the border only', () => {
		// 60x39 image, 6 px see-through all round, a two-tone picture inside
		const w = 60;
		const h = 39;
		const px = new Uint8ClampedArray(w * h * 4);
		for (let y = 0; y < h; y++) {
			for (let x = 0; x < w; x++) {
				const p = (y * w + x) * 4;
				const covered = x >= 6 && x < w - 6 && y >= 6 && y < h - 6;
				const tone = x < w / 2 ? 40 : 200;
				px[p] = px[p + 1] = px[p + 2] = covered ? tone : 0;
				px[p + 3] = covered ? 255 : 0;
			}
		}
		// 3 px cells, so the border is exactly two cells wide
		const grid = computeCellGrid(px, w, h, 20);
		const mask = insideMask(grid)!;
		expect(countInside(mask)).toBe((grid.cols - 4) * (grid.rows - 4));
		const seg = segmentGrid(grid.r, grid.cols, grid.rows, {
			algorithm: 'watershed',
			tolerance: 0.2,
			smoothing: 0,
			minRegionSize: 1,
			mask
		});
		expect(seg.regionCount).toBe(2);
		// the black behind the see-through border did not darken anything
		const means = Array.from(seg.regionMean).sort((a, b) => a - b);
		expect(means[0]).toBeCloseTo(40 / 255, 5);
		expect(means[1]).toBeCloseTo(200 / 255, 5);
		const geometries = buildRegionGeometries(
			seg.labels,
			seg.regionCount,
			grid.cols,
			grid.rows,
			grid.cellW,
			grid.cellH
		);
		for (const geometry of geometries) {
			expect(geometry.minX).toBeGreaterThanOrEqual(6);
			expect(geometry.minY).toBeGreaterThanOrEqual(6);
			expect(geometry.maxX).toBeLessThanOrEqual(w - 6);
			expect(geometry.maxY).toBeLessThanOrEqual(h - 6);
		}
	});
});
