# AGENTS.md

This file provides guidance to AI coding agents when working with code in this repository.

## What This Is

Static portfolio site for h0tp-ftw, hosted on GitHub Pages. No build tools, no frameworks — plain HTML/CSS/JS.

- **Root (`/`)** — Main portfolio: hero, GitHub projects, starred repos discovery, followed users

## Development

Serve locally with any static server:
```
python -m http.server 8080
```

No build step. No package.json. No tests. Validate changes by opening in a browser.

Deploy is git-push to `main` — GitHub Pages serves it automatically.

## Architecture

**Main page (`index.html` + `assets/port-logic.js` + `assets/styles.css`)**
- `port-logic.js` (~1000 lines) drives the page: GitHub data loading (repos, stars, following), scroll handling, theme toggle, rotating text animation. Two helper scripts load **before** it (classic scripts sharing global scope): `site-config.js` (editable data — rotating words, language icons, `SHOWCASE_FORKS`: forks to surface in Projects, and `HIDE_REPOS`: repos to drop entirely) and `vanilla-tilt.js` (vendored 3D-tilt library)
- GitHub data is read **snapshot-first**: `loadSnapshot()` fetches `assets/data/{repos,starred,following,models}.json`; the live unauthenticated API (60 req/hr) is only a fallback when a snapshot is missing/empty
- Data flows: `assets/data/*.json` (or live GitHub API fallback) → JS DOM injection
- Starred repos: the snapshot holds the full list, so "Show All Stars" needs no extra calls; the live fallback still fetches page-by-page
- Cool People bios: come from the `following` snapshot; the live fallback lazy-fetches them per-user when the section scrolls into view
- Latest models: `models.json` resolves the current Gemini Flash model version automatically

**GitHub data snapshots (`assets/data/` + `.github/`)**
- `.github/scripts/snapshot.py` (Python stdlib, no deps) fetches the public GitHub data and latest model releases, and writes the JSON files the main page consumes (repos include a `fork` flag; the Projects section hides forks unless they're listed in `SHOWCASE_FORKS`)
- `.github/workflows/snapshot-github-data.yml` runs it daily + on manual dispatch using the Actions `GITHUB_TOKEN` (5000 req/hr), then commits any changes back to `main`
- Reseed locally: `python3 .github/scripts/snapshot.py` (works unauthenticated; set `GH_TOKEN` to raise the limit, `GH_USER` to target another account)
- Requires repo Settings → Actions → General → Workflow permissions = "Read and write"

## Key Conventions

**Theming:** Catppuccin Frappé (dark, default) / Latte (light). CSS variables are `--ctp-*` (e.g. `--ctp-mauve`, `--ctp-base`). Theme persists via `localStorage.getItem('theme')`. `styles.css` defines the full color sets.

**Performance rules already in place:**
- `backdrop-filter` disabled on mobile (<768px) and on section-level elements
- VanillaTilt skipped on touch devices
- Scroll handlers throttled via single `requestAnimationFrame` loop
- Images in dynamically-created cards use `loading="lazy"`

**CSS structure in `styles.css`:** Organized in labeled sections (theme variables → global → background → navigation → hero → sections → cards → responsive → performance). Accent colors use `--accent` which maps to `--ctp-mauve` (dark) or `--ctp-blue` (light).

## External Dependencies (CDN)

- None for CSS, fonts or icons: Devicon and the web fonts are self-hosted (see "foundation" below). GitHub avatars are still loaded from github.com.

### foundation

The base layer: typography, layout, section headers, hero composition, nav, theme switcher, setup sheet, footer, `<head>`.

- **Files:** `assets/foundation.css` (loads after `styles.css` and refines it — numbered blocks: tokens → type → section headers → hero → floating nav → theme switcher → setup sheet → footer → small screens → reduced motion), `assets/foundation.js` (syncs `<meta name="theme-color">` with the flavour; toggles `html.is-top` / `html.is-scrolled` / `html.is-scrolling-down` / `html.is-footer` (the phone dock hides once the footer reaches it); arrow keys in the flavour switcher), `assets/fonts/` (`fonts.css` + variable woff2 for Inter, Outfit, JetBrains Mono; `devicon-subset.css` + woff2), `assets/icons/*.svg` (setup-sheet marks), `assets/avatar-fallback.svg`, `assets/og.png` (1200×630 share card). Licences: `assets/fonts/LICENSES.md`.
- **Tokens** (in `:root` of `foundation.css`): type scale `--fs-xs … --fs-display` (fluid `clamp()`), `--content` (1180px column), `--gutter`, `--section-space`, `--hairline` / `--hairline-strong`, `--surface-float`, `--surface-card` + `--radius-card` (same recipe as the showcase cards' `--sc-surface`, 18px), `--tint`, `--accent-tint`, `--accent-text` (accent that passes AA for small text in Latte), `--shadow-float` / `--shadow-lift`, `--ease-out`. All derive from `--ctp-*`; reuse them instead of new rgba values.
- **Section headers:** `.section-header` = `p.section-eyebrow` (`span.section-index` "01" + `span.section-path` "~/setup") → `h2.section-title` → `p.section-subtitle`. Left-aligned; a new section just follows the same markup.
- **Hero:** `.hero-content` is a CSS grid. From 1024px it is two columns (identity, headline, lede, links on the left; `.terminal-window` on the right) without any wrapper elements — items are placed with `grid-area`. The headline breaks after "Hi, I'm" via a flex `::after` spacer on `.username`. `.scroll-cue` only shows in the two-column layout.
- **Nav:** `.floating-nav` is a right-edge rail from 1024px (content keeps a `--gutter` of 5.5rem so it never covers cards) and a bottom dock below that. Tooltips come from `data-label` on each `.nav-item`.
- **Theme switcher:** the active button shows its `.theme-btn-label`; once `html.is-scrolled` is set it folds down to the active icon and unfolds on hover/focus.
- **Top-right cluster:** everything inside `.top-nav-container` shares `--cluster-h` (the command palette's chip is matched to it there). Below 1024px the cluster gets a solid backing and slides away while `html.is-scrolling-down` is set.
- **Footer:** `.footer-actions[data-pets-slot]` holds "back to top"; `pets.js` appends its switch there.
- **Setup sheet:** four columns from 1180px, 2×2 below, one column under 560px; chips use `<span class="chip-icon chip-icon--NAME">`; each modifier sets a local SVG as a CSS mask and a Catppuccin tint (`--chip-tint`). To add one: drop a single-colour SVG in `assets/icons/` and add a `.chip-icon--NAME` rule next to the others.
- **Devicon subset:** `devicon-subset.woff2` holds ~130 glyphs (everything in `LANGUAGE_ICONS` plus common languages/tools). A class that is missing renders as an empty box; to add it, take the glyph's codepoint from the npm `devicon` package's `devicon.min.css`, re-run `pyftsubset devicon.ttf --unicodes=… --flavor=woff2` with the extended list, and add the `.devicon-…::before` rule to `devicon-subset.css`.
- **Turning it off:** this is the base layer rather than a toggle — the markup (eyebrows, footer, chip icons) expects `foundation.css`. Individual parts can be dropped by deleting their numbered block in `foundation.css`; `foundation.js` can be removed with no loss beyond the theme-color sync and the scroll-state behaviours (scroll cue fade, switcher fold, dock hidden on the first phone screen). `fonts.css` and `devicon-subset.css` must stay (there is no CDN fallback any more).


### guide-and-404

- **Files:** `youtube-music-together/index.html` + `guide.css` + `guide.js` (the "Listen Together" guide; replaces the old `guide-breathtaking.css` / `blog-base.js`) and `404.html` at the repo root (CSS and JS inlined so it has no moving parts). Neither page loads `assets/styles.css` or `port-logic.js`; each carries its own copy of the four Catppuccin palettes, so a palette change on the home page must be mirrored in `guide.css` and in the `<style>` of `404.html`.
- **Theme:** both pages read and write the same `localStorage` key `theme` (`frappe` / `macchiato` / `mocha` / `latte`) as the home page, set `data-theme` on `<html>` and `<body>`, and follow changes made in another tab.
- **Guide:** content is plain HTML (sections with ids, an `<ol class="steps">` timeline, native `<details name="faq">` accordion, icons from an inline SVG sprite). `guide.js` only enhances: flavour switcher, reading-progress bar, contents scroll-spy, timeline fill, copy buttons (`data-copy="#id"`), "copy link" `#` anchors, scroll reveals, pausing decorative loops off-screen, opening every FAQ for print. To add a section: add a `<section class="section" id="…">` and a matching link in `<nav class="toc">`.
- **404:** GitHub Pages serves it for every unknown path at any depth, so every URL in it must stay root-absolute (`/assets/…`, `/`). The static transcript in `#term-out` is the no-JS message; with JS it is typed out using the requested path, then a mini prompt accepts `help`, `home`, `cd ~`, `ls`, `cd <page>`, `back`, `pwd`, `cat excuse.txt`, `theme <name>`, `sudo …`, `clear`. Real pages listed by `ls` live in the `PAGES` array and the jokes in `EXCUSES` — edit those when pages are added. Clawd (`/assets/clawd-{idle,walk,jump}.gif`) paces along the top of the terminal window.
- **Turning things off:** delete the `<script src="guide.js…">` tag and the guide still reads, links, expands and prints (the switcher and copy buttons hide themselves). Delete the `#clawd` block in `404.html` to remove the mascot, or the whole inline `<script>` to fall back to the static message. Delete `404.html` to return to GitHub's default page. Both pages honour `prefers-reduced-motion` (no typing, no walking, no loops).
- **Fonts:** both pages load the self-hosted variable fonts (`assets/fonts/fonts.css` — Inter, Outfit, JetBrains Mono) and preload the same three latin `woff2` files as the home page, with identical `?v=` URLs so they share one cache entry (`../assets/fonts/…` in the guide, root-absolute `/assets/fonts/…` in `404.html`). Neither page makes any third-party request; if the fonts' `?v=` token is bumped in `fonts.css`, bump it in both pages' `<head>` too.
- **Shared look:** the eyebrow (`NN / ~/path` + hairline), display/heading weights, the pink→mauve→blue title gradient, pill buttons and the flavour switcher (tinted active pill that spells out its name) deliberately mirror `assets/foundation.css`; they are re-declared locally, so restyle them here when the home page's versions change.

### command-palette

- **Files:** `assets/command-palette.js` + `assets/command-palette.css` (everything namespaced `.cmdk-*`). The only edits elsewhere are one `<link>` and one `<script>` in `index.html`; the trigger chip is created by the script and inserted into `.top-nav-container`, where it takes the theme switcher's height and surface tokens and folds to a round magnifier with `html.is-scrolled`.
- **Open:** ⌘K / Ctrl+K anywhere, `/` when not typing in a field, or the "search" chip beside the theme switcher. `window.__cmdk.open()/close()/toggle()` for other scripts.
- **What it searches:** sections, the four themes, every repo / starred repo / followed user from `assets/data/*.json` (reuses `loadSnapshot()`'s cache, honours `HIDE_REPOS`), hero-terminal commands, links and a few actions. Prefixes scope the search: `>` terminal (also runs whatever is typed, verbatim), `@` people, `*` stars, `/` my repos.
- **Terminal commands:** with `terminal-plus.js` loaded the list is the hand-curated `TERMINAL_PLUS` table in `command-palette.js` (`[command, description, play?, keywords]`; only commands that work without arguments) — add new terminal commands there. Without it, the list falls back to `COMMANDS_LIST`. `cat <file>` entries come from `TERMINAL_FILES`.
- **How it acts on the page:** only through existing hooks — runs terminal lines with `HeroTerminal.run()` (fallback: types into `#terminal-cli-input` and dispatches Enter), toggles the pets with `Pets.set()`, scrolls to section ids.
- **Theme preview:** arrowing or hovering a flavour sets `data-theme` directly and puts `html.cmdk-previewing` on the page (removed one tick after the preview ends, so MutationObservers can tell a preview from a real switch). Enter on a previewed flavour calls `applyTheme()` with the attribute already set, so it is saved without replaying the theme transition; Esc reverts. A flavour picked without a preview (a tap, "brew coffee") clicks the real `.theme-btn`, so the normal transition plays.
- **Storage:** `localStorage` key `cmdk:recent` (recent item ids).
- **Adding an item:** push one object in `staticItems()` (`id`, `group`, `title`, `sub`, `icon`, `keywords`, `hint`, `run`). Easter eggs use `hidden: true` and only show on an exact word match.
- **Turn it off:** delete the two tags in `index.html`. Nothing else depends on it.

### motion

- **Files:** `assets/motion.js` + `assets/motion.css`, hooked by two lines in `index.html` `<head>` right after `styles.css`. The script is deliberately a synchronous `<head>` script: it puts a class on `<html>` before first paint so nothing is shown and then hidden. No other file is edited.
- **Progressive enhancement:** `motion.css` makes the legacy `.fade-in-*` / card reveal classes visible by default; content is only ever hidden while `html.motion` is set by the script. If the script fails to load, throws, or has not finished wiring within 4s, everything is simply shown. `prefers-reduced-motion` → no entrances, no view transition, no pointer effects (only the restyled progress bar remains).
- **Hero entrance (~1.2s):** avatar → headline characters → terminal window and its lines → hero buttons, driven by the Web Animations API. Starts as soon as the parser has passed `#hero` (MutationObserver), never blocks input. The headline is split into spans only for the duration of the animation and then restored to the original text nodes.
- **Scroll reveals:** one IntersectionObserver. `.section-header` children (titles rise word-by-word from behind a mask; gradient/shimmer text keeps its exact gradient), `.fade-in-*`, `.setup-panel`, and every `.project-card` / `.person-card` in the grids (MutationObserver picks up cards injected later). Cards are staggered by their on-screen row + column. Nothing re-hides. Entrances animate the individual `translate` / `scale` / `opacity` properties, so they compose with VanillaTilt and hover transforms. Stat numbers (`[class*="stat"]`) count up as their card arrives.
- **Theme switch:** `window.applyTheme` is wrapped at runtime (no edit in `port-logic.js`) in `document.startViewTransition`; the new flavour expands as a soft-edged circle from the clicked theme button (or from the terminal prompt for `theme <name>`). Unsupported browsers get the normal instant switch. Note the attribute change happens one frame later than the call while a transition is used.
- **Micro-interactions:** magnetic `.hero-link` / `.nav-item` (fine pointers only), a faint pointer-following accent light (`.m-light`, desktop only), eased scrolling for the floating nav and `#` links (cancels on any wheel/touch/key input), scroll progress bar as a thin comet (CSS scroll-driven where supported, JS fallback), link underline draw-in, press states.
- **Turn it off:** append `?motion=off` to the URL or `localStorage.setItem('motion', 'off')`; or delete the two hook lines in `index.html`. Tuning knobs (delays, distances, magnet strength) are plain numbers near the top of each block in `motion.js`.

### project-showcase

- **Files:** `assets/showcase.js` + `assets/showcase.css` (both new, hooked from `index.html` with one `<link>` after `styles.css` and one `<script>` before `</body>`). All new classes are namespaced `.sc-*`.
- **How it plugs in:** `port-logic.js` still owns data loading/filtering. Its render functions (`loadFeaturedProjects`, `display5RandomCards`, `loadAllStars`, `loadCoolPeople`) hand their data to `window.Showcase` (`renderProjects`, `deal`, `mountStars`, `renderPeople`) when it exists, and fall back to the classic `.project-card` / `.person-card` markup (styles kept in `styles.css`) when it does not.
- **My Projects:** bento grid. Repos are ranked `featured` note → stars → has text → `pushed_at` → snapshot order. The top one (flagged `featured` in `PROJECT_NOTES`, or ≥10★) gets the flagship tile (count-up stats, a field of seeded, generated 7×7 pixel critters — original art, no third-party IP); the next five are medium tiles; the rest live in the "show all projects" index (animated `grid-template-rows` drawer, scroll position held on close).
- **`PROJECT_NOTES`** (`assets/site-config.js`): optional per-repo `{ tagline, title, featured, accent }`. Without a tagline the GitHub description is used; with neither, the tile keeps the same title/footer as its siblings and a small line-up of its own generated critters takes the description's place (never placeholder text).
- **Starred:** "Surprise Me" deals six cards from the button (WAAPI, staggered; never repeats the previous hand). "Show All Stars" opens the explorer: search (name, description, language, topics), language chips with live counts (languages with 2+ repos, the rest under "other"), recent / most-stars sort, result count, paging, terminal-style empty state. Owner avatars are lazy and fall back to an initial.
- **Cool People:** a slow marquee that pauses on hover/focus (a focused card is nudged into view). Up to 16 people → two offset rows of fuller cards with the bio on the card (`.sc-people--rich`; the popover only appears when a bio had to be clamped). More than that → 2–3 rows of compact chips with a shared bio popover (up to 60 people). With reduced motion (or when everything fits) it becomes a left-aligned grid/cluster; on touch screens each row is a snap-scrolling strip whose next card peeks in and fades at the edge.
- **Integration contract:** grids take their width from the section column (`--sc-max: 100%`; foundation.css owns the measure) and use foundation's `--gutter` for edge-bleeding scrollers. Buttons follow the site's one button language: "Surprise Me!" is the single solid primary (foundation's hero-pill recipe), every secondary action (show all stars / show all projects / show more / clear filters) is a lowercase mono hairline pill. Showcase owns reveal + count-up for everything inside its grids (`.sc-*`); `motion.js` stays out of them. The whole grid settles within ~700ms of entering view (480ms rise, 40ms stagger); the flagship count-up takes ≤850ms, runs once, always ends on the real number, and is skipped under reduced motion (the markup already holds the final values).
- **Card interaction:** pointer-tracked border glow + spotlight via `--mx` / `--my` (one rAF-throttled `pointermove` per grid, fine pointers only) and a 3px lift. VanillaTilt is intentionally *not* applied to `.sc-*` cards (it still drives the hero avatar).
- **Language colours:** canonical GitHub linguist hexes in `LANG_COLORS` (showcase.js) — data, not theme colours. No devicons are used by these sections.
- **Snapshot extras:** `.github/scripts/snapshot.py` also saves `topics`, `homepage`, `pushed_at`, `created_at` per repo; the front-end treats all four as optional. Offline check: `python3 .github/scripts/test_snapshot.py`.
- **Motion/perf:** transform/opacity only; sprite re-rolls and the marquee pause when off-screen or the tab is hidden; `prefers-reduced-motion` turns reveals into short fades, disables count-up, sprite motion, the deal flight and the marquee.
- **Turn it off:** remove the `showcase.js` `<script>` tag (and optionally the `showcase.css` `<link>`) — the classic cards, select filter and people grid come back untouched.

### terminal-arcade

- **Files:** `assets/terminal-plus.js` + `assets/terminal-plus.css` (loaded after `styles.css` / after `port-logic.js`). The only edits to shared files are the small `window.HeroTerminal` extension hook at the top of the terminal section in `port-logic.js` (`exec`, `onKeydown`, `cwd`) and `window.TERMINAL_FILES = TERMINAL_FILES` in `site-config.js` (the built-in `cat` could never see the files before).
- **How it works:** `terminal-plus.js` registers `HeroTerminal.exec` / `onKeydown` and takes over input: its own commands run first, everything in its `BUILTINS` list falls through to the original `switch` in `port-logic.js`, anything else gets a "did you mean". The virtual filesystem (`~/projects/<repo>/README.md`, `~/stars`, `~/people`, plus `TERMINAL_FILES`) is built from `assets/data/*.json` with the same fork/hide rules as the Projects section.
- **Adding a command:** `def(name, group, summary, synopsis, fn, { examples, details })` inside `terminal-plus.js` (group = `explore | about | play | shell`, or `null` to keep it out of `help`). From another script: `HeroTerminal.register(name, (args, { print, escape }) => …, 'summary')` and `HeroTerminal.run('neofetch')`. Always pass user/remote text through `esc()` / `escape()` before printing — `print()` takes HTML.
- **Editing content:** jokes live in `FORTUNES`; extra files (`todo.md`, `.bashrc`) in `EXTRA_FILES`; real files stay in `TERMINAL_FILES` (`site-config.js`), which wins on a name clash. The first-visit hint chips are in `addMotd()`.
- **Layout:** the terminal body is a fixed-height viewport (`--tp-body-h` on `.terminal-window`) that scrolls inside instead of growing. `fitBody()` measures the intro (with the longest `ROTATING_WORDS` entry) and sets `--tp-body-h` inline in px, clamped to 21–27rem, again on `fonts.ready` and resize, until the visitor runs a command; the values in the CSS are only the no-JS fallback. Where the typewriter sentence fits one line except for the longest words it gets `.tp-oneline` (ellipsis) so the lines below never jump, and `#rotating-text::after` is a steady caret so the gap between two words does not read as a hole. Narrow layouts are container queries on `.terminal-body` (`tp-term`), so they follow the terminal's width, not the viewport's. `snake` and `matrix` render in an "alternate screen" (`.tp-screen`) laid over the body and restore it on exit.
- **Talking to the rest of the page:** after every entered line the terminal dispatches `terminal:command` on `document` with `detail { line, name, ok }` (`ok` is false for command-not-found and anything printed through `err()`; a chain reports once; boot lines, empty Enter and Ctrl+C report nothing) and `terminal:screen` with `detail { mode: 'snake' | 'matrix' | null }` when an alternate screen opens or closes — `pets.js` reacts to both. Failed output blocks also carry `.tp-error`, and `#terminal-window` has `data-tp-screen` while a screen is up. `HeroTerminal.commands()` lists `{ name, summary, usage }` (the command palette reads it), and `pets`, `clawd <action>` and `palette` / `search` bridge to `window.Pets` and `window.__cmdk`; they hide themselves from `help` and completion when those are missing (`when` in the `def()` options). The typed boot waits for the hero entrance (it reads the running animation on `#terminal-window`) and never hides lines a visitor has already seen.
- **Storage:** `localStorage` keys `terminal-history` (last 60 lines) and `tp-snake-best`.
- **Motion/a11y:** with `prefers-reduced-motion` the typed boot is skipped, `matrix` prints its lines instead of raining, `rm -rf /` fades instead of melting and snake moves cell-by-cell. Tab only completes when the prompt has text, so keyboard users can still tab past the terminal.
- **Turning it off:** remove the `terminal-plus.css` `<link>` and the `terminal-plus.js` `<script>` from `index.html`. The hook in `port-logic.js` is inert without them and the original terminal comes back unchanged.

### living-background

- **Files:** `assets/living-bg.js` (WebGL shader + all logic), `assets/living-bg.css` (the `.background-animation` layer and its pure-CSS gradient fallback). Hooks in `index.html`: one `<link>` after `styles.css`, one `<script defer>` before `</body>`, and an empty `<div class="background-animation" aria-hidden="true">` (the script adds the canvas). The old particle/orb/grid rules were removed from `styles.css`.
- **What it draws:** one fixed, full-viewport canvas behind the page: slow translucent "silk" sheets with rim-lit folds, a sparse twinkling starfield (dark flavours), film grain (which is also the dither) and a soft vignette. It eases toward the pointer, drifts slightly against scroll, and glides in on load.
- **Theming:** colours are read at runtime from `--ctp-base/crust/text/subtext0/mauve/pink/blue/lavender/teal`; a `MutationObserver` on `<html data-theme>` cross-fades to the new flavour (~0.9s). Light vs dark is decided from the luminance of `--ctp-base`, not from theme names, so a new flavour just works.
- **Contrast guard:** the shader soft-limits luminance so the field stays ≥ 4.5:1 against `--ctp-text` inside the hero and ≥ 4.5:1 against `--ctp-subtext0` everywhere below the hero's bottom edge (tracked live, `#hero`). Only the hairline rim light and stars inside the hero exceed it. If you put small text directly on the background inside the hero, lower `limHero` in `readTheme()`.
- **Cost control:** internal resolution is capped (~1.3M px desktop, ~0.5M px phones, DPR ≤ 1.5) and drops further if frames run long; 30fps unless something quick is happening (entrance, theme fade, pointer, scrolling); paused when the tab is hidden; 3 sheets instead of 4 on small/touch screens.
- **Fallbacks:** no WebGL / lost context → the CSS gradient; software renderer, `prefers-reduced-motion`, or a machine that can't keep up → one still frame (no animation loop).
- **Turn it off:** remove the `<script>` tag (the CSS gradient remains), or per browser: `localStorage.setItem('living-bg', 'off')` / `?living-bg=off`. `?living-bg=still` forces a still frame, `?living-bg=live` forces animation even on a software renderer.
- **Tuning/debug:** `window.__livingBg` — `setTime(seconds)` freezes on an exact frame, `play()`, `pause()`, `info()`, `pixels()`. The first frame is composed on purpose (`START_TIME`); check new looks at several times and in all four flavours.

### clawd-life

The two pixel pets (Clawd next to the hero title, the oneko cat) have a small behaviour system.

- **Files:** `assets/pets.js` + `assets/pets.css` (new), `assets/oneko.js` (cat: perch, petting, on/off, `window.oneko`). Hooks: one `<link>` and one `<script>` in `index.html`, and three `petsLive()` guards in `initClawdMascot()` in `port-logic.js`.
- **Clawd is a sprite canvas, not GIF swaps.** `pets.js` draws him from `assets/clawd-sprite.webp` (the Petdex sheet: 8 x 9 cells of 192 x 208; rows = idle, run right, run left, sparkle jump, alert jump, error, sleep, typing, thinking) onto a canvas laid exactly over `<img id="clawd-mascot">`. The `<img>` stays as the layout box and fallback: if the script or sheet fails, the original GIF behaviour runs untouched. Keep the `.clawd-mascot-link` / `#clawd-mascot` markup.
- **Pixel quality:** every row is normalised to the idle body size and one ground line (`ANIMS` table: scale, torso centre, feet line), frames are resampled once to the exact device-pixel size (majority colour per pixel, so edges stay hard), and the idle/sleep eyes are redrawn as exact rectangles so both eyes are always identical. No GIF restarts, so no flicker. His size still comes from the CSS height of `.clawd-mascot-img`; nothing is hard-coded.
- **Behaviours:** blinks and looks toward the pointer; falls asleep after ~30–45 s without activity (sooner at night, or when the cat naps beside him) and wakes with a start when the pointer comes near or the cat bumps him; jumps on hover/click/focus; now and then hops onto the terminal's top edge and runs along it (or strolls along the title baseline when the terminal is not directly below; all positions are read from live element rects); types along while someone types in the hero terminal, celebrates a successful command or a theme change, face-plants on a failed one; rare one-line speech bubbles (never under 600 px wide). A short "thinking" fidget can be cut short by any of these.
- **How he hears about the page:** the terminal's `terminal:command` event on `document` (`detail.ok` true/false, fired once per user-entered command) and `terminal:screen` (`detail.mode` = `'snake'`/`'matrix'`/`null`; while a full-screen program is up he neither types along, patrols nor talks). If those events never arrive he falls back to reading `#terminal-output` with a MutationObserver (error wording, `.tp-red`, mostly-red output). Theme changes are seen on `<html data-theme>`: he waits for the view transition (`html.m-theming`) to finish before celebrating, celebrates once per change, and ignores changes while the command palette is only previewing (`html.cmdk-previewing`).
- **Cat:** naps on the terminal's top edge until the pointer first moves (on touch it stays there and scrolls with the page); it fades in only once that perch has stopped moving and keeps following it; click it to pet it. It sits at `z-index: 9990` (its particles at 9989), i.e. above the page chrome and below modal overlays such as the command palette (10000).
- **API:** `Pets.set(bool)`, `Pets.toggle()`, `Pets.say('text')`, `Pets.clawd.do('sleep'|'wake'|'jump'|'celebrate'|'error'|'think'|'patrol')`, `Pets.clawd.pose(anim, frame)` (debug), and a `pets:change` event on `document`. `do()` returns `true` when it started, `'queued'` when he is busy (typing, mid-reaction, on patrol: it then runs the next time he is idle, within ~8 s, latest request wins), or `false`.
- **Turning it off:** visitors use the `~/pets` button that `pets.js` adds to the footer — into the element marked `data-pets-slot` if there is one, else next to `.footer-top`, else at the end of the footer (saved in `localStorage` key `pets` = `on`/`off`); off, or `prefers-reduced-motion`, means a still sleeping Clawd and no cat. To remove the feature entirely, delete the `pets.css` link and the `pets.js` script tag from `index.html`.
- **Editing lines/timing:** quips are the `QUIPS*` arrays and all timings are in `mount()` / `decide()` in `pets.js`.
