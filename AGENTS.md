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

### motion

- **Files:** `assets/motion.js` + `assets/motion.css`, hooked by two lines in `index.html` `<head>` right after `styles.css`. The script is deliberately a synchronous `<head>` script: it puts a class on `<html>` before first paint so nothing is shown and then hidden. No other file is edited.
- **Progressive enhancement:** `motion.css` makes the legacy `.fade-in-*` / card reveal classes visible by default; content is only ever hidden while `html.motion` is set by the script. If the script fails to load, throws, or has not finished wiring within 4s, everything is simply shown. `prefers-reduced-motion` → no entrances, no view transition, no pointer effects (only the restyled progress bar remains).
- **Hero entrance (~1.2s):** avatar → headline characters → terminal window and its lines → hero buttons, driven by the Web Animations API. Starts as soon as the parser has passed `#hero` (MutationObserver), never blocks input. The headline is split into spans only for the duration of the animation and then restored to the original text nodes.
- **Scroll reveals:** one IntersectionObserver. `.section-header` children (titles rise word-by-word from behind a mask; gradient/shimmer text keeps its exact gradient), `.fade-in-*`, `.setup-panel`, and every `.project-card` / `.person-card` in the grids (MutationObserver picks up cards injected later). Cards are staggered by their on-screen row + column. Nothing re-hides. Entrances animate the individual `translate` / `scale` / `opacity` properties, so they compose with VanillaTilt and hover transforms. Stat numbers (`[class*="stat"]`) count up as their card arrives.
- **Theme switch:** `window.applyTheme` is wrapped at runtime (no edit in `port-logic.js`) in `document.startViewTransition`; the new flavour expands as a soft-edged circle from the clicked theme button (or from the terminal prompt for `theme <name>`). Unsupported browsers get the normal instant switch. Note the attribute change happens one frame later than the call while a transition is used.
- **Micro-interactions:** magnetic `.hero-link` / `.nav-item` (fine pointers only), a faint pointer-following accent light (`.m-light`, desktop only), eased scrolling for the floating nav and `#` links (cancels on any wheel/touch/key input), scroll progress bar as a thin comet (CSS scroll-driven where supported, JS fallback), link underline draw-in, press states.
- **Turn it off:** append `?motion=off` to the URL or `localStorage.setItem('motion', 'off')`; or delete the two hook lines in `index.html`. Tuning knobs (delays, distances, magnet strength) are plain numbers near the top of each block in `motion.js`.
