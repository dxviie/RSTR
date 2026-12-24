// The landing page's roadmap: what's being worked on, what's coming, and
// what already shipped.
//
// Upcoming work is listed here by hand, each item pointing at its GitHub
// issue: that's where the detail and the discussion live, and a 👍 on the
// issue is a vote. Keep the titles short and in plain words; they're for
// people who plot, not for the issue tracker. Once an item is merged it is
// on the site but not in a numbered version yet: move it to 'live'. Drop it
// in the release that holds it, because the shipped list comes from
// CHANGELOG.md.
import changelog from '../../../CHANGELOG.md?raw';
import { REPO_URL } from '$lib/version';

export type Stage = 'live' | 'now' | 'next' | 'later';

export interface RoadmapItem {
	/** a few words, e.g. "pen-plotter presets for the AxiDraw" */
	title: string;
	/** the GitHub issue it tracks */
	issue: number;
	stage: Stage;
}

export interface ShippedVersion {
	version: string;
	/** YYYY-MM-DD */
	date: string;
	/** the version's one-line summary: the bold line under its heading */
	summary: string;
}

export const STAGES: { stage: Stage; label: string }[] = [
	{ stage: 'live', label: 'live (pre-release)' },
	{ stage: 'now', label: 'coming soon' },
	{ stage: 'next', label: 'up next' },
	{ stage: 'later', label: 'later' }
];

export const UPCOMING: RoadmapItem[] = [
	{ title: 'zoom into your artwork on the canvas', issue: 42, stage: 'live' },
	{ title: 'background removal, for any subject', issue: 46, stage: 'next' },
	{ title: 'more fills: cross-hatch, stipple, contours, symbols', issue: 43, stage: 'next' },
	{ title: 'several pictures in one plot, placed freely', issue: 45, stage: 'later' },
	{ title: 'halftone and dithering', issue: 44, stage: 'later' }
];

export const issueUrl = (issue: number) => `${REPO_URL}/issues/${issue}`;
export const SUGGEST_URL = `${REPO_URL}/issues/new?template=feature_request.yml`;
export const RELEASES_URL = `${REPO_URL}/releases`;

/**
 * Reads the released versions out of a changelog: every "## <version> ·
 * <date>" heading (an "## Unreleased" section is skipped) with the bold line
 * that opens its section as the summary. Newest first, as written.
 */
export function parseChangelog(markdown: string): ShippedVersion[] {
	const versions: ShippedVersion[] = [];
	let current: ShippedVersion | null = null;
	for (const line of markdown.split('\n')) {
		const heading = line.match(/^## (\d+\.\d+\.\d+(?:-[\w.]+)?) · (\d{4}-\d{2}-\d{2})\s*$/);
		if (heading) {
			current = { version: heading[1], date: heading[2], summary: '' };
			versions.push(current);
			continue;
		}
		if (line.startsWith('## ')) {
			current = null;
			continue;
		}
		if (current && !current.summary && line.trim()) {
			// "**The studio: rebuilt.**" or "**The first version**, grown from…"
			current.summary = line
				.replace(/\*\*/g, '')
				.replace(/`([^`]*)`/g, '$1')
				.trim();
		}
	}
	return versions;
}

export const SHIPPED: ShippedVersion[] = parseChangelog(changelog);
