<script lang="ts">
	// "David", in David's own handwriting: the strokes are glyphs from
	// David's single-stroke handwriting font (made with tools.d17e.dev's
	// Handwriting Font tool), set as D.alt1 a.alt1 v.alt1 i.alt1 d.alt2. Each stroke inks
	// itself in at an even writing speed, with short pen lifts between them,
	// once it scrolls in. The pen goes D, a, v, i, d, then back for the dot
	// on the i.
	import { reveal } from '$lib/landing/reveal';

	// [x offset, path, start (s), duration (s)] in font units (1000 per em,
	// y up, baseline at 0); durations follow each stroke's length
	const STROKES: [number, string, number, number][] = [
		// D.alt1
		[
			0,
			'M 191 334 C 195 273 217 196 226 196 C 148 345 129 342 68 478 C 941 609 197 -383 11 131',
			0.0,
			0.55
		],
		// a.alt1
		[
			493,
			'M 87 295 C -33 291 -15 94 151 35 C 261 189 277 282 131 404 C -17 298 -45 114 159 49 C 262 162 252 241 224 386 C 223 214 217 137 314 5 C 387 12 410 28 459 82',
			0.67,
			0.71
		],
		// v.alt1
		[963, 'M 16 279 C -3 237 29 119 87 7 C 137 141 143 220 224 284', 1.5, 0.19],
		// i.alt1
		[1198, 'M 50 224 C 12 160 -6 96 32 4 C 108 16 123 36 154 109', 1.81, 0.13],
		// d.alt2
		[
			1363,
			'M 132 213 C 27 192 14 161 52 54 C 149 28 171 35 218 125 C 180 209 153 221 58 223 C -4 140 -6 102 58 23 C 334 96 248 451 241 581 C 241 331 224 267 274 0',
			2.06,
			0.68
		],
		// the dot on the i
		[1198, 'M 72 410 C 39 403 36 396 72 394', 2.96, 0.1]
	];
</script>

<span class="signature" use:reveal>
	<svg viewBox="-10 -602 1668 640" role="img" aria-label="signed, David">
		<g transform="scale(1 -1)">
			{#each STROKES as [x, d, at, duration] (d)}
				<path
					transform="translate({x} 0)"
					pathLength="1"
					{d}
					style="--at: {at}s; --duration: {duration}s"
				/>
			{/each}
		</g>
	</svg>
</span>

<style>
	.signature {
		display: block;
		width: 9.5rem;
	}

	svg {
		display: block;
		width: 100%;
		height: auto;
		overflow: visible;
	}

	path {
		fill: none;
		stroke: var(--ink);
		stroke-width: 17;
		stroke-linecap: round;
		stroke-linejoin: round;
		stroke-dasharray: 1 2;
		stroke-dashoffset: 0;
		transition: stroke-dashoffset var(--duration) cubic-bezier(0.4, 0, 0.6, 1)
			calc(0.35s + var(--at));
	}

	/* hidden at once, so a quick scroll never catches the strokes still
	   un-drawing with their delays; only the way in is animated */
	.signature:global([data-reveal='out']) path {
		stroke-dashoffset: 1;
		transition: none;
	}

	@media (prefers-reduced-motion: reduce) {
		path {
			transition: none;
		}
	}
</style>
