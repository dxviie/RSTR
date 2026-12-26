<script lang="ts">
	// Help page: a compact reference of every setting and feature in the
	// studio (plus prep and classic). Descriptions mirror the in-app
	// tooltips — hover any control in the app for the same hint in place.

	interface HelpSection {
		/** anchor id of the section (or the h1, for overview) */
		id: string;
		/** label in the legend and the on-this-page panel */
		title: string;
		/** studio-screenshot number + dot color — only the studio sections */
		num?: number;
		color?: string;
		/** legend blurb (studio sections only) */
		blurb?: string;
	}

	// One entry per page section, in DOCUMENT order — drives the on-this-page
	// panel and the scroll spy. The numbered legend under the screenshot
	// renders the studio subset in numeric order; numbers and colors mirror
	// the annotated screenshot.
	const SECTIONS: HelpSection[] = [
		{ id: 'overview', title: 'overview' },
		{ id: 'dice', title: 'dice, reset & locks' },
		{
			id: 'image',
			title: 'layers & adjust',
			num: 1,
			color: '#e63946',
			blurb: 'your pictures, and the tuning of each before tracing.'
		},
		{
			id: 'video',
			title: 'video',
			num: 2,
			color: '#8338ec',
			blurb: 'frame rate and export window, shown while a video is loaded.'
		},
		{
			id: 'segmentation',
			title: 'segmentation',
			num: 3,
			color: '#3a86ff',
			blurb: 'how the image is carved into tonal regions.'
		},
		{
			id: 'lines',
			title: 'lines',
			num: 4,
			color: '#00b4d8',
			blurb: 'pen width, how ink turns into line spacing, and the optional hand-drawn wobble.'
		},
		{
			id: 'presets',
			title: 'presets',
			num: 5,
			color: '#fb8500',
			blurb: 'apply a built-in look, or save and share your own.'
		},
		{
			id: 'pens',
			title: 'pens',
			num: 6,
			color: '#06a77d',
			blurb: 'one card per pen, with its color, channel, hatch angles and overrides.'
		},
		{
			id: 'export',
			title: 'export',
			num: 7,
			color: '#8b4513',
			blurb: 'output width or a fixed page format, and the SVG, PNG and frame-sequence downloads.'
		},
		{
			id: 'stats',
			title: 'stats',
			num: 8,
			color: '#ff2aa6',
			blurb: 'render numbers and the estimated plot time.'
		},
		{ id: 'prep', title: 'prep' },
		{ id: 'classic', title: 'classic' },
		{ id: 'good-to-know', title: 'good to know' }
	];

	const mapSections = SECTIONS.filter((section) => section.num).sort(
		(a, b) => (a.num ?? 0) - (b.num ?? 0)
	);

	// Scroll spy for the panel: the last section whose top has passed the
	// reading line (a quarter down the viewport) is the active one; pinned to
	// the very end of the page, the final section wins even when it is too
	// short to ever reach that line.
	let activeSection = $state('overview');
	$effect(() => {
		let raf = 0;
		const update = () => {
			raf = 0;
			const line = window.innerHeight * 0.25;
			let current = SECTIONS[0].id;
			for (const section of SECTIONS) {
				const el = document.getElementById(section.id);
				if (el && el.getBoundingClientRect().top <= line) current = section.id;
			}
			if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) {
				current = SECTIONS[SECTIONS.length - 1].id;
			}
			activeSection = current;
		};
		const schedule = () => {
			if (!raf) raf = requestAnimationFrame(update);
		};
		update();
		window.addEventListener('scroll', schedule, { passive: true });
		window.addEventListener('resize', schedule);
		return () => {
			cancelAnimationFrame(raf);
			window.removeEventListener('scroll', schedule);
			window.removeEventListener('resize', schedule);
		};
	});
</script>

<svelte:head>
	<title>RSTR help: what every setting does</title>
	<meta
		name="description"
		content="What every RSTR setting does: picture layers, image adjustments, segmentation, lines, pens, presets, export and plot time, plus the prep tool and the classic app."
	/>
</svelte:head>

<div class="help">
	<h1 id="overview">help</h1>
	<nav class="toc" aria-label="on this page">
		<div class="toc-title">on this page</div>
		<ol>
			{#each SECTIONS as section (section.id)}
				<li>
					<a
						href="#{section.id}"
						class:active={activeSection === section.id}
						style={section.color ? `--c: ${section.color}` : ''}
					>
						{#if section.num}
							<span class="toc-dot">{section.num}</span>
						{:else}
							<span class="toc-gap"></span>
						{/if}
						<span>{section.title}</span>
					</a>
				</li>
			{/each}
		</ol>
	</nav>
	<p class="intro">
		The <a href="/studio">studio</a> turns images into line art: pictures and their settings on the left,
		the render in the middle, pens and export on the right. Every control has a tooltip (hover, or long-press
		on touch). This page is the longer version.
	</p>

	<figure class="shot">
		<a href="/help/studio-sections.webp" target="_blank" rel="noopener">
			<img
				src="/help/studio-sections.webp"
				alt="the RSTR studio on desktop with its sections outlined and numbered: 1 layers and adjustments, 2 video, 3 segmentation and 4 lines on the left, 5 presets, 6 pens, 7 export and 8 stats on the right, the render in the middle"
				width="2000"
				height="1450"
			/>
		</a>
	</figure>
	<ol class="map">
		{#each mapSections as section (section.id)}
			<li style="--c: {section.color}">
				<span class="map-dot">{section.num}</span>
				<span>
					<a class="map-title" href="#{section.id}"><strong>{section.title}</strong></a>: {section.blurb}
				</span>
			</li>
		{/each}
	</ol>

	<section id="dice">
		<h2>dice, reset & locks</h2>
		<p class="section-note">
			Each section has its own tools in its title. They only touch that section.
		</p>
		<dl>
			<dt>dice</dt>
			<dd>Rolls segmentation, lines or pens and leaves the rest alone.</dd>
			<dt>undo</dt>
			<dd>
				Steps back through rolls and resets, one at a time. Gone once you change the section by
				hand.
			</dd>
			<dt>reset</dt>
			<dd>Back to the preset or settings file you last applied. Adjust has one too.</dd>
			<dt>locks</dt>
			<dd>
				Click a setting's name to lock it: dice and reset skip it. You can still change it by hand,
				and a preset still replaces it. Pen width starts locked. Locks are remembered in this
				browser.
			</dd>
			<dt>pens dice options</dt>
			<dd>
				What a roll may change: inks, channels, angles, line overrides, pen count. "Only pen sets
				that exist" takes inks, channels and pen width from a built-in preset, so the result is
				plottable with real pens.
			</dd>
		</dl>
	</section>

	<section id="image">
		<h2>layers & adjust</h2>
		<dl>
			<dt>layers</dt>
			<dd>
				The pictures in the plot, top of the stack first. Click a row to select a picture. The
				sections below show its settings.
			</dd>
			<dt>replace / drop</dt>
			<dd>
				<em>⇄ replace</em> loads another image or video for the selected picture. Dropping one on the
				render works too. Nothing is uploaded.
			</dd>
			<dt>several pictures</dt>
			<dd>
				<em>+ add picture</em> adds an image, <em>⧉ copy</em> duplicates the selected one,
				<em>✕</em> removes on the second click. Each picture has its own crop and settings, and presets
				and dice work on the selected one. All share one page, so an output format is always on. Not with
				video.
			</dd>
			<dt>order</dt>
			<dd>
				The top row is drawn last, on top. <em>▲ ▼</em> reorder. A background moves with its subject.
			</dd>
			<dt>hides what lies under it</dt>
			<dd>
				A picture covers the lines of the pictures below it, like a sheet of paper. Untick to draw
				lines over lines.
			</dd>
			<dt>the eye</dt>
			<dd>Hold it to see the input with the adjustments applied.</dd>
			<dt>brightness / contrast</dt>
			<dd>Brighten or darken the image, and push contrast around mid grey, before segmentation.</dd>
			<dt>gamma / key</dt>
			<dd>Midtone curve. Above 1 lifts the midtones, below 1 keys them down.</dd>
			<dt>saturation</dt>
			<dd>Uniform color saturation; 0 turns the input greyscale.</dd>
			<dt>vibrance</dt>
			<dd>
				Saturation boost weighted towards muted colors, so it won't blow out what's already vivid.
			</dd>
			<dt>remove background</dt>
			<dd>
				Keeps the subject of a still image and leaves the rest bare. Runs in your browser, so the
				image stays on your device. First use downloads about 100 MB. Needs about a gigabyte of
				memory while it runs, which can be too much for an older phone. Not for video.
			</dd>
			<dt>edge</dt>
			<dd>
				Where the cut runs through the subject's soft rim. Lower keeps more fringe (hair, fur),
				higher cuts closer.
			</dd>
			<dt>background</dt>
			<dd>
				<em>Blank paper</em> draws nothing where the background was. <em>Its own style</em> keeps it as
				a second picture under the subject, with its own pens and settings. The two share crop, edge and
				place on the page.
			</dd>
			<dt>transparent images</dt>
			<dd>
				Transparent parts of a PNG or WebP get no lines. Neither does paper the image doesn't reach
				on a page format.
			</dd>
			<dt>zoom in</dt>
			<dd>
				Scroll or pinch to zoom on the render, drag to pan, double-click to zoom in on a spot. Two
				fingers on touch. Display only: exports always hold the whole sheet. Double-click again or
				<em>⛶ fit</em> to see everything.
			</dd>
			<dt>reposition</dt>
			<dd>
				Press R or the arrows button on the render. Drag to move the input, scroll to zoom, alt/⌥ +
				scroll to rotate. On touch: drag, pinch and twist with two fingers. The framing carries into
				every export. Double-click or <em>⛶ full image</em> resets it. Esc or R goes back to zooming.
			</dd>
			<dt>place on a page</dt>
			<dd>
				With an output format on, reposition moves the whole picture on the page: drag to move,
				scroll or pull a corner to size, alt/⌥ + scroll or the round handle to turn. Arrow keys
				nudge by 1 mm, 10 mm with shift. <em>⛶ fit page</em> resets. Double-click the picture, or use
				the crop button, to reframe the image inside its outline. Esc steps back.
			</dd>
		</dl>
	</section>

	<section id="video">
		<h2>video</h2>
		<dl>
			<dt>supported formats</dt>
			<dd>
				Whatever your browser can decode. MP4 (H.264) and WebM work everywhere. HEVC (H.265), like
				the .mov files phones record, often doesn't: convert it first with QuickTime,
				<a href="https://handbrake.fr" target="_blank" rel="noopener">HandBrake</a> or
				<code>ffmpeg -i input.mov -c:v libx264 -pix_fmt yuv420p output.mp4</code>.
			</dd>
			<dt>output fps</dt>
			<dd>Frame rate the video is sampled at. Lower means fewer, smaller files.</dd>
			<dt>frames</dt>
			<dd>
				The exported frame window (first – last), shaded on the timeline. Scrub or step to preview
				any frame.
			</dd>
			<dt>frame sequence export</dt>
			<dd>
				Renders every frame in the window into one zip: SVGs, images (png, jpeg or webp), or both.
			</dd>
		</dl>
	</section>

	<section id="segmentation">
		<h2>segmentation</h2>
		<p class="section-note">
			Carves the image into regions of similar tone. The lines fill those regions.
		</p>
		<dl>
			<dt>algorithm</dt>
			<dd>
				<em>Watershed</em> follows tonal basins, <em>posterize</em> bands intensities,
				<em>k-means</em> clusters them, and <em>SLIC</em> carves compact superpixels.
			</dd>
			<dt>resolution</dt>
			<dd>Sampling grid resolution. More cells means more detail and slower renders.</dd>
			<dt>smoothing</dt>
			<dd>Blur passes before segmentation. Higher means fewer, larger regions.</dd>
			<dt>superpixel size / compactness</dt>
			<dd>
				SLIC only: superpixel spacing in grid cells, and how strictly they stay grid-like versus
				following image detail.
			</dd>
			<dt>tolerance</dt>
			<dd>Maximum intensity difference for merging adjacent regions.</dd>
			<dt>min region size</dt>
			<dd>Regions with fewer cells merge into a neighbour.</dd>
		</dl>
	</section>

	<section id="lines">
		<h2>lines</h2>
		<dl>
			<dt>pen width (mm)</dt>
			<dd>Physical line width used for rendering and spacing math. Pens can override it.</dd>
			<dt>ink gamma</dt>
			<dd>Perceptual weight on ink intensity before it becomes line spacing.</dd>
			<dt>ink boost</dt>
			<dd>Coverage multiplier. Above 1 pushes dark regions into overlapping lines.</dd>
			<dt>ink threshold</dt>
			<dd>
				The band of ink a region must fall in to be hatched. Regions below the low bound or above
				the high bound stay empty. Narrow it from both ends to isolate the midtones.
			</dd>
			<dt>spacing (mm)</dt>
			<dd>Min–max line spacing. Dense where the image is dark, sparse where it's light.</dd>
		</dl>
		<figure class="shot">
			<a href="/help/hand-drawn.webp" target="_blank" rel="noopener">
				<img
					src="/help/hand-drawn.webp"
					alt="the same render region twice: hand-drawn off on the left with perfectly straight hatch lines, hand-drawn on at right with organic wavy lines"
					width="2000"
					height="1250"
					loading="lazy"
				/>
			</a>
		</figure>
		<dl>
			<dt>hand-drawn lines</dt>
			<dd>
				Swaps the straight hatch lines for wobbly, hand-drawn-looking ones, in the preview and every
				export. Plots take a bit longer. The same settings always draw the same squiggles.
			</dd>
			<dt>squiggle (mm)</dt>
			<dd>
				How far a line may wander from straight. Endpoints stay exact, so regions keep their shape.
			</dd>
			<dt>wave (mm)</dt>
			<dd>Distance between direction changes. Short is a nervous scribble, long is lazy waves.</dd>
			<dt>variation</dt>
			<dd>Another wobble pattern of the same character. The small dice picks one for you.</dd>
		</dl>
	</section>

	<section id="presets">
		<h2>presets</h2>
		<dl>
			<dt>presets</dt>
			<dd>
				Apply a built-in look, or save your own under a name (kept in this browser). A preset
				carries the look only: output width and margin stay yours.
			</dd>
			<dt>export / import .json</dt>
			<dd>Move settings between browsers or share them as a small JSON file.</dd>
		</dl>
	</section>

	<section id="pens">
		<h2>pens</h2>
		<dl>
			<dt>pen basics</dt>
			<dd>
				One card per pen: color, name, on/off and order (▲▼, drawn top to bottom). The name becomes
				the layer label in the SVG.
			</dd>
			<dt>channel</dt>
			<dd>
				What drives the pen's ink: cyan / magenta / yellow, key / darkness, red / green / blue, or
				(inverted) luminance. "Match pen color" derives it from the pen's color.
			</dd>
			<dt>angle min / max</dt>
			<dd>Hatch direction range. Each region picks its own angle within it.</dd>
			<dt>overrides</dt>
			<dd>
				Pen width, threshold band, spacing, ink gamma and ink boost, per pen. Empty fields inherit
				the lines values. "Clear overrides" resets them.
			</dd>
		</dl>
	</section>

	<section id="export">
		<h2>export</h2>
		<dl>
			<dt>width (mm)</dt>
			<dd>Physical output width. Height follows the image. Presets and dice never touch it.</dd>
			<dt>output format</dt>
			<dd>
				A fixed sheet to compose on: A6–A3 toggles, or more sizes from the list (A2–A0, B-series,
				US, squares, AxiDraw beds, custom). The export becomes exactly that page, with the image
				fitted inside the margins. Move it from there (see <em>place on a page</em>). ⇄ flips the
				sheet. A plot of several pictures always has a format.
			</dd>
			<dt>margin (mm)</dt>
			<dd>
				With a format on, a band this wide along the sheet's edge stays clear of ink. Default 10 mm,
				0 turns it off.
			</dd>
			<dt>↓ SVG</dt>
			<dd>
				A plottable SVG with one layer group per pen. With several pictures, pens that share an ink
				and width go into one group. The settings are stored in the file.
			</dd>
			<dt>↓ PNG</dt>
			<dd>The current render as an image, for screens, sharing and regular printing.</dd>
			<dt>⚡ order this plot</dt>
			<dd>
				No plotter? I'll plot it for you. Real pens on paper, shipped with tracking, shipping
				included. Limited to the inks in the built-in presets and sizes up to A3. The order carries
				only the exported SVG, never your image, and I use it for nothing but making your plot.
			</dd>
		</dl>
	</section>

	<section id="stats">
		<h2>stats & plot time</h2>
		<dl>
			<dt>grid / regions / lines / render</dt>
			<dd>
				Sampling grid size, tonal regions found, hatch lines drawn, and how long the render took.
			</dd>
			<dt>plot time</dt>
			<dd>
				Estimated time on an AxiDraw-style machine, using saxi's motion model. Hover for the per-pen
				breakdown.
			</dd>
			<dt>plotter settings</dt>
			<dd>
				The motion profile behind the estimate: speeds, accelerations, cornering, pen lift/drop
				pauses and the join radius (lines closer than this are drawn without a pen lift). Match it
				to your machine, or reset to saxi's defaults.
			</dd>
		</dl>
	</section>

	<section id="prep">
		<h2>prep</h2>
		<figure class="shot">
			<a href="/help/prep.webp" target="_blank" rel="noopener">
				<img
					src="/help/prep.webp"
					alt="the prep tool on desktop, with a studio export placed on an A3 page inside the paper outline, calibration block and page boundary"
					width="2000"
					height="1250"
					loading="lazy"
				/>
			</a>
		</figure>
		<p class="section-note">
			The plot prep tool at <a href="/prep">/prep</a> takes an exported SVG and dresses it up for the
			machine.
		</p>
		<dl>
			<dt>output page</dt>
			<dd>
				Page size and orientation the plotter will see. Drag the artwork, or use the offsets, to
				place it.
			</dd>
			<dt>multiple SVGs</dt>
			<dd>
				Drop several same-size SVGs, a folder, or the studio's frame-sequence zip. Prep lays the
				frames out as a grid over as many pages as needed, merges matching layers, numbers each
				frame in plottable digits and exports a zip with one SVG per page.
			</dd>
			<dt>paper outline</dt>
			<dd>
				Marks where to place the paper. Size it to the artwork or a fixed format, add a margin, and
				draw it as a rectangle, corner marks or crosses.
			</dd>
			<dt>calibration markers</dt>
			<dd>
				Rulers, a verify circle and one line pair per pen, so multi-pen plots line up. Drag the
				block anywhere.
			</dd>
			<dt>page boundary</dt>
			<dd>A rectangle around the full output page.</dd>
			<dt>frame template file</dt>
			<dd>
				Multi-frame exports only. Adds a <code>…_frame-template.svg</code> to the zip, with one
				<code>frame-N</code> rectangle per grid cell.
				<a href="https://tools.d17e.dev/tool/framesheet-studio" target="_blank" rel="noopener"
					>Framesheet Studio</a
				>
				uses it with photos of the plotted pages to rebuild the animation. Not a plot file.
			</dd>
			<dt>add reversed layers</dt>
			<dd>
				Duplicates every layer with its lines running backwards, so each line is plotted twice for
				denser ink.
			</dd>
			<dt>export SVG</dt>
			<dd>Downloads the decorated SVG with everything on its own (Inkscape-compatible) layer.</dd>
		</dl>
	</section>

	<section id="classic">
		<h2>classic</h2>
		<figure class="shot">
			<a href="/help/classic.webp" target="_blank" rel="noopener">
				<img
					src="/help/classic.webp"
					alt="the classic app on desktop, with a finished multi-color line render next to its resolution, grouping and fill controls"
					width="2000"
					height="1468"
					loading="lazy"
				/>
			</a>
		</figure>
		<p class="section-note">
			The original RSTR lives on at <a href="/classic">/classic</a>, kept around for nostalgia and
			because it still makes nice plots. One image, one layer, multiple pens. The algorithm that
			started all this.
		</p>
	</section>

	<section id="good-to-know">
		<h2>good to know</h2>
		<dl>
			<dt>private by design</dt>
			<dd>
				Images, videos and settings never leave your device. One exception: ordering a plot sends
				the exported SVG, the lines to draw, never your image. I use it for nothing but making that
				plot.
			</dd>
			<dt>works offline</dt>
			<dd>RSTR is an installable web app. Once visited, it works without a connection.</dd>
			<dt>settings persistence</dt>
			<dd>
				This browser remembers your settings once you edit one or roll a dice. Until then, every
				visit opens on a random built-in preset.
			</dd>
			<dt>real ink colors</dt>
			<dd>
				The pens dice draws from real fountain-pen inks, so a roll lands on colors you can plot
				with:
				<a href="https://www.de-atramentis.com/en/Artist-ink-/" target="_blank" rel="noopener"
					>De Atramentis</a
				>,
				<a href="https://www.octopus-fluids.de/en/write-draw-inks" target="_blank" rel="noopener"
					>Octopus Fluids</a
				>
				and
				<a href="https://www.rohrer-klingner.de/en/en_home/" target="_blank" rel="noopener"
					>Rohrer &amp; Klingner</a
				>.
			</dd>
		</dl>
	</section>
</div>

<style>
	.help {
		width: 100%;
		max-width: 46rem;
		padding: 2.5rem 1.5rem 4rem;
		color: var(--ink);
	}

	h1 {
		font-family: 'mono-bold', monospace;
		font-size: 1.8rem;
		margin: 0 0 1rem;
	}

	.intro {
		font-family: 'serif-text', serif;
		line-height: 1.65;
		color: var(--ink-soft, #2d3748);
		margin: 0 0 1.5rem;
	}

	/* ------------------------------------------- screenshots & legend */

	.shot {
		margin: 0 0 1rem;
	}

	.shot img {
		display: block;
		width: 100%;
		height: auto;
		border: 1px solid var(--border-c);
		border-radius: 10px;
		box-shadow: 0 2px 10px rgba(96, 115, 159, 0.14);
	}

	section .shot {
		margin: 0.25rem 0 1rem;
	}

	.map {
		list-style: none;
		margin: 0 0 1rem;
		padding: 0;
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.55rem 1.75rem;
	}

	.map li {
		display: flex;
		align-items: flex-start;
		gap: 0.6rem;
		font-family: 'serif-text', serif;
		font-size: 0.92rem;
		line-height: 1.5;
		color: var(--ink-soft, #2d3748);
	}

	.map-dot {
		flex-shrink: 0;
		width: 1.35rem;
		height: 1.35rem;
		margin-top: 0.1rem;
		border-radius: 50%;
		background: var(--c);
		color: #fff;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-family: 'mono-bold', monospace;
		font-size: 0.75rem;
	}

	.map strong {
		font-family: 'mono-bold', monospace;
		font-weight: normal;
		font-size: 0.8rem;
	}

	/* the legend titles link to their section — the site's dashed link style
	   provides the affordance */
	.map-title {
		color: inherit;
	}

	section {
		padding: 1.75rem 0;
		border-top: 1px solid var(--border-c);
	}

	/* anchor targets land just below the sticky top bar */
	section,
	h1 {
		scroll-margin-top: 3.5rem;
	}

	@media (prefers-reduced-motion: no-preference) {
		:global(html) {
			scroll-behavior: smooth;
		}
	}

	/* ------------------------------------------- on-this-page panel */

	/* Fixed beside the centered column on desktop, absent elsewhere — the
	   legend anchors cover navigation on small screens. */
	.toc {
		display: none;
	}

	@media (min-width: 1200px) {
		.toc {
			display: block;
			position: fixed;
			top: 5.5rem;
			/* right of the 46rem content column, 1rem off its padded edge */
			left: calc(50vw + 24rem);
			width: 11.5rem;
			max-height: calc(100vh - 7rem);
			overflow-y: auto;
		}

		.toc-title {
			font-family: 'mono-bold', monospace;
			font-size: 0.68rem;
			text-transform: uppercase;
			letter-spacing: 0.08em;
			color: var(--muted-c);
			margin: 0 0 0.6rem;
			padding-left: 0.5rem;
		}

		.toc ol {
			list-style: none;
			margin: 0;
			padding: 0;
		}

		.toc li + li {
			margin-top: 0.15rem;
		}

		.toc a {
			display: flex;
			align-items: center;
			gap: 0.5rem;
			padding: 0.2rem 0.5rem;
			border: none;
			border-left: 2px solid transparent;
			border-radius: 0 4px 4px 0;
			font-family: 'mono-light', monospace;
			font-size: 0.78rem;
			color: var(--muted-c);
		}

		.toc a:hover {
			color: var(--ink);
			border-left-color: var(--border-c);
		}

		.toc a.active {
			color: var(--ink);
			border-left-color: var(--ink);
			background: var(--muted-light);
		}

		.toc-dot,
		.toc-gap {
			flex-shrink: 0;
			width: 1rem;
		}

		.toc-dot {
			height: 1rem;
			border-radius: 50%;
			background: var(--c, var(--muted-c));
			color: #fff;
			display: inline-flex;
			align-items: center;
			justify-content: center;
			font-family: 'mono-bold', monospace;
			font-size: 0.6rem;
		}
	}

	h2 {
		font-family: 'mono-bold', monospace;
		font-size: 1.05rem;
		margin: 0 0 0.75rem;
	}

	.section-note {
		font-family: 'serif-text', serif;
		line-height: 1.6;
		color: var(--muted-c);
		margin: 0 0 0.75rem;
	}

	dl {
		margin: 0;
		display: grid;
		grid-template-columns: 11rem 1fr;
		gap: 0.6rem 1.25rem;
	}

	dt {
		font-family: 'mono-bold', monospace;
		font-size: 0.8rem;
		padding-top: 0.1rem;
	}

	dd {
		margin: 0;
		font-family: 'serif-text', serif;
		font-size: 0.92rem;
		line-height: 1.55;
		color: var(--ink-soft, #2d3748);
	}

	em {
		font-style: italic;
	}

	dd code {
		font-family: 'mono-light', monospace;
		font-size: 0.72rem;
		overflow-wrap: anywhere;
	}

	@media (max-width: 640px) {
		.map {
			grid-template-columns: 1fr;
		}

		dl {
			grid-template-columns: 1fr;
			gap: 0.15rem;
		}

		dd {
			margin-bottom: 0.75rem;
		}
	}
</style>
