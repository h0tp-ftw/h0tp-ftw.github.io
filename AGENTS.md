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

### living-background

- **Files:** `assets/living-bg.js` (WebGL shader + all logic), `assets/living-bg.css` (the `.background-animation` layer and its pure-CSS gradient fallback). Hooks in `index.html`: one `<link>` after `styles.css`, one `<script defer>` before `</body>`, and an empty `<div class="background-animation" aria-hidden="true">` (the script adds the canvas). The old particle/orb/grid rules were removed from `styles.css`.
- **What it draws:** one fixed, full-viewport canvas behind the page: slow translucent "silk" sheets with rim-lit folds, a sparse twinkling starfield (dark flavours), film grain (which is also the dither) and a soft vignette. It eases toward the pointer, drifts slightly against scroll, and glides in on load.
- **Theming:** colours are read at runtime from `--ctp-base/crust/text/subtext0/mauve/pink/blue/lavender/teal`; a `MutationObserver` on `<html data-theme>` cross-fades to the new flavour (~0.9s). Light vs dark is decided from the luminance of `--ctp-base`, not from theme names, so a new flavour just works.
- **Contrast guard:** the shader soft-limits luminance so the field stays ≥ 4.5:1 against `--ctp-text` inside the hero and ≥ 4.5:1 against `--ctp-subtext0` everywhere below the hero's bottom edge (tracked live, `#hero`). Only the hairline rim light and stars inside the hero exceed it. If you put small text directly on the background inside the hero, lower `limHero` in `readTheme()`.
- **Cost control:** internal resolution is capped (~1.3M px desktop, ~0.5M px phones, DPR ≤ 1.5) and drops further if frames run long; 30fps unless something quick is happening (entrance, theme fade, pointer, scrolling); paused when the tab is hidden; 3 sheets instead of 4 on small/touch screens.
- **Fallbacks:** no WebGL / lost context → the CSS gradient; software renderer, `prefers-reduced-motion`, or a machine that can't keep up → one still frame (no animation loop).
- **Turn it off:** remove the `<script>` tag (the CSS gradient remains), or per browser: `localStorage.setItem('living-bg', 'off')` / `?living-bg=off`. `?living-bg=still` forces a still frame, `?living-bg=live` forces animation even on a software renderer.
- **Tuning/debug:** `window.__livingBg` — `setTime(seconds)` freezes on an exact frame, `play()`, `pause()`, `info()`, `pixels()`. The first frame is composed on purpose (`START_TIME`); check new looks at several times and in all four flavours.
