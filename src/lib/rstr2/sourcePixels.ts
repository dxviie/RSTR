// From a source drawable (an image, a video frame) to the pixels the
// pipeline works on: the source drawn into its frame through the crop view.

import { viewMatrix, type InputView, type ViewMatrix } from './viewTransform';

/** cap on the adjust-preview resolution: display only, keeps sliders fluid */
export const PREVIEW_MAX_PX = 1024;

/** a downscaled copy of the frame as float channels, for the adjust preview */
export interface PreviewBase {
	w: number;
	h: number;
	r: Float32Array;
	g: Float32Array;
	b: Float32Array;
}

/**
 * Draw a source into its w×h frame through a view matrix, white-backed so
 * off-frame area reads as bare paper. Leaves the context untransformed.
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
	ctx.fillStyle = '#fff';
	ctx.fillRect(0, 0, w, h);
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
	for (let i = 0, p = 0; i < n; i++, p += 4) {
		r[i] = data[p] / 255;
		g[i] = data[p + 1] / 255;
		b[i] = data[p + 2] / 255;
	}
	return { w, h, r, g, b };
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
