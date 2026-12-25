// The dice: randomized settings for the v2 pipeline.
//
// The studio rolls one section at a time — rollSegmentation, rollLines and
// rollLayers below, each behind its own dice in the panel. randomizeSettings
// is the three in a row: the whole-look roll the rng debug panel keeps for
// tuning profiles.
//
// Randomness is gaussian by default, not uniform — every parameter gets its
// own curve so the rolls cluster around values that tend to produce good
// plots while still reaching into the weird ends of each range now and then.
// ALL the numeric tuning lives in the curve tables below (RANDOM_CURVES,
// ALGORITHM_WEIGHTS, CHANNEL_WEIGHTS): tweak mean/stdDev/min/max per
// parameter by hand here and the UI picks it up. Layer colours are not rolled
// numerically — they come from a curated real-ink palette and its colour
// harmonies (see inkColors.ts), so a multi-pen stack lands on a deliberate
// scheme instead of random hues, and 75% of rolls reserve one layer for a
// vibrant Diamine Forever accent ink. The adjust (image) and export settings
// are deliberately left alone — those belong to the source image, not to the
// look.
//
// The tables can also be overridden at roll time with an RngProfile: the same
// parameters, but each curve free to use any Distribution shape (uniform,
// bimodal, power bias, … — see distributions.ts) and the weights editable.
// Profiles are authored in the studio's rng debug panel (a dev tool); the
// shipped tables double as the built-in profile via defaultRngProfile().
//
// With "stick to built-in presets" enabled the layer stack (ink colors,
// channels, pen widths) is taken verbatim from a random built-in preset —
// those are the physical ink + pen combinations that actually exist — and
// only the plot-safe parameters (segmentation, spacings, angles, ink
// mapping) are rolled.

import type { Rstr2Params, SegmentationAlgorithm } from './params';
import {
	CHANNEL_AXES,
	CHANNEL_INVERSES,
	nextLayerId,
	type LayerChannel,
	type LayerConfig
} from './layers';
import { builtinPresets, type Rstr2Settings } from './presets';
import {
	defaultColorOptions,
	pickInkScheme,
	type ColorRollOptions,
	type InkColor
} from './inkColors';
import { sampleDistribution, type Distribution } from './distributions';
import type { Rng } from './rngSources';

export interface GaussianCurve {
	/** center of the bell */
	mean: number;
	/** width of the bell — ~68% of rolls land within one stdDev of the mean */
	stdDev: number;
	/** hard clamp, applied after sampling */
	min: number;
	max: number;
	/** rounding grid of the result (1 = integers) */
	step: number;
}

export interface WeightedOption<T> {
	value: T;
	weight: number;
}

// ─── the central tuning table ────────────────────────────────────────────────

export const RANDOM_CURVES = {
	// Segmentation. The "unrecognizable" rolls come from the coarse end of
	// these — too few, too-merged, or over-smoothed regions lose the subject.
	// Detail (the high end) is safe, so only the coarse bound is pulled in and
	// the bells are tightened around the known-good defaults in params.ts.
	resolution: { mean: 256, stdDev: 128, min: 32, max: 512, step: 1 },
	smoothing: { mean: 1, stdDev: 0.9, min: 0, max: 3, step: 1 },
	tolerance: { mean: 0.07, stdDev: 0.04, min: 0.01, max: 0.3, step: 0.01 },
	minRegionSize: { mean: 4, stdDev: 5, min: 1, max: 28, step: 1 },
	slicCellSize: { mean: 8, stdDev: 4, min: 2, max: 24, step: 1 },
	slicCompactness: { mean: 0.5, stdDev: 0.25, min: 0, max: 1, step: 0.02 },
	// Lines. Faint, washed-out rolls come from sparse spacing + starved ink;
	// the sparse/low ends are pulled in so every layer keeps enough ink to read.
	penWidthMm: { mean: 0.5, stdDev: 0.2, min: 0.2, max: 1.5, step: 0.05 },
	spacingMinMm: { mean: 0.55, stdDev: 0.3, min: 0.2, max: 1.5, step: 0.05 },
	spacingMaxMm: { mean: 3.5, stdDev: 1.4, min: 1.5, max: 6.5, step: 0.05 },
	hatchThresholdLow: { mean: 0.08, stdDev: 0.05, min: 0, max: 0.25, step: 0.01 },
	// the high (low-pass) cut sits on 1 most of the time — the mean rides the
	// clamp, so roughly half the rolls cut nothing and the rest only shave the
	// densest regions; cutting darks removes the strongest signal, keep it rare
	hatchThresholdHigh: { mean: 1, stdDev: 0.15, min: 0.5, max: 1, step: 0.01 },
	hatchGamma: { mean: 1.7, stdDev: 0.45, min: 0.8, max: 2.8, step: 0.05 },
	inkBoost: { mean: 1.15, stdDev: 0.35, min: 0.7, max: 2.2, step: 0.05 },
	// layers
	layerCount: { mean: 3, stdDev: 1, min: 1, max: 5, step: 1 },
	/** first hatch direction of a layer */
	angleStart: { mean: 45, stdDev: 70, min: -90, max: 225, step: 5 },
	/** angleMax = angleStart + spread — 0 keeps a single direction */
	angleSpread: { mean: 70, stdDev: 55, min: 0, max: 180, step: 5 }
	// (layer colours are picked from the ink palette in inkColors.ts, not a curve)
} as const satisfies Record<string, GaussianCurve>;

export const ALGORITHM_WEIGHTS: WeightedOption<SegmentationAlgorithm>[] = [
	{ value: 'watershed', weight: 4 },
	{ value: 'slic', weight: 3 },
	{ value: 'kmeans', weight: 2 },
	{ value: 'posterize', weight: 2 }
];

export const CHANNEL_WEIGHTS: WeightedOption<LayerChannel>[] = [
	{ value: 'c', weight: 3 },
	{ value: 'm', weight: 3 },
	{ value: 'y', weight: 3 },
	{ value: 'k', weight: 2 },
	{ value: 'luma-inv', weight: 2 },
	{ value: 'r', weight: 1 },
	{ value: 'g', weight: 1 },
	{ value: 'b', weight: 1 },
	{ value: 'luma', weight: 1 },
	// pen-matched separation — the channel follows the rolled ink color.
	// Shipped at 0 (and listed last) so default rolls stay bit-identical;
	// raise it in a custom rng profile to let the dice roll pen-matched layers.
	{ value: 'ink', weight: 0 }
];

// ─── sampling primitives ─────────────────────────────────────────────────────

export type { Rng } from './rngSources';

/** one clamped, step-rounded sample from a gaussian curve */
export const sampleCurve = (curve: GaussianCurve, rng: Rng): number =>
	sampleDistribution({ kind: 'gaussian', ...curve }, rng);

export const weightedPick = <T>(options: WeightedOption<T>[], rng: Rng): T => {
	const total = options.reduce((sum, option) => sum + option.weight, 0);
	let roll = rng() * total;
	for (const option of options) {
		roll -= option.weight;
		if (roll <= 0) return option.value;
	}
	return options[options.length - 1].value;
};

// ─── rng profiles ────────────────────────────────────────────────────────────

export type RandomCurveKey = keyof typeof RANDOM_CURVES;

/** the per-layer override fields the dice can roll (null = inherit global) */
export const LAYER_OVERRIDE_KEYS = [
	'penWidthMm',
	'spacingMinMm',
	'spacingMaxMm',
	'thresholdLow',
	'thresholdHigh',
	'inkGamma',
	'inkBoost'
] as const;

export type LayerOverrideKey = (typeof LAYER_OVERRIDE_KEYS)[number];

// the profile curve an override samples when it rolls — the same physical
// quantity as its global, so the same curve applies
const OVERRIDE_VALUE_CURVES: Record<LayerOverrideKey, RandomCurveKey> = {
	penWidthMm: 'penWidthMm',
	spacingMinMm: 'spacingMinMm',
	spacingMaxMm: 'spacingMaxMm',
	thresholdLow: 'hatchThresholdLow',
	thresholdHigh: 'hatchThresholdHigh',
	inkGamma: 'hatchGamma',
	inkBoost: 'inkBoost'
};

/**
 * A named, editable version of the dice: one distribution per rolled
 * parameter, the algorithm/channel weights, the colour-scheme knobs
 * (accent rate + harmony weights, see inkColors.ts) and the per-layer
 * override chances. The shipped tables are the built-in profile; extra
 * profiles are authored in the studio's rng debug panel and graduate into
 * rngBuiltinProfiles.ts once they earn it — docs/rng-profiles.md walks
 * through the whole workflow.
 */
export interface RngProfile {
	id: string;
	name: string;
	curves: Record<RandomCurveKey, Distribution>;
	algorithmWeights: WeightedOption<SegmentationAlgorithm>[];
	channelWeights: WeightedOption<LayerChannel>[];
	colors: ColorRollOptions;
	/**
	 * chance (0..1) per field that a rolled layer gets its own value instead
	 * of inheriting the global — values sample the field's curve above.
	 * All zeros (the shipped default) rolls no overrides and consumes no
	 * extra randomness.
	 */
	layerOverrideChances: Record<LayerOverrideKey, number>;
}

export const DEFAULT_RNG_PROFILE_ID = 'built-in';

/** the shipped dice, wrapped as a profile — fresh objects on every call */
export const defaultRngProfile = (): RngProfile => ({
	id: DEFAULT_RNG_PROFILE_ID,
	name: 'built-in',
	curves: Object.fromEntries(
		Object.entries(RANDOM_CURVES).map(([key, curve]) => [key, { kind: 'gaussian', ...curve }])
	) as Record<RandomCurveKey, Distribution>,
	algorithmWeights: ALGORITHM_WEIGHTS.map((option) => ({ ...option })),
	channelWeights: CHANNEL_WEIGHTS.map((option) => ({ ...option })),
	colors: defaultColorOptions(),
	layerOverrideChances: Object.fromEntries(LAYER_OVERRIDE_KEYS.map((key) => [key, 0])) as Record<
		LayerOverrideKey,
		number
	>
});

// ─── the roll itself ─────────────────────────────────────────────────────────

const randomAngles = (
	rng: Rng,
	curves: RngProfile['curves']
): { angleMin: number; angleMax: number } => {
	const angleMin = sampleDistribution(curves.angleStart, rng);
	const spread = sampleDistribution(curves.angleSpread, rng);
	return { angleMin, angleMax: Math.min(angleMin + spread, 360) };
};

/**
 * Keep an EFFECTIVE low/high pair (override ?? global, the same resolution
 * the hatcher uses) ordered, whichever side rolled: both-rolled pairs are
 * swapped, a lone rolled side is clamped against the global counterpart.
 */
const orderEffectivePair = (
	overrides: Record<LayerOverrideKey, number | null>,
	lowKey: LayerOverrideKey,
	highKey: LayerOverrideKey,
	globalLow: number,
	globalHigh: number
): void => {
	const effectiveLow = overrides[lowKey] ?? globalLow;
	const effectiveHigh = overrides[highKey] ?? globalHigh;
	if (effectiveLow <= effectiveHigh) return;
	if (overrides[lowKey] !== null && overrides[highKey] !== null) {
		[overrides[lowKey], overrides[highKey]] = [overrides[highKey], overrides[lowKey]];
	} else if (overrides[lowKey] !== null) {
		overrides[lowKey] = effectiveHigh;
	} else {
		overrides[highKey] = effectiveLow;
	}
};

/**
 * Per-layer overrides for one rolled layer. Each field rolls its own value
 * (from the same curve as its global) with the profile's chance for that
 * field, and inherits (null) otherwise. A zero chance consumes no
 * randomness, so the shipped all-zeros default stays bit-identical to the
 * pre-override dice and seeded sessions stay comparable.
 */
const rolledOverrides = (
	rng: Rng,
	profile: RngProfile,
	globals: Rstr2Params,
	kept: Partial<Record<LayerOverrideKey, number | null>> = {}
): Record<LayerOverrideKey, number | null> => {
	const overrides = {} as Record<LayerOverrideKey, number | null>;
	for (const key of LAYER_OVERRIDE_KEYS) {
		// a kept field (its row is locked in the panel) is not rolled at all
		if (key in kept) {
			overrides[key] = kept[key] ?? null;
			continue;
		}
		const chance = profile.layerOverrideChances[key];
		overrides[key] =
			chance > 0 && rng() < chance
				? sampleDistribution(profile.curves[OVERRIDE_VALUE_CURVES[key]], rng)
				: null;
	}
	// the rows lock as pairs, so a kept pair is left exactly as it was
	if (!('spacingMinMm' in kept)) {
		orderEffectivePair(
			overrides,
			'spacingMinMm',
			'spacingMaxMm',
			globals.spacingMinMm,
			globals.spacingMaxMm
		);
	}
	if (!('thresholdLow' in kept)) {
		orderEffectivePair(
			overrides,
			'thresholdLow',
			'thresholdHigh',
			globals.hatchThresholdLow,
			globals.hatchThresholdHigh
		);
	}
	return overrides;
};

/** every override field inheriting the global — what a fresh layer starts with */
const inheritedOverrides = (): Record<LayerOverrideKey, null> =>
	Object.fromEntries(LAYER_OVERRIDE_KEYS.map((key) => [key, null])) as Record<
		LayerOverrideKey,
		null
	>;

/**
 * One channel for a layer, added to `taken`. The pick prefers, in order: a
 * whole new information axis (see CHANNEL_AXES — guarantees min(count, 4)
 * distinct axes per stack), then an unused channel that is not the exact
 * negative of a taken one (a c+r style pair inks to a constant between
 * them), then any unused channel — so multi-layer rolls separate the image
 * instead of drawing the same signal, or its negative, twice. Zero-weighted
 * channels stay out of the draw unless literally nothing else is left.
 */
const rollChannel = (rng: Rng, taken: Set<LayerChannel>, profile: RngProfile): LayerChannel => {
	const free = profile.channelWeights.filter((option) => !taken.has(option.value));
	const weighted = free.filter((option) => option.weight > 0);
	const takenAxes = new Set(Array.from(taken, (used) => CHANNEL_AXES[used]));
	const freshAxis = weighted.filter((option) => !takenAxes.has(CHANNEL_AXES[option.value]));
	const nonInverse = weighted.filter((option) => {
		const inverse = CHANNEL_INVERSES[option.value];
		return inverse === undefined || !taken.has(inverse);
	});
	const pool =
		freshAxis.length > 0
			? freshAxis
			: nonInverse.length > 0
				? nonInverse
				: weighted.length > 0
					? weighted
					: free.length > 0
						? free
						: profile.channelWeights;
	const channel = weightedPick(pool, rng);
	taken.add(channel);
	return channel;
};

// ─── the section rolls ───────────────────────────────────────────────────────

/** the rows of the segmentation panel its dice rolls, in draw order */
export const SEGMENTATION_DICE_ROWS = [
	'algorithm',
	'resolution',
	'smoothing',
	'tolerance',
	'minRegionSize',
	'slicCellSize',
	'slicCompactness'
] as const;

/** the rows of the lines panel its dice rolls — the two ranges are one row each */
export const LINES_DICE_ROWS = [
	'penWidthMm',
	'spacing',
	'threshold',
	'hatchGamma',
	'inkBoost'
] as const;

export type SegmentationDiceRow = (typeof SEGMENTATION_DICE_ROWS)[number];
export type LinesDiceRow = (typeof LINES_DICE_ROWS)[number];
/** a panel row a dice rolls: the unit the panel's locks work in */
export type DiceRow = SegmentationDiceRow | LinesDiceRow;

const NO_LOCKS: ReadonlySet<string> = new Set();

/**
 * Roll the segmentation settings. A locked row keeps its value but still
 * takes its draw, so on a seeded source locking one row never changes what
 * the others land on.
 */
export const rollSegmentation = (
	current: Rstr2Params,
	rng: Rng = Math.random,
	profile: RngProfile = defaultRngProfile(),
	locked: ReadonlySet<string> = NO_LOCKS
): Rstr2Params => {
	const curves = profile.curves;
	const rolled = {
		algorithm: weightedPick(profile.algorithmWeights, rng),
		resolution: sampleDistribution(curves.resolution, rng),
		smoothing: sampleDistribution(curves.smoothing, rng),
		tolerance: sampleDistribution(curves.tolerance, rng),
		minRegionSize: sampleDistribution(curves.minRegionSize, rng),
		slicCellSize: sampleDistribution(curves.slicCellSize, rng),
		slicCompactness: sampleDistribution(curves.slicCompactness, rng)
	} satisfies Record<SegmentationDiceRow, unknown>;
	const params: Rstr2Params = { ...current };
	for (const row of SEGMENTATION_DICE_ROWS) {
		if (!locked.has(row)) Object.assign(params, { [row]: rolled[row] });
	}
	return params;
};

/**
 * Roll the line settings: pen width, the spacing and ink-threshold ranges,
 * ink gamma and ink boost. Locks work as in rollSegmentation; a range is
 * one row, so both of its ends stay or roll together.
 */
export const rollLines = (
	current: Rstr2Params,
	rng: Rng = Math.random,
	profile: RngProfile = defaultRngProfile(),
	locked: ReadonlySet<string> = NO_LOCKS
): Rstr2Params => {
	const curves = profile.curves;
	const penWidthMm = sampleDistribution(curves.penWidthMm, rng);
	let spacingMinMm = sampleDistribution(curves.spacingMinMm, rng);
	let spacingMaxMm = sampleDistribution(curves.spacingMaxMm, rng);
	if (spacingMaxMm < spacingMinMm) [spacingMinMm, spacingMaxMm] = [spacingMaxMm, spacingMinMm];
	let hatchThresholdLow = sampleDistribution(curves.hatchThresholdLow, rng);
	let hatchThresholdHigh = sampleDistribution(curves.hatchThresholdHigh, rng);
	// the shipped curves cannot cross, but a custom profile's can
	if (hatchThresholdHigh < hatchThresholdLow) {
		[hatchThresholdLow, hatchThresholdHigh] = [hatchThresholdHigh, hatchThresholdLow];
	}
	const hatchGamma = sampleDistribution(curves.hatchGamma, rng);
	const inkBoost = sampleDistribution(curves.inkBoost, rng);

	const params: Rstr2Params = { ...current };
	if (!locked.has('penWidthMm')) params.penWidthMm = penWidthMm;
	if (!locked.has('spacing')) Object.assign(params, { spacingMinMm, spacingMaxMm });
	if (!locked.has('threshold')) Object.assign(params, { hatchThresholdLow, hatchThresholdHigh });
	if (!locked.has('hatchGamma')) params.hatchGamma = hatchGamma;
	if (!locked.has('inkBoost')) params.inkBoost = inkBoost;
	return params;
};

/** what a roll of the layer stack may change */
export interface LayerRollOptions {
	/** the pens: ink colour and the layer name that follows it */
	inks: boolean;
	/** which image channel each layer reads */
	channels: boolean;
	/** the hatch angle ranges */
	angles: boolean;
	/** the per-layer line overrides (along the profile's chances) */
	overrides: boolean;
	/** how many layers there are — off keeps the current count */
	count: boolean;
	/**
	 * take inks, channels and pen width from a random built-in preset: the
	 * pen sets that physically exist. The stack is then the preset's, so
	 * inks, channels, overrides and count above do not apply; angles does.
	 */
	penSets: boolean;
	/**
	 * rows locked in the lines panel. A locked row's per-layer override is
	 * left alone too: kept on a layer that stays, inherited on a new one.
	 */
	lockedRows?: ReadonlySet<string>;
}

/** everything rolls, nothing is locked — the layer part of the whole-look roll */
export const ALL_LAYER_PARTS: LayerRollOptions = {
	inks: true,
	channels: true,
	angles: true,
	overrides: true,
	count: true,
	penSets: false
};

// the override fields each lines row governs
const ROW_OVERRIDES: Record<LinesDiceRow, LayerOverrideKey[]> = {
	penWidthMm: ['penWidthMm'],
	spacing: ['spacingMinMm', 'spacingMaxMm'],
	threshold: ['thresholdLow', 'thresholdHigh'],
	hatchGamma: ['inkGamma'],
	inkBoost: ['inkBoost']
};

const lockedOverrideKeys = (lockedRows: ReadonlySet<string>): LayerOverrideKey[] =>
	LINES_DICE_ROWS.filter((row) => lockedRows.has(row)).flatMap((row) => ROW_OVERRIDES[row]);

/** a random built-in preset and its layer stack with freshly rolled angles */
const rollPenSet = (rng: Rng, curves: RngProfile['curves']) => {
	const presets = builtinPresets();
	const preset = presets[Math.min(Math.floor(rng() * presets.length), presets.length - 1)];
	const layers = preset.settings.layers.map((layer) => ({
		...layer,
		...randomAngles(rng, curves)
	}));
	return { preset, layers };
};

/**
 * Roll the layer stack. `current.params` are the globals the per-layer
 * overrides resolve against; `current.layers` is the stack being rolled.
 * A layer that stays (same position) keeps its id, its enabled flag and
 * every part the options leave alone; a part that is off draws nothing.
 */
export const rollLayers = (
	current: Rstr2Settings,
	rng: Rng = Math.random,
	profile: RngProfile = defaultRngProfile(),
	options: LayerRollOptions = ALL_LAYER_PARTS
): LayerConfig[] => {
	const lockedRows = options.lockedRows ?? NO_LOCKS;
	const old = current.layers;

	if (options.penSets) {
		const { preset, layers } = rollPenSet(rng, profile.curves);
		return layers.map((layer, i) => ({
			...layer,
			// the angles were drawn either way; off keeps the ones in place
			...(!options.angles && old[i]
				? { angleMin: old[i].angleMin, angleMax: old[i].angleMax }
				: {}),
			// the preset's pen width belongs to the pen set: it rides along on
			// the layer, so the lines panel stays as it is — unless pen width
			// is locked there, which keeps the roll off every pen width
			penWidthMm: lockedRows.has('penWidthMm')
				? (old[i]?.penWidthMm ?? null)
				: (layer.penWidthMm ?? preset.settings.params.penWidthMm)
		}));
	}

	const count = options.count
		? // a profile curve can in principle roll fractions or zero — the stack
			// needs a whole, positive layer count no matter what the curve says
			Math.max(1, Math.round(sampleDistribution(profile.curves.layerCount, rng)))
		: Math.max(1, old.length);
	const kept = old.slice(0, count);

	// pick a whole colour scheme first, then hand one ink to each layer, so
	// the pens land on a deliberate harmony rather than random hues
	const scheme =
		options.inks || count > kept.length ? pickInkScheme(count, rng, profile.colors) : [];
	// when the pens stay, only an added layer takes an ink: lead with the
	// ones no kept layer already draws with
	const inUse = new Set(kept.map((layer) => layer.color.toUpperCase()));
	const spare = [
		...scheme.filter((ink) => !inUse.has(ink.hex)),
		...scheme.filter((ink) => inUse.has(ink.hex))
	];
	const inkFor = (i: number): InkColor => (options.inks ? scheme[i] : spare[i - kept.length]);

	// channels that stay are taken up front, so an added layer never doubles one
	const taken = new Set<LayerChannel>(options.channels ? [] : kept.map((layer) => layer.channel));
	const lockedKeys = lockedOverrideKeys(lockedRows);

	return Array.from({ length: count }, (_, i): LayerConfig => {
		const layer: LayerConfig | undefined = kept[i];
		// the layer is named after the pen that draws it, not the channel it reads
		const pen =
			options.inks || !layer
				? { name: inkFor(i).name, color: inkFor(i).hex }
				: { name: layer.name, color: layer.color };
		const channel = options.channels || !layer ? rollChannel(rng, taken, profile) : layer.channel;
		const angles =
			options.angles || !layer
				? randomAngles(rng, profile.curves)
				: { angleMin: layer.angleMin, angleMax: layer.angleMax };
		let overrides: Record<LayerOverrideKey, number | null>;
		if (options.overrides) {
			// per-layer overrides inherit (null) unless the profile gives a
			// field a roll chance — see rolledOverrides
			const keptFields = Object.fromEntries(
				lockedKeys.map((key) => [key, layer ? layer[key] : null])
			);
			overrides = rolledOverrides(rng, profile, current.params, keptFields);
		} else {
			overrides = layer
				? (Object.fromEntries(LAYER_OVERRIDE_KEYS.map((key) => [key, layer[key]])) as Record<
						LayerOverrideKey,
						number | null
					>)
				: inheritedOverrides();
		}
		return {
			id: layer?.id ?? nextLayerId(),
			...pen,
			channel,
			...angles,
			...overrides,
			enabled: layer?.enabled ?? true
		};
	});
};

// ─── the whole look ──────────────────────────────────────────────────────────

/**
 * Roll a whole look: segmentation, lines and a fresh layer stack in one go,
 * drawing in that order. The studio's dice roll one section at a time; this
 * is what the rng debug panel rolls. Adjust (image) parameters and the
 * output size are kept from `current`.
 *
 * @param stickToPresets keep the ink + pen width combination of a random
 *   built-in preset (the ones that physically exist) and only roll the
 *   plot-safe parameters — segmentation, spacings, angles, ink mapping.
 * @param profile the rng profile to roll along; omit for the built-in dice.
 */
export const randomizeSettings = (
	current: Rstr2Settings,
	stickToPresets: boolean,
	rng: Rng = Math.random,
	profile: RngProfile = defaultRngProfile()
): Rstr2Settings => {
	const params = rollLines(rollSegmentation(current.params, rng, profile), rng, profile);
	if (stickToPresets) {
		const { preset, layers } = rollPenSet(rng, profile.curves);
		// a whole-look roll owns the lines too, so here the preset's pen width
		// goes on the global and the layers stay verbatim
		params.penWidthMm = preset.settings.params.penWidthMm;
		return { params, layers };
	}
	// no layer carries over: the stack is rolled from scratch
	return { params, layers: rollLayers({ params, layers: [] }, rng, profile) };
};
