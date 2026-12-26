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
	/** the cut-out matte at the same pixels, 0..1 (1 = subject); null without one */
	matte: Float32Array | null;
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
	return { w, h, r, g, b, alpha, matte: null };
};

/** the alpha channel of a canvas, scaled to w×h, as 0..1 floats */
const scaledAlpha = (source: HTMLCanvasElement, w: number, h: number): Float32Array | null => {
	const canvas = document.createElement('canvas');
	canvas.width = w;
	canvas.height = h;
	const ctx = canvas.getContext('2d');
	if (!ctx) return null;
	ctx.drawImage(source, 0, 0, w, h);
	const data = ctx.getImageData(0, 0, w, h).data;
	const out = new Float32Array(w * h);
	for (let i = 0, p = 3; i < out.length; i++, p += 4) out[i] = data[p] / 255;
	return out;
};

/**
 * A copy of frame pixels with the background cut away: every pixel whose
 * matte value is under the threshold (0..255) turns fully transparent, the
 * rest keep their own alpha. The cell grid then treats the cut part like
 * any other paper the picture does not cover. `invert` keeps the other
 * half: the background without its subject.
 */
export const cutPixels = (
	pixels: Uint8ClampedArray,
	matte: Uint8ClampedArray,
	threshold: number,
	invert = false
): Uint8ClampedArray => {
	const out = new Uint8ClampedArray(pixels);
	for (let i = 0, p = 3; i < matte.length; i++, p += 4) {
		if (matte[i] < threshold !== invert) out[p] = 0;
	}
	return out;
};

/** the edge control (0..1) as the 8-bit matte threshold cutPixels takes */
export const matteThreshold = (edge: number): number =>
	Math.min(255, Math.max(1, Math.round(edge * 255)));

/**
 * A model matte (size×size values stretched over the whole source) as a
 * canvas whose alpha channel holds it, so it can be drawn through the same
 * view as the source.
 */
export const matteToCanvas = (alpha: Uint8ClampedArray, size: number): HTMLCanvasElement => {
	const canvas = document.createElement('canvas');
	canvas.width = size;
	canvas.height = size;
	const ctx = canvas.getContext('2d');
	if (!ctx) return canvas;
	const image = ctx.createImageData(size, size);
	for (let i = 0, p = 3; i < alpha.length; i++, p += 4) image.data[p] = alpha[i];
	ctx.putImageData(image, 0, 0);
	return canvas;
};

export interface SourceFrame {
	/** the source through the view, straight RGBA */
	pixels: Uint8ClampedArray;
	/** the cut-out matte through the same view, one byte per pixel; null without one */
	matte: Uint8ClampedArray | null;
	previewBase: PreviewBase | null;
}

/**
 * Reads frames out of sources. Holds on to its canvases between calls: a
 * crop gesture or a video scrub re-reads the same frame size many times.
 * With a matte canvas (see matteToCanvas) the matte is read through the same
 * view, so a crop moves picture and cut-out together.
 */
export const createFrameReader = () => {
	let canvas: HTMLCanvasElement | null = null;
	let matteCanvas: HTMLCanvasElement | null = null;
	return (
		source: CanvasImageSource,
		srcWidth: number,
		srcHeight: number,
		view: InputView,
		w: number,
		h: number,
		matteSource: CanvasImageSource | null = null
	): SourceFrame | null => {
		canvas ??= document.createElement('canvas');
		if (canvas.width !== w) canvas.width = w;
		if (canvas.height !== h) canvas.height = h;
		const ctx = canvas.getContext('2d', { willReadFrequently: true });
		if (!ctx) return null;
		const m = viewMatrix(view, w, h);
		drawSourceFrame(ctx, source, srcWidth, srcHeight, m, w, h);
		const pixels = ctx.getImageData(0, 0, w, h).data;
		const previewBase = buildPreviewBase(canvas, w, h);

		let matte: Uint8ClampedArray | null = null;
		if (matteSource) {
			matteCanvas ??= document.createElement('canvas');
			if (matteCanvas.width !== w) matteCanvas.width = w;
			if (matteCanvas.height !== h) matteCanvas.height = h;
			const matteCtx = matteCanvas.getContext('2d', { willReadFrequently: true });
			if (matteCtx) {
				// the matte covers the source edge to edge, whatever its own size
				drawSourceFrame(matteCtx, matteSource, srcWidth, srcHeight, m, w, h);
				const data = matteCtx.getImageData(0, 0, w, h).data;
				matte = new Uint8ClampedArray(w * h);
				for (let i = 0, p = 3; i < matte.length; i++, p += 4) matte[i] = data[p];
				if (previewBase) {
					previewBase.matte = scaledAlpha(matteCanvas, previewBase.w, previewBase.h);
				}
			}
		}
		return { pixels, matte, previewBase };
	};
};
