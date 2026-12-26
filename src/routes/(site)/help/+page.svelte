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
			blurb: 'the pictures of the plot, and the tuning of each before tracing.'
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
		The <a href="/studio">studio</a> is where images become line art. The left pane loads and tunes the
		image, the middle shows the render, and the right pane handles pens and exports. Every control in
		the app has a tooltip: hover it, or long-press on a touch screen, for a hint in place. This page is
		the longer version.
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
			Every settings section carries its own tools in its title. They only ever touch that section,
			so you can reroll the lines and keep the pens you like.
		</p>
		<dl>
			<dt>dice</dt>
			<dd>
				Segmentation, lines and pens each have a dice. It rolls that section and leaves the rest of
				your look alone.
			</dd>
			<dt>undo</dt>
			<dd>
				Shows up after a roll or a reset and steps back through them, one at a time. It goes away
				once you change something in the section by hand.
			</dd>
			<dt>reset</dt>
			<dd>
				Shows up when a section has drifted from where the look started, and puts it back there. The
				start is the preset or settings file you last applied. The image adjustments have a reset
				too.
			</dd>
			<dt>locks</dt>
			<dd>
				Click the name of a segmentation or lines setting to lock it. A padlock appears next to it,
				and the dice and reset leave it alone. You can still change it by hand, and applying a
				preset still replaces it. Pen width starts out locked, because it's the pen in your plotter.
				Locks are remembered in this browser.
			</dd>
			<dt>pens dice options</dt>
			<dd>
				The button next to the pens dice picks what a roll may change: inks, channels, angles, line
				overrides and the pen count. "Only pen sets that exist" takes the inks, channels and pen
				width from a built-in preset instead, so the result stays plottable with pens that are
				really out there.
			</dd>
		</dl>
	</section>

	<section id="image">
		<h2>layers & adjust</h2>
		<dl>
			<dt>layers</dt>
			<dd>
				The list at the top of the left column holds the pictures of the plot, one row each, with
				the top of the stack first. A plot starts with one. Click a row to select that picture: its
				row opens, and the sections below it show that picture's settings.
			</dd>
			<dt>replace / drop</dt>
			<dd>
				<em>⇄ replace</em> in the selected row loads another image or video from your device for that
				picture. You can also drop one straight onto the render. Nothing is uploaded. It all runs in your
				browser.
			</dd>
			<dt>transparent images</dt>
			<dd>
				A PNG or WebP with a see-through background keeps its shape. Where the image is transparent,
				RSTR draws nothing at all, with any pen, and the lines end exactly at the edge of what is
				there. The same goes for any paper the input does not reach: beside an image that sits
				inside a page format, or past the corners of a rotated crop.
			</dd>
			<dt>remove background</dt>
			<dd>
				Draws only the subject of a still image and leaves the rest as bare paper, like a
				transparent image would. A model finds the subject. It runs in your browser, so the image
				stays on your device like everything else here. The first time, the model has to be fetched:
				about 100 MB, with a bar that shows the download and a ✕ that stops it. After that it is
				kept on your device and works offline. Finding the subject takes from a few seconds to about
				half a minute, depending on the device, and needs a good gigabyte of memory while it runs,
				which can be too much for an older phone. Turning the switch off brings the whole image
				back, and turning it on again is instant. A new image starts with it off. Not available for
				video.
			</dd>
			<dt>edge</dt>
			<dd>
				Where the cut runs through the soft rim of the subject. Lower keeps more of the fringe
				(hair, fur, soft shadows), higher cuts closer in. While you move it, the render shows the
				image with the removed part washed out. The lines end at the cut itself, pixel for pixel,
				whatever the segmentation resolution. Moving or zooming the image with reposition keeps the
				cut-out in place on the subject.
			</dd>
			<dt>background</dt>
			<dd>
				What happens to the part that was cut away. <em>Blank paper</em> draws nothing there.
				<em>Its own style</em> keeps the background as a picture of its own, right under the
				subject: the same image, cut from the other side. It shows up in the layers list as
				<em>its background</em>, tucked under the subject, and has settings of its own, so the
				background can take other pens, another line direction or a coarser segmentation than the
				subject. The two halves share crop, edge and place on the page. Move or crop either one and
				the other follows. Like any second picture it needs an output format, and one is turned on
				if none was. Choosing
				<em>blank paper</em> again removes it, and so does the ✕ on its row.
			</dd>
			<dt>the eye</dt>
			<dd>
				Hold the eye in the title of <em>adjust</em> to peek at the input with the adjustments applied.
			</dd>
			<dt>zoom in</dt>
			<dd>
				Look at the lines up close, right on the render. Scroll to zoom on the cursor (a trackpad
				pinch works too), drag to move around, and double-click to zoom in on a spot. On a touch
				screen, pinch and drag with two fingers, while one finger keeps scrolling the page. Zooming
				only changes what you see. Nothing recomputes, the lines are redrawn sharp at the new size,
				and every export still holds the whole sheet. The zoom stays where it is while you change
				settings, so you can watch one spot react. Double-click again, or the <em>⛶ fit</em> chip that
				appears, to see the whole sheet.
			</dd>
			<dt>reposition</dt>
			<dd>
				To move the input inside the sheet, switch the render to reposition with the arrows button
				in its top left corner, or press R. Now drag to move the input, scroll to zoom on the cursor
				and alt/⌥ + scroll to rotate. On a touch screen, drag, pinch and twist with two fingers.
				While you reframe, the input gets a composition grid and an accent border along its own
				edge, so you can see where it ends even on a white background. Let go and the lines
				recompute for the new framing, which carries into every export (a video keeps one framing
				across all its frames). Double-click the render, or the <em>⛶ full image</em> chip that appears,
				to get the whole picture back. The magnifier button next to the arrows, R again or Esc takes you
				back to zooming.
			</dd>
			<dt>place on a page</dt>
			<dd>
				With an output format on, reposition works on the picture as a whole. Drag it to move it on
				the page. Scroll, or pull one of its corner handles, to size it. Alt/⌥ + scroll, or the
				round handle above its top edge, turns it, and it catches at every quarter turn. The arrow
				keys nudge it by 1 mm, by 10 mm with shift. On a touch screen, drag, pinch and twist with
				two fingers. Whatever ends up in the margin or off the page is left out of the plot. The
				<em>⛶ fit page</em> chip puts the picture back whole and centered. To change what the picture
				shows, double-click it or press the crop button next to the arrows: the same gestures then move,
				zoom and rotate the image inside its own outline, as they do without a format. Esc takes you one
				step back each time.
			</dd>
			<dt>several pictures</dt>
			<dd>
				<em>+ add picture</em> under the list adds another image, and so does dropping one on the
				render once there are two. <em>⧉ copy</em> duplicates the selected picture with everything
				it has. Pictures share one page, so the second picture turns an output format on if none
				was, and the format stays on while there is more than one. Click a picture in the list or on
				the render to select it. Each picture has its own crop, background removal, adjustments,
				segmentation, lines and pens. Those sections show the number of the picture they belong to,
				and presets, dice, reset and undo work on that picture only. Output width, format and margin
				belong to the sheet. The list reads like the stack: the top row lies on top and is drawn
				last. <em>▲ ▼</em> move a picture through that order, and a background moves along with its
				subject. A picture hides what lies under it, like one sheet of paper on another: the lines
				of the pictures below it stop at its edge. A cut-out or see-through image only hides where
				it is. Untick
				<em>hides what lies under it</em>
				in the selected row to draw both, lines over lines. <em>✕</em> removes a picture on the second
				click. A video takes the plot for itself and cannot be combined with other pictures.
			</dd>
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
		</dl>
	</section>

	<section id="video">
		<h2>video</h2>
		<dl>
			<dt>supported formats</dt>
			<dd>
				Whatever your browser can decode. MP4 (H.264) and WebM play everywhere. HEVC (H.265) videos,
				like the .mov recordings phones make, don't decode in many browsers, and the studio tells
				you when that happens. Convert those to MP4 (H.264) first with QuickTime's export,
				<a href="https://handbrake.fr" target="_blank" rel="noopener">HandBrake</a>, or
				<code>ffmpeg -i input.mov -c:v libx264 -pix_fmt yuv420p output.mp4</code>, then load the
				result.
			</dd>
			<dt>output fps</dt>
			<dd>
				Frame rate the video is sampled at. Fewer frames per second means fewer, smaller files.
			</dd>
			<dt>frames</dt>
			<dd>
				The exported frame window (first – last). The timeline over the render shades this range;
				scrub it or step frame by frame to preview any moment with the current settings.
			</dd>
			<dt>frame sequence export</dt>
			<dd>
				Renders every frame in the window and downloads one zip: plottable SVGs, images (png, jpeg
				or webp with quality and scale controls), or both.
			</dd>
		</dl>
	</section>

	<section id="segmentation">
		<h2>segmentation</h2>
		<p class="section-note">
			Segmentation carves the image into regions of similar tone. Those regions are the shapes the
			lines fill.
		</p>
		<dl>
			<dt>algorithm</dt>
			<dd>
				<em>Watershed</em> follows tonal basins, <em>posterize</em> bands intensities,
				<em>k-means</em> clusters them, and <em>SLIC</em> carves compact superpixels.
			</dd>
			<dt>resolution</dt>
			<dd>
				Grid resolution the image is sampled at. More cells means more detail and slower renders.
			</dd>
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
				The band of ink a region must fall in to be hatched. The low bound works as a high-pass
				filter, so regions holding less ink stay empty. The high bound is a low-pass filter, so
				regions holding more ink stay empty too (leave it at 1 to keep every dark region). Narrow
				the band from both ends to isolate the midtones.
			</dd>
			<dt>spacing (mm)</dt>
			<dd>
				Nominal min–max line spacing. Each region lands somewhere in this range based on its ink:
				dense lines where the image is dark, sparse where it's light.
			</dd>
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
				Swap the perfectly straight hatch lines for organic, hand-drawn-looking ones. Off by
				default, and off means untouched. The classic ruler-straight output stays exactly as it was.
				Switch it on and the same wobble runs through everything: preview, SVG and PNG exports,
				frame sequences, and the plot-time estimate (squiggly lines are longer, so plots take a bit
				more time). The wobble is deterministic, so the same settings always draw the same
				squiggles.
			</dd>
			<dt>squiggle (mm)</dt>
			<dd>
				How far a line may wander from perfectly straight. Lines keep their exact endpoints, and
				short strokes stay steadier, so regions keep their shape.
			</dd>
			<dt>wave (mm)</dt>
			<dd>
				Distance between direction changes along a line. Short makes a nervous scribble, long makes
				lazy waves.
			</dd>
			<dt>variation</dt>
			<dd>
				Rerolls the wobble pattern without changing its character. The small dice next to it picks a
				new pattern for you.
			</dd>
		</dl>
	</section>

	<section id="presets">
		<h2>presets</h2>
		<dl>
			<dt>presets</dt>
			<dd>
				Apply a built-in look, or save your current settings under a name. Saved presets live in
				your browser, and a fresh visit opens on a random built-in. Presets only carry the look.
				Your output width and margin stay yours (RSTR ignores any width or margin stored in older
				preset files).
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
				Each card is one pen: pick its color, name it, toggle it, reorder with ▲▼ (pens draw top to
				bottom). The name becomes the layer label in the exported SVG.
			</dd>
			<dt>channel</dt>
			<dd>
				Which part of the image drives the pen's ink: cyan / magenta / yellow (the print channels),
				key / darkness, red / green / blue, or (inverted) luminance. "Match pen color" instead
				derives the channel from the pen's color.
			</dd>
			<dt>angle min / max</dt>
			<dd>
				Hatch direction range. Every region picks its own angle within it, based on the region's
				shape, so one pen never looks mechanical.
			</dd>
			<dt>overrides</dt>
			<dd>
				Pen width, the threshold band (low / high), spacing, ink gamma and ink boost can be set per
				pen. Empty fields inherit the global lines values (shown as grey italics); "clear overrides"
				resets them all.
			</dd>
		</dl>
	</section>

	<section id="export">
		<h2>export</h2>
		<dl>
			<dt>width (mm)</dt>
			<dd>
				Physical output width. The height follows the image aspect. This one is yours. Presets and
				the dice never touch it, and it stays put while you switch inputs.
			</dd>
			<dt>output format</dt>
			<dd>
				You can compose onto a fixed sheet instead. Toggle A6–A3 (tap again to turn off; at most one
				is active), or pick more sizes from the list: A2–A0, B-series, US letter/legal/tabloid,
				squares, AxiDraw beds and a custom width × height. The render takes the page's shape, the
				export becomes exactly that page, and the whole image starts fitted inside the margins. From
				there, move, size and turn it on the sheet (see <em>place on a page</em> under image). Named sheets
				are turned to match the input (flip them with ⇄); a new input starts back at no format. A plot
				of several pictures always has a format: you can change it, and every picture keeps its place
				relative to the page, but you cannot turn it off.
			</dd>
			<dt>margin (mm)</dt>
			<dd>
				With a format active, the margin works as a mask. RSTR keeps a band this wide around the
				sheet's edge clear of ink, whatever the composition puts there, like a matted print, and
				safe for the plotter's paper clamps. The reframing view dims the masked band while you
				compose. Defaults to 10mm; 0 disables the mask.
			</dd>
			<dt>↓ SVG</dt>
			<dd>
				A plottable SVG with one layer group per pen, ready for plotter software. With several
				pictures, pens that share an ink and a pen width go into one group, whichever picture they
				come from, so the plotter needs one pen change per pen. The settings of every picture are
				stored in the file.
			</dd>
			<dt>↓ PNG</dt>
			<dd>The current render as an image, for screens, sharing and regular printing.</dd>
			<dt>⚡ order this plot</dt>
			<dd>
				No plotter? I'll plot it for you. Real pens on paper, shipped flat-packed with tracking,
				shipping included in the price. Orders are limited to the inks in the built-in presets and
				sizes up to A3, and the order dialog tells you if a design needs adjusting. Your order
				carries only the exported SVG, the lines to draw. Your image stays on your device, and I use
				the SVG for nothing but making your plot.
			</dd>
		</dl>
	</section>

	<section id="stats">
		<h2>stats & plot time</h2>
		<dl>
			<dt>grid / regions / lines / render</dt>
			<dd>
				The sampling grid size, how many tonal regions segmentation found, how many hatch lines it
				drew, and how long your browser needed to compute the render.
			</dd>
			<dt>plot time</dt>
			<dd>
				Estimated plotting time on an AxiDraw-style machine, using saxi's motion model: drawing,
				travel and pen lifts. Hover it for the per-pen breakdown.
			</dd>
			<dt>plotter settings</dt>
			<dd>
				The motion profile behind that estimate: pen-up/-down speeds and accelerations, cornering,
				pen lift/drop pauses and the join radius (the plotter draws lines closer together than this
				without lifting the pen). Match it to your machine, or reset to saxi's defaults.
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
				Pick the page size and orientation the plotter will see; drag the artwork (or use the
				offsets) to place it.
			</dd>
			<dt>multiple SVGs</dt>
			<dd>
				Drop several same-size SVGs, a folder, or the studio's frame-sequence zip (SVGs in the root
				or an <code>svg/</code> subfolder), which is what the video export produces. Prep lays the frames
				out as a grid with an adjustable per-frame margin, gap and edge clearance, across as many pages
				as it needs. It merges the matching layers of all frames so pen selection in saxi stays simple,
				and writes each frame's number in plottable single-stroke digits. Export downloads a zip with
				one page SVG per sheet.
			</dd>
			<dt>paper outline</dt>
			<dd>
				Marks where to place the physical paper. Size it to the artwork (or to each frame) or to a
				fixed format, add a margin, and draw it as a full rectangle, corner marks or crosses.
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
				Multi-frame exports only. Adds a <code>…_frame-template.svg</code> to the zip: page 1 with
				one <code>frame-N</code> rectangle per grid cell, numbered row by row in animation order.
				Load it as the template in
				<a href="https://tools.d17e.dev/tool/framesheet-studio" target="_blank" rel="noopener"
					>Framesheet Studio</a
				>
				together with photos of the plotted pages, and it turns them back into a looping animation. It
				is not a plot file, so keep it out of the plotter queue.
			</dd>
			<dt>add reversed layers</dt>
			<dd>
				Duplicates every artwork layer with the same lines running in the opposite direction, so
				each line gets plotted twice for denser ink. Works on the studio's hand-drawn wobbly lines
				too: every squiggle is retraced point for point, just backwards.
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
				Images, videos and settings never leave your device. There is one deliberate exception.
				Ordering a plot sends the exported SVG along with your order: the lines to draw, never your
				image. I use it for nothing but making that plot.
			</dd>
			<dt>works offline</dt>
			<dd>
				RSTR is an installable web app. Once you've visited it, it keeps working without a
				connection.
			</dd>
			<dt>settings persistence</dt>
			<dd>
				This browser remembers your settings from the moment you first edit one or roll a dice.
				Until then, every visit opens on a random built-in preset.
			</dd>
			<dt>real ink colors</dt>
			<dd>
				The palettes behind the pens dice come from real fountain-pen inks, so a roll always lands
				on colors you can plot with. They follow the ranges from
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
