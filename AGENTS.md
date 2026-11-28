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

### guide-and-404

- **Files:** `youtube-music-together/index.html` + `guide.css` + `guide.js` (the "Listen Together" guide; replaces the old `guide-breathtaking.css` / `blog-base.js`) and `404.html` at the repo root (CSS and JS inlined so it has no moving parts). Neither page loads `assets/styles.css` or `port-logic.js`; each carries its own copy of the four Catppuccin palettes, so a palette change on the home page must be mirrored in `guide.css` and in the `<style>` of `404.html`.
- **Theme:** both pages read and write the same `localStorage` key `theme` (`frappe` / `macchiato` / `mocha` / `latte`) as the home page, set `data-theme` on `<html>` and `<body>`, and follow changes made in another tab.
- **Guide:** content is plain HTML (sections with ids, an `<ol class="steps">` timeline, native `<details name="faq">` accordion, icons from an inline SVG sprite). `guide.js` only enhances: flavour switcher, reading-progress bar, contents scroll-spy, timeline fill, copy buttons (`data-copy="#id"`), "copy link" `#` anchors, scroll reveals, pausing decorative loops off-screen, opening every FAQ for print. To add a section: add a `<section class="section" id="…">` and a matching link in `<nav class="toc">`.
- **404:** GitHub Pages serves it for every unknown path at any depth, so every URL in it must stay root-absolute (`/assets/…`, `/`). The static transcript in `#term-out` is the no-JS message; with JS it is typed out using the requested path, then a mini prompt accepts `help`, `home`, `cd ~`, `ls`, `cd <page>`, `back`, `pwd`, `cat excuse.txt`, `theme <name>`, `sudo …`, `clear`. Real pages listed by `ls` live in the `PAGES` array and the jokes in `EXCUSES` — edit those when pages are added. Clawd (`/assets/clawd-{idle,walk,jump}.gif`) paces along the top of the terminal window.
- **Turning things off:** delete the `<script src="guide.js…">` tag and the guide still reads, links, expands and prints (the switcher and copy buttons hide themselves). Delete the `#clawd` block in `404.html` to remove the mascot, or the whole inline `<script>` to fall back to the static message. Delete `404.html` to return to GitHub's default page. Both pages honour `prefers-reduced-motion` (no typing, no walking, no loops).
- **Fonts:** both pages use the site's Google Fonts link (Inter, Outfit) plus JetBrains Mono from the same host; no other third-party requests.
