/* ============================================================
   COMMAND PALETTE  —  ⌘K / Ctrl+K, or "/" when not typing
   ------------------------------------------------------------
   Self-contained: builds its own DOM, owns no markup in index.html.
   Talks to the rest of the site only through things that already
   exist on the page (section ids, the theme buttons, the hero
   terminal via HeroTerminal.run, the Pets API, assets/data/*.json). If this file fails to
   load, nothing else on the page changes.
   Turn it off: remove the <script>/<link> tags for command-palette.
   ============================================================ */
(function () {
    'use strict';
    if (window.__cmdk) return;

    // ---------- small helpers ----------
    const doc = document;
    const root = doc.documentElement;
    const isMac = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const coarsePointer = window.matchMedia('(hover: none), (pointer: coarse)');
    const THEMES = ['frappe', 'macchiato', 'mocha', 'latte'];
    const GITHUB_USER = 'h0tp-ftw';
    const RECENT_KEY = 'cmdk:recent';
    const RECENT_MAX = 8;
    const RECENT_SHOWN = 4;
    const GROUP_CAP = 5;

    const esc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const store = {
        get(key) { try { return localStorage.getItem(key); } catch (_) { return null; } },
        set(key, value) { try { localStorage.setItem(key, value); } catch (_) { /* private mode */ } },
    };
    const compact = (n) => (n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, '') + 'k' : String(n || 0));

    // ---------- icons (inline, stroke = currentColor) ----------
    const svg = (body, extra) => '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"' + (extra || '') + '>' + body + '</svg>';
    const ICON = {
        search: svg('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'),
        top: svg('<path d="M12 19V6"/><path d="m6 11 6-6 6 6"/>'),
        setup: svg('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>'),
        grid: svg('<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>'),
        star: svg('<path d="m12 3 2.7 5.6 6.1.8-4.5 4.3 1.1 6.1L12 16.9 6.6 19.8l1.1-6.1L3.2 9.4l6.1-.8z"/>'),
        people: svg('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.4 3.2-5.5 6.5-5.5s5.9 2.1 6.5 5.5"/><path d="M16 4.8a3.5 3.5 0 0 1 0 6.4M18.5 14.9c1.6.9 2.7 2.6 3 5.1"/>'),
        person: svg('<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c.8-4 3.8-6.5 7.5-6.5s6.7 2.5 7.5 6.5"/>'),
        terminal: svg('<path d="m5 8 4 4-4 4"/><path d="M12 17h7"/>'),
        repo: svg('<path d="M5 19.5V5a2 2 0 0 1 2-2h12v14H7a2 2 0 0 0-2 2.5c0 1.1.9 1.5 2 1.5h12"/><path d="M9 7h6"/>'),
        fork: svg('<circle cx="7" cy="5" r="2"/><circle cx="17" cy="5" r="2"/><circle cx="12" cy="19" r="2"/><path d="M7 7v2a3 3 0 0 0 3 3h4a3 3 0 0 0 3-3V7M12 12v5"/>'),
        music: svg('<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>'),
        link: svg('<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"/>'),
        dice: svg('<rect x="3.5" y="3.5" width="17" height="17" rx="3.5"/><circle cx="8.5" cy="8.5" r=".6" fill="currentColor"/><circle cx="15.5" cy="15.5" r=".6" fill="currentColor"/><circle cx="12" cy="12" r=".6" fill="currentColor"/><circle cx="15.5" cy="8.5" r=".6" fill="currentColor"/><circle cx="8.5" cy="15.5" r=".6" fill="currentColor"/>'),
        cat: svg('<path d="M5 4.5 8.5 8h7L19 4.5V13a7 7 0 0 1-14 0z"/><path d="M9.5 12.5v.5M14.5 12.5v.5M11 16l1 .8 1-.8"/>'),
        cup: svg('<path d="M17 9h1.5a3 3 0 0 1 0 6H17"/><path d="M4 9h13v7a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z"/><path d="M8 3v2.5M12 3v2.5"/>'),
        spark: svg('<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18"/>'),
        out: svg('<path d="M8 16 16.5 7.5"/><path d="M9.5 7h7.5v7.5"/>'),
        clock: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
        play: svg('<rect x="2.5" y="7" width="19" height="11" rx="5.5"/><path d="M7 11v3M5.5 12.5h3"/><circle cx="15.5" cy="11.5" r=".6" fill="currentColor"/><circle cx="17.8" cy="13.6" r=".6" fill="currentColor"/>'),
        flag: svg('<path d="M5 21V4"/><path d="M5 4.5h11l-2 3.5 2 3.5H5"/>'),
        pen: svg('<path d="m14.5 5.5 4 4L9 19l-5 1 1-5z"/><path d="M13 20h7"/>'),
        close: svg('<path d="m6 6 12 12M18 6 6 18"/>'),
        github: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z"/></svg>',
        discord: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M20.317 4.37a19.791 19.791 0 00-4.885-1.515.074.074 0 00-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 00-5.487 0 12.64 12.64 0 00-.617-1.25.077.077 0 00-.079-.037A19.736 19.736 0 003.677 4.37a.07.07 0 00-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 00.031.057 19.9 19.9 0 005.993 3.03.078.078 0 00.084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 00-.041-.106 13.107 13.107 0 01-1.872-.892.077.077 0 01-.008-.128 10.2 10.2 0 00.372-.292.074.074 0 01.077-.01c3.928 1.793 8.18 1.793 12.062 0 a.074.074 0 01.078.01c.12.098.246.198.373.292a.077.077 0 01-.006.127 12.299 12.299 0 01-1.873.892.077.077 0 00-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 00.084.028 19.839 19.839 0 006.002-3.03.077.077 0 00.032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 00-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"/></svg>',
    };
    const STAR_SMALL = '<svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor" aria-hidden="true"><path d="m12 2.5 2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z"/></svg>';

    // GitHub languages → Catppuccin hues (so the dots follow the active flavour)
    const LANG_HUE = {
        python: 'blue', javascript: 'yellow', typescript: 'sapphire', html: 'peach', css: 'mauve', scss: 'pink',
        rust: 'maroon', go: 'sky', shell: 'green', powershell: 'lavender', c: 'overlay2', 'c++': 'pink', 'c#': 'green',
        kotlin: 'mauve', astro: 'peach', cmake: 'red', just: 'teal', lua: 'blue', java: 'red', ruby: 'red', swift: 'peach',
        dart: 'sky', vue: 'green', svelte: 'peach', php: 'lavender',
    };

    // ---------- fuzzy matching ----------
    // Best-alignment subsequence match (small DP). Rewards consecutive runs and
    // hits on word starts, charges for gaps, and returns the matched indices so
    // the UI can highlight exactly what was matched.
    const SEP = /[\s\-_/.:@]/;
    function fuzzy(q, text) {
        const m = q.length, n = text.length;
        if (!m || m > n) return null;
        const t = text.toLowerCase();
        // cheap reject: must be a subsequence at all
        for (let i = 0, j = 0; i < m; i++, j++) { j = t.indexOf(q[i], j); if (j < 0) return null; }
        const bonus = new Float32Array(n);
        for (let j = 0; j < n; j++) {
            if (j === 0) bonus[j] = 10;
            else if (SEP.test(text[j - 1])) bonus[j] = 8;
            else if (text[j] !== t[j] && text[j - 1] === t[j - 1]) bonus[j] = 6; // camelCase hump
        }
        const NEG = -1e9, CHAR = 10, CONSEC = 7, GAP = 4, GAP_EXT = 0.6;
        let prev = new Float32Array(n).fill(NEG);
        const back = [];
        for (let i = 0; i < m; i++) {
            const cur = new Float32Array(n).fill(NEG);
            const bk = new Int16Array(n).fill(-1);
            let run = NEG, runIdx = -1; // best gapped predecessor, decayed as the gap grows
            for (let j = i; j < n; j++) {
                if (i > 0 && j >= 2) {
                    run -= GAP_EXT;
                    const cand = prev[j - 2] - GAP;
                    if (cand > run) { run = cand; runIdx = j - 2; }
                }
                if (t[j] !== q[i]) continue;
                let base, from = -1;
                if (i === 0) base = -Math.min(j, 8) * 0.4;
                else {
                    const consec = j >= 1 ? prev[j - 1] + CONSEC : NEG;
                    // short queries may only skip ahead to a word start ("gh" → GitHub, not "aNkI")
                    if (consec >= run || (m <= 3 && bonus[j] === 0)) { base = consec; from = j - 1; } else { base = run; from = runIdx; }
                    if (base <= NEG / 2) continue;
                }
                cur[j] = base + CHAR + bonus[j];
                bk[j] = from;
            }
            back.push(bk);
            prev = cur;
        }
        let best = NEG, end = -1;
        for (let j = m - 1; j < n; j++) if (prev[j] > best) { best = prev[j]; end = j; }
        if (end < 0) return null;
        const pos = new Array(m);
        for (let i = m - 1, j = end; i >= 0; i--) { pos[i] = j; j = back[i][j]; }
        // a lone letter only counts on a word start; longer queries must be reasonably tight
        if (m === 1 ? best < 18 : best < m * 10 + (m - 1) * 3) return null;
        if (t.startsWith(q)) best += 14;
        if (m === n) best += 10;
        return { score: best, pos };
    }

    // token → substring hit in secondary text (descriptions, keywords). No fuzz
    // here: scattered letters across a sentence are noise, not a match.
    function substr(token, lower) {
        let k = lower.indexOf(token);
        while (k > 0 && token.length < 3 && !SEP.test(lower[k - 1])) k = lower.indexOf(token, k + 1);
        if (k < 0) return null;
        const wordStart = k === 0 || SEP.test(lower[k - 1]);
        return { score: token.length * 5 + (wordStart ? 4 : 0), at: k };
    }

    function matchItem(item, tokens, joined) {
        if (!item._t) {
            item._t = item.title;
            item._sub = (item.sub || '').toLowerCase();
            item._kw = (item.keywords || '').toLowerCase();
        }
        const titlePos = new Set(), subPos = new Set();
        // whole query against the title first ("ym tog" ≈ "YouTube Music Together")
        const whole = fuzzy(joined, item._t);
        if (whole) {
            whole.pos.forEach((p) => titlePos.add(p));
            return { score: whole.score + 6, titlePos, subPos };
        }
        let score = 0;
        for (const tok of tokens) {
            const f = fuzzy(tok, item._t);
            const s = item._sub ? substr(tok, item._sub) : null;
            const k = item._kw ? substr(tok, item._kw) : null;
            const sBest = Math.max(s ? s.score : -1, k ? k.score : -1);
            if (f && f.score >= sBest) { score += f.score; f.pos.forEach((p) => titlePos.add(p)); }
            else if (sBest >= 0) {
                score += sBest;
                if (s) for (let c = 0; c < tok.length; c++) subPos.add(s.at + c);
            } else return null;
        }
        return { score, titlePos, subPos };
    }

    function highlight(text, posSet) {
        if (!posSet || !posSet.size) return esc(text);
        let out = '', open = false;
        for (let i = 0; i < text.length; i++) {
            const hit = posSet.has(i);
            if (hit && !open) { out += '<mark>'; open = true; }
            if (!hit && open) { out += '</mark>'; open = false; }
            out += esc(text[i]);
        }
        return open ? out + '</mark>' : out;
    }

    // ---------- state ----------
    const state = {
        open: false,
        query: '',
        scope: null,          // null | 'repos' | 'stars' | 'people' | 'run'
        flat: [],             // rendered rows in order
        active: 0,
        data: { repos: null, stars: null, people: null },
        dataPromise: null,
        themeAtOpen: null,    // committed theme while the palette is open
        previewing: false,
        lastFocus: null,
        pointer: { x: -1, y: -1 },
        closeTimer: 0,
    };
    let recent = [];
    try { recent = JSON.parse(store.get(RECENT_KEY) || '[]').filter((x) => typeof x === 'string').slice(0, RECENT_MAX); } catch (_) { recent = []; }

    const SCOPES = {
        repos:  { label: '~/projects', prefix: '/', placeholder: 'Search my repositories…', short: 'Search my repos…' },
        stars:  { label: '~/stars',    prefix: '*', placeholder: 'Search starred repositories…', short: 'Search stars…' },
        people: { label: '~/people',   prefix: '@', placeholder: 'Search people I follow…', short: 'Search people…' },
        run:    { label: '~/terminal', prefix: '>', placeholder: 'Run a command in the hero terminal…', short: 'Run a command…' },
    };
    const PREFIX_TO_SCOPE = { '/': 'repos', '*': 'stars', '@': 'people', '>': 'run' };
    const GROUP_LABEL = {
        recent: '~/recent', navigate: '~/navigate', search: '~/search', theme: '~/theme', terminal: '~/terminal',
        repos: '~/projects', stars: '~/stars', people: '~/people', links: '~/links', actions: '~/actions',
        eggs: '~/.secrets', elsewhere: '~/elsewhere',
    };
    const GROUP_ORDER = ['recent', 'navigate', 'search', 'theme', 'terminal', 'repos', 'stars', 'people', 'links', 'actions', 'eggs', 'elsewhere'];

    // ---------- things the palette can do ----------
    const smooth = () => (reduceMotion.matches ? 'auto' : 'smooth');

    function jumpTo(id) {
        const el = doc.getElementById(id);
        if (id === 'hero' || !el) window.scrollTo({ top: 0, behavior: smooth() });
        else el.scrollIntoView({ behavior: smooth(), block: 'start' });
        // Keyboard focus follows the jump (instead of going back to whatever opened
        // the palette), so the next Tab continues inside the section.
        if (el) {
            if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
            try { el.focus({ preventScroll: true }); } catch (_) { /* ignore */ }
        }
    }

    // Only ever navigate to https: URLs or to pages of this site. Repo and profile
    // links come from JSON data (snapshot or live API), so a javascript:, data: or
    // plain-http value must not reach window.open / location.
    function safeUrl(url) {
        if (typeof url !== 'string' || !url) return null;
        try {
            const parsed = new URL(url, window.location.href);
            if (parsed.protocol === 'https:' || parsed.origin === window.location.origin) return parsed.href;
        } catch (_) { /* unparseable */ }
        return null;
    }

    function openUrl(rawUrl, sameTab) {
        const url = safeUrl(rawUrl);
        if (!url) return;
        if (sameTab) { window.location.href = url; return; }
        const w = window.open(url, '_blank', 'noopener,noreferrer');
        if (w) { try { w.opener = null; } catch (_) { /* cross-origin */ } }
    }

    function currentTheme() { return root.getAttribute('data-theme') || 'frappe'; }

    function paintTheme(name) {
        root.setAttribute('data-theme', name);
        root.style.colorScheme = name === 'latte' ? 'light' : 'dark';
    }

    // While a flavour is only being tried on, <html> carries .cmdk-previewing so
    // other scripts can tell a preview from a real switch. The class outlives the
    // attribute change by a tick, so MutationObservers still see it.
    let previewFlagTimer = 0;
    function flagPreview(on) {
        clearTimeout(previewFlagTimer);
        if (on) root.classList.add('cmdk-previewing');
        else previewFlagTimer = setTimeout(() => root.classList.remove('cmdk-previewing'), 0);
    }

    function previewTheme(name) {
        if (currentTheme() === name) return;
        state.previewing = name !== state.themeAtOpen;
        flagPreview(true);
        paintTheme(name);
        if (!state.previewing) flagPreview(false);
    }

    function endPreview() {
        if (!state.previewing) return;
        state.previewing = false;
        if (state.themeAtOpen) paintTheme(state.themeAtOpen);
        flagPreview(false);
    }

    function commitTheme(name) {
        const alreadyShown = currentTheme() === name;
        state.previewing = false;
        clearTimeout(previewFlagTimer);
        root.classList.remove('cmdk-previewing');
        if (alreadyShown && typeof window.applyTheme === 'function') {
            // The preview is already on screen: just make it official (saves it and
            // syncs the switcher). No second reveal of something the eye has seen.
            window.applyTheme(name);
            if (name !== state.themeAtOpen && window.Pets && window.Pets.clawd) { try { window.Pets.clawd.do('celebrate'); } catch (_) { /* pets are optional */ } }
        } else {
            // Not previewed (a tap, or "brew coffee"): go through the site's own
            // button so its listeners and the theme transition run as usual.
            if (state.themeAtOpen && currentTheme() !== state.themeAtOpen) paintTheme(state.themeAtOpen);
            const btn = doc.querySelector('.theme-btn[data-theme-val="' + name + '"]');
            if (btn) btn.click();
        }
        // motion.js applies the attribute a frame later inside its transition; only
        // step in if nothing at all is going to change it.
        setTimeout(() => {
            if (currentTheme() !== name && !state.previewing && !root.classList.contains('m-theming')) { paintTheme(name); store.set('theme', name); }
        }, 600);
        state.themeAtOpen = name;
    }

    // Smooth scrolling has no "finished" event everywhere yet: call back once the
    // page has held still for a moment (or after a generous cap).
    function waitForScrollEnd(done) {
        const started = Date.now();
        let last = window.scrollY, stillSince = started;
        (function tick() {
            const now = Date.now();
            if (Math.abs(window.scrollY - last) >= 1) { last = window.scrollY; stillSince = now; }
            if (now - stillSince >= 140 || now - started > 1600) done();
            else setTimeout(tick, 40);
        })();
    }

    let typingTimer = 0;
    function runInTerminal(command) {
        const win = doc.getElementById('terminal-window');
        const input = doc.getElementById('terminal-cli-input');
        const ht = window.HeroTerminal;
        const viaApi = ht && typeof ht.run === 'function';
        if (!input) {
            if (viaApi) ht.run(command);
            else if (typeof window.executeTerminalCommand === 'function') window.executeTerminalCommand(command);
            else toast('terminal not found on this page');
            return;
        }
        clearTimeout(typingTimer);
        const frame = (win || input).getBoundingClientRect();
        const inView = frame.top >= 0 && frame.bottom <= window.innerHeight;
        if (!inView) (win || input).scrollIntoView({ behavior: smooth(), block: 'center' });
        const submit = () => {
            if (viaApi) { input.value = ''; ht.run(command); return; }
            input.value = command;
            // Same path as a person pressing Enter, so history and any future
            // commands added to the terminal keep working from here.
            input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
            if (input.value === command) input.value = '';
        };
        waitForScrollEnd(() => {
            if (!coarsePointer.matches) { try { input.focus({ preventScroll: true }); } catch (_) { /* ignore */ } }
            if (reduceMotion.matches) { submit(); return; }
            let i = 0;
            input.value = '';
            (function type() {
                if (i < command.length) {
                    input.value = command.slice(0, ++i);
                    typingTimer = setTimeout(type, 26 + Math.random() * 34);
                } else typingTimer = setTimeout(submit, 160);
            })();
        });
    }

    function copyText(text, okMessage) {
        const fallback = () => {
            const ta = doc.createElement('textarea');
            ta.value = text; ta.setAttribute('readonly', '');
            ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
            doc.body.appendChild(ta); ta.select();
            let ok = false;
            try { ok = doc.execCommand('copy'); } catch (_) { ok = false; }
            ta.remove();
            toast(ok ? okMessage : 'could not reach the clipboard');
        };
        if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(() => toast(okMessage), fallback);
        else fallback();
    }


    // ---------- catalogue ----------
    const TERMINAL_DESC = {
        help: 'list everything the terminal understands',
        neofetch: 'system stats, with a cat',
        whoami: 'the short bio',
        skills: 'technical capabilities & stack',
        projects: 'featured open-source repositories',
        setup: 'development environment',
        stars: 'overview of starred repositories',
        status: 'what h0tp is up to right now',
        discord: 'live Discord status & activity',
        spotify: 'currently playing track',
        matrix: 'enter the matrix rain',
        date: 'print the current date and time',
        clear: 'clear terminal output',
    };
    const TERMINAL_SKIP = new Set(['theme', 'cat', 'sudo', 'echo', 'exit']); // need arguments, or covered elsewhere
    // With terminal-plus.js on the page (window.HeroTerminal.run) the shell knows a
    // lot more. Listed by hand: only commands that make sense without arguments,
    // in the order a visitor would want them. [command, description, play?, keywords]
    const TERMINAL_PLUS = [
        ['help', 'everything the terminal understands'],
        ['neofetch', 'system info, with Clawd', 0, 'about stats'],
        ['snake', 'the game: arrows, wasd or swipe', 1, 'play game arcade'],
        ['matrix', 'take the red pill', 1, 'rain neo'],
        ['fortune', 'wisdom from an unpaid developer', 1, 'quote joke cookie'],
        ['clawdsay', 'make Clawd say things', 1, 'cowsay crab speak'],
        ['coffee', 'order from the Catppuccin menu', 1, 'brew barista'],
        ['weather', 'the forecast, indoors', 1, 'forecast'],
        ['nyan', 'the original neofetch, Nyan Cat edition', 1, 'cat rainbow'],
        ['ls', 'look around the home directory', 0, 'list files dir'],
        ['tree', 'draw the directory tree', 0, 'files dir'],
        ['whoami', 'the short bio', 0, 'about bio'],
        ['skills', 'technical capabilities & stack'],
        ['projects', 'featured open-source repositories'],
        ['setup', 'development environment'],
        ['stars', 'overview of starred repositories'],
        ['guestbook', 'notes visitors left', 0, 'read sign visitors notes'],
        ['status', 'what h0tp is up to right now'],
        ['discord', 'live Discord status & activity'],
        ['spotify', 'currently playing track', 0, 'music'],
        ['history', 'what you typed (it is remembered)'],
        ['uptime', 'how long you have been here'],
        ['date', 'the current date and time', 0, 'time clock'],
        ['clear', 'wipe the screen'],
    ];

    function staticItems() {
        const items = [];
        const add = (it) => { items.push(it); return it; };

        // navigate
        [
            ['hero', 'Top', 'back to the terminal', ICON.top, 'home hero start intro'],
            ['my-setup', 'Setup', 'stack, skills & AI tools', ICON.setup, 'my setup tech stack tools skills ai'],
            ['featured-projects', 'Projects', 'things I build and maintain', ICON.grid, 'my projects repos repositories work ankimon'],
            ['surprise-section', 'Stars', 'discover projects I starred', ICON.star, 'starred discover surprise'],
            ['cool-people', 'People', 'cool people I follow', ICON.people, 'following friends developers'],
            ['guestbook', 'Guestbook', 'read the notes visitors left', ICON.pen, 'read the guestbook notes visitors signed messages wall'],
            ['footer', 'Footer', 'links, the pets switch, the exit', ICON.flag, 'bottom end contact elsewhere guides'],
        ].forEach(([id, title, sub, icon, keywords]) => {
            if (id !== 'hero' && !doc.getElementById(id)) return;
            add({ id: 'nav:' + id, group: 'navigate', title, sub, icon, keywords: 'go jump section ' + keywords, hint: 'Jump to section', boost: 4, run: () => jumpTo(id) });
        });

        // scopes
        const count = (k) => (state.data[k] ? state.data[k].length : '');
        [
            ['repos', 'Search my repositories', 'everything on github.com/' + GITHUB_USER],
            ['stars', 'Search starred repositories', 'the good stuff I bookmarked'],
            ['people', 'Search people I follow', 'humans with taste'],
            ['run', 'Run a terminal command', 'neofetch, snake, matrix…'],
        ].forEach(([scope, title, sub]) => {
            add({ id: 'scope:' + scope, group: 'search', title, sub, icon: scope === 'run' ? ICON.terminal : scope === 'people' ? ICON.people : scope === 'stars' ? ICON.star : ICON.repo,
                keywords: 'find browse ' + scope, hint: 'Open', keepOpen: true, noRecent: true, boost: -2,
                meta: (count(scope) !== '' && scope !== 'run' ? '<span class="cmdk-count">' + count(scope) + '</span>' : '') + '<kbd class="cmdk-kbd">' + esc(SCOPES[scope].prefix) + '</kbd>',
                run: () => setScope(scope) });
        });

        // theme
        const themeNames = { frappe: 'Frappé', macchiato: 'Macchiato', mocha: 'Mocha', latte: 'Latte' };
        const themeSub = { frappe: 'dark, the default', macchiato: 'dark, a shade deeper', mocha: 'dark, the deepest roast', latte: 'light, for the brave' };
        THEMES.forEach((t) => {
            const own = doc.querySelector('.theme-btn[data-theme-val="' + t + '"] svg');
            const icon = own ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + own.innerHTML + '</svg>' : ICON.cup;
            add({ id: 'theme:' + t, group: 'theme', title: themeNames[t], sub: themeSub[t], icon, theme: t, noRecent: true,
                keywords: 'theme colour color scheme flavour flavor catppuccin appearance ' + (t === 'latte' ? 'light day' : 'dark night') + ' ' + t,
                hint: 'Apply theme', boost: 2,
                meta: state.themeAtOpen === t ? '<span class="cmdk-tag">current</span>' : '',
                run: () => commitTheme(t) });
        });

        // terminal
        const plus = !!(window.HeroTerminal && typeof window.HeroTerminal.run === 'function');
        const list = plus ? TERMINAL_PLUS
            : ((typeof COMMANDS_LIST !== 'undefined' && Array.isArray(COMMANDS_LIST)) ? COMMANDS_LIST : Object.keys(TERMINAL_DESC))
                .filter((cmd) => !TERMINAL_SKIP.has(cmd)).map((cmd) => [cmd, TERMINAL_DESC[cmd] || 'run in the hero terminal']);
        const hasTerminal = !!doc.getElementById('terminal-cli-input');
        if (hasTerminal) {
            list.forEach(([cmd, desc, play, kw]) => {
                if (cmd === 'guestbook' && !window.Guestbook) return;     // that feature is switched off
                add({ id: 'cmd:' + cmd, group: 'terminal', title: cmd, mono: true, sub: desc, icon: play ? ICON.play : ICON.terminal,
                    keywords: 'terminal command run shell cli ' + (kw || ''), hint: play ? 'Play in terminal' : 'Run in terminal', run: () => runInTerminal(cmd) });
            });
            const files = (typeof TERMINAL_FILES !== 'undefined' && TERMINAL_FILES) ? Object.keys(TERMINAL_FILES) : [];
            files.forEach((f) => {
                add({ id: 'cmd:cat ' + f, group: 'terminal', title: 'cat ' + f, mono: true, sub: 'read ' + f, icon: ICON.terminal, quiet: true,
                    keywords: 'terminal file read', hint: 'Run in terminal', run: () => runInTerminal('cat ' + f) });
            });
        }

        // links
        add({ id: 'link:github', group: 'links', title: 'GitHub profile', sub: 'github.com/' + GITHUB_USER, icon: ICON.github, keywords: 'gh code source follow h0tp', hint: 'Open in new tab', external: true, boost: 3, run: () => openUrl('https://github.com/' + GITHUB_USER) });
        add({ id: 'link:discord', group: 'links', title: 'Discord', sub: '@h0tp — say hi', icon: ICON.discord, keywords: 'chat contact message dm', hint: 'Open in new tab', external: true, boost: 2, run: () => openUrl('https://discordapp.com/users/445586026451173377') });
        add({ id: 'link:music', group: 'links', title: 'YouTube Music Together', sub: 'the listen-along guide', icon: ICON.music, keywords: 'ytm guide blog post listen party youtube-music-together', hint: 'Open guide', boost: 2, run: () => openUrl(new URL('youtube-music-together/', doc.baseURI).href, true) });

        // actions
        add({ id: 'act:copy', group: 'actions', title: 'Copy site URL', sub: 'for sharing with the group chat', icon: ICON.link, keywords: 'share link clipboard address', hint: 'Copy to clipboard',
            run: () => { const u = window.location.origin + window.location.pathname; copyText(u, 'copied ' + u.replace(/^https?:\/\//, '').replace(/\/$/, '')); } });
        add({ id: 'act:surprise', group: 'actions', title: 'Surprise me', sub: 'open a random starred repo', icon: ICON.dice, keywords: 'random lucky dice roll shuffle star', hint: 'Roll the dice', external: true,
            run: () => {
                const pool = state.data.stars;
                if (pool && pool.length) {
                    const pick = pool[Math.floor(Math.random() * pool.length)];
                    openUrl(pick.html_url);
                    toast('rolled ' + pick.full_name);
                } else { jumpTo('surprise-section'); const b = doc.getElementById('surprise-btn'); if (b) b.click(); }
            } });
        // The guestbook's form is a GitHub issue; the address comes from assets/guestbook.js
        // (absent when that feature is switched off).
        const guestbook = window.Guestbook;
        if (guestbook && guestbook.signUrl && doc.getElementById('guestbook')) {
            add({ id: 'act:guestbook-sign', group: 'actions', title: 'Sign the guestbook', sub: 'opens a GitHub issue. shows up once approved', icon: ICON.pen,
                keywords: 'guestbook sign note write leave message hello visitor', hint: 'Open in new tab', external: true, boost: 2, run: () => openUrl(guestbook.signUrl) });
        }
        if (plus && hasTerminal) {
            add({ id: 'act:snake', group: 'actions', title: 'Play snake', sub: 'in the hero terminal. best score is kept', icon: ICON.play, keywords: 'game arcade fun bored', hint: 'Play in terminal', run: () => runInTerminal('snake') });
        }
        const pets = window.Pets;
        if (pets && typeof pets.toggle === 'function') {
            const awake = !!pets.enabled;
            add({ id: 'act:pets', group: 'actions', title: awake ? 'Put the pets to sleep' : 'Wake the pets', sub: awake ? 'Clawd and the cat take five' : 'Clawd and the cat, back on shift', icon: ICON.cat,
                keywords: 'pets pet cat oneko neko kitty clawd crab mascot toggle hide show asleep awake on off animation', hint: awake ? 'Lights out' : 'Wake them up', noRecent: true,
                run: () => { pets.set(!awake); toast(awake ? 'shh. the pets are asleep.' : 'the pets are awake. act natural.'); } });
        }

        // easter eggs — only ever surface when searched for
        const egg = (id, title, sub, keywords, run, extra) => add(Object.assign({ id: 'egg:' + id, group: 'eggs', title, sub, mono: true, icon: ICON.spark, keywords, hidden: true, noRecent: true, hint: 'Go on then', run }, extra || {}));
        if (doc.getElementById('terminal-cli-input')) {
            egg('hire', 'sudo hire me', 'elevated privileges, reasonable rates', 'job work recruit recruiter employ hiring resume cv contract', () => runInTerminal('sudo hire me'), { hint: 'Run in terminal' });
        }
        egg('rm', 'rm -rf /', 'delete everything', 'delete remove destroy nuke', () => (plus && hasTerminal ? runInTerminal('rm -rf /') : toast('nice try. there is no build step to break.')), plus && hasTerminal ? { hint: 'Run in terminal (at your own risk)' } : null);
        if (plus && hasTerminal) {
            egg('blame', 'git blame', 'find out whose fault it is', 'git fault bug who', () => runInTerminal('git blame'), { hint: 'Run in terminal' });
            egg('sandwich', 'sudo make me a sandwich', 'xkcd 149', 'sandwich make xkcd food hungry', () => runInTerminal('sudo make me a sandwich'), { hint: 'Run in terminal' });
        }
        egg('vim', ':q!', 'exit vim', 'vim vi quit exit neovim nvim emacs', () => toast('E37: no write since last change. (esc works here, unlike vim.)'));
        egg('pay', 'pay h0tp', 'settle the invoice', 'salary money sponsor donate payment invoice paid unpaid broke', () => toast('402 payment required. just kidding, FOSS is unpaid. stars are free though.'));
        egg('coffee', 'brew coffee', "barista's choice: a random flavour", 'caffeine caffeinated espresso barista random theme tea', () => {
            const others = THEMES.filter((t) => t !== state.themeAtOpen);
            const pick = others[Math.floor(Math.random() * others.length)];
            commitTheme(pick);
            toast('one ' + pick + ', coming up');
        });
        const clawdApi = window.Pets && window.Pets.clawd && typeof window.Pets.clawd.do === 'function';
        if (clawdApi || typeof window.triggerClawdJump === 'function') {
            egg('clawd', 'clawd --jump', 'poke the crab', 'crab mascot claude pixel pet jump', () => {
                jumpTo('hero');
                waitForScrollEnd(() => (clawdApi ? window.Pets.clawd.do('jump') : window.triggerClawdJump(true)));
            });
        }
        return items;
    }

    function langMeta(language) {
        if (!language) return '<span class="cmdk-lang"></span>';
        const hue = LANG_HUE[language.toLowerCase()] || 'overlay1';
        return '<span class="cmdk-lang"><i style="background: var(--ctp-' + hue + ')"></i>' + esc(language) + '</span>';
    }
    function repoMeta(r, isFork) {
        return (isFork ? '<span class="cmdk-tag">fork</span>' : '') + langMeta(r.language) +
            '<span class="cmdk-stars">' + STAR_SMALL + compact(r.stargazers_count) + '</span>';
    }

    function dataItems() {
        const out = [];
        (state.data.repos || []).forEach((r) => out.push({
            id: 'repo:' + r.full_name, group: 'repos', title: r.name, sub: r.description || 'no description. mysterious.', icon: r.fork ? ICON.fork : ICON.repo,
            keywords: (r.language || '') + ' repo project', meta: repoMeta(r, r.fork), hint: 'Open on GitHub', external: true, boost: Math.min(3, Math.log10(1 + (r.stargazers_count || 0)) * 1.5),
            run: () => openUrl(r.html_url),
        }));
        (state.data.stars || []).forEach((r) => out.push({
            id: 'star:' + r.full_name, group: 'stars', title: r.full_name, sub: r.description || '', icon: ICON.star,
            keywords: (r.language || '') + ' starred', meta: repoMeta(r, false), hint: 'Open on GitHub', external: true,
            run: () => openUrl(r.html_url),
        }));
        (state.data.people || []).forEach((p) => out.push({
            id: 'user:' + p.login, group: 'people', title: p.login, sub: [p.name && p.name !== p.login ? p.name : '', p.bio || ''].filter(Boolean).join(' · '), icon: ICON.person, avatar: p.avatar_url,
            keywords: 'person user follow', hint: 'Open on GitHub', external: true,
            run: () => openUrl(p.html_url),
        }));
        return out;
    }

    function loadData() {
        if (state.dataPromise) return state.dataPromise;
        const load = (name) => {
            // port-logic.js keeps a snapshot cache; share it when it is there
            if (typeof window.loadSnapshot === 'function') return window.loadSnapshot(name).catch(() => null);
            return fetch('assets/data/' + name + '.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
        };
        state.dataPromise = Promise.all([load('repos'), load('starred'), load('following')]).then(([repos, stars, people]) => {
            const hide = (typeof HIDE_REPOS !== 'undefined' && Array.isArray(HIDE_REPOS)) ? HIDE_REPOS.map((s) => String(s).toLowerCase()) : [];
            state.data.repos = (Array.isArray(repos) ? repos : []).filter((r) => r && r.name && !hide.includes(r.name.toLowerCase()))
                .slice().sort((a, b) => (b.stargazers_count || 0) - (a.stargazers_count || 0));
            state.data.stars = (Array.isArray(stars) ? stars : []).filter((r) => r && r.full_name);
            state.data.people = (Array.isArray(people) ? people : []).filter((p) => p && p.login);
        }).catch(() => { /* treated as "nothing loaded" below */ }).then(() => {
            // Settled either way: a scope with no rows now says so instead of "fetching…".
            state.dataSettled = true;
            // Nothing at all came back (offline, blocked, 404): let the next visit to a scope try again.
            if (!(state.data.repos || []).length && !(state.data.stars || []).length && !(state.data.people || []).length) state.dataPromise = null;
            catalogue = null;
            if (state.open) render(true);
        });
        return state.dataPromise;
    }

    let catalogue = null;
    function items() {
        if (!catalogue) catalogue = staticItems().concat(dataItems());
        return catalogue;
    }

    // ---------- results ----------
    function compute() {
        const all = items();
        const q = state.query.trim();
        const scope = state.scope;
        const scopeGroup = scope === 'run' ? 'terminal' : scope;
        const groups = [];
        const push = (key, rows) => { if (rows.length) groups.push({ key, rows }); };

        if (!q) {
            if (scope) {
                push(scopeGroup, all.filter((it) => it.group === scopeGroup).map((it) => ({ item: it })));
                if (scope === 'run') push('eggs', all.filter((it) => /^egg:(hire|rm|blame|sandwich)$/.test(it.id) && /terminal/i.test(it.hint)).map((it) => ({ item: it })));
                return groups;
            }
            const byId = new Map(all.map((it) => [it.id, it]));
            push('recent', recent.map((id) => byId.get(id)).filter(Boolean).slice(0, RECENT_SHOWN).map((it) => ({ item: it, recent: true })));
            ['navigate', 'search', 'theme', 'links', 'actions'].forEach((g) => push(g, all.filter((it) => it.group === g).map((it) => ({ item: it }))));
            return groups;
        }

        const lower = q.toLowerCase();
        const tokens = lower.split(/\s+/).filter(Boolean);
        const joined = tokens.join('');
        const buckets = new Map();
        for (const it of all) {
            if (scope && it.group !== scopeGroup && !(scope === 'run' && /^egg:(hire|rm|blame|sandwich)$/.test(it.id) && /terminal/i.test(it.hint))) continue;
            const mt = matchItem(it, tokens, joined);
            if (!mt) continue;
            // eggs and the quieter commands only answer to a confident match
            if ((it.hidden || it.quiet) && !scope && !tokens.every((tok) => tok.length > 1 && (it._t.toLowerCase().includes(tok) || it._kw.split(' ').includes(tok)))) continue;
            const ri = recent.indexOf(it.id);
            const score = mt.score + (it.boost || 0) + (ri >= 0 ? 5 - ri * 0.5 : 0);
            if (!buckets.has(it.group)) buckets.set(it.group, []);
            buckets.get(it.group).push({ item: it, score, titlePos: mt.titlePos, subPos: mt.subPos });
        }
        const ranked = [];
        buckets.forEach((rows, key) => {
            rows.sort((a, b) => b.score - a.score);
            ranked.push({ key, rows: scope ? rows : rows.slice(0, GROUP_CAP), more: scope ? 0 : Math.max(0, rows.length - GROUP_CAP), top: rows[0].score });
        });
        ranked.sort((a, b) => b.top - a.top || GROUP_ORDER.indexOf(a.key) - GROUP_ORDER.indexOf(b.key));
        ranked.forEach((g) => groups.push(g));

        if (scope === 'run') {
            const exact = all.some((it) => it.group === 'terminal' && it.title === lower);
            if (!exact) groups.push({ key: 'terminal-raw', label: '~/terminal/stdin', rows: [{ item: {
                id: 'raw', title: q, mono: true, sub: 'run exactly as typed', icon: ICON.terminal, hint: 'Run in terminal', noRecent: true, run: () => runInTerminal(q),
            } }] });
        } else if (!scope) {
            groups.push({ key: 'elsewhere', fallback: true, rows: [{ item: {
                id: 'gh-search', title: 'Search GitHub for “' + q + '”', sub: '', icon: ICON.github, hint: 'Open in new tab', external: true, noRecent: true,
                run: () => openUrl('https://github.com/search?q=' + encodeURIComponent(q)),
            } }] });
        }
        return groups;
    }

    // ---------- DOM ----------
    let el = null; // { rootEl, panel, input, list, hl, scopeChip, footAction, live, toastEl, trigger }

    function build() {
        const rootEl = doc.createElement('div');
        rootEl.className = 'cmdk-root';
        rootEl.hidden = true;
        rootEl.innerHTML =
            '<div class="cmdk-backdrop" data-cmdk-close></div>' +
            '<div class="cmdk-panel" role="dialog" aria-modal="true" aria-label="Command palette">' +
              '<div class="cmdk-grab" aria-hidden="true"></div>' +
              '<div class="cmdk-header">' +
                '<span class="cmdk-lead" aria-hidden="true">' + ICON.search + '</span>' +
                '<span class="cmdk-scope" hidden></span>' +
                '<input class="cmdk-input" id="cmdk-input" type="text" role="combobox" aria-expanded="true" aria-haspopup="listbox" aria-controls="cmdk-list" aria-autocomplete="list" aria-label="Search commands, repositories and people" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="go" />' +
                '<button type="button" class="cmdk-esc" data-cmdk-close tabindex="-1" aria-label="Close command palette"><kbd class="cmdk-kbd">esc</kbd><span class="cmdk-esc-x">' + ICON.close + '</span></button>' +
              '</div>' +
              '<div class="cmdk-list" id="cmdk-list" role="listbox" aria-label="Results" tabindex="-1"></div>' +
              '<div class="cmdk-footer" aria-hidden="true">' +
                '<span class="cmdk-hints">' +
                  '<span><kbd class="cmdk-kbd">↑</kbd><kbd class="cmdk-kbd">↓</kbd>navigate</span>' +
                  '<span><kbd class="cmdk-kbd">tab</kbd>next group</span>' +
                  '<span class="cmdk-hint-prefix"><kbd class="cmdk-kbd">&gt;</kbd><kbd class="cmdk-kbd">@</kbd><kbd class="cmdk-kbd">*</kbd><kbd class="cmdk-kbd">/</kbd>scopes</span>' +
                '</span>' +
                '<span class="cmdk-action"><span class="cmdk-action-label"></span><kbd class="cmdk-kbd">↵</kbd></span>' +
              '</div>' +
              '<div class="cmdk-live" role="status" aria-live="polite"></div>' +
            '</div>';
        doc.body.appendChild(rootEl);

        const toastEl = doc.createElement('div');
        toastEl.className = 'cmdk-toast';
        toastEl.setAttribute('role', 'status');
        toastEl.setAttribute('aria-live', 'polite');
        doc.body.appendChild(toastEl);

        el = {
            rootEl, toastEl,
            panel: rootEl.querySelector('.cmdk-panel'),
            header: rootEl.querySelector('.cmdk-header'),
            grab: rootEl.querySelector('.cmdk-grab'),
            input: rootEl.querySelector('.cmdk-input'),
            list: rootEl.querySelector('.cmdk-list'),
            lead: rootEl.querySelector('.cmdk-lead'),
            scopeChip: rootEl.querySelector('.cmdk-scope'),
            actionLabel: rootEl.querySelector('.cmdk-action-label'),
            live: rootEl.querySelector('.cmdk-live'),
            trigger: el && el.trigger,
        };

        el.input.addEventListener('input', onInput);
        el.input.addEventListener('keydown', onKeydown);
        // Keys pressed while focus is elsewhere in the dialog (on touch devices the palette opens
        // with focus on the result list, so the on-screen keyboard stays down — but a hardware
        // keyboard may still be attached): Esc always closes, the list keys work, and typing
        // lands in the search field.
        el.panel.addEventListener('keydown', (e) => {
            if (e.target === el.input || e.isComposing || e.keyCode === 229) return;
            if (e.key === 'Escape') { onKeydown(e); return; }
            if (e.target !== el.list && e.target !== el.panel) return;   // buttons keep their own keys
            if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', 'Tab', 'Enter'].includes(e.key)) { onKeydown(e); return; }
            const printable = e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
            if (!printable && e.key !== 'Backspace') return;
            e.preventDefault();
            el.input.focus({ preventScroll: true });
            if (printable) el.input.value += e.key;
            else if (el.input.value) el.input.value = el.input.value.slice(0, -1);
            else if (state.scope) { setScope(null); return; }
            onInput();
        });
        rootEl.addEventListener('click', (e) => {
            if (e.target.closest('[data-cmdk-close]')) { close(); return; }
            const row = e.target.closest('.cmdk-item');
            if (row) {
                const i = +row.dataset.i, target = state.flat[i];
                // a theme that was not being previewed (touch): skip the preview so the site's own transition plays
                if (target && target.item.theme && i !== state.active) { endPreview(); state.active = i; } else setActive(i, false);
                activate();
            }
        });
        el.list.addEventListener('mousemove', (e) => {
            // ignore the synthetic moves a scrolling list produces under a resting pointer
            if (e.clientX === state.pointer.x && e.clientY === state.pointer.y) return;
            state.pointer.x = e.clientX; state.pointer.y = e.clientY;
            const row = e.target.closest('.cmdk-item');
            if (row && +row.dataset.i !== state.active) setActive(+row.dataset.i, false);
        });
        // keep the page still while the palette is open, without touching its scrollbar
        const block = (e) => {
            const inList = e.target.closest('.cmdk-list');
            if (!inList || inList.scrollHeight <= inList.clientHeight) e.preventDefault();
        };
        rootEl.addEventListener('wheel', block, { passive: false });
        rootEl.addEventListener('touchmove', block, { passive: false });
        // taps inside the panel must not steal focus from the input on desktop
        el.panel.addEventListener('mousedown', (e) => { if (e.target !== el.input) e.preventDefault(); });
        initSheetDrag();
    }

    // phone: drag the sheet down by its handle/header to dismiss
    function initSheetDrag() {
        let startY = 0, dy = 0, dragging = false;
        const begin = (e) => {
            if (!window.matchMedia('(max-width: 640px)').matches || e.target === el.input) return;
            dragging = true; startY = e.touches[0].clientY; dy = 0;
            el.panel.style.transition = 'none';
        };
        const move = (e) => {
            if (!dragging) return;
            dy = Math.max(0, e.touches[0].clientY - startY);
            el.panel.style.transform = 'translateY(' + dy + 'px)';
        };
        const end = () => {
            if (!dragging) return;
            dragging = false;
            el.panel.style.transition = '';
            el.panel.style.transform = '';
            if (dy > 90) close();
        };
        [el.grab, el.header].forEach((node) => {
            node.addEventListener('touchstart', begin, { passive: true });
            node.addEventListener('touchmove', move, { passive: true });
            node.addEventListener('touchend', end);
            node.addEventListener('touchcancel', end);
        });
    }

    function rowHtml(row, i) {
        const it = row.item;
        const lead = it.avatar
            ? '<span class="cmdk-ico cmdk-ico-avatar">' + ICON.person + '<img src="' + esc(it.avatar) + (it.avatar.indexOf('?') < 0 ? '?' : '&') + 's=56" alt="" loading="lazy" decoding="async" onerror="this.remove()"></span>'
            : '<span class="cmdk-ico">' + (row.recent ? ICON.clock : it.icon) + '</span>';
        let title = highlight(it.title, row.titlePos);
        if (it.group === 'stars') {
            // dim the owner, keep the repo name strong — highlights stay index-exact
            const slash = it.title.indexOf('/');
            const set = row.titlePos || new Set();
            const left = new Set(), right = new Set();
            set.forEach((p) => { if (p <= slash) left.add(p); else right.add(p - slash - 1); });
            title = '<span class="cmdk-owner">' + highlight(it.title.slice(0, slash + 1), left) + '</span>' + highlight(it.title.slice(slash + 1), right);
        }
        const sub = it.sub ? '<span class="cmdk-sub">' + highlight(it.sub, row.subPos) + '</span>' : '';
        const meta = (it.meta || '') + (it.external ? '<span class="cmdk-out">' + ICON.out + '</span>' : '');
        return '<div class="cmdk-item' + (it.mono ? ' cmdk-mono' : '') + '" role="option" aria-selected="false" id="cmdk-opt-' + i + '" data-i="' + i + '">' +
            lead +
            '<span class="cmdk-text"><span class="cmdk-title">' + title + '</span>' + sub + '</span>' +
            (meta ? '<span class="cmdk-meta">' + meta + '</span>' : '') +
            '</div>';
    }

    const EMPTY_LINES = [
        'Nothing here. Even the cat looked.',
        'No results. Have you tried turning the query off and on again?',
        'Zero matches. It works on my machine, though.',
        'Nope. That must be in the paid tier (there is no paid tier).',
    ];

    function render(keepActive) {
        if (!el) return;
        const groups = compute();
        const prevId = keepActive && state.flat[state.active] ? state.flat[state.active].item.id : null;
        state.flat = [];
        let html = '<div class="cmdk-hl" aria-hidden="true"></div>';
        const q = state.query.trim();
        const real = groups.filter((g) => !g.fallback);
        if (q && !real.length) {
            const line = EMPTY_LINES[q.length % EMPTY_LINES.length];
            html += '<div class="cmdk-empty">' +
                '<span class="cmdk-empty-cat" aria-hidden="true"></span>' +
                '<p class="cmdk-empty-cmd"><span>zsh:</span> command not found: ' + esc(q.length > 28 ? q.slice(0, 27) + '…' : q) + '</p>' +
                '<p class="cmdk-empty-line">' + esc(line) + '</p>' +
                '</div>';
        } else if (!q && state.scope && !groups.length) {
            if (state.dataSettled) {
                // The data never arrived (or the list is empty): say so, and point somewhere useful.
                html += '<div class="cmdk-empty">' +
                    '<p class="cmdk-empty-cmd"><span>ls:</span> ' + esc(SCOPES[state.scope].label) + ': nothing to list</p>' +
                    '<p class="cmdk-empty-line">Couldn’t load this list just now. It all lives on github.com/' + esc(GITHUB_USER) + ' — or press esc and try again in a moment.</p>' +
                    '</div>';
            } else {
                html += '<div class="cmdk-empty"><p class="cmdk-empty-cmd"><span>~</span> fetching ' + esc(SCOPES[state.scope].label) + '…</p></div>';
            }
        }
        groups.forEach((g, gi) => {
            const label = g.label || GROUP_LABEL[g.key] || g.key;
            html += '<div class="cmdk-group" role="group" aria-labelledby="cmdk-g-' + gi + '">' +
                '<div class="cmdk-group-label" id="cmdk-g-' + gi + '"><span>' + esc(label) + '</span>' +
                (g.more ? '<span class="cmdk-more">+' + g.more + ' more</span>' : '') + '</div>';
            g.rows.forEach((row) => { row.g = gi; html += rowHtml(row, state.flat.length); state.flat.push(row); });
            html += '</div>';
        });
        el.list.innerHTML = html;
        el.hl = el.list.querySelector('.cmdk-hl');
        let idx = 0;
        if (prevId) { const k = state.flat.findIndex((r) => r.item.id === prevId); if (k >= 0) idx = k; }
        state.active = -1;
        setActive(idx, true, true);
        if (!keepActive) el.list.scrollTop = 0;
        const n = state.flat.length;
        el.live.textContent = q ? (real.length ? n + (n === 1 ? ' result' : ' results') : 'No results. Press Enter to search GitHub instead.') : '';
    }

    function setActive(i, viaKeyboard, instant) {
        const n = state.flat.length;
        if (!n) {
            state.active = -1;
            el.input.removeAttribute('aria-activedescendant');
            if (el.hl) el.hl.style.opacity = '0';
            el.actionLabel.parentNode.style.visibility = 'hidden';
            endPreview();
            return;
        }
        i = Math.max(0, Math.min(n - 1, i));
        const prev = el.list.querySelector('.cmdk-item[aria-selected="true"]');
        if (prev) prev.setAttribute('aria-selected', 'false');
        const node = doc.getElementById('cmdk-opt-' + i);
        if (!node) return;
        state.active = i;
        node.setAttribute('aria-selected', 'true');
        el.input.setAttribute('aria-activedescendant', node.id);

        // sliding highlight
        if (el.hl) {
            if (instant) el.hl.style.transition = 'none';
            el.hl.style.opacity = '1';
            el.hl.style.height = node.offsetHeight + 'px';
            el.hl.style.transform = 'translate3d(0,' + node.offsetTop + 'px,0)';
            if (instant) { void el.hl.offsetHeight; el.hl.style.transition = ''; }
        }
        if (viaKeyboard) {
            const list = el.list, pad = 8;
            const top = node.offsetTop, bottom = top + node.offsetHeight;
            if (i === 0) list.scrollTop = 0;
            else if (i === n - 1) list.scrollTop = list.scrollHeight;
            else if (top - pad < list.scrollTop) list.scrollTop = top - pad - 28;
            else if (bottom + pad > list.scrollTop + list.clientHeight) list.scrollTop = bottom + pad - list.clientHeight;
        }
        const it = state.flat[i].item;
        el.actionLabel.textContent = it.hint || 'Select';
        el.actionLabel.parentNode.style.visibility = '';
        if (it.theme) previewTheme(it.theme); else endPreview();
    }

    function activate() {
        const row = state.flat[state.active];
        if (!row) return;
        const it = row.item;
        if (!it.noRecent) {
            recent = [it.id].concat(recent.filter((x) => x !== it.id)).slice(0, RECENT_MAX);
            store.set(RECENT_KEY, JSON.stringify(recent));
        }
        if (it.keepOpen) { it.run(); return; }
        const restore = !/^(cmd:|raw|act:snake|egg:(hire|rm|blame|sandwich))/.test(it.id);
        close({ restoreFocus: restore, keepTheme: !!it.theme });
        it.run();
        catalogue = null; // titles like the cat toggle and "current" theme depend on state
    }

    function setScope(scope) {
        state.scope = scope;
        state.query = '';
        el.input.value = '';
        syncHeader();
        render(false);
        if (scope && scope !== 'run') loadData();
    }

    function syncHeader() {
        const sc = state.scope ? SCOPES[state.scope] : null;
        el.scopeChip.hidden = !sc;
        el.lead.hidden = !!sc;
        el.scopeChip.textContent = sc ? sc.label : '';
        const narrow = window.matchMedia('(max-width: 640px)').matches;
        el.input.placeholder = sc ? (narrow ? sc.short : sc.placeholder) : (narrow ? 'Search repos, people, commands…' : 'Search repos, stars, people, commands…');
    }

    function onInput() {
        let v = el.input.value;
        if (!state.scope && v.length >= 1 && PREFIX_TO_SCOPE[v[0]]) {
            state.scope = PREFIX_TO_SCOPE[v[0]];
            v = v.slice(1).replace(/^\s+/, '');
            el.input.value = v;
            syncHeader();
            if (state.scope !== 'run') loadData();
        }
        state.query = v;
        render(false);
    }

    function move(delta) {
        const n = state.flat.length;
        if (!n) return;
        setActive((state.active + delta + n) % n, true);
    }

    function moveGroup(dir) {
        const n = state.flat.length;
        if (!n) return;
        const starts = [];
        state.flat.forEach((r, i) => { if (i === 0 || state.flat[i - 1].g !== r.g) starts.push(i); });
        const cur = state.flat[state.active] ? state.flat[state.active].g : 0;
        let k = starts.findIndex((s) => state.flat[s].g === cur);
        k = (k + dir + starts.length) % starts.length;
        setActive(starts[k], true);
    }

    function onKeydown(e) {
        if (e.isComposing || e.keyCode === 229) return;
        switch (e.key) {
            case 'ArrowDown': e.preventDefault(); move(1); break;
            case 'ArrowUp': e.preventDefault(); move(-1); break;
            case 'PageDown': e.preventDefault(); setActive(Math.min(state.flat.length - 1, state.active + 6), true); break;
            case 'PageUp': e.preventDefault(); setActive(Math.max(0, state.active - 6), true); break;
            case 'Home': e.preventDefault(); setActive(0, true); break;
            case 'End': e.preventDefault(); setActive(state.flat.length - 1, true); break;
            case 'Tab': e.preventDefault(); moveGroup(e.shiftKey ? -1 : 1); break;
            case 'Enter': e.preventDefault(); activate(); break;
            case 'Escape':
                e.preventDefault(); e.stopPropagation();
                if (state.scope) setScope(null); else close();
                break;
            case 'Backspace':
                if (state.scope && el.input.value === '') { e.preventDefault(); setScope(null); }
                break;
            default: break;
        }
    }

    // ---------- open / close ----------
    function syncViewport() {
        const vv = window.visualViewport;
        if (!vv || !el) return;
        el.rootEl.style.setProperty('--cmdk-vt', vv.offsetTop + 'px');
        el.rootEl.style.setProperty('--cmdk-vh', vv.height + 'px');
    }

    function open(opts) {
        if (state.open) return;
        if (!el || !el.rootEl) build();
        clearTimeout(state.closeTimer);
        state.open = true;
        state.lastFocus = doc.activeElement && doc.activeElement !== doc.body ? doc.activeElement : null;
        state.themeAtOpen = currentTheme();
        state.previewing = false;
        state.query = '';
        state.scope = (opts && opts.scope) || null;
        state.pointer.x = state.pointer.y = -1;
        catalogue = null;
        el.input.value = '';
        syncHeader();
        syncViewport();
        el.rootEl.hidden = false;
        root.classList.add('cmdk-open');
        render(false);
        void el.panel.offsetWidth; // commit the start state so the entrance animates
        el.rootEl.setAttribute('data-state', 'open');
        if (el.trigger) el.trigger.setAttribute('aria-expanded', 'true');
        // phones: leave the keyboard down so the whole sheet is browsable by thumb
        if (!coarsePointer.matches) el.input.focus({ preventScroll: true });
        else el.list.focus({ preventScroll: true });
        loadData();
    }

    function close(opts) {
        if (!state.open) return;
        state.open = false;
        if (!(opts && opts.keepTheme)) endPreview();
        el.rootEl.setAttribute('data-state', 'closing');
        root.classList.remove('cmdk-open');
        if (el.trigger) el.trigger.setAttribute('aria-expanded', 'false');
        el.input.blur();
        const back = state.lastFocus;
        state.lastFocus = null;
        if ((!opts || opts.restoreFocus !== false) && back && doc.contains(back)) {
            try { back.focus({ preventScroll: true }); } catch (_) { /* ignore */ }
        }
        clearTimeout(state.closeTimer);
        state.closeTimer = setTimeout(() => {
            if (state.open) return;
            el.rootEl.hidden = true;
            el.rootEl.removeAttribute('data-state');
            el.list.innerHTML = '';
        }, reduceMotion.matches ? 90 : 200);
    }

    function toggle() { if (state.open) close(); else open(); }

    // ---------- toast ----------
    let toastTimer = 0;
    function toast(message) {
        if (!el || !el.toastEl) build();
        el.toastEl.textContent = message;
        el.toastEl.classList.remove('is-in');
        void el.toastEl.offsetWidth;
        el.toastEl.classList.add('is-in');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => el.toastEl.classList.remove('is-in'), 2800);
    }

    // ---------- global wiring ----------
    function isTyping(target) {
        if (!target || target === doc.body) return false;
        const tag = target.tagName;
        return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
    }

    window.addEventListener('keydown', (e) => {
        if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key === 'k' || e.key === 'K')) {
            e.preventDefault();
            toggle();
            return;
        }
        if (!state.open && e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !isTyping(e.target)) {
            e.preventDefault();
            open();
        }
    }, true);

    // focus stays inside the dialog while it is open
    doc.addEventListener('focusin', (e) => {
        if (!state.open || !el || el.panel.contains(e.target)) return;
        el.input.focus({ preventScroll: true });
    });

    if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', () => { if (state.open) syncViewport(); });
        window.visualViewport.addEventListener('scroll', () => { if (state.open) syncViewport(); });
    }
    window.addEventListener('resize', () => { if (state.open && state.active >= 0) setActive(state.active, false, true); });

    // ---------- the discoverable trigger ----------
    function mountTrigger() {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'cmdk-trigger';
        // The accessible name starts with the visible word (WCAG 2.5.3); the shortcut is
        // exposed through aria-keyshortcuts, so the <kbd> itself is hidden from AT.
        btn.setAttribute('aria-label', 'Search — open the command palette');
        btn.setAttribute('aria-haspopup', 'dialog');
        btn.setAttribute('aria-expanded', 'false');
        btn.setAttribute('aria-keyshortcuts', isMac ? 'Meta+K' : 'Control+K');
        btn.title = 'Search & commands (' + (isMac ? '⌘K' : 'Ctrl K') + ')';
        btn.innerHTML = ICON.search + '<span class="cmdk-trigger-label">Search</span>' +
            '<kbd class="cmdk-trigger-kbd" aria-hidden="true">' + (isMac ? '<span>⌘</span>K' : '<span>Ctrl</span>K') + '</kbd>';
        btn.addEventListener('click', () => open());
        const host = doc.querySelector('.top-nav-container');
        if (host) host.insertBefore(btn, host.firstChild);
        else { btn.classList.add('cmdk-trigger-floating'); doc.body.appendChild(btn); }
        el = el || {};
        el.trigger = btn;
    }

    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', mountTrigger);
    else mountTrigger();

    window.__cmdk = { open, close, toggle };
})();
