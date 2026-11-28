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

- **Devicons** — language icons on project cards
- **Google Fonts** — Inter, Outfit, Fira Code

### clawd-life

The two pixel pets (Clawd next to the hero title, the oneko cat) have a small behaviour system.

- **Files:** `assets/pets.js` + `assets/pets.css` (new), `assets/oneko.js` (cat: perch, petting, on/off, `window.oneko`). Hooks: one `<link>` and one `<script>` in `index.html`, and three `petsLive()` guards in `initClawdMascot()` in `port-logic.js`.
- **Clawd is a sprite canvas, not GIF swaps.** `pets.js` draws him from `assets/clawd-sprite.webp` (the Petdex sheet: 8 x 9 cells of 192 x 208; rows = idle, run right, run left, sparkle jump, alert jump, error, sleep, typing, thinking) onto a canvas laid exactly over `<img id="clawd-mascot">`. The `<img>` stays as the layout box and fallback: if the script or sheet fails, the original GIF behaviour runs untouched. Keep the `.clawd-mascot-link` / `#clawd-mascot` markup.
- **Pixel quality:** every row is normalised to the idle body size and one ground line (`ANIMS` table: scale, torso centre, feet line), frames are resampled once to the exact device-pixel size (majority colour per pixel, so edges stay hard), and the idle/sleep eyes are redrawn as exact rectangles so both eyes are always identical. No GIF restarts, so no flicker. His size still comes from the CSS height of `.clawd-mascot-img`; nothing is hard-coded.
- **Behaviours:** blinks and looks toward the pointer; falls asleep after ~30–45 s without activity (sooner at night, or when the cat naps beside him) and wakes with a start when the pointer comes near or the cat bumps him; jumps on hover/click/focus; now and then hops onto the terminal's top edge and runs along it (or strolls along the title baseline when the terminal is not directly below; all positions are read from live element rects); types along while someone types in the hero terminal, celebrates a successful command or a theme change, face-plants on a failed one (watches `#terminal-output` with a MutationObserver, no terminal internals); rare one-line speech bubbles (never under 600 px wide).
- **Cat:** naps on the terminal's top edge until the pointer first moves (on touch it stays there and scrolls with the page); click it to pet it.
- **API:** `Pets.set(bool)`, `Pets.toggle()`, `Pets.say('text')`, `Pets.clawd.do('sleep'|'wake'|'jump'|'celebrate'|'error'|'think'|'patrol')`, `Pets.clawd.pose(anim, frame)` (debug), and a `pets:change` event on `document`.
- **Turning it off:** visitors use the `~/pets` button that `pets.js` appends to the footer (saved in `localStorage` key `pets` = `on`/`off`); off, or `prefers-reduced-motion`, means a still sleeping Clawd and no cat. To remove the feature entirely, delete the `pets.css` link and the `pets.js` script tag from `index.html`.
- **Editing lines/timing:** quips are the `QUIPS*` arrays and all timings are in `mount()` / `decide()` in `pets.js`.
