import { describe, expect, it } from 'vitest';
import pkg from '../../../package.json';
import { SHIPPED, parseChangelog } from './roadmap';

describe('parseChangelog', () => {
	it('reads each version heading with the bold line under it, skipping Unreleased', () => {
		const md = [
			'# Changelog',
			'',
			'Intro **not a summary**.',
			'',
			'## Unreleased',
			'',
			'- **something** in progress',
			'',
			'## 2.1.0 · 2026-07-22',
			'',
			'**Hand-drawn lines.**',
			'',
			'- wobble',
			'',
			'## 1.0.0-beta · 2024-09-13',
			'',
			'**The first public version**, grown from a `sketch`.',
			''
		].join('\n');

		expect(parseChangelog(md)).toEqual([
			{ version: '2.1.0', date: '2026-07-22', summary: 'Hand-drawn lines.' },
			{
				version: '1.0.0-beta',
				date: '2024-09-13',
				summary: 'The first public version, grown from a sketch.'
			}
		]);
	});
});

describe('the changelog', () => {
	it('lists the version package.json is on, newest first, each with a summary', () => {
		expect(SHIPPED[0].version).toBe(pkg.version);
		expect(SHIPPED.every((v) => v.summary.length > 0)).toBe(true);
		const dates = SHIPPED.map((v) => v.date);
		expect(dates).toEqual([...dates].sort().reverse());
	});
});
