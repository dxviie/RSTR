<script lang="ts">
	// The roadmap: two sheets side by side. The work order on the left lists
	// what's already live ahead of its release, then what's coming soon, up
	// next and later, each line a GitHub issue people can vote on. The plot
	// log on the right lists every version that shipped, read from
	// CHANGELOG.md, each stamped with its version number and linked to its
	// release notes. On phones the log keeps only the current version and
	// points to the release notes for the rest. Asking for something goes
	// through the "suggest something" issue form.
	import { reveal } from '$lib/landing/reveal';
	import {
		RELEASES_URL,
		SHIPPED,
		STAGES,
		SUGGEST_URL,
		UPCOMING,
		issueUrl
	} from '$lib/landing/roadmap';
	import { releaseUrl } from '$lib/version';
	import Cta from './Cta.svelte';
	import SectionHead from './SectionHead.svelte';
	import Swatch from './Swatch.svelte';

	const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
	// "2026-10-02" → "Oct 2026", the same on the server and in every locale
	const monthYear = (date: string) => `${MONTHS[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;

	const stages = STAGES.map((s) => ({
		...s,
		items: UPCOMING.filter((item) => item.stage === s.stage)
	})).filter((s) => s.items.length > 0);
</script>

<section class="roadmap" aria-labelledby="roadmap">
	<Swatch
		color="#ff2aa6"
		angle={35}
		gap={7}
		width={110}
		height={140}
		label="magenta · 0.3 mm · 35°"
		tilt={-3}
		style="left: calc(50% - 43rem); top: 14rem"
	/>

	<div class="wrap">
		<SectionHead id="roadmap" title="the roadmap" align="center">
			RSTR keeps growing, and you get a say in where it goes. Requests and votes live on GitHub:
			suggest something, or give an idea that's already there a 👍.
		</SectionHead>

		<div class="sheets">
			<article class="sheet plan" use:reveal aria-labelledby="roadmap-plan">
				<h3 id="roadmap-plan" class="kicker">what's coming</h3>
				{#if stages.length > 0}
					{#each stages as stage (stage.stage)}
						<h4>{stage.label}</h4>
						<ul>
							{#each stage.items as item (item.issue)}
								<li>
									<a href={issueUrl(item.issue)} target="_blank" rel="noopener">
										<span class="title">{item.title}</span>
										<span class="issue">#{item.issue}</span>
									</a>
								</li>
							{/each}
						</ul>
					{/each}
				{:else}
					<p class="empty">
						Nothing pinned to the bed yet. The next round is being planned, and requests shape it.
						Tell me what you'd like RSTR to do next.
					</p>
				{/if}
			</article>

			<article class="sheet log" use:reveal aria-labelledby="roadmap-log">
				<h3 id="roadmap-log" class="kicker">
					<span class="wide">shipped</span><span class="narrow">current version</span>
				</h3>
				<ol>
					{#each SHIPPED as release (release.version)}
						<li>
							<a href={releaseUrl(release.version)} target="_blank" rel="noopener">
								<span class="stamp">v{release.version}</span>
								<time datetime={release.date}>{monthYear(release.date)}</time>
								<span class="summary">{release.summary}</span>
							</a>
						</li>
					{/each}
				</ol>
				{#if SHIPPED.length > 1}
					<p class="earlier">
						<a href={RELEASES_URL} target="_blank" rel="noopener"
							>v{SHIPPED[1].version} and earlier: see the release notes</a
						>
					</p>
				{/if}
			</article>
		</div>

		<div class="go">
			<Cta href={SUGGEST_URL} external>suggest something</Cta>
			<Cta href={RELEASES_URL} variant="ghost" external>all release notes</Cta>
		</div>
	</div>
</section>

<style>
	.roadmap {
		position: relative;
	}

	.wrap {
		max-width: 64rem;
		margin: 0 auto;
		padding: var(--section-pad) var(--gutter);
	}

	.sheets {
		display: grid;
		grid-template-columns: 1fr;
		gap: 1.75rem;
		margin-top: 2.75rem;
	}

	@media (min-width: 52rem) {
		.sheets {
			grid-template-columns: 1fr 1fr;
			align-items: start;
			gap: 2.25rem;
		}

		/* two sheets dropped on the bed, not quite square */
		.plan {
			--tilt: -0.6deg;
		}

		.log {
			--tilt: 0.5deg;
		}
	}

	.sheet {
		padding: clamp(1.4rem, 4vw, 2.25rem) clamp(1.2rem, 4vw, 2rem);
		border-radius: 2px;
		background: var(--sheet);
		box-shadow: var(--sheet-shadow);
		transform: rotate(var(--tilt, 0deg));
		transition:
			opacity 0.8s ease,
			transform 0.8s cubic-bezier(0.2, 0.7, 0.2, 1);
	}

	.log {
		transition-delay: 0.12s;
	}

	.sheet:global([data-reveal='out']) {
		opacity: 0;
		transform: translateY(20px) rotate(var(--tilt, 0deg));
		will-change: opacity, transform;
	}

	.kicker {
		display: inline-block;
		margin-bottom: 1.25rem;
		padding: 0.32rem 0.6rem 0.28rem;
		background: var(--ink);
		font-family: 'mono-bold', monospace;
		font-size: 0.74rem;
		font-weight: normal;
		letter-spacing: 0.04em;
		color: var(--paper);
		transform: rotate(-1.5deg);
		transform-origin: left center;
	}

	h4 {
		margin: 1.1rem 0 0.35rem;
		font-family: 'mono-bold', monospace;
		font-size: 0.78rem;
		font-weight: normal;
		letter-spacing: 0.04em;
		color: var(--muted);
	}

	h3 + h4 {
		margin-top: 0;
	}

	ul,
	ol {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	li + li {
		border-top: 1px dashed var(--border-strong);
	}

	li a {
		display: flex;
		gap: 0.6rem;
		padding: 0.6rem 0;
		border: none;
		color: var(--ink-soft);
	}

	.plan a {
		align-items: baseline;
		justify-content: space-between;
	}

	.title,
	.summary {
		font-family: 'serif-text', serif;
		font-size: 1rem;
		line-height: 1.5;
		text-decoration: underline dashed transparent;
		text-underline-offset: 0.2em;
		transition: text-decoration-color 0.15s ease;
	}

	li a:hover .title,
	li a:hover .summary {
		text-decoration-color: var(--magenta);
	}

	li a:focus-visible {
		outline: 2px solid var(--focus);
		outline-offset: 2px;
	}

	.issue {
		flex: none;
		font-family: 'mono-bold', monospace;
		font-size: 0.8rem;
		color: var(--cyan-ink);
	}

	/* each version a rubber-stamped number, then the month it shipped */
	.log a {
		display: grid;
		grid-template-columns: auto 1fr;
		grid-template-areas:
			'stamp date'
			'summary summary';
		align-items: center;
		row-gap: 0.3rem;
		column-gap: 0.75rem;
	}

	.stamp {
		grid-area: stamp;
		justify-self: start;
		padding: 0.1rem 0.4rem;
		border: 1.5px solid currentColor;
		font-family: 'mono-bold', monospace;
		font-size: 0.78rem;
		color: var(--magenta-ink);
		transform: rotate(-2deg);
	}

	li:nth-child(even) .stamp {
		color: var(--cyan-ink);
		transform: rotate(1.5deg);
	}

	time {
		grid-area: date;
		font-family: 'mono-light', monospace;
		font-size: 0.78rem;
		color: var(--muted);
	}

	.summary {
		grid-area: summary;
	}

	/* phones: only the current version, the rest is a link away */
	.earlier {
		display: none;
		margin-top: 0.4rem;
		padding-top: 0.6rem;
		border-top: 1px dashed var(--border-strong);
		font-family: 'mono-light', monospace;
		font-size: 0.8rem;
	}

	.earlier a {
		color: var(--muted);
		border-bottom: 1px dashed var(--muted);
	}

	.earlier a:hover {
		color: var(--ink);
		border-bottom-color: var(--magenta);
	}

	@media (max-width: 51.99rem) {
		.log li:not(:first-child) {
			display: none;
		}

		.earlier {
			display: block;
		}

		.kicker .wide {
			display: none;
		}
	}

	@media (min-width: 52rem) {
		.kicker .narrow {
			display: none;
		}
	}

	.empty {
		font-family: 'serif-text', serif;
		font-size: 1rem;
		line-height: 1.65;
		color: var(--ink-soft);
	}

	.go {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 1rem 1.5rem;
		margin-top: 2.75rem;
	}

	@media (prefers-reduced-motion: reduce) {
		.sheet {
			transition: none;
		}
	}
</style>
