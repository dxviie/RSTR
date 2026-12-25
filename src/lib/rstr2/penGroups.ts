// Pens across pictures.
//
// A plot is drawn pen by pen, so a design with several pictures is exported
// by pen, not by picture: every layer that uses the same ink at the same
// width lands in one group, whichever picture it came from. The group's
// label carries the width, because two widths of one ink are two pens.
// /prep merges frames by that label, so files exported here combine there
// the same way.

import type { HatchPolyline } from './handDrawn';
import type { HatchSegments } from './hatchTools';

/** the lines one layer of one picture contributes, already placed on the sheet */
export interface PenLines {
	/** the layer's name: an ink pick or whatever the user typed */
	name: string;
	color: string;
	penWidthMm: number;
	/** the same width in sheet px, for the stroke */
	penWidthPx: number;
	/** straight hatch lines, one list per region */
	segments: HatchSegments[];
	/** hand-drawn variants of the same regions. When present they are what
	 *  gets drawn and exported, as in ExportLayer */
	polylines?: HatchPolyline[][];
}

export interface PenGroup extends PenLines {
	/** pen-1, pen-2, ... in order of first appearance */
	id: string;
	/** layer label in the export: ink name plus width */
	label: string;
}

/** "#AbC" and "#aabbcc" are one color; anything that is not a hex code only loses its case */
const normalizeColor = (color: string): string => {
	const value = color.trim().toLowerCase();
	const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(value);
	return short ? `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}` : value;
};

const roundWidth = (penWidthMm: number): number => Math.round(penWidthMm * 100) / 100;

/** pens are the same when the color and the width rounded to 0.01 mm match */
export const penKey = (color: string, penWidthMm: number): string =>
	`${normalizeColor(color)}|${roundWidth(penWidthMm).toFixed(2)}`;

/** "cyan 0.3 mm": width with up to two decimals, trailing zeros dropped */
export const penLabel = (name: string, penWidthMm: number): string =>
	`${name.trim() || 'pen'} ${roundWidth(penWidthMm)} mm`;

/** a straight line as a two-point polyline: the path text comes out the same */
const asPolylines = (segments: HatchSegments): HatchPolyline[] => {
	const lines: HatchPolyline[] = [];
	for (let k = 0; k + 3 < segments.length; k += 4) {
		lines.push([segments[k], segments[k + 1], segments[k + 2], segments[k + 3]]);
	}
	return lines;
};

/**
 * One group per pen, in order of first appearance. The first layer's name
 * labels the group, and labels are made unique: two different colors with
 * the same name and width get " (2)", " (3)" and so on.
 *
 * A group mixes straight and hand-drawn pictures when it has to. It then
 * carries polylines for everything, the straight lines as two-point ones,
 * so "polylines replace segments" holds for the group as it does for a
 * single layer.
 */
export const groupByPen = (lines: PenLines[]): PenGroup[] => {
	const groups: PenGroup[] = [];
	const byKey = new Map<string, { group: PenGroup; members: PenLines[] }>();
	const usedLabels = new Set<string>();

	for (const entry of lines) {
		const key = penKey(entry.color, entry.penWidthMm);
		const found = byKey.get(key);
		if (found) {
			found.members.push(entry);
			continue;
		}
		const base = penLabel(entry.name, entry.penWidthMm);
		let label = base;
		for (let n = 2; usedLabels.has(label); n++) label = `${base} (${n})`;
		usedLabels.add(label);
		const group: PenGroup = {
			id: `pen-${groups.length + 1}`,
			label,
			name: entry.name,
			color: entry.color,
			penWidthMm: entry.penWidthMm,
			penWidthPx: entry.penWidthPx,
			segments: []
		};
		groups.push(group);
		byKey.set(key, { group, members: [entry] });
	}

	for (const { group, members } of byKey.values()) {
		const wobbled = members.some((member) => member.polylines);
		if (wobbled) group.polylines = [];
		for (const member of members) {
			// plain loops: a layer can have more regions than a call can spread
			for (const list of member.segments) group.segments.push(list);
			if (!group.polylines) continue;
			if (member.polylines) {
				for (const list of member.polylines) group.polylines.push(list);
			} else {
				for (const list of member.segments) group.polylines.push(asPolylines(list));
			}
		}
	}
	return groups;
};
