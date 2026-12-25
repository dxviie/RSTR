// Pure math around the model: what goes in, what comes out, and small
// helpers for the matte the app keeps per picture. No DOM, no runtime.
//
// A matte is one byte per pixel, 0 = background, 255 = subject, at the
// model's own resolution (MODEL_INPUT squared). The app scales it over the
// source picture and applies its own threshold.

/**
 * RGBA bytes of a size×size picture to the model's input: planar RGB
 * (all reds, then all greens, then all blues), each value v/255 − 0.5.
 * That is the ISNet reference normalisation: mean 0.5, deviation 1.
 * Alpha is ignored, so flatten transparent pictures before calling.
 */
export const rgbaToModelInput = (
	rgba: Uint8ClampedArray | Uint8Array,
	size: number
): Float32Array => {
	const n = size * size;
	if (rgba.length < n * 4) throw new Error(`expected ${n * 4} bytes of RGBA, got ${rgba.length}`);
	const input = new Float32Array(n * 3);
	for (let i = 0, p = 0; i < n; i++, p += 4) {
		input[i] = rgba[p] / 255 - 0.5;
		input[n + i] = rgba[p + 1] / 255 - 0.5;
		input[2 * n + i] = rgba[p + 2] / 255 - 0.5;
	}
	return input;
};

export interface ModelMatte {
	alpha: Uint8ClampedArray;
	/** highest value the model gave before stretching, 0..1: low means it found no clear subject */
	peak: number;
}

/** below this spread the output is flat and stretching it would only amplify noise */
const MIN_SPREAD = 1e-3;

/**
 * The model's output (already 0..1, the shipped export ends in a sigmoid) to
 * a matte. Like the ISNet reference and rembg, the values are stretched so
 * the lowest becomes 0 and the highest 255. A flat output is passed through
 * unstretched, and anything that is not a number counts as background.
 */
export const modelOutputToMatte = (output: ArrayLike<number>): ModelMatte => {
	const n = output.length;
	let min = Infinity;
	let max = -Infinity;
	for (let i = 0; i < n; i++) {
		const v = output[i];
		if (!(v === v)) continue; // NaN
		if (v < min) min = v;
		if (v > max) max = v;
	}
	const alpha = new Uint8ClampedArray(n);
	if (min === Infinity) return { alpha, peak: 0 };
	const spread = max - min;
	const stretch = spread > MIN_SPREAD;
	for (let i = 0; i < n; i++) {
		const v = output[i];
		if (!(v === v)) continue;
		alpha[i] = Math.round((stretch ? (v - min) / spread : v) * 255);
	}
	return { alpha, peak: Math.min(Math.max(max, 0), 1) };
};

/** true when an output holds no usable number at all: a broken run, worth a retry on the CPU */
export const isBrokenOutput = (output: ArrayLike<number>): boolean => {
	for (let i = 0; i < output.length; i++) {
		const v = output[i];
		if (v === v && v !== Infinity && v !== -Infinity) return false;
	}
	return true;
};

/** logistic function, for model exports that stop before it */
export const sigmoid = (x: number): number => 1 / (1 + Math.exp(-x));

/** the matte of everything the model called background */
export const invertMatte = (alpha: Uint8ClampedArray | Uint8Array): Uint8ClampedArray => {
	const inverted = new Uint8ClampedArray(alpha.length);
	for (let i = 0; i < alpha.length; i++) inverted[i] = 255 - alpha[i];
	return inverted;
};

export interface MatteStats {
	/** share of pixels kept at this threshold, 0..1 */
	kept: number;
	/** share of pixels that are neither clearly in nor clearly out: a wide band means a soft edge */
	soft: number;
}

/**
 * How much of the picture a threshold keeps. `threshold` is 0..1: a pixel is
 * kept when its matte value reaches threshold × 255.
 */
export const matteStats = (
	alpha: Uint8ClampedArray | Uint8Array,
	threshold: number
): MatteStats => {
	const n = alpha.length;
	if (n === 0) return { kept: 0, soft: 0 };
	const cut = Math.min(Math.max(threshold, 0), 1) * 255;
	let kept = 0;
	let soft = 0;
	for (let i = 0; i < n; i++) {
		const v = alpha[i];
		if (v >= cut) kept++;
		if (v > 25 && v < 230) soft++;
	}
	return { kept: kept / n, soft: soft / n };
};
