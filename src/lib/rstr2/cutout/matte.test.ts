import { describe, expect, it } from 'vitest';
import {
	invertMatte,
	isBrokenOutput,
	matteStats,
	modelOutputToMatte,
	rgbaToModelInput,
	sigmoid
} from './matte';

describe('rgbaToModelInput', () => {
	it('lays the pixels out as planes of red, green and blue, centered on zero', () => {
		// 2×2: red, green, blue, white. Alpha is ignored.
		const rgba = new Uint8ClampedArray([
			255, 0, 0, 255, 0, 255, 0, 10, 0, 0, 255, 255, 255, 255, 255, 0
		]);
		const input = rgbaToModelInput(rgba, 2);
		expect(Array.from(input)).toEqual([
			0.5, -0.5, -0.5, 0.5, -0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5
		]);
	});

	it('maps mid grey to about zero', () => {
		const input = rgbaToModelInput(new Uint8ClampedArray([128, 128, 128, 255]), 1);
		for (const value of input) expect(value).toBeCloseTo(0.002, 3);
	});

	it('refuses a buffer that is too short', () => {
		expect(() => rgbaToModelInput(new Uint8ClampedArray(8), 2)).toThrow(/16 bytes/);
	});
});

describe('modelOutputToMatte', () => {
	it('stretches the output to the full range, like the reference does', () => {
		const { alpha, peak } = modelOutputToMatte(new Float32Array([0.1, 0.5, 0.9]));
		expect(Array.from(alpha)).toEqual([0, 128, 255]);
		expect(peak).toBeCloseTo(0.9);
	});

	it('leaves a confident output as it is', () => {
		const { alpha } = modelOutputToMatte(new Float32Array([0, 0.25, 1]));
		expect(Array.from(alpha)).toEqual([0, 64, 255]);
	});

	it('reports a low peak when the model found no subject', () => {
		const { alpha, peak } = modelOutputToMatte(new Float32Array([0.02, 0.1, 0.2]));
		expect(peak).toBeCloseTo(0.2);
		// still stretched: the caller decides what a low peak means
		expect(alpha[2]).toBe(255);
	});

	it('does not blow a flat output up into noise', () => {
		expect(Array.from(modelOutputToMatte(new Float32Array([0.5, 0.5002, 0.5001])).alpha)).toEqual([
			128, 128, 128
		]);
		expect(Array.from(modelOutputToMatte(new Float32Array([0, 0, 0])).alpha)).toEqual([0, 0, 0]);
		expect(Array.from(modelOutputToMatte(new Float32Array([1, 1])).alpha)).toEqual([255, 255]);
	});

	it('counts values that are not numbers as background', () => {
		const { alpha, peak } = modelOutputToMatte(new Float32Array([NaN, 0, 1, NaN]));
		expect(Array.from(alpha)).toEqual([0, 0, 255, 0]);
		expect(peak).toBe(1);
		expect(modelOutputToMatte(new Float32Array([NaN, NaN]))).toEqual({
			alpha: new Uint8ClampedArray(2),
			peak: 0
		});
	});
});

describe('isBrokenOutput', () => {
	it('is true only when no value is usable', () => {
		expect(isBrokenOutput(new Float32Array([NaN, Infinity, -Infinity]))).toBe(true);
		expect(isBrokenOutput(new Float32Array([NaN, 0]))).toBe(false);
		expect(isBrokenOutput(new Float32Array([0, 0, 0]))).toBe(false);
	});
});

describe('sigmoid', () => {
	it('maps the real line onto 0..1 around a half', () => {
		expect(sigmoid(0)).toBe(0.5);
		expect(sigmoid(20)).toBeCloseTo(1);
		expect(sigmoid(-20)).toBeCloseTo(0);
		expect(sigmoid(1) + sigmoid(-1)).toBeCloseTo(1);
	});
});

describe('invertMatte', () => {
	it('swaps subject and background and leaves the input alone', () => {
		const alpha = new Uint8ClampedArray([0, 64, 255]);
		expect(Array.from(invertMatte(alpha))).toEqual([255, 191, 0]);
		expect(Array.from(alpha)).toEqual([0, 64, 255]);
		expect(Array.from(invertMatte(invertMatte(alpha)))).toEqual(Array.from(alpha));
	});
});

describe('matteStats', () => {
	const alpha = new Uint8ClampedArray([0, 0, 100, 128, 255, 255, 255, 255]);

	it('counts the share a threshold keeps', () => {
		expect(matteStats(alpha, 0.5).kept).toBe(5 / 8);
		expect(matteStats(alpha, 0.3).kept).toBe(6 / 8);
		expect(matteStats(alpha, 1).kept).toBe(4 / 8);
		expect(matteStats(alpha, 0).kept).toBe(1);
	});

	it('counts the soft band whatever the threshold', () => {
		expect(matteStats(alpha, 0.5).soft).toBe(2 / 8);
		expect(matteStats(alpha, 0.9).soft).toBe(2 / 8);
	});

	it('clamps the threshold and survives an empty matte', () => {
		expect(matteStats(alpha, 7).kept).toBe(4 / 8);
		expect(matteStats(alpha, -1).kept).toBe(1);
		expect(matteStats(new Uint8ClampedArray(0), 0.5)).toEqual({ kept: 0, soft: 0 });
	});
});
