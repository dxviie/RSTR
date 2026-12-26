<script lang="ts">
	// The pictures of the plot as a list of layers, top of the stack first:
	// pick one to edit, add another, replace, copy, reorder or remove. Each
	// row shows that picture's own render, redrawn when a hatch pass finishes.
	// A background part sits indented under its subject and travels with it.

	import { PAPER_COLOR, setInkStyle, strokeLayer } from '$lib/rstr2/draw';
	import type { Picture } from './picture.svelte';

	interface Props {
		pictures: Picture[];
		selectedId: string;
		/** adding, copying and reordering are off (a video has the stage to itself) */
		locked?: boolean;
		lockedTip?: string;
		/** the name of the video, when the one picture is a video */
		videoName?: string;
		knockOutTip?: string;
		onselect: (id: string) => void;
		onadd: () => void;
		onreplace: () => void;
		onduplicate: (id: string) => void;
		onremove: (id: string) => void;
		onmove: (id: string, delta: number) => void;
	}

	const {
		pictures,
		selectedId,
		locked = false,
		lockedTip = '',
		videoName = '',
		knockOutTip = '',
		onselect,
		onadd,
		onreplace,
		onduplicate,
		onremove,
		onmove
	}: Props = $props();

	const THUMB_PX = 96; // backing store of a thumbnail, more than twice its css size

	interface Row {
		picture: Picture;
		/** place in the stack, 0 at the bottom */
		index: number;
		/** the background part shown under this subject */
		part: { picture: Picture; index: number } | null;
		/** how many free rows are above and below this one */
		above: number;
		below: number;
	}

	// the stack from the top down; a linked background part is not a row of
	// its own but rides under its subject
	const rows = $derived.by(() => {
		const partnerIndex = (picture: Picture) =>
			picture.linkId ? pictures.findIndex((entry) => entry.id === picture.linkId) : -1;
		const out: Row[] = [];
		for (let index = pictures.length - 1; index >= 0; index--) {
			const picture = pictures[index];
			const partner = partnerIndex(picture);
			if (partner >= 0 && picture.cutout.invert) continue;
			out.push({
				picture,
				index,
				part: partner >= 0 ? { picture: pictures[partner], index: partner } : null,
				above: 0,
				below: 0
			});
		}
		out.forEach((row, at) => {
			row.above = at;
			row.below = out.length - 1 - at;
		});
		return out;
	});

	const several = $derived(pictures.length > 1);

	// the file's name without its folder: a sample image comes with its path
	const nameOf = (picture: Picture, index: number) =>
		(videoName && !several ? videoName : picture.inputName).split('/').pop() ||
		`picture ${index + 1}`;

	// removing takes two clicks: the first one arms that row's button for a moment
	let armedId = $state('');
	let armTimer: ReturnType<typeof setTimeout> | undefined;
	const remove = (id: string) => {
		clearTimeout(armTimer);
		if (armedId !== id) {
			armedId = id;
			armTimer = setTimeout(() => (armedId = ''), 2500);
			return;
		}
		armedId = '';
		onremove(id);
	};
	$effect(() => {
		// another picture picked: the armed button was about the one before
		if (selectedId) armedId = '';
	});

	/** draw a picture's lines, in its own frame, into a thumbnail canvas */
	const thumb = (canvas: HTMLCanvasElement, picture: Picture) => {
		let raf = 0;
		const draw = () => {
			raf = 0;
			const w = picture.frameLinesW;
			const h = picture.frameLinesH;
			const ctx = canvas.getContext('2d');
			if (!ctx || !w || !h) return;
			const scale = THUMB_PX / Math.max(w, h);
			canvas.width = Math.max(1, Math.round(w * scale));
			canvas.height = Math.max(1, Math.round(h * scale));
			ctx.fillStyle = PAPER_COLOR;
			ctx.fillRect(0, 0, canvas.width, canvas.height);
			ctx.setTransform(scale, 0, 0, scale, 0, 0);
			setInkStyle(ctx);
			for (const layer of picture.frameLines) strokeLayer(ctx, layer);
		};
		$effect(() => {
			// a finished pass, not every layer of one in flight
			void picture.hatchVersion;
			if (!raf) raf = requestAnimationFrame(draw);
			return () => {
				if (raf) cancelAnimationFrame(raf);
				raf = 0;
			};
		});
	};
</script>

{#snippet picRow(picture: Picture, index: number, row: Row | null)}
	{@const selected = picture.id === selectedId}
	{@const nested = row === null}
	{@const name = nested ? 'its background' : nameOf(picture, index)}
	<div class="pic-row" class:selected class:nested data-n={index + 1}>
		<div class="row-top">
			<button
				class="row-select"
				aria-pressed={selected}
				aria-label={nested
					? `picture ${index + 1}, the background of the picture above`
					: `picture ${index + 1}: ${name}`}
				title={nested
					? 'the background of the picture above: click to edit its look'
					: `${name}: click to edit its settings`}
				onclick={() => onselect(picture.id)}
			>
				<span class="row-thumb">
					{#if picture.inputImage && !picture.hatchReady}
						<img src={picture.inputImage} alt="" draggable="false" />
					{/if}
					<canvas class:hidden={!picture.hatchReady} use:thumb={picture}></canvas>
				</span>
				{#if several}
					<span class="row-chip">{index + 1}</span>
				{/if}
				<span class="row-name">{name}</span>
				{#if picture.cutout.invert && !nested}
					<span class="row-tag" title="a background: an image with its subject cut away">bg</span>
				{/if}
			</button>
			{#if several}
				{#if row}
					<button
						class="row-btn"
						onclick={() => onmove(picture.id, 1)}
						disabled={locked || row.above === 0}
						aria-label="move this picture one step up in the stack"
						title="move up: the top layer lies on top">▲</button
					>
					<button
						class="row-btn"
						onclick={() => onmove(picture.id, -1)}
						disabled={locked || row.below === 0}
						aria-label="move this picture one step down in the stack"
						title="move down: lower layers are drawn first, underneath">▼</button
					>
				{/if}
				<button
					class="row-btn remove"
					class:armed={armedId === picture.id}
					onclick={() => remove(picture.id)}
					aria-label={armedId === picture.id
						? 'click again to remove this picture'
						: nested
							? 'remove this background: back to blank paper'
							: 'remove this picture'}
					title={armedId === picture.id
						? 'click again to remove it and its settings from the plot'
						: nested
							? 'remove this background: its subject goes back on blank paper'
							: 'remove this picture from the plot'}
				>
					{armedId === picture.id ? 'remove?' : '✕'}
				</button>
			{/if}
		</div>
		{#if selected}
			<div class="row-body">
				<button
					class="act"
					onclick={onreplace}
					title="pick another image or video for this picture from your device. It never leaves the browser: ordering a plot sends only the drawn lines, never the image"
				>
					⇄ replace
				</button>
				<button
					class="act"
					onclick={() => onduplicate(picture.id)}
					disabled={locked}
					title={locked
						? lockedTip
						: 'copy this picture: same image, same settings, placed next to it on a page'}
				>
					⧉ copy
				</button>
			</div>
			{#if several}
				<label class="row-check" title={knockOutTip}>
					<input
						type="checkbox"
						checked={picture.knockOut}
						onchange={(event) => (picture.knockOut = event.currentTarget.checked)}
					/>
					<span>hides what lies under it</span>
				</label>
			{/if}
		{/if}
	</div>
{/snippet}

<div class="pic-list" role="group" aria-label="pictures in this plot">
	{#each rows as row (row.picture.id)}
		{@render picRow(row.picture, row.index, row)}
		{#if row.part}
			<div class="part-line">
				<span class="part-arrow" aria-hidden="true">↳</span>
				{@render picRow(row.part.picture, row.part.index, null)}
			</div>
		{/if}
	{/each}
	<button
		class="add-picture"
		onclick={onadd}
		disabled={locked}
		title={locked
			? lockedTip
			: several
				? 'add another picture to this plot. You can also drop one on the render'
				: 'add a second picture to this plot. Dropping an image on the render replaces the one there'}
	>
		+ add picture
	</button>
</div>

<style>
	.pic-list {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}
	/* the studio's button size: its own rule stops at the component's edge,
	   and the site's default for buttons is larger */
	.pic-list button {
		font-size: 0.75rem !important;
	}
	.pic-row {
		min-width: 0;
		border: 1px solid var(--border);
		border-radius: 8px;
		padding: 0.4rem;
		background: #fff;
		display: flex;
		flex-direction: column;
	}
	.pic-row.selected {
		border-color: var(--ink);
		box-shadow: 0 0 0 1px var(--ink);
	}
	.pic-row.nested {
		flex: 1;
		padding: 0.3rem 0.4rem;
	}
	.row-top {
		display: flex;
		align-items: center;
		gap: 0.3rem;
	}
	.row-select {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0;
		border: none;
		border-radius: 6px;
		background: none;
		color: var(--ink);
		cursor: pointer;
		text-align: left;
	}
	/* a row this wide should not shrink under the finger like a small button does */
	.row-select:active:not(:disabled) {
		transform: none;
	}
	.row-select:focus-visible {
		outline: 2px solid var(--muted);
		outline-offset: 2px;
	}
	.row-thumb {
		width: 36px;
		height: 36px;
		flex-shrink: 0;
		border: 1px solid var(--border);
		border-radius: 6px;
		background: #fffdf5;
		overflow: hidden;
		display: flex;
		align-items: center;
		justify-content: center;
	}
	.nested .row-thumb {
		width: 28px;
		height: 28px;
	}
	.row-thumb img,
	.row-thumb canvas {
		max-width: 100%;
		max-height: 100%;
		display: block;
	}
	.row-thumb canvas.hidden {
		display: none;
	}
	.row-chip {
		min-width: 1.05rem;
		padding: 0 0.25rem;
		border-radius: 999px;
		background: var(--ink);
		color: #fff;
		font-family: 'mono-bold', monospace;
		font-size: 0.6rem;
		line-height: 1.05rem;
		text-align: center;
		flex-shrink: 0;
	}
	.row-name {
		flex: 1;
		min-width: 0;
		font-family: 'mono-light', monospace;
		font-size: 0.7rem;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.row-tag {
		padding: 0 0.22rem;
		border-radius: 3px;
		border: 1px solid var(--border);
		font-family: 'mono-bold', monospace;
		font-size: 0.55rem;
		line-height: 0.9rem;
		flex-shrink: 0;
	}
	.pic-list .row-btn {
		width: 1.15rem;
		height: 1.4rem;
		flex-shrink: 0;
		padding: 0;
		border: 1px solid var(--border);
		border-radius: 4px;
		background: #fff;
		color: var(--ink);
		cursor: pointer;
		font-size: 0.6rem !important;
		line-height: 1;
	}
	.row-btn:disabled {
		opacity: 0.35;
		cursor: default;
	}
	.row-btn.remove:hover:not(:disabled),
	.row-btn.remove.armed {
		border-color: #c53030;
		color: #c53030;
	}
	.row-btn.remove.armed {
		width: auto;
		padding: 0 0.3rem;
	}
	.row-body {
		display: flex;
		gap: 0.3rem;
		margin-top: 0.4rem;
		padding-top: 0.4rem;
		border-top: 1px dashed var(--border);
	}
	.pic-list .act {
		border: 1px solid var(--border);
		background: #fff;
		border-radius: 4px;
		cursor: pointer;
		padding: 0.15rem 0.45rem;
		color: var(--ink);
		font-size: 0.66rem !important;
	}
	.act:disabled {
		opacity: 0.4;
		cursor: default;
	}
	.row-check {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		margin-top: 0.4rem;
		color: var(--muted);
		font-size: 0.68rem;
		line-height: 1.7;
		cursor: pointer;
	}
	.row-check input {
		accent-color: var(--ink);
	}
	.part-line {
		display: flex;
		align-items: center;
		gap: 0.25rem;
		padding-left: 0.25rem;
	}
	.part-arrow {
		width: 0.9rem;
		flex-shrink: 0;
		color: var(--muted);
		font-size: 0.8rem;
	}
	.add-picture {
		border: 1px solid var(--border);
		border-radius: 4px;
		background: #fff;
		color: var(--ink);
		cursor: pointer;
		padding: 0.3rem;
	}
	.add-picture:disabled {
		opacity: 0.45;
		cursor: default;
	}
</style>
