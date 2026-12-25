// The studio's side of background removal: fetching the model on first use,
// running it on a picture's source and reporting how far along that is. The
// model code itself (src/lib/rstr2/cutout) is only loaded once someone asks
// for a cut-out, so the studio page does not carry it.

import type { Picture } from './picture.svelte';

export type CutoutPhase = 'idle' | 'download' | 'load' | 'run' | 'error';

/** below this the model saw nothing it would call a subject */
const UNSURE_PEAK = 0.5;

const abortError = (error: unknown): boolean =>
	error instanceof DOMException && error.name === 'AbortError';

export class CutoutJob {
	phase: CutoutPhase = $state('idle');
	/** download progress in bytes; total is 0 until the server names a size */
	loaded = $state(0);
	total = $state(0);
	/** what went wrong, in words for the pane; '' when nothing did */
	error = $state('');
	/** the last run found no clear subject: the cut may be patchy */
	unsure = $state(false);
	/** the model is already stored on this device; null until checked */
	cached: boolean | null = $state(null);
	/**
	 * Where a download comes from: the site's own copy of the files, or the
	 * public copies on other hosts. Null until a download has started.
	 */
	source: 'own' | 'upstream' | null = $state(null);
	/** the picture the job in flight is for */
	#picture: Picture | null = null;
	#controller: AbortController | null = null;

	get busy(): boolean {
		return this.phase === 'download' || this.phase === 'load' || this.phase === 'run';
	}

	/**
	 * Look up whether the model is on this device. Loads the small module
	 * that knows and asks the browser's cache: no request leaves the device.
	 */
	async probe() {
		if (this.cached !== null || typeof caches === 'undefined') return;
		try {
			const { isCutoutReady } = await import('$lib/rstr2/cutout/cutout');
			this.cached = await isCutoutReady();
		} catch {
			this.cached = false;
		}
	}

	/**
	 * Find the subject of a picture's source and store the matte on the
	 * picture. Resolves true when the matte is there, false when the job was
	 * cancelled, failed, or the picture got another source in the meantime.
	 */
	async run(picture: Picture): Promise<boolean> {
		const source = picture.sourceEl;
		if (!(source instanceof HTMLImageElement) || this.busy) return false;
		const controller = new AbortController();
		this.#controller = controller;
		this.#picture = picture;
		this.error = '';
		this.unsure = false;
		this.loaded = 0;
		this.total = 0;
		this.phase = this.cached ? 'load' : 'download';
		try {
			const { removeBackground, cutoutSource } = await import('$lib/rstr2/cutout/cutout');
			// a download is coming: say where from, in the note under the progress bar
			if (!this.cached) {
				this.source = await cutoutSource().catch(() => null);
				if (controller.signal.aborted) return false;
			}
			const result = await removeBackground(source, {
				signal: controller.signal,
				onProgress: (progress) => {
					if (controller.signal.aborted) return;
					this.phase = progress.phase;
					if (progress.phase === 'download') {
						this.loaded = progress.loaded ?? 0;
						this.total = progress.total ?? 0;
					}
				}
			});
			this.cached = true;
			// the picture moved on to another source while the model ran
			if (controller.signal.aborted || picture.sourceEl !== source) return false;
			picture.setMatte(result.alpha, result.size);
			// the model's strongest answer anywhere in the picture was still a "maybe"
			this.unsure = result.peak < UNSURE_PEAK;
			this.phase = 'idle';
			return true;
		} catch (error) {
			if (abortError(error) || controller.signal.aborted) {
				this.phase = 'idle';
				return false;
			}
			console.error('background removal failed', error);
			this.error =
				error instanceof Error && /fetch|network|load|404|403/i.test(error.message)
					? 'the model could not be downloaded. check your connection and try again.'
					: 'background removal did not work in this browser.';
			this.phase = 'error';
			return false;
		} finally {
			if (this.#controller === controller) {
				this.#controller = null;
				this.#picture = null;
			}
		}
	}

	/** the picture this job talked about is gone or has a new source */
	clearNotes() {
		this.unsure = false;
		if (this.phase === 'error') this.phase = 'idle';
		this.error = '';
	}

	/** stop a download or a run in flight; nothing half-done is kept */
	cancel() {
		this.#controller?.abort();
		this.#controller = null;
		this.#picture = null;
		if (this.busy) this.phase = 'idle';
	}

	/** cancel only if the job in flight belongs to this picture */
	cancelFor(picture: Picture) {
		if (this.#picture === picture) this.cancel();
	}
}
