<script lang="ts">
	// The pictures of the design as a strip of thumbnails: pick one to edit,
	// add another, copy, reorder or remove the one picked. Each thumbnail
	// shows that picture's own render, redrawn when a hatch pass finishes.
	// The order is the stack: further right is drawn later, on top.

	import { PAPER_COLOR, setInkStyle, strokeLayer } from '$lib/rstr2/draw';
	import type { Picture } from './picture.svelte';

	interface Props {
		pictures: Picture[];
		selectedId: string;
		/** adding, copying and reordering are off (a video has the stage to itself) */
		locked?: boolean;
		lockedTip?: string;
		onselect: (id: string) => void;
		onadd: () => void;
		onduplicate: (id: string) => void;
		onremove: (id: string) => void;
		onmove: (id: string, delta: number) => void;
	}

	const {
		pictures,
		selectedId,
		locked = false,
		lockedTip = '',
		onselect,
		onadd,
		onduplicate,
		onremove,
		onmove
	}: Props = $props();

	const THUMB_PX = 112; // backing store of a thumbnail, twice its css size

	const selectedIndex = $derived(pictures.findIndex((picture) => picture.id === selectedId));

	// removing takes two clicks: the first one arms the button for a moment
	let removeArmed = $state(false);
	let armTimer: ReturnType<typeof setTimeout> | undefined;
	const remove = () => {
		clearTimeout(armTimer);
		if (!removeArmed) {
			removeArmed = true;
			armTimer = setTimeout(() => (removeArmed = false), 2500);
			return;
		}
		removeArmed = false;
		onremove(selectedId);
	};
	$effect(() => {
		// another picture picked: the armed button was about the one before
		if (selectedId) removeArmed = false;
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

<div class="strip" role="group" aria-label="pictures in this plot">
	{#each pictures as picture, index (picture.id)}
		<button
			class="tile"
			class:selected={picture.id === selectedId}
			aria-pressed={picture.id === selectedId}
			aria-label={`picture ${index + 1}${picture.inputName ? `: ${picture.inputName}` : ''}`}
			title={picture.cutout.invert
				? `picture ${index + 1}, a background: click to edit its settings`
				: `picture ${index + 1}: click to edit its settings`}
			onclick={() => onselect(picture.id)}
		>
			{#if picture.inputImage && !picture.hatchReady}
				<img src={picture.inputImage} alt="" draggable="false" />
			{/if}
			<canvas class:hidden={!picture.hatchReady} use:thumb={picture}></canvas>
			<span class="badge">{index + 1}</span>
			{#if picture.cutout.invert}
				<span class="tag">bg</span>
			{/if}
		</button>
	{/each}
	<button
		class="tile add"
		onclick={onadd}
		disabled={locked}
		aria-label="add a picture"
		title={locked ? lockedTip : 'add another picture to this plot'}
	>
		+
	</button>
</div>
{#if pictures.length > 1}
	<div class="actions">
		<button
			class="act"
			onclick={() => onduplicate(selectedId)}
			disabled={locked}
			title="copy this picture: same image, same settings, placed next to it"
		>
			⧉ copy
		</button>
		<button
			class="act"
			onclick={() => onmove(selectedId, -1)}
			disabled={locked || selectedIndex <= 0}
			aria-label="move this picture one step down in the stack"
			title="one step down: pictures further left are drawn first, underneath"
		>
			◂
		</button>
		<button
			class="act"
			onclick={() => onmove(selectedId, 1)}
			disabled={locked || selectedIndex < 0 || selectedIndex >= pictures.length - 1}
			aria-label="move this picture one step up in the stack"
			title="one step up: pictures further right are drawn later, on top"
		>
			▸
		</button>
		<button
			class="act remove"
			class:armed={removeArmed}
			onclick={remove}
			aria-label={removeArmed ? 'click again to remove this picture' : 'remove this picture'}
			title={removeArmed
				? 'click again to remove this picture and its settings from the plot'
				: 'remove this picture from the plot'}
		>
			{removeArmed ? 'remove?' : '✕'}
		</button>
	</div>
{:else}
	<div class="actions">
		<button
			class="act"
			onclick={() => onduplicate(selectedId)}
			disabled={locked}
			title={locked
				? lockedTip
				: 'copy this picture: same image, same settings, placed next to it on a page'}
		>
			⧉ copy
		</button>
	</div>
{/if}

<style>
	.strip {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
	}
	.tile {
		position: relative;
		width: 56px;
		height: 56px;
		padding: 0;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: #fff;
		cursor: pointer;
		overflow: hidden;
		display: flex;
		align-items: center;
		justify-content: center;
		color: var(--muted);
		flex-shrink: 0;
	}
	.tile.selected {
		border-color: var(--ink);
		box-shadow: 0 0 0 1px var(--ink);
	}
	.tile:focus-visible {
		outline: 2px solid var(--muted);
		outline-offset: 2px;
	}
	.tile img,
	.tile canvas {
		max-width: 100%;
		max-height: 100%;
		display: block;
	}
	.tile canvas.hidden {
		display: none;
	}
	.tile.add {
		border-style: dashed;
		font-size: 1.3rem;
		line-height: 1;
	}
	.tile.add:hover:not(:disabled) {
		border-color: var(--ink);
		color: var(--ink);
	}
	.tile:disabled {
		opacity: 0.45;
		cursor: default;
	}
	.badge {
		position: absolute;
		left: 3px;
		top: 3px;
		min-width: 1.05rem;
		padding: 0 0.2rem;
		border-radius: 999px;
		background: var(--ink);
		color: #fff;
		font-family: 'mono-bold', monospace;
		font-size: 0.6rem;
		line-height: 1.05rem;
		text-align: center;
	}
	.tag {
		position: absolute;
		right: 3px;
		bottom: 3px;
		padding: 0 0.22rem;
		border-radius: 3px;
		background: rgba(255, 255, 255, 0.9);
		color: var(--ink);
		font-family: 'mono-bold', monospace;
		font-size: 0.55rem;
		line-height: 0.9rem;
	}
	.actions {
		display: flex;
		gap: 0.3rem;
		margin-top: 0.4rem;
	}
	.act {
		border: 1px solid var(--border);
		background: #fff;
		border-radius: 4px;
		cursor: pointer;
		padding: 0.15rem 0.45rem;
		color: var(--ink);
		/* the app's button rule sets its size with !important */
		font-size: 0.66rem !important;
	}
	.act:disabled {
		opacity: 0.4;
		cursor: default;
	}
	.act.remove {
		margin-left: auto;
	}
	.act.remove:hover:not(:disabled),
	.act.remove.armed {
		border-color: #c53030;
		color: #c53030;
	}
</style>
