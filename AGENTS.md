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
- `.github/scripts/snapshot.py` (Python stdlib, no deps) fetches the public GitHub data and the latest model name and writes `assets/data/{repos,starred,following,models}.json`, `meta.json` (when each file was last refreshed, and any error) and `snapshot.js` (the same data as a script, see below). Every request is retried (network errors, timeouts, 5xx, rate limits within a waiting budget); the four files are independent, so one failing never blocks the others; a file that has data is never replaced by an empty one (delete the JSON file by hand if a list really became empty); people's names/bios are best-effort and keep their previous values when a lookup fails. Exit status 1 = at least one file could not be refreshed.
- `.github/scripts/test_snapshot.py` — offline tests against a local fake GitHub server: `python3 .github/scripts/test_snapshot.py`. The workflow runs them too and reports the result.
- `.github/workflows/snapshot-github-data.yml` runs daily, on manual dispatch, and when the script or workflow changes on `main`. It uses plain `git` (no third-party actions), commits whatever was refreshed, re-applies the data files on top if someone pushed meanwhile, checks that GitHub Pages publishes the commit (asking for a build if none appears), and only then fails the run if something could not be refreshed. The commit message deliberately has no `[skip ci]`. Each run's summary page lists self-test, fetch, push and Pages results.
- Health check: `assets/data/meta.json` on the live site — `generated_at` under two days old, every dataset `"ok"`.
- Front-end (`port-logic.js`), in this order: (1) fetch the JSON snapshot; (2) if that fetch fails (e.g. `index.html` opened straight from disk), load `assets/data/snapshot.js`; (3) only then the live GitHub API, whose answers are remembered in `localStorage` (`gh-live:v1:*`) for an hour and reused for as long as GitHub refuses — so reloading cannot run a visitor into the 60-requests-per-hour limit. With a snapshot present the page makes no GitHub API calls at all.
- Reseed locally: `python3 .github/scripts/snapshot.py` (works unauthenticated; set `GH_TOKEN` to raise the limit, `GH_USER` to target another account)
- If the job cannot push: check for branch protection that blocks the Actions bot on `main`. If it never runs: the workflow may be disabled in the Actions tab (GitHub does that after 60 days without repository activity).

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
