import { describe, it, expect } from 'vitest';
import {
	DEFAULT_LOCKS,
	defaultLayersDiceConfig,
	layersDiffer,
	LOCKABLE_ROWS,
	parseLayersDiceConfig,
	parseLocks,
	parseStoredBaseline,
	pushUndo,
	resetSection,
	SECTION_ROWS,
	sectionDiffers,
	sectionValues,
	serializeLocks,
	UNDO_LIMIT,
	undoTarget,
	type ParamSection,
	type UndoStep
} from './sectionDice';
import { defaultParams, type Rstr2Params } from './params';
import { defaultCmyLayers } from './layers';
import { builtinPresets } from './presets';

const SECTIONS = Object.keys(SECTION_ROWS) as ParamSection[];
const NO_LOCKS = new Set<string>();

describe('SECTION_ROWS', () => {
	it('puts every look parameter in exactly one row', () => {
		const keys = SECTIONS.flatMap((section) => SECTION_ROWS[section].flatMap((row) => row.keys));
		expect(new Set(keys).size).toBe(keys.length);
		// the output size and fit margin are the user's setup, not part of a look
		const look = Object.keys(defaultParams()).filter(
			(key) => key !== 'outputWidthMm' && key !== 'fitMarginMm'
		);
		expect([...keys].sort()).toEqual(look.sort());
	});

	it('makes exactly the rows a dice rolls lockable', () => {
		const lockable = SECTIONS.flatMap((section) =>
			SECTION_ROWS[section].filter((row) => row.lockable).map((row) => row.id)
		);
		expect(lockable.sort()).toEqual([...LOCKABLE_ROWS].sort());
		expect(SECTION_ROWS.image.some((row) => row.lockable)).toBe(false);
	});
});

describe('sectionDiffers and resetSection', () => {
	const baseline = defaultParams();

	it('sees no difference on the baseline itself', () => {
		for (const section of SECTIONS) {
			expect(sectionDiffers({ ...baseline }, baseline, section, NO_LOCKS)).toBe(false);
		}
	});

	it('sees a change only in the section it belongs to', () => {
		const params = { ...baseline, contrast: 0.4 };
		expect(sectionDiffers(params, baseline, 'image', NO_LOCKS)).toBe(true);
		expect(sectionDiffers(params, baseline, 'segmentation', NO_LOCKS)).toBe(false);
		expect(sectionDiffers(params, baseline, 'lines', NO_LOCKS)).toBe(false);
	});

	it('counts either end of a range row', () => {
		const params = { ...baseline, spacingMaxMm: baseline.spacingMaxMm + 1 };
		expect(sectionDiffers(params, baseline, 'lines', NO_LOCKS)).toBe(true);
	});

	it('ignores the output size', () => {
		const params = { ...baseline, outputWidthMm: 999, fitMarginMm: 7 };
		for (const section of SECTIONS) {
			expect(sectionDiffers(params, baseline, section, NO_LOCKS)).toBe(false);
		}
	});

	it('does not offer a reset that would only touch locked rows', () => {
		const params = { ...baseline, penWidthMm: 1.5 };
		expect(sectionDiffers(params, baseline, 'lines', new Set(['penWidthMm']))).toBe(false);
		expect(sectionDiffers(params, baseline, 'lines', NO_LOCKS)).toBe(true);
	});

	it('resets the unlocked rows of one section and nothing else', () => {
		const params: Rstr2Params = {
			...baseline,
			brightness: 0.2,
			resolution: 99,
			penWidthMm: 1.5,
			hatchGamma: 3,
			spacingMinMm: 1,
			handDrawn: !baseline.handDrawn
		};
		const reset = { ...params, ...resetSection(baseline, 'lines', new Set(['penWidthMm'])) };
		expect(reset.hatchGamma).toBe(baseline.hatchGamma);
		expect(reset.spacingMinMm).toBe(baseline.spacingMinMm);
		expect(reset.handDrawn).toBe(baseline.handDrawn);
		// locked, and other sections
		expect(reset.penWidthMm).toBe(1.5);
		expect(reset.brightness).toBe(0.2);
		expect(reset.resolution).toBe(99);
		expect(sectionDiffers(reset, baseline, 'lines', new Set(['penWidthMm']))).toBe(false);
	});

	it('sectionValues holds every key of the section', () => {
		expect(Object.keys(sectionValues(baseline, 'image')).sort()).toEqual(
			['brightness', 'contrast', 'imageGamma', 'saturation', 'vibrance'].sort()
		);
		expect(sectionValues(baseline, 'lines')).toHaveProperty('spacingMaxMm');
		expect(sectionValues(baseline, 'lines')).not.toHaveProperty('resolution');
	});
});

describe('layersDiffer', () => {
	it('ignores ids and sees everything else', () => {
		const a = defaultCmyLayers();
		const b = defaultCmyLayers().map((layer, i) => ({ ...layer, id: `other-${i}` }));
		expect(layersDiffer(a, b)).toBe(false);
		b[1].angleMax += 5;
		expect(layersDiffer(a, b)).toBe(true);
		expect(layersDiffer(a, a.slice(0, 2))).toBe(true);
		expect(layersDiffer(a, [a[1], a[0], a[2]])).toBe(true);
	});
});

describe('undo', () => {
	const empty: UndoStep<number>[] = [];

	it('steps back through a run of rolls', () => {
		let stack = pushUndo(empty, 1, 2);
		stack = pushUndo(stack, 2, 3);
		expect(undoTarget(stack, 3)).toBe(2);
		stack = stack.slice(0, -1);
		expect(undoTarget(stack, 2)).toBe(1);
		expect(undoTarget(stack.slice(0, -1), 1)).toBeNull();
	});

	it('is off once the section has moved on by hand', () => {
		const stack = pushUndo(empty, 1, 2);
		expect(undoTarget(stack, 7)).toBeNull();
		// back on the rolled value, it is on offer again
		expect(undoTarget(stack, 2)).toBe(1);
	});

	it('forgets the steps from before a hand edit', () => {
		let stack = pushUndo(empty, 1, 2);
		// edited by hand to 7, then rolled again
		stack = pushUndo(stack, 7, 8);
		expect(stack).toEqual([{ before: 7, after: 8 }]);
	});

	it('does not record a step that changed nothing', () => {
		const stack = pushUndo(empty, 1, 2);
		expect(pushUndo(stack, 2, 2)).toBe(stack);
	});

	it('compares by value, so plain copies match', () => {
		const stack = pushUndo<{ a: number }>([], { a: 1 }, { a: 2 });
		expect(undoTarget(stack, { a: 2 })).toEqual({ a: 1 });
	});

	it('keeps the newest steps past the limit', () => {
		let stack = empty;
		for (let i = 0; i < UNDO_LIMIT + 5; i++) stack = pushUndo(stack, i, i + 1);
		expect(stack).toHaveLength(UNDO_LIMIT);
		expect(undoTarget(stack, UNDO_LIMIT + 5)).toBe(UNDO_LIMIT + 4);
	});
});

describe('parseLocks', () => {
	it('starts with the pen width locked', () => {
		expect([...parseLocks(null)]).toEqual(DEFAULT_LOCKS);
		expect(DEFAULT_LOCKS).toEqual(['penWidthMm']);
	});

	it('round-trips, sorted', () => {
		const locked = new Set(['spacing', 'algorithm']);
		expect(serializeLocks(locked)).toBe('["algorithm","spacing"]');
		expect(parseLocks(serializeLocks(locked))).toEqual(locked);
	});

	it('keeps an empty list empty: unlocking the pen width sticks', () => {
		expect(parseLocks('[]').size).toBe(0);
	});

	it('drops ids it does not know', () => {
		expect([...parseLocks('["resolution","brightness","nope",3]')]).toEqual(['resolution']);
	});

	it('falls back to the defaults on anything that is not a list', () => {
		for (const broken of ['{', '{"a":1}', '"penWidthMm"', 'null']) {
			expect([...parseLocks(broken)]).toEqual(DEFAULT_LOCKS);
		}
	});
});

describe('parseLayersDiceConfig', () => {
	it('rolls every part of a free stack by default', () => {
		expect(parseLayersDiceConfig(null)).toEqual({
			inks: true,
			channels: true,
			angles: true,
			overrides: true,
			count: true,
			penSets: false
		});
	});

	it('takes stored booleans over the defaults, field by field', () => {
		const config = parseLayersDiceConfig('{"inks":false,"penSets":true,"count":"yes","x":true}');
		expect(config).toEqual({ ...defaultLayersDiceConfig(), inks: false, penSets: true });
	});

	it('falls back to the defaults on broken storage', () => {
		for (const broken of ['{', '[]', '7', 'null']) {
			expect(parseLayersDiceConfig(broken)).toEqual(defaultLayersDiceConfig());
		}
	});
});

describe('parseStoredBaseline', () => {
	it('round-trips a settings snapshot', () => {
		const settings = builtinPresets()[0].settings;
		expect(parseStoredBaseline(JSON.stringify(settings))).toEqual(settings);
	});

	it('is null for nothing, for garbage and for a snapshot without layers', () => {
		expect(parseStoredBaseline(null)).toBeNull();
		expect(parseStoredBaseline('{')).toBeNull();
		expect(parseStoredBaseline(JSON.stringify({ params: defaultParams() }))).toBeNull();
	});
});
