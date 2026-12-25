import { describe, it, expect } from 'vitest';
import { groupByPen, penKey, penLabel, type PenLines } from './penGroups';
import {
	buildDesignSvg,
	buildSvgDocument,
	designSettingsComments,
	layerGroupSvg,
	settingsComment
} from './svgExport';
import { createLayer, defaultClassicLayers, defaultCmyLayers } from './layers';
import { defaultParams } from './params';
import { layerLabel } from '../prep/reverse';

const lines = (over: Partial<PenLines> = {}): PenLines => ({
	name: 'cyan',
	color: '#1D8CBA',
	penWidthMm: 0.3,
	penWidthPx: 1.5,
	segments: [[0, 0, 10, 0]],
	...over
});

describe('penKey', () => {
	it('ignores case and the short hex form', () => {
		expect(penKey('#1D8CBA', 0.3)).toBe(penKey('#1d8cba', 0.3));
		expect(penKey('#ABC', 0.3)).toBe(penKey('#aabbcc', 0.3));
		expect(penKey(' #abc ', 0.3)).toBe(penKey('#AABBCC', 0.3));
		expect(penKey('#abc', 0.3)).not.toBe(penKey('#abd', 0.3));
	});

	it('rounds the width to a hundredth of a millimetre', () => {
		expect(penKey('#000', 0.3)).toBe(penKey('#000', 0.3000001));
		expect(penKey('#000', 0.1 + 0.2)).toBe(penKey('#000', 0.3));
		expect(penKey('#000', 0.3)).not.toBe(penKey('#000', 0.31));
		expect(penKey('#000', 0.3)).not.toBe(penKey('#000', 0.5));
	});

	it('still tells colors apart that are not hex codes', () => {
		expect(penKey('Black', 0.3)).toBe(penKey('black', 0.3));
		expect(penKey('black', 0.3)).not.toBe(penKey('navy', 0.3));
	});
});

describe('penLabel', () => {
	it('names the ink and its width', () => {
		expect(penLabel('cyan', 0.3)).toBe('cyan 0.3 mm');
		expect(penLabel('Octopus Blue Sloth', 0.4)).toBe('Octopus Blue Sloth 0.4 mm');
	});

	it('writes up to two decimals and drops trailing zeros', () => {
		expect(penLabel('k', 0.25)).toBe('k 0.25 mm');
		expect(penLabel('k', 1)).toBe('k 1 mm');
		expect(penLabel('k', 0.5)).toBe('k 0.5 mm');
		expect(penLabel('k', 0.1 + 0.2)).toBe('k 0.3 mm');
		expect(penLabel('k', 0.333)).toBe('k 0.33 mm');
	});

	it('falls back to a plain name when the layer has none', () => {
		expect(penLabel('  ', 0.3)).toBe('pen 0.3 mm');
		expect(penLabel(' cyan ', 0.3)).toBe('cyan 0.3 mm');
	});
});

describe('groupByPen', () => {
	it('merges the same pen across pictures, in order of first appearance', () => {
		const groups = groupByPen([
			lines({ segments: [[0, 0, 10, 0]] }),
			lines({ name: 'magenta', color: '#C2185B', segments: [[0, 5, 10, 5]] }),
			// the second picture: same cyan pen, written differently
			lines({ name: 'Cyan again', color: '#1d8cba', segments: [[20, 0, 30, 0], []] })
		]);
		expect(groups.map((group) => group.id)).toEqual(['pen-1', 'pen-2']);
		expect(groups.map((group) => group.label)).toEqual(['cyan 0.3 mm', 'magenta 0.3 mm']);
		expect(groups[0].segments).toEqual([[0, 0, 10, 0], [20, 0, 30, 0], []]);
		expect(groups[0].color).toBe('#1D8CBA');
		expect(groups[0].polylines).toBeUndefined();
		expect(groups[1].segments).toEqual([[0, 5, 10, 5]]);
	});

	it('keeps two widths of one ink apart', () => {
		const groups = groupByPen([lines(), lines({ penWidthMm: 0.5, penWidthPx: 2.5 })]);
		expect(groups.map((group) => group.label)).toEqual(['cyan 0.3 mm', 'cyan 0.5 mm']);
		expect(groups[1].penWidthPx).toBe(2.5);
	});

	it('makes the labels of different pens unique', () => {
		const groups = groupByPen([
			lines({ name: 'ink', color: '#111111' }),
			lines({ name: 'ink', color: '#222222' }),
			lines({ name: 'ink', color: '#333333' })
		]);
		expect(groups.map((group) => group.label)).toEqual([
			'ink 0.3 mm',
			'ink 0.3 mm (2)',
			'ink 0.3 mm (3)'
		]);
	});

	it('carries polylines for the whole group once one picture is hand-drawn', () => {
		const groups = groupByPen([
			lines({ segments: [[0, 0, 10, 0, 0, 2, 10, 2]] }),
			lines({
				segments: [[20, 0, 30, 0]],
				polylines: [[[20, 0, 25, 1, 30, 0]]]
			})
		]);
		expect(groups).toHaveLength(1);
		// straight lines ride along as two-point polylines
		expect(groups[0].polylines).toEqual([
			[
				[0, 0, 10, 0],
				[0, 2, 10, 2]
			],
			[[20, 0, 25, 1, 30, 0]]
		]);
		// the straight versions stay available for anything that wants them
		expect(groups[0].segments).toEqual([
			[0, 0, 10, 0, 0, 2, 10, 2],
			[20, 0, 30, 0]
		]);
	});

	it('does not touch its input and handles an empty design', () => {
		const first = lines();
		const second = lines({ segments: [[1, 1, 2, 2]] });
		groupByPen([first, second]);
		expect(first.segments).toEqual([[0, 0, 10, 0]]);
		expect(second.segments).toEqual([[1, 1, 2, 2]]);
		expect(groupByPen([])).toEqual([]);
	});

	it('copes with more regions than a call can take as arguments', () => {
		const many = Array.from({ length: 300000 }, () => [0, 0, 1, 1]);
		const groups = groupByPen([lines({ segments: many }), lines({ segments: many })]);
		expect(groups[0].segments).toHaveLength(600000);
	});
});

describe('buildDesignSvg', () => {
	it('writes one inkscape layer per pen with its label and id', () => {
		const groups = groupByPen([
			lines(),
			lines({ name: 'magenta', color: '#C2185B', penWidthMm: 0.5, penWidthPx: 2.5 })
		]);
		const svg = buildDesignSvg(groups, 1000, 1414, 210, 297);
		expect(svg).toContain('width="210.00mm" height="297.00mm" viewBox="0 0 1000 1414"');
		expect(svg).toContain('<g id="pen-1" inkscape:groupmode="layer" inkscape:label="cyan 0.3 mm"');
		expect(svg).toContain(
			'<g id="pen-2" inkscape:groupmode="layer" inkscape:label="magenta 0.5 mm"'
		);
		expect(svg).toContain('stroke="#C2185B" stroke-width="2.500"');
		expect(svg.match(/<g /g)).toHaveLength(2);
		expect(svg.endsWith('</svg>\n')).toBe(true);
	});

	it('uses the same markup as a single layer export, apart from id and label', () => {
		const layer = { ...createLayer(), id: 'L1', name: 'cyan', color: '#1D8CBA' };
		const segments = [[0, 0, 10, 0, 3.14159, 2.71828, 9, 9], [], [5, 5, 6, 6]];
		const polylines = [[[0, 0, 5, 1, 10, 0]], [], [[5, 5, 5.5, 5.4, 6, 6]]];
		for (const wobbled of [false, true]) {
			const single = layerGroupSvg({
				layer,
				penWidthPx: 1.5,
				segments,
				polylines: wobbled ? polylines : undefined
			});
			const [group] = groupByPen([lines({ segments, polylines: wobbled ? polylines : undefined })]);
			const design = buildDesignSvg([group], 100, 100, 50, 50);
			const body = design.slice(design.indexOf('<g '), design.lastIndexOf('</svg>'));
			expect(body).toBe(
				single
					.replace('id="hatch-L1"', 'id="pen-1"')
					.replace('inkscape:label="cyan"', 'inkscape:label="cyan 0.3 mm"')
			);
		}
	});

	it('matches the document frame of buildSvgDocument', () => {
		const settings = { params: defaultParams(), layers: defaultClassicLayers() };
		const old = buildSvgDocument([], 800, 600, 200, settings, 150);
		const design = buildDesignSvg([], 800, 600, 200, 150, designSettingsComments([settings]));
		expect(design).toBe(old);
	});

	it('writes a mixed group as one run of paths, straight lines digit for digit', () => {
		const [group] = groupByPen([
			lines({ segments: [[0, 0, 10, 0]] }),
			lines({ segments: [[20, 0, 30, 0]], polylines: [[[20, 0, 25, 1, 30, 0]]] })
		]);
		const svg = buildDesignSvg([group], 100, 100, 50, 50);
		expect(svg).toContain('<path d="M0 0L10 0" />');
		expect(svg).toContain('<path d="M20 0L25 1 30 0" />');
		expect(svg.match(/<path /g)).toHaveLength(2);
	});

	it('escapes labels and puts the comments in front of the svg element', () => {
		const [group] = groupByPen([lines({ name: 'a "b" <c> & d' })]);
		const svg = buildDesignSvg([group], 10, 10, 5, 5, ['<!-- one -->\n', '', '<!-- two -->\n']);
		expect(svg.startsWith('<!-- one -->\n<!-- two -->\n<svg ')).toBe(true);
		expect(svg).toContain('inkscape:label="a &quot;b&quot; &lt;c> &amp; d 0.3 mm"');
	});
});

describe('designSettingsComments', () => {
	it('is the plain settings comment for a single picture', () => {
		const settings = { params: defaultParams(), layers: defaultCmyLayers() };
		expect(designSettingsComments([settings])).toEqual([settingsComment(settings)]);
		expect(designSettingsComments([])).toEqual([]);
	});

	it('says which picture each comment describes', () => {
		const a = { params: defaultParams(), layers: defaultCmyLayers() };
		const b = { params: { ...defaultParams(), resolution: 64 }, layers: defaultClassicLayers() };
		const comments = designSettingsComments([a, b]);
		expect(comments).toHaveLength(2);
		expect(comments[0]).toContain('  picture 1 of 2\n');
		expect(comments[1]).toContain('  picture 2 of 2\n');
		for (const comment of comments) {
			expect(comment.startsWith('<!--\n')).toBe(true);
			expect(comment.endsWith('-->\n')).toBe(true);
			expect(comment.slice(4, comment.lastIndexOf('-->'))).not.toContain('--');
		}
		// everything else is the picture's own comment
		expect(comments[1].replace('\n  picture 2 of 2\n', '')).toBe(settingsComment(b));
	});
});

describe('pen labels in /prep', () => {
	// /prep reads each layer's inkscape:label through layerLabel and merges
	// frames by that exact string
	const labelsOf = (svg: string): string[] =>
		Array.from(svg.matchAll(/inkscape:label="([^"]*)"/g), (match) => match[1]);
	const element = (label: string) =>
		({
			getAttribute: (name: string) => (name === 'inkscape:label' ? label : null),
			getAttributeNS: () => null
		}) as unknown as Element;

	it('gives the same pen the same label in every export', () => {
		const one = buildDesignSvg(
			groupByPen([lines(), lines({ name: 'key', color: '#000' })]),
			9,
			9,
			9,
			9
		);
		const other = buildDesignSvg(
			groupByPen([lines({ name: 'key', color: '#000000' }), lines({ color: '#1d8cba' })]),
			9,
			9,
			9,
			9
		);
		expect(labelsOf(one).sort()).toEqual(labelsOf(other).sort());
	});

	it('reads back whole, spaces and unit included', () => {
		const [label] = labelsOf(buildDesignSvg(groupByPen([lines()]), 9, 9, 9, 9));
		expect(layerLabel(element(label), 'layer-1')).toBe('cyan 0.3 mm');
	});
});
