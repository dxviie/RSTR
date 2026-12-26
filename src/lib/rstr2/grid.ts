// Image downsampling: raw pixels -> cell grid.
//
// All downstream work (adjustment, segmentation, hatching) runs on this
// grid, so its resolution is the single knob that trades detail for speed.
//
// Pixels can be see-through: a transparent PNG, the bare paper around a
// picture on a page, a removed background. Those pixels carry no color, so
// they stay out of the cell means, and each cell records how much of it is
// covered. Segmentation leaves cells that are mostly uncovered alone.

export interface CellGrid {
	cols: number;
	rows: number;
	/** cell size in source-image pixels */
	cellW: number;
	cellH: number;
	/** per-cell mean channel values, 0..1 */
	r: Float32Array;
	g: Float32Array;
	b: Float32Array;
	/**
	 * per-cell share of covered pixels, 0..1. Only set when at least one
	 * pixel is uncovered: an opaque image has no coverage array and takes the
	 * same path through the pipeline as before coverage existed
	 */
	coverage?: Float32Array;
}

/**
 * A cell counts as inside the picture as soon as any of its pixels is
 * covered. Such a cell is hatched whole and its lines are trimmed to the
 * picture's own shape afterwards (the pipeline's edgeLayer), so the outline
 * follows the pixels and not the cells.
 */
export const COVERAGE_INSIDE = 1e-9;

/**
 * Average the source pixels into a grid of `resolution` cells across. Rows
 * follow from the image aspect so cells stay square. An opaque image takes a
 * single pass over the pixel buffer, one with see-through pixels a second.
 *
 * A pixel is covered when its alpha is at or above `alphaThreshold`. Only
 * covered pixels go into a cell's color; a cell without any comes out white.
 */
export const computeCellGrid = (
	px: Uint8ClampedArray,
	width: number,
	height: number,
	resolution: number,
	alphaThreshold = 128
): CellGrid => {
	const cols = Math.max(1, Math.min(Math.round(resolution), width));
	const cellW = width / cols;
	const rows = Math.max(1, Math.round(height / cellW));
	const cellH = height / rows;

	const n = cols * rows;
	const sumR = new Float64Array(n);
	const sumG = new Float64Array(n);
	const sumB = new Float64Array(n);
	const count = new Uint32Array(n);

	// the usual image is opaque, and this first pass is the plain loop for
	// it. all it adds is an AND over the alpha bytes, which stays 255 only
	// if every pixel is fully opaque
	let alphaAnd = 255;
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
			alphaAnd &= px[p + 3];
			count[c]++;
		}
	}

	// some alpha below 255: go over the pixels again and leave out the ones
	// under the threshold
	let uncovered = 0;
	if (alphaAnd !== 255) {
		sumR.fill(0);
		sumG.fill(0);
		sumB.fill(0);
		count.fill(0);
		for (let y = 0; y < height; y++) {
			const cy = Math.min(rows - 1, (y * rows) / height) | 0;
			const rowBase = cy * cols;
			let p = y * width * 4;
			for (let x = 0; x < width; x++, p += 4) {
				if (px[p + 3] < alphaThreshold) {
					uncovered++;
					continue;
				}
				const cx = Math.min(cols - 1, (x * cols) / width) | 0;
				const c = rowBase + cx;
				sumR[c] += px[p];
				sumG[c] += px[p + 1];
				sumB[c] += px[p + 2];
				count[c]++;
			}
		}
	}

	const r = new Float32Array(n);
	const g = new Float32Array(n);
	const b = new Float32Array(n);
	for (let i = 0; i < n; i++) {
		const cnt = count[i];
		if (cnt === 0) {
			// nothing to average: white, the color of the paper
			r[i] = g[i] = b[i] = 1;
			continue;
		}
		r[i] = sumR[i] / cnt / 255;
		g[i] = sumG[i] / cnt / 255;
		b[i] = sumB[i] / cnt / 255;
	}
	if (uncovered === 0) return { cols, rows, cellW, cellH, r, g, b };

	// a cell's pixel count is its column span times its row span
	const colSpan = new Uint32Array(cols);
	for (let x = 0; x < width; x++) colSpan[Math.min(cols - 1, (x * cols) / width) | 0]++;
	const rowSpan = new Uint32Array(rows);
	for (let y = 0; y < height; y++) rowSpan[Math.min(rows - 1, (y * rows) / height) | 0]++;
	const coverage = new Float32Array(n);
	for (let cy = 0; cy < rows; cy++) {
		for (let cx = 0; cx < cols; cx++) {
			const total = colSpan[cx] * rowSpan[cy];
			coverage[cy * cols + cx] = total > 0 ? count[cy * cols + cx] / total : 0;
		}
	}
	return { cols, rows, cellW, cellH, r, g, b, coverage };
};

/**
 * The grid's cells as a segmentation mask: 1 for cells that hold any of the
 * picture, 0 for the rest. Undefined for a grid without coverage, which is
 * inside everywhere.
 */
export const insideMask = (grid: CellGrid): Uint8Array | undefined => {
	const coverage = grid.coverage;
	if (!coverage) return undefined;
	const mask = new Uint8Array(coverage.length);
	for (let i = 0; i < coverage.length; i++) mask[i] = coverage[i] >= COVERAGE_INSIDE ? 1 : 0;
	return mask;
};
