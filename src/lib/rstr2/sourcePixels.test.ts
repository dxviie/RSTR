import { describe, expect, it } from 'vitest';
import { cutPixels, matteThreshold } from './sourcePixels';

describe('cutPixels', () => {
	const pixels = new Uint8ClampedArray([
		10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 128, 100, 110, 120, 255
	]);
	const matte = new Uint8ClampedArray([255, 127, 200, 0]);

	it('turns pixels under the threshold transparent and keeps the rest as they are', () => {
		const cut = cutPixels(pixels, matte, 128);
		expect([...cut]).toEqual([10, 20, 30, 255, 40, 50, 60, 0, 70, 80, 90, 128, 100, 110, 120, 0]);
	});

	it('leaves the frame it was given alone', () => {
		cutPixels(pixels, matte, 255);
		expect(pixels[7]).toBe(255);
	});

	it('moves the cut with the threshold', () => {
		expect(cutPixels(pixels, matte, 100)[7]).toBe(255);
		expect(cutPixels(pixels, matte, 201)[11]).toBe(0);
	});
});

describe('matteThreshold', () => {
	it('maps the edge control onto 1..255', () => {
		expect(matteThreshold(0.5)).toBe(128);
		expect(matteThreshold(0)).toBe(1);
		expect(matteThreshold(1)).toBe(255);
	});
});
