// From a source drawable (an image, a video frame) to the pixels the
// pipeline works on: the source drawn into its frame through the crop view.
//
// The frame starts out transparent and stays transparent wherever the source
// does not reach: beside a picture that sits inside a page, past the corners
// of a rotated crop, through the holes of a transparent PNG. The alpha
// channel travels on into the cell grid, where it decides which cells hold
// picture at all (see grid.ts).

import { viewMatrix, type InputView, type ViewMatrix } from './viewTransform';

/** cap on the adjust-preview resolution: display only, keeps sliders fluid */
export const PREVIEW_MAX_PX = 1024;

/** a downscaled copy of the frame as float channels, for the adjust preview */
export interface PreviewBase {
	w: number;
	h: number;
	/** color over white paper, 0..1 */
	r: Float32Array;
	g: Float32Array;
	b: Float32Array;
	/** how much picture each pixel holds, 0..1; null when the frame is covered edge to edge */
	alpha: Float32Array | null;
}

/**
 * Draw a source into its w×h frame through a view matrix. Whatever the
 * source does not cover stays transparent. Leaves the context untransformed.
 */
export const drawSourceFrame = (
	ctx: CanvasRenderingContext2D,
	source: CanvasImageSource,
	srcWidth: number,
	srcHeight: number,
	m: ViewMatrix,
	w: number,
	h: number
) => {
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.clearRect(0, 0, w, h);
	ctx.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
	ctx.drawImage(source, 0, 0, srcWidth, srcHeight);
	ctx.setTransform(1, 0, 0, 1, 0, 0);
};

export const buildPreviewBase = (
	source: HTMLImageElement | HTMLCanvasElement,
	width: number,
	height: number
): PreviewBase | null => {
	const scale = Math.min(1, PREVIEW_MAX_PX / Math.max(width, height));
	const w = Math.max(1, Math.round(width * scale));
	const h = Math.max(1, Math.round(height * scale));
	const canvas = document.createElement('canvas');
	canvas.width = w;
	canvas.height = h;
	const ctx = canvas.getContext('2d');
	if (!ctx) return null;
	ctx.drawImage(source, 0, 0, w, h);
	const data = ctx.getImageData(0, 0, w, h).data;
	const n = w * h;
	const r = new Float32Array(n);
	const g = new Float32Array(n);
	const b = new Float32Array(n);
	let alpha: Float32Array | null = null;
	for (let i = 0, p = 0; i < n; i++, p += 4) {
		const a = data[p + 3];
		if (a === 255) {
			r[i] = data[p] / 255;
			g[i] = data[p + 1] / 255;
			b[i] = data[p + 2] / 255;
			if (alpha) alpha[i] = 1;
			continue;
		}
		// the first see-through pixel: everything before it was opaque
		alpha ??= new Float32Array(n).fill(1, 0, i);
		const t = a / 255;
		alpha[i] = t;
		// over white, the way bare paper shows through
		r[i] = (data[p] / 255) * t + 1 - t;
		g[i] = (data[p + 1] / 255) * t + 1 - t;
		b[i] = (data[p + 2] / 255) * t + 1 - t;
	}
	return { w, h, r, g, b, alpha };
};

export interface SourceFrame {
	pixels: Uint8ClampedArray;
	previewBase: PreviewBase | null;
}

/**
 * Reads frames out of sources. Holds on to its canvas between calls: a crop
 * gesture or a video scrub re-reads the same frame size many times.
 */
export const createFrameReader = () => {
	let canvas: HTMLCanvasElement | null = null;
	return (
		source: CanvasImageSource,
		srcWidth: number,
		srcHeight: number,
		view: InputView,
		w: number,
		h: number
	): SourceFrame | null => {
		canvas ??= document.createElement('canvas');
		if (canvas.width !== w) canvas.width = w;
		if (canvas.height !== h) canvas.height = h;
		const ctx = canvas.getContext('2d', { willReadFrequently: true });
		if (!ctx) return null;
		drawSourceFrame(ctx, source, srcWidth, srcHeight, viewMatrix(view, w, h), w, h);
		return {
			pixels: ctx.getImageData(0, 0, w, h).data,
			previewBase: buildPreviewBase(canvas, w, h)
		};
	};
};
