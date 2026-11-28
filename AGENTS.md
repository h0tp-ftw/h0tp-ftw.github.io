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

### project-showcase

- **Files:** `assets/showcase.js` + `assets/showcase.css` (both new, hooked from `index.html` with one `<link>` after `styles.css` and one `<script>` before `</body>`). All new classes are namespaced `.sc-*`.
- **How it plugs in:** `port-logic.js` still owns data loading/filtering. Its render functions (`loadFeaturedProjects`, `display5RandomCards`, `loadAllStars`, `loadCoolPeople`) hand their data to `window.Showcase` (`renderProjects`, `deal`, `mountStars`, `renderPeople`) when it exists, and fall back to the classic `.project-card` / `.person-card` markup (styles kept in `styles.css`) when it does not.
- **My Projects:** bento grid. Repos are ranked `featured` note → stars → has text → `pushed_at` → snapshot order. The top one (flagged `featured` in `PROJECT_NOTES`, or ≥10★) gets the flagship tile (count-up stats, a field of seeded, generated 7×7 pixel critters — original art, no third-party IP); the next five are medium tiles; the rest live in the "show all projects" index (animated `grid-template-rows` drawer, scroll position held on close).
- **`PROJECT_NOTES`** (`assets/site-config.js`): optional per-repo `{ tagline, title, featured, accent }`. Without a tagline the GitHub description is used; with neither, the tile shows just name / language / stats (never placeholder text).
- **Starred:** "Surprise Me" deals six cards from the button (WAAPI, staggered; never repeats the previous hand). "Show All Stars" opens the explorer: search (name, description, language, topics), language chips with live counts (languages with 2+ repos, the rest under "other"), recent / most-stars sort, result count, paging, terminal-style empty state. Owner avatars are lazy and fall back to an initial.
- **Cool People:** a slow marquee of chips (1–3 rows, up to 60 people) that pauses on hover/focus, with a shared bio popover. It becomes a centred wrapping cluster when the roster fits or motion is reduced, and a swipeable row of cards with inline bios on touch screens.
- **Card interaction:** pointer-tracked border glow + spotlight via `--mx` / `--my` (one rAF-throttled `pointermove` per grid, fine pointers only) and a 3px lift. VanillaTilt is intentionally *not* applied to `.sc-*` cards (it still drives the hero avatar).
- **Language colours:** canonical GitHub linguist hexes in `LANG_COLORS` (showcase.js) — data, not theme colours. No devicons are used by these sections.
- **Snapshot extras:** `.github/scripts/snapshot.py` also saves `topics`, `homepage`, `pushed_at`, `created_at` per repo; the front-end treats all four as optional. Offline check: `python3 .github/scripts/test_snapshot.py`.
- **Motion/perf:** transform/opacity only; sprite re-rolls and the marquee pause when off-screen or the tab is hidden; `prefers-reduced-motion` turns reveals into short fades, disables count-up, sprite motion, the deal flight and the marquee.
- **Turn it off:** remove the `showcase.js` `<script>` tag (and optionally the `showcase.css` `<link>`) — the classic cards, select filter and people grid come back untouched.
