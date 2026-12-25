// Canvas helpers around the model: the picture in, the matte out. These need
// a document, so they live apart from the pure math in matte.ts.

import { MODEL_INPUT } from './assets';

export type CutoutSource = ImageBitmap | HTMLImageElement | HTMLCanvasElement;

/**
 * The picture as the model wants it: stretched to MODEL_INPUT squared (the
 * ISNet reference ignores the aspect ratio too), on white so transparent
 * areas read as paper, as RGBA bytes.
 */
export const sourceToModelRgba = (source: CutoutSource): Uint8ClampedArray => {
	const canvas = document.createElement('canvas');
	canvas.width = MODEL_INPUT;
	canvas.height = MODEL_INPUT;
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	if (!ctx) throw new Error('no 2D canvas available');
	ctx.fillStyle = '#fff';
	ctx.fillRect(0, 0, MODEL_INPUT, MODEL_INPUT);
	ctx.imageSmoothingEnabled = true;
	ctx.imageSmoothingQuality = 'high';
	ctx.drawImage(source, 0, 0, MODEL_INPUT, MODEL_INPUT);
	return ctx.getImageData(0, 0, MODEL_INPUT, MODEL_INPUT).data;
};

/**
 * A matte as a canvas whose alpha channel is the matte (the color is white).
 * Draw it over a picture with globalCompositeOperation 'destination-in' and
 * only the subject stays. Without width and height the canvas has the
 * matte's own size, and drawImage can scale it through the same transform as
 * the picture. With them it is scaled here, smoothly.
 */
export const matteToCanvas = (
	alpha: Uint8ClampedArray | Uint8Array,
	size: number,
	width = size,
	height = size
): HTMLCanvasElement => {
	const native = document.createElement('canvas');
	native.width = size;
	native.height = size;
	const ctx = native.getContext('2d');
	if (!ctx) throw new Error('no 2D canvas available');
	const image = ctx.createImageData(size, size);
	const data = image.data;
	for (let i = 0, p = 0; i < size * size; i++, p += 4) {
		data[p] = 255;
		data[p + 1] = 255;
		data[p + 2] = 255;
		data[p + 3] = alpha[i];
	}
	ctx.putImageData(image, 0, 0);
	if (width === size && height === size) return native;
	const scaled = document.createElement('canvas');
	scaled.width = width;
	scaled.height = height;
	const scaledCtx = scaled.getContext('2d');
	if (!scaledCtx) throw new Error('no 2D canvas available');
	scaledCtx.imageSmoothingEnabled = true;
	scaledCtx.imageSmoothingQuality = 'high';
	scaledCtx.drawImage(native, 0, 0, width, height);
	return scaled;
};
