// Messages between the page and the cutout worker. Types only.

import type { CutoutProvider } from './assets';

export type WorkerRequest =
	| { type: 'probe'; id: number }
	| {
			type: 'load';
			id: number;
			/** which runtime build the bytes below are */
			provider: CutoutProvider;
			glue: ArrayBuffer;
			binary: ArrayBuffer;
			model: ArrayBuffer;
	  }
	| { type: 'run'; id: number; rgba: ArrayBuffer; size: number }
	| { type: 'dispose'; id: number };

export type WorkerReply =
	| { type: 'probed'; id: number; provider: CutoutProvider }
	| {
			type: 'loaded';
			id: number;
			provider: CutoutProvider;
			ms: number;
			/** why the GPU was given up on, when it was */
			note?: string;
	  }
	| {
			type: 'result';
			id: number;
			alpha: ArrayBuffer;
			provider: CutoutProvider;
			ms: number;
			peak: number;
			note?: string;
	  }
	| { type: 'disposed'; id: number }
	| { type: 'error'; id: number; message: string };
