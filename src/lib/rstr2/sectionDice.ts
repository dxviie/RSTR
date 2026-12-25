// The studio's section controls: every settings section has its own dice,
// reset and undo, and the rows of the segmentation and lines panels can be
// locked. This module is the bookkeeping behind them — which settings a
// section holds, what "differs from where the look started" means, and the
// stored locks and layer-dice options. The rolls themselves live in
// randomize.ts; the studio page owns the live state.
//
// Vocabulary:
//   baseline — the settings the current look started from: the preset or
//              settings file last applied, or what the session opened on.
//              Reset puts a section back to it.
//   lock     — a row the dice and reset leave alone. Presets and imports
//              still replace it, and it can always be edited by hand.

import type { LayerConfig } from './layers';
import type { Rstr2Params } from './params';
import { sanitizeSettings, type Rstr2Settings } from './presets';
import {
	LINES_DICE_ROWS,
	SEGMENTATION_DICE_ROWS,
	type DiceRow,
	type LayerRollOptions
} from './randomize';

/** the sections whose settings are global parameters */
export type ParamSection = 'image' | 'segmentation' | 'lines';
/** every section with controls of its own */
export type DiceSection = ParamSection | 'layers';

export const DICE_SECTIONS: DiceSection[] = ['image', 'segmentation', 'lines', 'layers'];

export interface SectionRow {
	/** the row's id — a lock is stored under it */
	id: string;
	/** the parameters the row edits (a range row holds both of its ends) */
	keys: (keyof Rstr2Params)[];
	/** whether the row can be locked: the rows a dice rolls */
	lockable: boolean;
}

const row = (id: keyof Rstr2Params, lockable: boolean): SectionRow => ({
	id,
	keys: [id],
	lockable
});

/**
 * The rows of each parameter section, in panel order. Output size and the
 * fit margin belong to no section: they are the user's own setup, which
 * presets, dice and resets all leave alone.
 */
export const SECTION_ROWS: Record<ParamSection, SectionRow[]> = {
	image: [
		row('brightness', false),
		row('contrast', false),
		row('imageGamma', false),
		row('saturation', false),
		row('vibrance', false)
	],
	segmentation: [
		row('algorithm', true),
		row('resolution', true),
		row('smoothing', true),
		row('slicCellSize', true),
		row('slicCompactness', true),
		row('tolerance', true),
		row('minRegionSize', true)
	],
	lines: [
		row('penWidthMm', true),
		row('hatchGamma', true),
		row('inkBoost', true),
		{ id: 'threshold', keys: ['hatchThresholdLow', 'hatchThresholdHigh'], lockable: true },
		{ id: 'spacing', keys: ['spacingMinMm', 'spacingMaxMm'], lockable: true },
		// the hand-drawn settings reset with the section; only the variation
		// has a dice (of its own), so none of them lock
		row('handDrawn', false),
		row('wobbleAmplitudeMm', false),
		row('wobbleWavelengthMm', false),
		row('wobbleSeed', false)
	]
};

/** every lockable row id — exactly the rows the segmentation and lines dice roll */
export const LOCKABLE_ROWS: DiceRow[] = [...SEGMENTATION_DICE_ROWS, ...LINES_DICE_ROWS];

type ParamValues = Partial<Rstr2Params>;

const assign = (target: ParamValues, source: Rstr2Params, keys: (keyof Rstr2Params)[]): void => {
	for (const key of keys) Object.assign(target, { [key]: source[key] });
};

/** the section's current values, every row — what an undo step stores */
export const sectionValues = (params: Rstr2Params, section: ParamSection): ParamValues => {
	const values: ParamValues = {};
	for (const entry of SECTION_ROWS[section]) assign(values, params, entry.keys);
	return values;
};

const rowDiffers = (entry: SectionRow, params: Rstr2Params, baseline: Rstr2Params): boolean =>
	entry.keys.some((key) => params[key] !== baseline[key]);

/** whether an unlocked row of the section differs from the baseline: reset shows then */
export const sectionDiffers = (
	params: Rstr2Params,
	baseline: Rstr2Params,
	section: ParamSection,
	locked: ReadonlySet<string>
): boolean =>
	SECTION_ROWS[section].some(
		(entry) => !locked.has(entry.id) && rowDiffers(entry, params, baseline)
	);

/** the baseline's values for every unlocked row of the section */
export const resetSection = (
	baseline: Rstr2Params,
	section: ParamSection,
	locked: ReadonlySet<string>
): ParamValues => {
	const values: ParamValues = {};
	for (const entry of SECTION_ROWS[section]) {
		if (!locked.has(entry.id)) assign(values, baseline, entry.keys);
	}
	return values;
};

/**
 * Whether two layer stacks differ in anything but their ids — ids are
 * generated per roll and carry no meaning of their own.
 */
export const layersDiffer = (a: LayerConfig[], b: LayerConfig[]): boolean => {
	const plain = (layers: LayerConfig[]) =>
		JSON.stringify(layers.map((layer) => ({ ...layer, id: '' })));
	return plain(a) !== plain(b);
};

// ─── undo ────────────────────────────────────────────────────────────────────

// A section's undo steps back through its dice rolls and resets, newest
// first. Each step remembers the values on both sides, and undo is only on
// offer while the section still holds what the newest step left behind: an
// edit by hand (or a preset) breaks the chain, so undo can never throw away
// work it does not know about.

/** how many dice rolls and resets a section can step back through */
export const UNDO_LIMIT = 30;

export interface UndoStep<T> {
	before: T;
	after: T;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * `stack` with the step before → after on top. A step that changed nothing
 * is not recorded; steps from before a hand edit are dropped, since undo
 * could no longer reach them; the oldest go past the limit.
 */
export const pushUndo = <T>(stack: UndoStep<T>[], before: T, after: T): UndoStep<T>[] => {
	if (same(before, after)) return stack;
	const top = stack.at(-1);
	const live = top && same(top.after, before) ? stack : [];
	return [...live, { before, after }].slice(-UNDO_LIMIT);
};

/** what undo would put back, or null when the section has moved on since */
export const undoTarget = <T>(stack: UndoStep<T>[], current: T): T | null => {
	const top = stack.at(-1);
	return top && same(top.after, current) ? top.before : null;
};

// ─── locks ───────────────────────────────────────────────────────────────────

export const LOCKS_STORAGE_KEY = 'rstr:v2:locks';

/**
 * Locked until the user says otherwise: the pen width is the pen in the
 * plotter, not a matter of taste.
 */
export const DEFAULT_LOCKS: DiceRow[] = ['penWidthMm'];

/**
 * The stored locks: a JSON list of row ids. Nothing stored, or anything
 * that is not a list, means the defaults; unknown ids are dropped.
 */
export const parseLocks = (json: string | null): Set<string> => {
	if (json === null) return new Set(DEFAULT_LOCKS);
	try {
		const parsed: unknown = JSON.parse(json);
		if (!Array.isArray(parsed)) return new Set(DEFAULT_LOCKS);
		const known = new Set<string>(LOCKABLE_ROWS);
		return new Set(parsed.filter((id): id is string => typeof id === 'string' && known.has(id)));
	} catch {
		return new Set(DEFAULT_LOCKS);
	}
};

/** sorted, so the stored form does not change with the order of clicks */
export const serializeLocks = (locked: Iterable<string>): string =>
	JSON.stringify([...locked].sort());

// ─── the layers dice ─────────────────────────────────────────────────────────

export const LAYERS_DICE_STORAGE_KEY = 'rstr:v2:layersDice';

/** what the layers dice rolls — the stored part of LayerRollOptions */
export type LayersDiceConfig = Omit<LayerRollOptions, 'lockedRows'>;

/** the parts of the stack the dice can roll or leave alone, in panel order */
export const LAYER_DICE_PARTS = ['inks', 'channels', 'angles', 'overrides', 'count'] as const;
export type LayerDicePart = (typeof LAYER_DICE_PARTS)[number];

export const defaultLayersDiceConfig = (): LayersDiceConfig => ({
	inks: true,
	channels: true,
	angles: true,
	overrides: true,
	count: true,
	penSets: false
});

/** the stored config over the defaults — only known boolean fields are taken */
export const parseLayersDiceConfig = (json: string | null): LayersDiceConfig => {
	const config = defaultLayersDiceConfig();
	if (json === null) return config;
	try {
		const parsed: unknown = JSON.parse(json);
		if (typeof parsed !== 'object' || parsed === null) return config;
		const record = parsed as Record<string, unknown>;
		for (const key of Object.keys(config) as (keyof LayersDiceConfig)[]) {
			if (typeof record[key] === 'boolean') config[key] = record[key];
		}
	} catch {
		// corrupted storage falls back to the defaults
	}
	return config;
};

// ─── the baseline ────────────────────────────────────────────────────────────

export const BASELINE_STORAGE_KEY = 'rstr:v2:baseline';

/** the stored baseline, validated like any settings snapshot, or null */
export const parseStoredBaseline = (json: string | null): Rstr2Settings | null => {
	if (json === null) return null;
	try {
		return sanitizeSettings(JSON.parse(json));
	} catch {
		return null;
	}
};
