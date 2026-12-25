import { describe, it, expect } from 'vitest';
import {
	ALL_LAYER_PARTS,
	defaultRngProfile,
	LAYER_OVERRIDE_KEYS,
	LINES_DICE_ROWS,
	randomizeSettings,
	rollLayers,
	rollLines,
	rollSegmentation,
	SEGMENTATION_DICE_ROWS,
	type LayerRollOptions,
	type Rng
} from './randomize';
import { builtinRngProfiles } from './rngBuiltinProfiles';
import { mulberry32 } from './rngSources';
import { defaultParams, type Rstr2Params } from './params';
import { builtinPresets, type Rstr2Settings } from './presets';
import { defaultCmyLayers, sanitizeLayers, type LayerConfig } from './layers';

const currentSettings = (): Rstr2Settings => ({
	params: defaultParams(),
	layers: defaultCmyLayers()
});

const stripIds = (layers: LayerConfig[]) => layers.map((layer) => ({ ...layer, id: '' }));

/** an rng that counts its draws */
const counted = (seed: number): { rng: Rng; draws: () => number } => {
	const source = mulberry32(seed);
	let draws = 0;
	return {
		rng: () => {
			draws++;
			return source();
		},
		draws: () => draws
	};
};

/** a profile whose layer rolls always override every line setting */
const overridingProfile = () => {
	const profile = defaultRngProfile();
	for (const key of LAYER_OVERRIDE_KEYS) profile.layerOverrideChances[key] = 1;
	return profile;
};

const SEGMENTATION_KEYS: (keyof Rstr2Params)[] = [...SEGMENTATION_DICE_ROWS];
const LINES_KEYS: (keyof Rstr2Params)[] = [
	'penWidthMm',
	'spacingMinMm',
	'spacingMaxMm',
	'hatchThresholdLow',
	'hatchThresholdHigh',
	'hatchGamma',
	'inkBoost'
];

const changedKeys = (before: Rstr2Params, after: Rstr2Params) =>
	(Object.keys(before) as (keyof Rstr2Params)[]).filter((key) => before[key] !== after[key]);

describe('the whole-look roll', () => {
	it('is the three section rolls in a row, on one run of draws', () => {
		for (const profile of [defaultRngProfile(), ...builtinRngProfiles()]) {
			for (let seed = 0; seed < 40; seed++) {
				const whole = counted(seed);
				const parts = counted(seed);
				const look = randomizeSettings(currentSettings(), false, whole.rng, profile);

				const current = currentSettings();
				const params = rollLines(
					rollSegmentation(current.params, parts.rng, profile),
					parts.rng,
					profile
				);
				const layers = rollLayers({ params, layers: [] }, parts.rng, profile);

				expect(look.params).toEqual(params);
				expect(stripIds(look.layers)).toEqual(stripIds(layers));
				expect(whole.draws()).toBe(parts.draws());
			}
		}
	});
});

describe('rollSegmentation', () => {
	it('changes segmentation settings only', () => {
		for (let seed = 0; seed < 30; seed++) {
			const before = defaultParams();
			const after = rollSegmentation(before, mulberry32(seed));
			for (const key of changedKeys(before, after)) expect(SEGMENTATION_KEYS).toContain(key);
		}
	});

	it('does not touch the object it is given', () => {
		const before = defaultParams();
		const copy = { ...before };
		rollSegmentation(before, mulberry32(3));
		expect(before).toEqual(copy);
	});

	it('leaves a locked row alone and rolls the others as if nothing were locked', () => {
		for (const row of SEGMENTATION_DICE_ROWS) {
			for (let seed = 0; seed < 20; seed++) {
				const before = defaultParams();
				const free = counted(seed);
				const held = counted(seed);
				const unlocked = rollSegmentation(before, free.rng);
				const locked = rollSegmentation(before, held.rng, defaultRngProfile(), new Set([row]));
				expect(locked[row]).toBe(before[row]);
				for (const other of SEGMENTATION_DICE_ROWS) {
					if (other !== row) expect(locked[other]).toBe(unlocked[other]);
				}
				// the lock costs no draws, so a seeded run stays in step
				expect(held.draws()).toBe(free.draws());
			}
		}
	});

	it('changes nothing with every row locked', () => {
		const before = defaultParams();
		const after = rollSegmentation(
			before,
			mulberry32(9),
			defaultRngProfile(),
			new Set(SEGMENTATION_DICE_ROWS)
		);
		expect(after).toEqual(before);
	});
});

describe('rollLines', () => {
	it('changes line settings only, with both ranges in order', () => {
		for (let seed = 0; seed < 50; seed++) {
			const before = defaultParams();
			const after = rollLines(before, mulberry32(seed));
			for (const key of changedKeys(before, after)) expect(LINES_KEYS).toContain(key);
			expect(after.spacingMinMm).toBeLessThanOrEqual(after.spacingMaxMm);
			expect(after.hatchThresholdLow).toBeLessThanOrEqual(after.hatchThresholdHigh);
		}
	});

	it('leaves the hand-drawn settings alone', () => {
		const before = { ...defaultParams(), handDrawn: true, wobbleSeed: 42, wobbleAmplitudeMm: 1.2 };
		const after = rollLines(before, mulberry32(4));
		expect(after.handDrawn).toBe(true);
		expect(after.wobbleSeed).toBe(42);
		expect(after.wobbleAmplitudeMm).toBe(1.2);
	});

	it('keeps both ends of a locked range', () => {
		const before = {
			...defaultParams(),
			spacingMinMm: 0.33,
			spacingMaxMm: 7.7,
			hatchThresholdLow: 0.12,
			hatchThresholdHigh: 0.88
		};
		for (let seed = 0; seed < 20; seed++) {
			const after = rollLines(
				before,
				mulberry32(seed),
				defaultRngProfile(),
				new Set(['spacing', 'threshold'])
			);
			expect(after.spacingMinMm).toBe(0.33);
			expect(after.spacingMaxMm).toBe(7.7);
			expect(after.hatchThresholdLow).toBe(0.12);
			expect(after.hatchThresholdHigh).toBe(0.88);
		}
	});

	it('leaves a locked row alone and rolls the others as if nothing were locked', () => {
		const ROW_KEYS: Record<(typeof LINES_DICE_ROWS)[number], (keyof Rstr2Params)[]> = {
			penWidthMm: ['penWidthMm'],
			spacing: ['spacingMinMm', 'spacingMaxMm'],
			threshold: ['hatchThresholdLow', 'hatchThresholdHigh'],
			hatchGamma: ['hatchGamma'],
			inkBoost: ['inkBoost']
		};
		// values no curve step lands on, so "kept" cannot pass by accident
		const before: Rstr2Params = {
			...defaultParams(),
			penWidthMm: 0.4321,
			spacingMinMm: 0.1234,
			spacingMaxMm: 6.5432,
			hatchThresholdLow: 0.0123,
			hatchThresholdHigh: 0.9876,
			hatchGamma: 1.2345,
			inkBoost: 1.0123
		};
		for (const row of LINES_DICE_ROWS) {
			for (let seed = 0; seed < 20; seed++) {
				const free = counted(seed);
				const held = counted(seed);
				const unlocked = rollLines(before, free.rng);
				const locked = rollLines(before, held.rng, defaultRngProfile(), new Set([row]));
				for (const key of LINES_KEYS) {
					const source = ROW_KEYS[row].includes(key) ? before : unlocked;
					expect(locked[key]).toBe(source[key]);
					expect(unlocked[key]).not.toBe(before[key]);
				}
				expect(held.draws()).toBe(free.draws());
			}
		}
	});
});

describe('rollLayers', () => {
	const roll = (
		current: Rstr2Settings,
		seed: number,
		options: Partial<LayerRollOptions>,
		profile = defaultRngProfile()
	) => rollLayers(current, mulberry32(seed), profile, { ...ALL_LAYER_PARTS, ...options });

	it('with every part on, rolls a whole valid stack', () => {
		for (let seed = 0; seed < 30; seed++) {
			const layers = roll(currentSettings(), seed, {});
			expect(sanitizeLayers(JSON.parse(JSON.stringify(layers)))).not.toBeNull();
			const channels = layers.map((layer) => layer.channel);
			expect(new Set(channels).size).toBe(channels.length);
		}
	});

	it('keeps the id and the enabled flag of a layer that stays', () => {
		const current = currentSettings();
		current.layers[1].enabled = false;
		for (let seed = 0; seed < 20; seed++) {
			const layers = roll(current, seed, {});
			layers.slice(0, current.layers.length).forEach((layer, i) => {
				expect(layer.id).toBe(current.layers[i].id);
				expect(layer.enabled).toBe(current.layers[i].enabled);
			});
		}
	});

	it('leaves the pens alone when inks are off', () => {
		const current = currentSettings();
		for (let seed = 0; seed < 20; seed++) {
			const layers = roll(current, seed, { inks: false, count: false });
			expect(layers.map((layer) => layer.color)).toEqual(current.layers.map((l) => l.color));
			expect(layers.map((layer) => layer.name)).toEqual(current.layers.map((l) => l.name));
		}
	});

	it('leaves the channels alone when channels are off', () => {
		const current = currentSettings();
		for (let seed = 0; seed < 20; seed++) {
			const layers = roll(current, seed, { channels: false, count: false });
			expect(layers.map((layer) => layer.channel)).toEqual(current.layers.map((l) => l.channel));
		}
	});

	it('leaves the angles alone when angles are off', () => {
		const current = currentSettings();
		for (let seed = 0; seed < 20; seed++) {
			const layers = roll(current, seed, { angles: false, count: false });
			layers.forEach((layer, i) => {
				expect(layer.angleMin).toBe(current.layers[i].angleMin);
				expect(layer.angleMax).toBe(current.layers[i].angleMax);
			});
		}
	});

	it('leaves the line overrides alone when overrides are off', () => {
		const current = currentSettings();
		current.layers[0].penWidthMm = 0.8;
		current.layers[2].inkBoost = 2;
		for (let seed = 0; seed < 20; seed++) {
			const layers = roll(current, seed, { overrides: false, count: false }, overridingProfile());
			layers.forEach((layer, i) => {
				for (const key of LAYER_OVERRIDE_KEYS) expect(layer[key]).toBe(current.layers[i][key]);
			});
		}
	});

	it('keeps the layer count when count is off', () => {
		for (const stack of [defaultCmyLayers().slice(0, 1), defaultCmyLayers()]) {
			for (let seed = 0; seed < 20; seed++) {
				const layers = roll({ params: defaultParams(), layers: stack }, seed, { count: false });
				expect(layers).toHaveLength(stack.length);
			}
		}
	});

	it('changes nothing, and draws nothing, with every part off', () => {
		const current = currentSettings();
		const { rng, draws } = counted(1);
		const layers = rollLayers(current, rng, overridingProfile(), {
			inks: false,
			channels: false,
			angles: false,
			overrides: false,
			count: false,
			penSets: false
		});
		expect(layers).toEqual(current.layers);
		expect(draws()).toBe(0);
	});

	it('gives an added layer a pen and a channel no kept layer has', () => {
		const one = defaultCmyLayers().slice(0, 1);
		let grew = 0;
		for (let seed = 0; seed < 60; seed++) {
			const layers = roll({ params: defaultParams(), layers: one }, seed, {
				inks: false,
				channels: false,
				angles: false,
				overrides: false
			});
			// the layer that was there is untouched
			expect(layers[0]).toEqual(one[0]);
			if (layers.length === 1) continue;
			grew++;
			expect(sanitizeLayers(JSON.parse(JSON.stringify(layers)))).not.toBeNull();
			const colors = layers.map((layer) => layer.color.toUpperCase());
			expect(new Set(colors).size).toBe(colors.length);
			const channels = layers.map((layer) => layer.channel);
			expect(new Set(channels).size).toBe(channels.length);
			for (const layer of layers.slice(1)) {
				expect(layer.enabled).toBe(true);
				for (const key of LAYER_OVERRIDE_KEYS) expect(layer[key]).toBeNull();
			}
		}
		expect(grew).toBeGreaterThan(10);
	});

	it('drops layers from the end when the count rolls lower', () => {
		const current = currentSettings();
		let shrank = 0;
		for (let seed = 0; seed < 60; seed++) {
			const layers = roll(current, seed, {
				inks: false,
				channels: false,
				angles: false,
				overrides: false
			});
			if (layers.length >= current.layers.length) continue;
			shrank++;
			expect(layers).toEqual(current.layers.slice(0, layers.length));
		}
		expect(shrank).toBeGreaterThan(5);
	});

	it('leaves the overrides of a locked lines row alone', () => {
		const current = currentSettings();
		current.layers[0].penWidthMm = 0.8;
		current.layers[1].spacingMinMm = 0.2;
		current.layers[1].spacingMaxMm = 0.1; // even a crossed pair is not "fixed"
		const lockedRows = new Set(['penWidthMm', 'spacing']);
		for (let seed = 0; seed < 30; seed++) {
			const layers = roll(current, seed, { lockedRows }, overridingProfile());
			layers.forEach((layer, i) => {
				const old = current.layers[i];
				// kept on a layer that stays, inherited on a new one
				expect(layer.penWidthMm).toBe(old ? old.penWidthMm : null);
				expect(layer.spacingMinMm).toBe(old ? old.spacingMinMm : null);
				expect(layer.spacingMaxMm).toBe(old ? old.spacingMaxMm : null);
				// the rows that are not locked still roll
				expect(layer.inkBoost).not.toBeNull();
				expect(layer.inkGamma).not.toBeNull();
			});
		}
	});

	describe('pen sets', () => {
		const presets = builtinPresets();
		const matchingPreset = (layers: LayerConfig[]) =>
			presets.find(
				(preset) =>
					preset.settings.layers.length === layers.length &&
					preset.settings.layers.every(
						(layer, i) => layer.color === layers[i].color && layer.channel === layers[i].channel
					)
			);

		it('takes inks and channels from a built-in preset, its pen width on the layers', () => {
			for (let seed = 0; seed < 30; seed++) {
				const layers = roll(currentSettings(), seed, { penSets: true }, overridingProfile());
				expect(matchingPreset(layers)).toBeDefined();
				expect(sanitizeLayers(JSON.parse(JSON.stringify(layers)))).not.toBeNull();
				// one pen width for the whole set, and it is a real preset's
				const widths = new Set(layers.map((layer) => layer.penWidthMm));
				expect(widths.size).toBe(1);
				expect(presets.map((preset) => preset.settings.params.penWidthMm)).toContain(
					layers[0].penWidthMm
				);
				// nothing else is overridden, whatever the profile's chances
				for (const layer of layers) {
					for (const key of LAYER_OVERRIDE_KEYS) {
						if (key !== 'penWidthMm') expect(layer[key]).toBeNull();
					}
				}
			}
		});

		it('reaches every built-in pen width', () => {
			const seen = new Set<number | null>();
			for (let seed = 0; seed < 80; seed++) {
				seen.add(roll(currentSettings(), seed, { penSets: true })[0].penWidthMm);
			}
			for (const preset of presets) expect(seen).toContain(preset.settings.params.penWidthMm);
		});

		it('stays off every pen width while pen width is locked', () => {
			const current = currentSettings();
			current.layers[0].penWidthMm = 0.8;
			for (let seed = 0; seed < 30; seed++) {
				const layers = roll(current, seed, {
					penSets: true,
					lockedRows: new Set(['penWidthMm'])
				});
				layers.forEach((layer, i) =>
					expect(layer.penWidthMm).toBe(current.layers[i]?.penWidthMm ?? null)
				);
			}
		});

		it('keeps the angles in place when angles are off', () => {
			const current = currentSettings();
			for (let seed = 0; seed < 30; seed++) {
				const layers = roll(current, seed, { penSets: true, angles: false });
				layers.forEach((layer, i) => {
					expect(layer.angleMin).toBe(current.layers[i].angleMin);
					expect(layer.angleMax).toBe(current.layers[i].angleMax);
				});
			}
		});
	});
});
