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

### terminal-arcade

- **Files:** `assets/terminal-plus.js` + `assets/terminal-plus.css` (loaded after `styles.css` / after `port-logic.js`). The only edits to shared files are the small `window.HeroTerminal` extension hook at the top of the terminal section in `port-logic.js` (`exec`, `onKeydown`, `cwd`) and `window.TERMINAL_FILES = TERMINAL_FILES` in `site-config.js` (the built-in `cat` could never see the files before).
- **How it works:** `terminal-plus.js` registers `HeroTerminal.exec` / `onKeydown` and takes over input: its own commands run first, everything in its `BUILTINS` list falls through to the original `switch` in `port-logic.js`, anything else gets a "did you mean". The virtual filesystem (`~/projects/<repo>/README.md`, `~/stars`, `~/people`, plus `TERMINAL_FILES`) is built from `assets/data/*.json` with the same fork/hide rules as the Projects section.
- **Adding a command:** `def(name, group, summary, synopsis, fn, { examples, details })` inside `terminal-plus.js` (group = `explore | about | play | shell`, or `null` to keep it out of `help`). From another script: `HeroTerminal.register(name, (args, { print, escape }) => …, 'summary')` and `HeroTerminal.run('neofetch')`. Always pass user/remote text through `esc()` / `escape()` before printing — `print()` takes HTML.
- **Editing content:** jokes live in `FORTUNES`; extra files (`todo.md`, `.bashrc`) in `EXTRA_FILES`; real files stay in `TERMINAL_FILES` (`site-config.js`), which wins on a name clash. The first-visit hint chips are in `addMotd()`.
- **Layout:** the terminal body is a fixed-height viewport (`--tp-body-h` on `.terminal-window`) that scrolls inside instead of growing. Narrow layouts are container queries on `.terminal-body` (`tp-term`), so they follow the terminal's width, not the viewport's. `snake` and `matrix` render in an "alternate screen" (`.tp-screen`) laid over the body and restore it on exit.
- **Storage:** `localStorage` keys `terminal-history` (last 60 lines) and `tp-snake-best`.
- **Motion/a11y:** with `prefers-reduced-motion` the typed boot is skipped, `matrix` prints its lines instead of raining, `rm -rf /` fades instead of melting and snake moves cell-by-cell. Tab only completes when the prompt has text, so keyboard users can still tab past the terminal.
- **Turning it off:** remove the `terminal-plus.css` `<link>` and the `terminal-plus.js` `<script>` from `index.html`. The hook in `port-logic.js` is inert without them and the original terminal comes back unchanged.
