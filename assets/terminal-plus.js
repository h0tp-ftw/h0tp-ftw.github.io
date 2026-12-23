// ============================================
// TERMINAL PLUS — the hero terminal, grown up.
//
// Plugs into the small extension hook in port-logic.js (window.HeroTerminal):
//   · a virtual filesystem built from the site's own data (ls, cd, tree, cat, grep, open)
//   · a real shell feel: tab completion (cycling), persisted history, ctrl+l / ctrl+c / ctrl+u,
//     "did you mean", && chains, a typed boot sequence
//   · toys: neofetch (pixel Clawd), snake, matrix, fortune, clawdsay, coffee, sudo, rm -rf /
//
// Classic script, no dependencies. If this file never loads, the built-in
// terminal in port-logic.js keeps working exactly as before.
// ============================================
(function () {
    'use strict';

    const HT = window.HeroTerminal;
    const $ = (id) => document.getElementById(id);
    const win = $('terminal-window');
    const body = $('terminal-body');
    const out = $('terminal-output');
    const input = $('terminal-cli-input');
    if (!HT || !win || !body || !out || !input) return;

    const root = document.documentElement;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const coarsePointer = window.matchMedia('(pointer: coarse)');
    const USER = 'h0tp';
    const HOME = '/home/' + USER;
    const GITHUB = 'https://github.com/h0tp-ftw';
    const DISCORD = 'https://discordapp.com/users/' + (typeof DISCORD_USER_ID !== 'undefined' ? DISCORD_USER_ID : '445586026451173377');
    const THEMES = [
        { id: 'frappe', name: 'Frappé', note: 'dark · the default' },
        { id: 'macchiato', name: 'Macchiato', note: 'dark · a shade deeper' },
        { id: 'mocha', name: 'Mocha', note: 'dark · the deepest' },
        { id: 'latte', name: 'Latte', note: 'light · for the brave' }
    ];
    // Commands the built-in engine (port-logic.js) still answers itself.
    const BUILTINS = ['whoami', 'bio', 'skills', 'setup', 'status', 'discord', 'spotify', 'echo', 'date', 'exit'];

    // ------------------------------------------------------------------
    // Small helpers
    // ------------------------------------------------------------------
    const esc = (value) => String(value == null ? '' : value).replace(/[&<>'"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[c]);
    const safeUrl = (url) => (/^https?:\/\//i.test(String(url || '')) ? String(url) : '#');
    const link = (url, label) => '<a class="tp-link" href="' + esc(safeUrl(url)) + '" target="_blank" rel="noopener noreferrer">' + esc(label == null ? url : label) + '</a>';
    const runBtn = (command, label, cls) => '<button type="button" class="tp-run ' + (cls || '') + '" data-run="' + esc(command) + '">' + esc(label == null ? command : label) + '</button>';
    const c = (color, text) => '<span class="tp-' + color + '">' + text + '</span>';
    // Anything printed through err() marks the running command as failed (see report()).
    let failed = false;
    const err = (text) => { failed = true; return '<div class="tp-red">' + text + '</div>'; };
    const emit = (type, detail) => { try { document.dispatchEvent(new CustomEvent(type, { detail })); } catch (_) { /* very old browser */ } };
    const pick = (list) => list[Math.floor(Math.random() * list.length)];
    const store = {
        get(key, fallback) { try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); } catch (_) { return fallback; } },
        set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) { /* private mode */ } }
    };
    const currentTheme = () => root.getAttribute('data-theme') || 'frappe';
    const hasGuestbook = () => !!(window.Guestbook && typeof window.Guestbook.entries === 'function');
    const guestbookNotes = () => { try { return window.Guestbook.entries(); } catch (_) { return []; } };
    const fmtDuration = (ms) => {
        const s = Math.floor(ms / 1000);
        const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
        return (h ? h + 'h ' : '') + (h || m ? m + 'm ' : '') + sec + 's';
    };
    const quotePath = (p) => (/\s/.test(p) ? '"' + p + '"' : p);

    // ------------------------------------------------------------------
    // Output
    // ------------------------------------------------------------------
    const live = document.createElement('div');
    live.className = 'tp-sr';
    live.setAttribute('aria-live', 'polite');
    win.appendChild(live);
    // How to get around (and out) with a keyboard, for people who cannot see the help footer.
    const keysHint = document.createElement('div');
    keysHint.className = 'tp-sr';
    keysHint.id = 'tp-keys-hint';
    keysHint.textContent = 'Type help and press Enter to list commands. Tab completes a command or path when there is one to complete, otherwise it moves on. Escape closes suggestions, clears the line, then leaves the prompt.';
    win.appendChild(keysHint);
    input.setAttribute('aria-describedby', keysHint.id);

    const scrollToBottom = () => {
        const go = () => { body.scrollTop = alt ? 0 : body.scrollHeight; };
        go();
        requestAnimationFrame(go);
    };

    function promptHtml() {
        return '<span class="terminal-user">' + USER + '</span>@<span class="terminal-prompt">portfolio</span>:<span class="terminal-path">' + esc(HT.cwd || '~') + '</span>$ ';
    }

    function echo(commandText, suffixHtml) {
        const entry = document.createElement('div');
        entry.className = 'terminal-history-entry';
        entry.innerHTML = promptHtml() + '<span class="terminal-cmd-text">' + esc(commandText) + '</span>' + (suffixHtml || '');
        out.appendChild(entry);
        return entry;
    }

    function print(html, extraClass) {
        const el = document.createElement('div');
        el.className = 'terminal-cmd-result tp-out' + (extraClass ? ' ' + extraClass : '') + (failed ? ' tp-error' : '');
        // A DOM node is appended as it is: output built from other people's text (the
        // guestbook) is assembled with textContent and never passes through innerHTML.
        if (html && typeof html === 'object' && html.nodeType) el.appendChild(html);
        else el.innerHTML = html;
        out.appendChild(el);
        while (out.childElementCount > 400) out.firstElementChild.remove();     // a long session should not grow without bound
        live.textContent = el.textContent.replace(/\s+/g, ' ').trim().slice(0, 400);
        return el;
    }

    // ------------------------------------------------------------------
    // Virtual filesystem
    // ------------------------------------------------------------------
    const dir = (children, meta) => Object.assign({ type: 'dir', children: children || {} }, meta || {});
    const file = (render, meta) => Object.assign({ type: 'file', render }, meta || {});
    const data = { repos: [], stars: [], people: [], loaded: false };
    let fsRoot = null;
    let cwd = HOME;

    const EXTRA_FILES = {
        'todo.md': '# TODO\n- [x] make website breathtaking\n- [x] impress the ladies\n- [ ] sleep\n- [ ] touch grass\n- [ ] get paid for open source (lol)',
        '.bashrc': 'alias please="sudo"\nalias yolo="git push --force"\nalias coffee="coffee"   # recursion is a feature\nexport EDITOR="whatever the agent is using"'
    };

    function staticFile(name, html) {
        return file(() => {
            let text = html;
            if (/\.md$/.test(name)) {
                text = text.split('\n').map((line) => {
                    if (/^#+\s/.test(line)) return '<span class="tp-h">' + line + '</span>';
                    return line.replace(/^- \[x\]/, '<span class="tp-green">- [x]</span>').replace(/^- \[ \]/, '<span class="tp-dim">- [ ]</span>');
                }).join('\n');
            }
            if (!/<a\s/i.test(text)) text = text.replace(/https?:\/\/[^\s<]+/g, (u) => link(u, u));
            return '<div class="tp-pre">' + text + '</div>';
        }, { size: html.length });
    }

    function repoReadme(r) {
        const desc = r.description ? esc(r.description.trim()) : c('dim', 'No description. The code is the documentation. (It is not.)');
        const facts = [
            c('yellow', '★ ' + (r.stargazers_count || 0)),
            c('dim', (r.forks_count || 0) + ' fork' + (r.forks_count === 1 ? '' : 's')),
            r.language ? c('blue', esc(r.language)) : '',
            r.fork ? c('dim', 'fork') : ''
        ].filter(Boolean).join(c('dim', '  ·  '));
        return '<div class="tp-readme"><div class="tp-h"># ' + esc(r.name) + '</div><div>' + desc + '</div><div class="tp-facts">' + facts + '</div><div>' + link(r.html_url, String(r.html_url || '').replace(/^https?:\/\//, '')) + '</div></div>';
    }

    function buildFs() {
        const home = {};
        const files = Object.assign({}, EXTRA_FILES, window.TERMINAL_FILES || {});
        Object.keys(files).forEach((name) => {
            // status.txt is rewritten live by the Discord presence code — read it at cat-time.
            home[name] = name === 'status.txt'
                ? file(() => '<div>' + ((window.TERMINAL_FILES || {})['status.txt'] || files[name]) + '</div>', { size: 9 })
                : staticFile(name, String(files[name]));
        });
        home['.env'] = file(() => err('cat: .env: Permission denied ' + c('dim', '(nice try)')), { size: 42, secret: true });
        // The guestbook as a file. Its text comes from visitors, so it is drawn as DOM nodes
        // (renderNode) and searched as plain text (plain), never as HTML.
        if (hasGuestbook()) {
            home['guestbook.txt'] = file(() => '', {
                renderNode: (limit) => guestbookNode(limit),
                plain: () => guestbookNotes().slice().reverse().map((e) => '@' + e.login + ': ' + e.text).join('\n')
            });
            // The notes may arrive after this is built: the size is worked out when it is asked for.
            Object.defineProperty(home['guestbook.txt'], 'size', { enumerable: true,
                get: () => guestbookNotes().reduce((sum, e) => sum + e.login.length + e.text.length + 4, 0) });
        }

        const projects = {};
        data.repos.forEach((r) => {
            projects[r.name] = dir({ 'README.md': file(() => repoReadme(r), { size: (r.description || '').length + 120 }) }, { repo: r, url: r.html_url });
        });
        const stars = {};
        data.stars.forEach((r) => {
            let name = r.name + '.md';
            if (stars[name]) name = (r.owner && r.owner.login ? r.owner.login + '--' : '') + name;
            stars[name] = file(() => repoReadme(Object.assign({}, r, { name: r.full_name || r.name })), { size: (r.description || '').length + 120, repo: r, url: r.html_url });
        });
        const people = {};
        data.people.forEach((p) => {
            people[p.login + '.txt'] = file(() => '<div class="tp-readme"><div>' + c('accent tp-b', esc(p.name || p.login)) + ' ' + c('dim', '@' + esc(p.login)) + '</div>' +
                (p.bio ? '<div>' + esc(String(p.bio).trim()) + '</div>' : '') + '<div>' + link(p.html_url, String(p.html_url || '').replace(/^https?:\/\//, '')) + '</div></div>', { size: (p.bio || '').length + 60, url: p.html_url });
        });
        home.projects = dir(projects);
        home.stars = dir(stars);
        home.people = dir(people);
        fsRoot = dir({ home: dir({ [USER]: dir(home) }) });
    }

    function loadData() {
        // The page has already asked for these snapshots: share port-logic's cached loader rather than
        // fetching them a second time (our own fetch is only for a page without it).
        const grab = (name) => {
            let pending = null;
            try { if (typeof window.loadSnapshot === 'function') pending = window.loadSnapshot(name); } catch (_) { pending = null; }
            if (!pending || typeof pending.then !== 'function') pending = fetch('assets/data/' + name + '.json').then((r) => (r.ok ? r.json() : []));
            return Promise.resolve(pending).then((v) => (Array.isArray(v) ? v : [])).catch(() => []);
        };
        return Promise.all([grab('repos'), grab('starred'), grab('following')]).then(([repos, stars, people]) => {
            const showcase = (typeof SHOWCASE_FORKS !== 'undefined' ? SHOWCASE_FORKS : []).map((n) => n.toLowerCase());
            const hidden = (typeof HIDE_REPOS !== 'undefined' ? HIDE_REPOS : []).map((n) => n.toLowerCase());
            // Same visibility rules as the "My Projects" section.
            data.repos = repos.filter((r) => {
                const name = String(r.name || '').toLowerCase();
                if (!name || r.full_name === 'h0tp-ftw/h0tp-ftw') return false;
                if (hidden.includes(name)) return false;
                return !(r.fork && !showcase.includes(name));
            }).sort((a, b) => (b.stargazers_count || 0) - (a.stargazers_count || 0));
            data.stars = stars.filter((r) => r && r.name);
            data.people = people.filter((p) => p && p.login).slice().sort((a, b) => a.login.localeCompare(b.login));
            data.loaded = true;
            buildFs();
        });
    }

    const displayPath = (abs) => (abs === HOME ? '~' : abs.indexOf(HOME + '/') === 0 ? '~' + abs.slice(HOME.length) : abs || '/');

    function normalize(path) {
        let p = String(path || '');
        if (p === '~' || p.indexOf('~/') === 0) p = HOME + p.slice(1);
        else if (p[0] !== '/') p = cwd + '/' + p;
        const parts = [];
        p.split('/').forEach((seg) => {
            if (!seg || seg === '.') return;
            if (seg === '..') parts.pop(); else parts.push(seg);
        });
        return parts;
    }

    // Resolve a path to { node, abs } (case-insensitive as a courtesy), or null.
    function resolve(path) {
        let node = fsRoot;
        const real = [];
        for (const seg of normalize(path)) {
            if (!node || node.type !== 'dir') return null;
            let key = Object.prototype.hasOwnProperty.call(node.children, seg) ? seg : null;
            if (!key) key = Object.keys(node.children).find((k) => k.toLowerCase() === seg.toLowerCase()) || null;
            if (!key) return null;
            node = node.children[key];
            real.push(key);
        }
        return { node, abs: '/' + real.join('/') };
    }

    const listNames = (node, all) => Object.keys(node.children).filter((n) => all || n[0] !== '.').sort((a, b) => {
        const da = node.children[a].type === 'dir', db = node.children[b].type === 'dir';
        if (da !== db) return da ? -1 : 1;
        const ra = node.children[a].repo, rb = node.children[b].repo;
        if (da && ra && rb && ra.stargazers_count !== rb.stargazers_count) return (rb.stargazers_count || 0) - (ra.stargazers_count || 0);
        return a.toLowerCase().localeCompare(b.toLowerCase());
    });

    function setCwd(abs) {
        cwd = abs;
        HT.cwd = displayPath(abs);
        const livePath = document.querySelector('.terminal-interactive-line .terminal-path');
        if (livePath) livePath.textContent = HT.cwd;
        setTitle();
    }

    const titleEl = win.querySelector('.terminal-title');
    function setTitle(suffix) {
        if (titleEl) titleEl.textContent = USER + '@portfolio: ' + (HT.cwd || '~') + (suffix ? ' — ' + suffix : '');
    }

    // ------------------------------------------------------------------
    // Pixel Clawd (the mascot, redrawn on a 14×9 grid so it follows the theme)
    // ------------------------------------------------------------------
    function clawdSvg(cls) {
        return '<svg class="tp-clawd ' + (cls || '') + '" viewBox="0 0 14 9" shape-rendering="crispEdges" role="img" aria-label="Clawd, the pixel mascot">' +
            '<rect class="tp-clawd-shadow" x="3" y="8" width="8" height="1"/>' +
            '<g class="tp-clawd-body"><rect x="2" y="0" width="10" height="6"/><rect x="0" y="3" width="14" height="2"/>' +
            '<rect x="3" y="6" width="1" height="2"/><rect x="5" y="6" width="1" height="2"/><rect x="8" y="6" width="1" height="2"/><rect x="10" y="6" width="1" height="2"/></g>' +
            '<g class="tp-clawd-eyes"><rect x="4" y="2" width="1" height="1"/><rect x="9" y="2" width="1" height="1"/></g></svg>';
    }

    // ------------------------------------------------------------------
    // Commands
    // ------------------------------------------------------------------
    const commands = {};
    const MAN = {};
    const GROUPS = [['explore', []], ['about', []], ['play', []], ['shell', []]];
    function def(name, group, summary, synopsis, fn, extra) {
        commands[name] = fn;
        if (!summary) return;
        MAN[name] = Object.assign({ summary, synopsis: synopsis || name }, extra || {});
        const g = GROUPS.find((x) => x[0] === group);
        if (g) g[1].push(name);
    }
    const available = (name) => !(MAN[name] && typeof MAN[name].when === 'function' && !MAN[name].when());
    const allCommandNames = () => Array.from(new Set(Object.keys(MAN).concat(Object.keys(commands), BUILTINS))).filter((n) => n !== 'bio' && available(n)).sort();

    // Flags like -la are split from positional args.
    function parseArgs(args) {
        const flags = new Set(), rest = [];
        args.forEach((a) => { if (/^-[a-zA-Z]+$/.test(a)) a.slice(1).split('').forEach((f) => flags.add(f)); else rest.push(a); });
        return { flags, rest };
    }

    // ---- explore ------------------------------------------------------
    def('ls', 'explore', 'list what is in a directory', 'ls [-a] [-l] [path]', (args) => {
        const { flags, rest } = parseArgs(args);
        const target = rest[0] || '.';
        const hit = resolve(target);
        if (!hit) return print(err('ls: cannot access ' + esc("'" + target + "'") + ': No such file or directory'));
        if (hit.node.type === 'file') return print('<div>' + esc(target) + '</div>');
        const names = listNames(hit.node, flags.has('a'));
        if (!names.length) return print(c('dim', !/\/(projects|stars|people)$/.test(hit.abs) ? '(empty)' : !data.loaded ? '(still fetching from GitHub — try again in a second)' : '(empty — the GitHub snapshot did not load)'));
        const rel = (name) => quotePath((hit.abs === cwd ? '' : displayPath(hit.abs).replace(/\/$/, '') + '/') + name);
        const item = (name) => {
            const node = hit.node.children[name];
            return node.type === 'dir' ? runBtn('cd ' + rel(name) + ' && ls', name + '/', 'tp-dir') : runBtn('cat ' + rel(name), name, name[0] === '.' ? 'tp-file tp-dim' : 'tp-file');
        };
        if (flags.has('l')) {
            const rows = names.map((name) => {
                const node = hit.node.children[name];
                const r = node.repo;
                const meta = r ? c('yellow', '★ ' + String(r.stargazers_count || 0).padStart(3, ' ')) + '  ' + c('blue', esc((r.language || '—').slice(0, 10).padEnd(10, ' ')))
                    : c('dim', (node.type === 'dir' ? String(Object.keys(node.children).length) + ' items' : String(node.size || 0) + 'B').padStart(8, ' '));
                return '<div class="tp-row">' + c('dim tp-perm', node.type === 'dir' ? 'drwxr-xr-x' : node.secret ? '-rw-------' : '-rw-r--r--') + '  ' + meta + '  ' + item(name) + '</div>';
            });
            return print('<div class="tp-long">' + c('dim', 'total ' + names.length) + rows.join('') + '</div>');
        }
        const width = Math.min(30, Math.max.apply(null, names.map((n) => n.length)) + 3);
        print('<div class="tp-ls" style="--tp-col:' + width + 'ch">' + names.map(item).join('') + '</div>');
    }, { examples: ['ls', 'ls -l projects', 'ls -a'] });

    def('cd', 'explore', 'change directory', 'cd [path]', (args) => {
        const target = args[0] || '~';
        if (target === '-') return print(c('dim', 'cd: OLDPWD not set (this shell has the memory of a goldfish)'));
        const hit = resolve(target);
        if (!hit) return print(err('cd: no such file or directory: ' + esc(target)));
        if (hit.node.type !== 'dir') return print(err('cd: not a directory: ' + esc(target)));
        setCwd(hit.abs === '/' ? '/' : hit.abs);
    }, { examples: ['cd projects/ankimon', 'cd ..', 'cd'] });

    def('pwd', 'explore', 'print the working directory', 'pwd', () => print('<div>' + esc(cwd) + '</div>'));

    def('tree', 'explore', 'draw the directory tree', 'tree [-a] [path]', (args) => {
        const { flags, rest } = parseArgs(args);
        const hit = resolve(rest[0] || '.');
        if (!hit) return print(err('tree: ' + esc(rest[0]) + ': No such file or directory'));
        if (hit.node.type !== 'dir') return print('<div>' + esc(rest[0]) + '</div>');
        const explicit = rest.length > 0 || hit.abs !== HOME;
        let dirs = 0, files = 0;
        const lines = ['<div>' + c('blue tp-b', esc(displayPath(hit.abs))) + '</div>'];
        const walk = (node, abs, prefix, depth) => {
            const names = listNames(node, flags.has('a'));
            // From ~ the big folders are folded so the tree still fits on one screen.
            const fold = !explicit && depth > 0 && names.length > 4 ? 3 : names.length;
            names.slice(0, fold).forEach((name, i) => {
                const child = node.children[name];
                const last = i === names.length - 1;
                const childAbs = abs + '/' + name;
                const label = child.type === 'dir'
                    ? runBtn('cd ' + quotePath(displayPath(childAbs)) + ' && ls', name + '/', 'tp-dir') + (child.repo ? ' ' + c('yellow tp-small', '★ ' + (child.repo.stargazers_count || 0)) : '')
                    : runBtn('cat ' + quotePath(displayPath(childAbs)), name, 'tp-file');
                lines.push('<div>' + c('dim', prefix + (last ? '└── ' : '├── ')) + label + '</div>');
                if (child.type === 'dir') {
                    dirs++;
                    if (!child.repo || explicit) walk(child, childAbs, prefix + (last ? '    ' : '│   '), depth + 1);
                } else files++;
            });
            if (fold < names.length) {
                lines.push('<div>' + c('dim', prefix + '└── ') + runBtn('tree ' + quotePath(displayPath(abs)), '… ' + (names.length - fold) + ' more', 'tp-more') + '</div>');
                names.slice(fold).forEach((name) => { if (node.children[name].type === 'dir') dirs++; else files++; });
            }
        };
        walk(hit.node, hit.abs, '', 0);
        lines.push('<div class="tp-gap">' + c('dim', dirs + ' director' + (dirs === 1 ? 'y' : 'ies') + ', ' + files + ' file' + (files === 1 ? '' : 's')) + '</div>');
        print('<div class="tp-tree">' + lines.join('') + '</div>');
    }, { examples: ['tree', 'tree projects', 'tree -a'] });

    def('cat', 'explore', 'print a file', 'cat <file> [file…]', (args) => {
        if (!args.length) return print(err('usage: cat &lt;file&gt;') + '<div class="tp-dim">try ' + runBtn('cat about.md') + ' or ' + runBtn('ls') + '</div>');
        args.forEach((target) => {
            const hit = resolve(target);
            if (!hit) {
                const here = resolve('.');
                const near = nearest(target, here ? Object.keys(here.node.children) : []);
                return print(err('cat: ' + esc(target) + ': No such file or directory') + (near ? '<div class="tp-dim">did you mean ' + runBtn('cat ' + near) + '?</div>' : ''));
            }
            if (hit.node.type === 'dir') {
                const readme = hit.node.children['README.md'];
                if (!readme) return print(err('cat: ' + esc(target) + ': Is a directory') + '<div class="tp-dim">try ' + runBtn('ls ' + quotePath(displayPath(hit.abs))) + '</div>');
                print(c('dim', 'cat: ' + esc(target) + ' is a directory — here is its README.md'), 'tp-tight');
                return print(readme.render());
            }
            print(hit.node.renderNode ? hit.node.renderNode() : hit.node.render());
        });
    }, { examples: ['cat about.md', 'cat projects/ankimon/README.md', 'cat todo.md'] });

    def('tail', 'explore', 'the last lines of a file', 'tail [-n count] <file>', (args) => {
        let count = 0;
        const rest = [];
        let asked = false, follow = false, bad = false;
        for (let i = 0; i < args.length; i++) {
            const m = /^-n?(\d+)$/.exec(args[i]);
            if (m) { count = parseInt(m[1], 10); asked = true; }
            else if (args[i] === '-n' && /^\d+$/.test(args[i + 1] || '')) { count = parseInt(args[++i], 10); asked = true; }
            else if (args[i] === '-n') bad = true;                      // -n without a number
            else if (/^-[fF]$/.test(args[i]) || args[i] === '--follow') follow = true;
            else rest.push(args[i]);
        }
        if (asked && count === 0 && rest.length && !bad) return;        // tail -n 0: nothing, like the real one
        if (bad || !rest.length) return print(err('usage: tail [-n count] &lt;file&gt;') + '<div class="tp-dim">try ' + runBtn(hasGuestbook() ? 'tail guestbook.txt' : 'tail todo.md') + '</div>');
        rest.forEach((target) => {
            const hit = resolve(target);
            if (!hit) return print(err('tail: ' + esc(target) + ': No such file or directory'));
            if (hit.node.type === 'dir') return print(err('tail: ' + esc(target) + ': Is a directory'));
            if (hit.node.renderNode) return print(hit.node.renderNode(count));          // the guestbook: its newest notes
            if (hit.node.secret) return print(err('tail: ' + esc(target) + ': Permission denied'));
            const holder = document.createElement('div');
            holder.innerHTML = hit.node.render().replace(/<\/div>/g, '</div>\n');
            const lines = (holder.textContent || '').replace(/\n+$/, '').split('\n');
            print('<div class="tp-pre">' + esc(lines.slice(-(count || 10)).join('\n')) + '</div>');
        });
        if (follow) print(c('dim', 'tail: -f: nothing here changes while you watch. that was all of it.'));
    }, { examples: hasGuestbook() ? ['tail guestbook.txt', 'tail -n 3 guestbook.txt', 'tail todo.md'] : ['tail todo.md', 'tail -n 3 todo.md'] });

    def('grep', 'explore', 'search projects, stars and people', 'grep <pattern> [path]', (args) => {
        const { rest } = parseArgs(args);
        if (!rest.length) return print(err('usage: grep &lt;pattern&gt; [path]') + '<div class="tp-dim">try ' + runBtn('grep anki') + '</div>');
        const pattern = rest[0];
        const hit = resolve(rest[1] || '.');
        if (!hit) return print(err('grep: ' + esc(rest[1]) + ': No such file or directory'));
        const re = new RegExp(pattern.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'), 'ig');
        const matches = [];
        const visit = (node, abs) => {
            if (node.type === 'dir') return listNames(node, false).forEach((name) => visit(node.children[name], abs + '/' + name));
            if (node.secret) return;
            const holder = document.createElement('div');
            if (node.plain) holder.textContent = node.plain();
            else holder.innerHTML = node.render().replace(/<\/div>/g, '</div>\n');
            // one line per file: the first real match, headings only as a last resort
            let pickLine = null;
            (holder.textContent || '').split('\n').forEach((line) => {
                line = line.trim();
                re.lastIndex = 0;
                if (!line || /^github\.com\//.test(line) || !re.test(line)) return;
                if (!pickLine || (/^# /.test(pickLine) && !/^# /.test(line))) pickLine = line;
            });
            if (pickLine) matches.push({ abs, line: pickLine });
        };
        visit(hit.node, hit.abs);
        if (!matches.length) return print(c('dim', 'grep: no matches for ' + esc("'" + pattern + "'") + '. much like my inbox.'));
        const shown = matches.slice(0, 10).map((m) => {
            const text = m.line.length > 130 ? m.line.slice(0, 130) + '…' : m.line;
            let html = '', lastIndex = 0, found;
            re.lastIndex = 0;
            while ((found = re.exec(text)) && found[0]) {
                html += esc(text.slice(lastIndex, found.index)) + '<mark class="tp-mark">' + esc(found[0]) + '</mark>';
                lastIndex = found.index + found[0].length;
            }
            html += esc(text.slice(lastIndex));
            const shownPath = displayPath(m.abs);
            return '<div class="tp-grep-row">' + runBtn('cat ' + quotePath(shownPath), shownPath.replace(/\/README\.md$/, ''), 'tp-grep-path') + c('dim', ':') + ' ' + html + '</div>';
        });
        if (matches.length > 10) shown.push('<div class="tp-dim">… and ' + (matches.length - 10) + ' more. narrow it down.</div>');
        print(shown.join(''));
    }, { examples: ['grep anki', 'grep agent stars', 'grep python projects'] });

    def('open', 'explore', 'open a project (or anything) on GitHub', 'open <project | path | github | discord>', (args) => {
        const target = args[0];
        if (!target) return print(err('usage: open &lt;project&gt;') + '<div class="tp-dim">try ' + runBtn('open ankimon') + '</div>');
        let url = null, label = target;
        const shortcuts = { github: GITHUB, gh: GITHUB, discord: DISCORD };
        if (shortcuts[target.toLowerCase()]) url = shortcuts[target.toLowerCase()];
        if (!url) {
            const tries = [target, '~/projects/' + target, '~/stars/' + target, '~/stars/' + target + '.md', '~/people/' + target, '~/people/' + target + '.txt'];
            const tabs = { projects: '?tab=repositories', stars: '?tab=stars', people: '?tab=following' };
            for (const t of tries) {
                const hit = resolve(t);
                if (!hit) continue;
                if (hit.node.url) { url = hit.node.url; label = displayPath(hit.abs); break; }
                if (hit.abs === HOME) { url = GITHUB; label = '~'; break; }
                const top = hit.abs.indexOf(HOME + '/') === 0 ? hit.abs.slice(HOME.length + 1) : '';
                if (tabs[top]) { url = GITHUB + tabs[top]; label = displayPath(hit.abs); break; }
                if (hit.node.type === 'file') {
                    const parent = resolve(hit.abs + '/..');
                    if (parent && parent.node.url) { url = parent.node.url; label = displayPath(parent.abs); break; }
                }
            }
        }
        if (!url) {
            const near = nearest(target, data.repos.map((r) => r.name));
            return print(err('open: ' + esc(target) + ': no such project') + (near ? '<div class="tp-dim">did you mean ' + runBtn('open ' + near) + '?</div>' : ''));
        }
        url = safeUrl(url);
        try { window.open(url, '_blank', 'noopener'); } catch (_) { /* popup blocked — the link below still works */ }
        print('<div>' + c('green', 'opening') + ' ' + esc(label) + ' ' + c('dim', '→') + ' ' + link(url, url.replace(/^https?:\/\//, '')) + '</div>');
    }, { examples: ['open ankimon', 'open github', 'open .'] });

    // ---- about --------------------------------------------------------
    let neofetchTimer = null;
    def('neofetch', 'about', 'system info, with Clawd', 'neofetch', () => {
        const theme = THEMES.find((t) => t.id === currentTheme()) || THEMES[0];
        const files = window.TERMINAL_FILES || {};
        const setup = {};
        String(files['setup.txt'] || '').split('\n').forEach((line) => { const m = line.match(/^([^:]+):\s*(.*)$/); if (m) setup[m[1].toLowerCase()] = m[2]; });
        const totalStars = data.repos.reduce((n, r) => n + (r.stargazers_count || 0), 0);
        const flagship = data.repos[0];
        const rows = [
            ['os', esc(setup.os || 'Windows 11 / Ubuntu (WSL2)')],
            ['host', 'h0tp-ftw.github.io ' + c('dim', '(zero-build)')],
            ['uptime', '<span class="tp-uptime">' + fmtDuration(Date.now() - HT.state.siteStartTime) + '</span>'],
            ['shell', 'h0tp-sh ' + c('dim', '(vanilla js)')],
            ['theme', 'Catppuccin <span class="tp-theme-name">' + esc(theme.name) + '</span>'],
            hasPets() ? ['pets', '<span class="tp-pets-state">' + petsLine() + '</span>']
                : ['display', window.innerWidth + '×' + window.innerHeight + ' @' + (Math.round((window.devicePixelRatio || 1) * 100) / 100) + 'x'],
            data.repos.length ? ['repos', data.repos.length + ' public ' + c('dim', '·') + ' ' + c('yellow', '★ ' + totalStars)] : null,
            flagship ? ['flagship', esc(flagship.name.charAt(0).toUpperCase() + flagship.name.slice(1)) + ' ' + c('yellow', '★ ' + (flagship.stargazers_count || 0))] : null,
            ['income', '$0.00 ' + c('dim', '(open source)')]
        ].filter(Boolean);
        const swatch = (names) => '<div class="tp-swatches" aria-hidden="true">' + names.map((n) => '<i style="background:var(--ctp-' + n + ')"></i>').join('') + '</div>';
        const el = print('<div class="tp-fetch"><div class="tp-fetch-art">' + clawdSvg('tp-clawd-blink') + '</div><div class="tp-fetch-info">' +
            '<div class="tp-fetch-title">' + c('accent tp-b', USER) + c('dim', '@') + c('accent tp-b', 'portfolio') + '</div><div class="tp-fetch-rule" aria-hidden="true"></div>' +
            rows.map((r) => '<div class="tp-kv"><span class="tp-k">' + r[0] + '</span><span class="tp-v">' + r[1] + '</span></div>').join('') +
            swatch(['red', 'peach', 'yellow', 'green', 'teal', 'blue', 'mauve', 'pink']) + '</div></div>');
        // Keep the newest neofetch honest: uptime ticks, theme follows the switcher.
        clearInterval(neofetchTimer);
        neofetchTimer = setInterval(() => {
            if (!el.isConnected) return clearInterval(neofetchTimer);
            if (document.hidden) return;
            el.querySelector('.tp-uptime').textContent = fmtDuration(Date.now() - HT.state.siteStartTime);
            el.querySelector('.tp-theme-name').textContent = (THEMES.find((t) => t.id === currentTheme()) || THEMES[0]).name;
            const petsEl = el.querySelector('.tp-pets-state');
            if (petsEl && hasPets()) petsEl.innerHTML = petsLine();
        }, 1000);
    });
    def('fetch', null, null, null, (args) => commands.neofetch(args));
    MAN.neofetch.details = 'Live facts about this page and its owner. The original Nyan Cat edition lives on as ' + runBtn('nyan') + '.';
    // The site's first neofetch (with the animated Nyan Cat) is still in port-logic.js — keep it reachable.
    let passThrough = false;
    def('nyan', null, null, null, () => {
        const own = out.lastElementChild;       // our echo; the built-in prints its own
        if (!silentEcho && own && own.classList.contains('terminal-history-entry')) own.remove();
        passThrough = true;
        try { window.executeTerminalCommand('neofetch'); } finally { passThrough = false; }
        const entry = out.querySelectorAll('.terminal-history-entry');
        const lastEntry = entry[entry.length - 1];
        if (lastEntry) { const cmdText = lastEntry.querySelector('.terminal-cmd-text'); if (cmdText) cmdText.textContent = 'nyan'; }
    });

    // Built-ins keep their behaviour; they only need a manual entry and a place in help.
    [['whoami', 'who is this guy'], ['skills', 'what he is good at'], ['setup', 'daily drivers']
    ].forEach(([name, summary]) => { MAN[name] = { summary, synopsis: name }; GROUPS[1][1].push(name); });

    // projects / stars read the same snapshot as the rest of the filesystem, so every number on
    // screen agrees — and when the data is missing they say so instead of guessing.
    const noData = (what) => print(!data.loaded ? c('dim', what + ': still fetching from GitHub — try again in a second.')
        : err(what + ': could not load the list right now.') + '<div class="tp-dim">it all lives at ' + link(GITHUB, 'github.com/h0tp-ftw') + '</div>');
    def('projects', 'about', 'top repositories, with links', 'projects', () => {
        if (!data.repos.length) return noData('projects');
        const rows = data.repos.slice(0, 6).map((r) => '<div class="tp-proj"><div class="tp-proj-head">' + link(r.html_url, r.name) +
            c('yellow', '★ ' + (r.stargazers_count || 0)) + (r.language ? c('blue', esc(r.language)) : '') + '</div>' +
            '<div class="tp-proj-desc">' + (r.description ? esc(r.description.trim()) : 'no description. the code is the documentation.') + '</div></div>').join('');
        print('<div class="tp-projs">' + rows + '</div><div class="tp-dim tp-gap">' + data.repos.length + ' in total — ' + runBtn('ls -l projects') + ' lists them, ' + runBtn('open ' + data.repos[0].name, 'open <name>') + ' visits one.</div>');
    }, { examples: ['projects', 'ls -l projects', 'open ankimon'] });
    def('stars', 'about', 'what he has starred on GitHub', 'stars', () => {
        if (!data.stars.length) return noData('stars');
        const latest = data.stars.slice(0, 5).map((r) => link(r.html_url, r.name)).join(c('dim', ' · '));
        print('<div>' + c('yellow tp-b', '★ ' + data.stars.length) + ' starred repositories</div><div>' + c('dim', 'latest: ') + latest + c('dim', ' …') + '</div>' +
            '<div class="tp-dim">' + runBtn('ls stars') + ' lists them, ' + runBtn('grep agent stars', 'grep <word> stars') + ' searches them — or scroll to the Stars section for the shuffle.</div>');
    }, { examples: ['stars', 'ls stars', 'grep anki stars'] });
    [['status', 'live presence'], ['discord', 'live Discord status'], ['spotify', 'what is playing right now']
    ].forEach(([name, summary]) => { MAN[name] = { summary, synopsis: name }; GROUPS[1][1].push(name); });

    // ---- guestbook ------------------------------------------------------
    // Notes from visitors (assets/guestbook.js owns the data and the section). Everything
    // here is built with createElement + textContent: the notes are other people's text.
    const GUESTBOOK_TAIL = 8;
    const mk = (tag, cls, text) => {
        const n = document.createElement(tag);
        if (cls) n.className = cls;
        if (text != null) n.textContent = text;
        return n;
    };
    const runNode = (command, label) => {
        const b = mk('button', 'tp-run', label || command);
        b.type = 'button';
        b.setAttribute('data-run', command);
        return b;
    };
    function guestbookNode(limit) {
        const gb = window.Guestbook;
        const notes = guestbookNotes();
        const wrap = mk('div', 'tp-gb');
        if (!gb.loaded) {
            wrap.appendChild(mk('div', 'tp-dim', 'guestbook: still loading — try again in a second.'));
            return wrap;
        }
        if (!notes.length) {
            const line = mk('div', null, 'Nobody has signed yet. Be the first: ');
            line.appendChild(runNode('guestbook sign'));
            wrap.appendChild(line);
            return wrap;
        }
        // like tail: the last few, newest at the bottom, right above the prompt
        const tail = notes.slice(0, limit > 0 ? limit : GUESTBOOK_TAIL).reverse();
        const more = notes.length - tail.length;
        wrap.appendChild(mk('div', 'tp-dim', more > 0
            ? '… ' + more + ' older ' + (more === 1 ? 'note' : 'notes') + ' above these — the guestbook section has them all.'
            : notes.length + (notes.length === 1 ? ' note' : ' notes') + ', newest last.'));
        tail.forEach((e) => {
            const row = mk('div', 'tp-gb-note');
            const head = mk('div', 'tp-gb-head');
            head.appendChild(mk('span', 'tp-green tp-b', '@' + e.login));
            if (e.date) head.appendChild(mk('span', 'tp-dim', gb.ago(e.date)));
            row.appendChild(head);
            row.appendChild(mk('div', 'tp-gb-text', e.text));
            wrap.appendChild(row);
        });
        const foot = mk('div', 'tp-dim tp-gap', 'add yours: ');
        foot.appendChild(runNode('guestbook sign'));
        foot.appendChild(document.createTextNode(' — it shows up once approved.'));
        wrap.appendChild(foot);
        return wrap;
    }
    def('guestbook', 'about', 'notes visitors left. leave one.', 'guestbook [sign]', (args) => {
        if (!hasGuestbook()) return print(err('guestbook: not available on this page.'));
        const sub = (args[0] || '').toLowerCase();
        if (sub === 'sign') {
            const url = safeUrl(window.Guestbook.signUrl);
            window.Guestbook.sign();
            return print('<div>' + c('green', 'opening') + ' the guestbook form ' + c('dim', '→') + ' ' + link(url, url.replace(/^https?:\/\//, '')) + '</div>' +
                '<div class="tp-dim">a short form on GitHub (needs an account). your note shows up here, next to your username, once approved.</div>');
        }
        if (sub) return print(err('guestbook: unknown option ' + esc("'" + args[0] + "'")) + '<div class="tp-dim">try ' + runBtn('guestbook') + ' or ' + runBtn('guestbook sign') + '</div>');
        print(guestbookNode());
    }, { when: hasGuestbook, examples: ['guestbook', 'guestbook sign', 'cat guestbook.txt'],
        details: 'Prints the newest notes visitors left (the same as <b>tail guestbook.txt</b>). <b>guestbook sign</b> opens a short form on GitHub (needs an account); a note shows up, next to your username, once it has been approved.' });
    // listed nowhere in help (group null), but it completes and has a manual page
    def('sign', null, 'sign the guestbook', 'sign', () => commands.guestbook(['sign']),
        { when: hasGuestbook, details: 'Short for <b>guestbook sign</b>.', examples: ['sign', 'guestbook'] });

    // ---- play ---------------------------------------------------------
    const FORTUNES = [
        'It works on my machine. So we are shipping my machine.',
        'FOSS: free as in freedom. Also free as in “I have not been paid”.',
        'AI will not take my job. I do not have one.',
        'My code does not have bugs. It has undocumented Pokémon.',
        'Gotta cache ’em all.',
        'You have 3 cards due. You have had 3 cards due since 2023.',
        'A star on GitHub costs you nothing, and pays me exactly the same.',
        'Commit message of the day: “fix” (again).',
        'The agent said it was done. The agent was not done.',
        'sleep() — a function I call more often in code than in life.',
        '99 little bugs in the code. Take one down, patch it around… 127 little bugs in the code.',
        'Weeks of coding can save you hours of planning.',
        '“PRs welcome” is maintainer for “please, I am begging you”.',
        'There are two hard problems in computer science: cache invalidation, naming things, and off-by-one errors.',
        'I do not always test my code. But when I do, I do it in production.',
        'Roses are red, violets are blue, unexpected “{” on line 32.',
        'Documentation is a love letter to your future self. Mine is on read.',
        'Today’s forecast: 100% chance of scope creep.'
    ];
    let lastFortune = -1;
    function fortune() {
        let i;
        do { i = Math.floor(Math.random() * FORTUNES.length); } while (i === lastFortune);
        lastFortune = i;
        return FORTUNES[i];
    }
    def('fortune', 'play', 'wisdom from an unpaid developer', 'fortune', () => print('<div class="tp-fortune">' + esc(fortune()) + '</div>'));

    function wrapText(text, width) {
        const lines = [];
        String(text).split('\n').forEach((para) => {
            let line = '';
            para.split(/\s+/).filter(Boolean).forEach((word) => {
                while (word.length > width) { if (line) { lines.push(line); line = ''; } lines.push(word.slice(0, width)); word = word.slice(width); }
                if ((line + ' ' + word).trim().length > width) { lines.push(line); line = word; } else line = (line + ' ' + word).trim();
            });
            lines.push(line);
        });
        return lines;
    }
    def('clawdsay', 'play', 'make Clawd say things', 'clawdsay [message]', (args) => {
        const text = args.join(' ').trim() || fortune();
        const cols = Math.max(16, Math.min(44, Math.floor((out.clientWidth || 320) / 9.2) - 6));
        const lines = wrapText(text.slice(0, 400), cols);
        const width = Math.max.apply(null, lines.map((l) => l.length));
        const bubble = [' ' + '_'.repeat(width + 2)]
            .concat(lines.map((l, i) => {
                const edge = lines.length === 1 ? ['<', '>'] : i === 0 ? ['/', '\\'] : i === lines.length - 1 ? ['\\', '/'] : ['|', '|'];
                return edge[0] + ' ' + l.padEnd(width, ' ') + ' ' + edge[1];
            }))
            .concat([' ' + '-'.repeat(width + 2), '    \\', '     \\']);
        print('<div class="tp-say"><pre class="tp-say-bubble">' + esc(bubble.join('\n')) + '</pre>' + clawdSvg('tp-clawd-sm tp-clawd-blink') + '</div>');
    }, { examples: ['clawdsay', 'clawdsay ship it'] });

    const CUP = '<pre class="tp-cup" aria-hidden="true"><span class="tp-steam">  ) ) )</span>\n ._____.\n |     |]\n \\_____/</pre>';
    def('coffee', 'play', 'order from the Catppuccin menu', 'coffee [frappe | macchiato | mocha | latte]', (args) => {
        const order = (args[0] || '').toLowerCase().replace('é', 'e');
        const theme = THEMES.find((t) => t.id === order);
        if (order && !theme) return print(err('coffee: we do not serve ' + esc("'" + args[0] + "'") + ' here.') + '<div class="tp-dim">the menu: ' + THEMES.map((t) => runBtn('coffee ' + t.id, t.id)).join(' ') + '</div>');
        if (theme) {
            setTheme(theme.id);
            return print('<div class="tp-coffee">' + CUP + '<div><div>' + c('green', 'one ' + esc(theme.name.toLowerCase()) + ', coming up.') + '</div><div class="tp-dim">theme switched. that will be $0.00 — same as my salary.</div></div></div>');
        }
        print('<div class="tp-coffee">' + CUP + '<div><div>' + c('peach tp-b', 'caffeine level: critical.') + ' what will it be?</div><div class="tp-menu">' +
            THEMES.map((t) => runBtn('coffee ' + t.id, t.id, t.id === currentTheme() ? 'tp-chip tp-chip-on' : 'tp-chip')).join('') + '</div></div></div>');
    }, { examples: ['coffee', 'coffee mocha'] });

    def('weather', 'play', 'the forecast, indoors', 'weather', () => {
        const hour = new Date().getHours();
        const sky = hour >= 6 && hour < 18 ? 'allegedly sunny. cannot confirm, blinds are closed.' : 'dark outside. darker in the codebase.';
        print('<div class="tp-kvs">' +
            [['outside', sky], ['inside', '21°C, monitor glow, 100% chance of staying in'], ['cloud cover', 'mostly someone else’s computer'], ['forecast', 'scattered merge conflicts towards the evening']]
                .map((r) => '<div class="tp-kv"><span class="tp-k">' + r[0] + '</span><span class="tp-v">' + esc(r[1]) + '</span></div>').join('') + '</div>');
    });

    // ---- the neighbours: pets.js (Clawd + the cat) and the command palette ----
    const hasPets = () => !!(window.Pets && typeof window.Pets.toggle === 'function');
    const hasPalette = () => !!(window.__cmdk && typeof window.__cmdk.open === 'function');
    const clawdState = () => { try { return String((window.Pets.clawd && window.Pets.clawd.state) || 'idle'); } catch (_) { return 'idle'; } };
    const CLAWD_MOODS = { idle: 'idling', rest: 'resting', sleep: 'asleep', drowsy: 'nodding off', wake: 'waking up', patrol: 'on patrol', think: 'thinking', type: 'watching you type', react: 'reacting', celebrate: 'celebrating', error: 'face down', jump: 'mid-air', pose: 'posing' };
    function petsLine() {
        if (!window.Pets.enabled) return c('dim', 'off duty');
        const state = clawdState();
        return 'Clawd ' + c('dim', '(' + esc(CLAWD_MOODS[state] || state) + ')') + ' + 1 cat';
    }
    def('pets', 'play', 'send Clawd and the cat home (or call them back)', 'pets [on | off]', (args) => {
        if (!hasPets()) return print(err('pets: no pets on this page.') + c('dim', 'they are probably asleep in /dev/null.'));
        const want = (args[0] || '').toLowerCase();
        if (want && want !== 'on' && want !== 'off') return print(err('usage: pets [on | off]'));
        const on = want ? want === 'on' : !window.Pets.enabled;
        if (on === !!window.Pets.enabled) return print(c('dim', 'pets: already ' + (on ? 'on duty.' : 'off duty.')));
        if (typeof window.Pets.set === 'function') window.Pets.set(on); else window.Pets.toggle();
        print(on ? '<div>' + c('green', 'pets: on duty.') + ' ' + c('dim', 'Clawd clocks in. the cat was never really gone.') + '</div>'
            : '<div>' + c('peach', 'pets: off duty.') + ' ' + c('dim', 'bring them back with ') + runBtn('pets on') + '</div>');
    }, { when: hasPets, examples: ['pets', 'pets off', 'pets on'], details: 'Turns the page mascots on or off. The choice is remembered. See also ' + runBtn('man clawd', 'clawd') + '.' });

    const CLAWD_ACTIONS = ['jump', 'celebrate', 'think', 'patrol', 'sleep', 'wake'];
    def('clawd', 'play', 'boss the mascot around', 'clawd [' + CLAWD_ACTIONS.join(' | ') + ' | say <text>]', (args) => {
        if (!hasPets() || !window.Pets.clawd) return print(err('clawd: not home.'));
        const action = (args[0] || '').toLowerCase();
        if (!action) {
            return print('<div>Clawd is ' + c('peach tp-b', esc(window.Pets.enabled ? (CLAWD_MOODS[clawdState()] || clawdState()) : 'off duty')) + '. ' + c('dim', 'tell him to:') + '</div><div class="tp-menu">' +
                CLAWD_ACTIONS.map((a) => runBtn('clawd ' + a, a, 'tp-chip')).join('') + '</div>');
        }
        if (!window.Pets.enabled) return print(err('clawd: off duty.') + '<div class="tp-dim">call him back with ' + runBtn('pets on') + '</div>');
        if (action === 'say') {
            const text = args.slice(1).join(' ').trim();
            if (!text) return print(err('usage: clawd say &lt;text&gt;'));
            const said = typeof window.Pets.say === 'function' && window.Pets.say(text);
            return print(said !== false ? c('dim', 'clawd: “' + esc(text.slice(0, 40)) + '”') : c('dim', 'clawd: he heard you. he is choosing not to. (try ') + runBtn('clawdsay ' + text.slice(0, 40), 'clawdsay') + c('dim', ')'));
        }
        if (!CLAWD_ACTIONS.includes(action)) {
            const near = nearest(action, CLAWD_ACTIONS);
            return print(err('clawd: does not know how to ' + esc("'" + args[0] + "'")) + '<div class="tp-dim">' + (near ? 'did you mean ' + runBtn('clawd ' + near) + '? ' : '') + 'he knows: ' + CLAWD_ACTIONS.join(', ') + '</div>');
        }
        if (action === 'wake' && !/sleep|drowsy/.test(clawdState())) return print(c('dim', 'clawd: he is already up.'));
        // He is usually mid-reaction to this very command: ask once he has settled, and keep asking for a moment.
        const ask = (triesLeft) => {
            let done = false;
            try { done = window.Pets.clawd.do(action); } catch (_) { done = false; }
            if (done === false && triesLeft > 0) setTimeout(() => ask(triesLeft - 1), 450);
        };
        setTimeout(() => ask(14), 260);
        print(c('dim', 'clawd: ' + esc(action) + '. ' + pick(['fine.', 'on it.', 'if I must.', 'yes boss.'])));
    }, { when: hasPets, examples: ['clawd', 'clawd patrol', 'clawd say ship it'] });

    def('palette', 'shell', 'open the command palette', 'palette [repos | stars | people]', (args) => {
        if (!hasPalette()) return print(err('palette: not available on this page.'));
        const scope = (args[0] || '').toLowerCase();
        const scopes = ['repos', 'stars', 'people', 'run'];
        if (scope && !scopes.includes(scope)) return print(err('palette: unknown scope ' + esc("'" + args[0] + "'")) + c('dim', 'scopes: repos, stars, people'));
        print(c('dim', 'opening the palette… ') + '<kbd>esc</kbd>' + c('dim', ' closes it.'));
        // after this key press has finished, so the palette does not swallow the same Enter
        setTimeout(() => { try { input.blur(); window.__cmdk.open(scope ? { scope } : undefined); } catch (_) { /* palette went away */ } }, 60);
    }, { when: hasPalette, examples: ['palette', 'palette stars'], details: 'Same thing as <kbd>ctrl</kbd><kbd>k</kbd> / <kbd>⌘</kbd><kbd>k</kbd>: jump anywhere, search projects, stars and people.' });
    def('search', null, null, null, (args) => commands.palette(args));

    // ---- shell --------------------------------------------------------
    function setTheme(id) {
        const btn = document.querySelector('.theme-btn[data-theme-val="' + id + '"]');
        if (btn) btn.click();                                   // goes through the real switcher (and whatever it animates)
        else if (typeof applyTheme === 'function') applyTheme(id);
        else { root.setAttribute('data-theme', id); try { localStorage.setItem('theme', id); } catch (_) { /* private mode */ } }
    }
    def('theme', 'shell', 'switch Catppuccin flavour', 'theme [frappe | macchiato | mocha | latte | next]', (args) => {
        const target = (args[0] || '').toLowerCase().replace('é', 'e');
        if (!target || target === 'list') {
            return print('<div class="tp-themes">' + THEMES.map((t) => '<div class="tp-theme-row' + (t.id === currentTheme() ? ' tp-on' : '') + '"><span class="tp-theme-mark">' + (t.id === currentTheme() ? '●' : '○') + '</span>' +
                runBtn('theme ' + t.id, t.id, 'tp-theme-id') + c('dim', esc(t.note)) + '</div>').join('') + '</div>');
        }
        const theme = THEMES.find((t) => t.id === target) || (target === 'next' ? THEMES[(THEMES.findIndex((t) => t.id === currentTheme()) + 1) % THEMES.length] : null);
        if (!theme) {
            const near = nearest(target, THEMES.map((t) => t.id));
            return print(err('theme: unknown flavour ' + esc("'" + args[0] + "'")) + '<div class="tp-dim">' + (near ? 'did you mean ' + runBtn('theme ' + near) + '? ' : '') + 'available: ' + THEMES.map((t) => t.id).join(', ') + '</div>');
        }
        if (theme.id === currentTheme()) return print(c('dim', 'already on Catppuccin ' + esc(theme.name) + '. good taste.'));
        setTheme(theme.id);
        print('<div>' + c('green', '✓') + ' Catppuccin ' + c('accent tp-b', esc(theme.name)) + ' ' + c('dim', '— ' + esc(theme.note)) + '</div>');
    }, { examples: ['theme', 'theme mocha', 'theme next'] });

    const HISTORY_KEY = 'terminal-history';
    def('history', 'shell', 'what you typed (it is remembered)', 'history [-c]', (args) => {
        if (args[0] === '-c') { HT.state.history.length = 0; HT.state.historyIndex = 0; store.set(HISTORY_KEY, []); return print(c('dim', 'history cleared. we never spoke.')); }
        const list = HT.state.history;
        if (!list.length) return print(c('dim', '(nothing yet)'));
        const start = Math.max(0, list.length - 20);
        print('<div class="tp-history">' + list.slice(start).map((h, i) => '<div>' + c('dim', String(start + i + 1).padStart(4, ' ')) + '  ' + runBtn(h, h, 'tp-file') + '</div>').join('') + '</div>');
    });

    def('man', 'shell', 'the manual for a command', 'man <command>', (args) => {
        const name = (args[0] || '').toLowerCase();
        if (!name) return print(c('dim', 'What manual page do you want? try ') + runBtn('man snake'));
        const page = available(name) ? MAN[name] : null;
        if (!page) return print(err('No manual entry for ' + esc(name)) + c('dim', 'RTFM is hard when there is no FM.'));
        const section = (title, bodyHtml) => '<div class="tp-man-h">' + title + '</div><div class="tp-man-b">' + bodyHtml + '</div>';
        print('<div class="tp-man">' +
            section('name', c('green tp-b', esc(name)) + ' ' + c('dim', '—') + ' ' + esc(page.summary)) +
            section('synopsis', esc(page.synopsis)) +
            (page.details ? section('description', page.details) : '') +
            (page.examples ? section('examples', page.examples.map((e) => '<div>' + c('dim', '$ ') + runBtn(e) + '</div>').join('')) : '') + '</div>');
    }, { examples: ['man snake', 'man grep'] });

    def('help', 'shell', 'this list', 'help [command]', (args) => {
        if (args[0]) return commands.man(args);
        const lead = { snake: -2, matrix: -1 };     // the headliners go first
        const rows = GROUPS.map(([label, names]) => '<div class="tp-help-label">' + label + '</div><div class="tp-help-cmds">' +
            names.filter(available).sort((a, b) => (lead[a] || 0) - (lead[b] || 0)).map((n) => '<button type="button" class="tp-run tp-help-cmd" data-run="' + esc(/^(cat|grep|open|man|cd|tail)$/.test(n) ? (MAN[n].examples || [n])[0] : n) + '" title="' + esc(MAN[n].summary) + '">' + esc(n) + '</button>').join('') + '</div>').join('');
        print('<div class="tp-help">' + rows + '</div><div class="tp-help-foot">' +
            '<span><kbd>tab</kbd> completes</span><span><kbd>↑</kbd><kbd>↓</kbd> history</span><span><kbd>ctrl</kbd><kbd>l</kbd> clears</span><span><kbd>esc</kbd> clears the line, then lets go</span><span>' + runBtn('man snake', 'man <cmd>') + ' explains</span></div>');
    });

    def('uptime', 'shell', 'how long you have been here', 'uptime', () => {
        const now = new Date();
        const hhmm = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
        print('<div>' + hhmm + '  up ' + fmtDuration(Date.now() - HT.state.siteStartTime) + ',  1 user,  load average: ' + c('peach', 'coffee, coffee, coffee') + '</div>');
    });

    def('clear', 'shell', 'wipe the screen (ctrl+l)', 'clear', () => { out.innerHTML = ''; });
    ['echo', 'date'].forEach((name) => { MAN[name] = { summary: name === 'echo' ? 'say it back' : 'the current date and time', synopsis: name === 'echo' ? 'echo <text>' : 'date' }; GROUPS[3][1].push(name); });

    // ---- gags (not listed in help — they are for the curious) -----------
    const sudoCta = '<div class="tp-dim">just kidding — permission granted. let’s build something: ' + link(DISCORD, 'discord @h0tp') + ' · ' + link(GITHUB, 'github') + '</div>';
    const isNuke = (args) => {
        const { flags, rest } = parseArgs(args.filter((a) => a !== '--no-preserve-root'));
        return (flags.has('r') || flags.has('R')) && rest.some((p) => ['/', '/*', '~', '~/', '~/*', '*', '.', HOME].includes(p));
    };
    def('sudo', null, null, null, (args) => {
        const rest = args.join(' ');
        if (!rest) return print(err('usage: sudo &lt;command&gt;') + c('dim', 'with great power comes great “who approved this PR”.'));
        if (/^rm\b/.test(rest) && isNuke(args.slice(1))) return melt();
        if (/^make me a sandwich/i.test(rest)) return print('<div>okay.</div>');
        if (/^(hire|pay)\b/i.test(rest)) return print('<div>' + c('green', '[sudo] offer accepted.') + ' ' + link(DISCORD, 'discord @h0tp') + ' · ' + link(GITHUB, 'github') + '</div>');
        failed = true;
        print('<div>' + c('green', '[sudo] password for guest:') + ' ••••••••</div><div>' + c('red', 'guest is not in the sudoers file. This incident will be reported to Clawd.') + '</div>' + sudoCta);
    });
    MAN.sudo = { summary: 'do it anyway', synopsis: 'sudo <command>', details: 'Asks nicely. Gets reported.' };

    def('rm', null, null, null, (args) => {
        if (!args.length) return print(err('usage: rm &lt;file&gt;') + c('dim', 'please do not.'));
        if (isNuke(args)) return melt();
        const { rest } = parseArgs(args);
        print(err('rm: cannot remove ' + esc("'" + (rest[0] || '') + "'") + ': Read-only file system') + c('dim', 'it is a static site. nothing here can be hurt. (try harder.)'));
    });
    MAN.rm = { summary: 'remove files. allegedly.', synopsis: 'rm [-rf] <path>', details: 'It is a static site. Go on, try <span class="tp-red">rm -rf /</span>.' };

    ['vim', 'vi', 'nvim', 'nano', 'emacs'].forEach((name) => def(name, null, null, null, () => {
        print(name === 'emacs' ? c('dim', 'emacs: a great operating system, lacking only a decent editor.')
            : name === 'nano' ? c('dim', 'nano: no judgement. okay, a little.')
                : '<div>' + c('dim', 'entering ' + name + '…') + '</div><div>' + c('green', ':q!') + ' ' + c('dim', '— you are free. most people never make it out.') + '</div>');
    }));
    def('git', null, null, null, (args) => {
        const sub = args[0] || '';
        if (sub === 'status') return print('<div>On branch ' + c('green', 'main') + '</div><div>Your branch is ahead of ' + c('red', "'sleep/schedule'") + ' by 3 all-nighters.</div><div class="tp-dim">nothing to commit, working tree suspiciously clean</div>');
        if (sub === 'push') return print(/--force|-f\b/.test(args.join(' ')) ? c('red', 'remote: absolutely not.') : c('dim', 'Everything up-to-date. (the snapshot bot pushes more than I do.)'));
        if (sub === 'blame') return print(c('dim', 'it was me. it is always me.'));
        print(c('dim', 'git: the real repos live at ') + link(GITHUB, 'github.com/h0tp-ftw'));
    });
    def('make', null, null, null, (args) => print(args.join(' ') === 'me a sandwich' ? c('dim', 'What? Make it yourself.') : err('make: *** No rule to make target ' + esc("'" + (args[0] || 'money') + "'") + '.  Stop.')));

    // ------------------------------------------------------------------
    // rm -rf /  — the page melts, then thinks better of it
    // ------------------------------------------------------------------
    let busy = null;    // { cancel() } while a scripted sequence owns the terminal
    let touched = false;    // true once the visitor has run something (the resting layout is no longer ours to size)
    function melt() {
        if (busy) return;
        failed = true;
        const vh = window.innerHeight;
        const targets = Array.from(document.querySelectorAll('.hero-content > *:not(.terminal-window), section, footer.footer')).filter((el) => {
            if (el.contains(win)) return false;
            const r = el.getBoundingClientRect();
            return r.bottom > -50 && r.top < vh + 50 && r.width > 0;
        });
        const calm = reducedMotion.matches || typeof Element.prototype.animate !== 'function';
        const anims = [];
        const timers = [];
        const later = (ms, fn) => timers.push(setTimeout(fn, ms));
        const lines = [
            [250, c('dim', 'rm: removing ') + '/usr/bin/dignity'],
            [650, c('dim', 'rm: removing ') + '/var/lib/motivation'],
            [1050, c('dim', 'rm: removing ') + '~/sleep-schedule'],
            [1450, c('dim', 'rm: removing ') + '~/projects ' + c('dim', '(' + (data.repos.length || 'all') + ' repos)')],
            [2300, c('red', "rm: cannot remove '/dev/coffee': Device or resource busy")],
            [3000, c('green', 'restoring from backup…') + ' ' + c('dim', 'there was no backup. you got lucky.')]
        ];
        const settle = () => anims.forEach((a) => { try { a.cancel(); } catch (_) { /* already gone */ } });
        const finish = (cancelled) => {
            timers.forEach(clearTimeout);
            win.classList.remove('tp-busy');
            busy = null;
            if (calm || cancelled) settle();
            else {
                anims.forEach((a) => { try { a.updatePlaybackRate(-2.4); a.play(); } catch (_) { /* ignore */ } });
                setTimeout(settle, 1500);   // the page always comes back
            }
            if (cancelled) { print(c('dim', '^C — coward. (everything is back.)')); scrollToBottom(); }
            input.value = '';
        };
        busy = { cancel: () => finish(true) };
        win.classList.add('tp-busy');
        if (!calm) {
            targets.forEach((el, i) => {
                const lean = (Math.random() * 8 - 4).toFixed(2);
                anims.push(el.animate([
                    { transform: 'none', opacity: 1, filter: 'blur(0px)' },
                    { transform: 'translateY(' + (40 + Math.random() * 50).toFixed(0) + 'px) scaleY(1.28) skewX(' + lean + 'deg)', opacity: 0, filter: 'blur(8px)' }
                ], { duration: 1500, delay: 300 + i * 170 + Math.random() * 120, easing: 'cubic-bezier(0.55, 0, 0.85, 0.4)', fill: 'both' }));
            });
            win.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-4px)' }, { transform: 'translateX(3px)' }, { transform: 'translateX(-2px)' }, { transform: 'translateX(0)' }], { duration: 360, delay: 2300 });
        } else {
            targets.forEach((el) => anims.push(el.animate([{ opacity: 1 }, { opacity: 0.08 }], { duration: 600, delay: 300, fill: 'both' })));
        }
        lines.forEach(([at, html]) => later(at, () => { print('<div>' + html + '</div>', 'tp-tight'); scrollToBottom(); }));
        later(3900, () => finish(false));
    }

    // ------------------------------------------------------------------
    // Alternate screen (snake, matrix): takes over the terminal body, then gives it back
    // ------------------------------------------------------------------
    let alt = null;     // { el, close() }
    // A game needs the whole window on screen (on phones it starts half below the fold):
    // centre it between the fixed bars, or pin its top under the bar if it is taller than the gap.
    function bringIntoView() {
        const r = win.getBoundingClientRect();
        const compact = window.innerWidth < 1024;
        const top = compact ? 72 : 12, bottom = compact ? 104 : 12;      // room for the top bar / bottom dock
        const vh = window.innerHeight;
        if (r.top >= top && r.bottom <= vh - bottom) return;
        const room = vh - top - bottom;
        const target = r.height <= room ? r.top - top - (room - r.height) / 2 : r.top - top;
        try { window.scrollBy({ top: Math.round(target), behavior: reducedMotion.matches ? 'auto' : 'smooth' }); } catch (_) { window.scrollBy(0, Math.round(target)); }
    }
    function enterAlt(name, onClose) {
        if (alt) alt.close();
        const el = document.createElement('div');
        el.className = 'tp-screen tp-screen-' + name;
        el.tabIndex = 0;
        el.setAttribute('role', 'application');
        el.setAttribute('aria-label', name);
        body.scrollTop = 0;
        body.appendChild(el);
        body.classList.add('tp-alt');
        win.setAttribute('data-tp-screen', name);
        setTitle(name);
        emit('terminal:screen', { mode: name });
        el.addEventListener('click', (e) => e.stopPropagation());
        const session = {
            el,
            close() {
                if (alt !== session) return;
                alt = null;
                try { if (onClose) onClose(); } catch (_) { /* keep closing */ }
                el.remove();
                body.classList.remove('tp-alt');
                win.removeAttribute('data-tp-screen');
                setTitle();
                emit('terminal:screen', { mode: null });
                scrollToBottom();
                if (!coarsePointer.matches) input.focus({ preventScroll: true });
            }
        };
        alt = session;
        el.focus({ preventScroll: true });
        bringIntoView();
        return session;
    }

    const cssColor = (name) => getComputedStyle(root).getPropertyValue(name).trim() || '#888888';
    const hexToRgb = (hex) => {
        let h = String(hex).replace('#', '');
        if (h.length === 3) h = h.split('').map((x) => x + x).join('');
        const n = parseInt(h, 16);
        return isNaN(n) ? [136, 136, 136] : [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    };
    const rgba = (rgb, a) => 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + a + ')';
    const mix = (a, b, t) => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t));
    function palette() {
        const p = {};
        ['green', 'teal', 'sapphire', 'yellow', 'peach', 'red', 'mauve', 'text', 'subtext0', 'overlay0', 'surface0', 'surface1', 'base', 'mantle', 'crust'].forEach((n) => { p[n] = hexToRgb(cssColor('--ctp-' + n)); });
        p.ink = currentTheme() === 'latte' ? p.base : p.crust;
        return p;
    }
    // Re-read colours whenever the flavour changes.
    function onThemeChange(fn) {
        const mo = new MutationObserver(fn);
        mo.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
        return () => mo.disconnect();
    }

    // ---- snake ----------------------------------------------------------
    const SNAKE_BEST = 'tp-snake-best';
    function snake() {
        const touch = coarsePointer.matches;
        let best = Number(store.get(SNAKE_BEST, 0)) || 0;
        let stopTheme = null, ro = null, io = null, raf = 0;
        const session = enterAlt('snake', () => {
            cancelAnimationFrame(raf);
            if (stopTheme) stopTheme();
            if (ro) ro.disconnect();
            if (io) io.disconnect();
            document.removeEventListener('visibilitychange', onVisibility);
        });
        const el = session.el;
        el.innerHTML = '<div class="tp-snake"><div class="tp-hud">' +
            '<span class="tp-hud-title">snake.py</span>' +
            '<span class="tp-hud-stat"><span class="tp-yellow">★</span> <b class="tp-score">0</b></span>' +
            '<span class="tp-hud-stat tp-dim">best <b class="tp-best">' + best + '</b></span><span class="tp-hud-space"></span>' +
            '<button type="button" class="tp-hud-btn" data-act="pause" aria-label="Pause"><kbd>p</kbd><span>pause</span></button>' +
            '<button type="button" class="tp-hud-btn" data-act="quit" aria-label="Quit snake"><kbd>q</kbd><span>quit</span></button></div>' +
            '<div class="tp-board"><div class="tp-stage"><canvas aria-hidden="true"></canvas><div class="tp-overlay"></div></div></div></div>';
        const board = el.querySelector('.tp-board');
        const canvas = el.querySelector('canvas');
        const overlay = el.querySelector('.tp-overlay');
        const scoreEl = el.querySelector('.tp-score');
        const bestEl = el.querySelector('.tp-best');
        const ctx = canvas.getContext('2d');
        let pal = palette();
        stopTheme = onThemeChange(() => { pal = palette(); stale = true; });

        let cols = 0, rows = 0, cell = 0, dpr = 1;
        let state = 'ready';            // ready | playing | paused | dying | over
        let segs = null, prev = [], dir, queue, food, score = 0, grew, lastTick = 0, tickMs, diedAt = 0, particles = [], eatenAt = -1e9;
        let onScreen = true, stale = true;
        const smooth = !reducedMotion.matches;

        function layout(first) {
            const w = board.clientWidth, h = board.clientHeight;
            if (!w || !h) return;
            if (first) {
                const target = w >= 560 ? 20 : 18;
                cols = Math.max(10, Math.floor(w / target));
                rows = Math.max(8, Math.floor(h / target));
            }
            cell = Math.max(8, Math.floor(Math.min(w / cols, h / rows)));
            dpr = Math.min(window.devicePixelRatio || 1, 2);
            canvas.style.width = cols * cell + 'px';
            canvas.style.height = rows * cell + 'px';
            canvas.width = cols * cell * dpr;
            canvas.height = rows * cell * dpr;
        }

        function placeFood() {
            const free = [];
            for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if (!segs.some((s) => s.x === x && s.y === y)) free.push({ x, y });
            food = free.length ? pick(free) : null;
        }

        function reset() {
            const y = Math.floor(rows / 2), x = Math.max(4, Math.floor(cols / 3));
            segs = [{ x, y }, { x: x - 1, y }, { x: x - 2, y }];
            prev = segs.map((s) => ({ x: s.x, y: s.y }));
            dir = { x: 1, y: 0 };
            queue = [];
            score = 0;
            grew = false;
            tickMs = 132;
            particles = [];
            eatenAt = -1e9;
            diedAt = 0;
            scoreEl.textContent = '0';
            placeFood();
        }

        const overlays = {
            ready: () => '<div class="tp-ov-title tp-green">snake.py</div><div class="tp-ov-sub">eat the stars. do not eat yourself.</div>' +
                '<div class="tp-ov-keys">' + (touch ? '<span>swipe to steer</span>' : '<span><kbd>←</kbd><kbd>↑</kbd><kbd>↓</kbd><kbd>→</kbd></span><span class="tp-dim">or</span><span><kbd>w</kbd><kbd>a</kbd><kbd>s</kbd><kbd>d</kbd></span>') + '</div>' +
                '<button type="button" class="tp-ov-btn tp-ov-primary" data-act="start">' + (touch ? 'tap to start' : 'press any arrow to start') + '</button>',
            paused: () => '<div class="tp-ov-title">paused</div><div class="tp-ov-row"><button type="button" class="tp-ov-btn tp-ov-primary" data-act="resume">' + (touch ? '' : '<kbd>p</kbd>') + 'resume</button><button type="button" class="tp-ov-btn" data-act="quit">' + (touch ? '' : '<kbd>q</kbd>') + 'quit</button></div>',
            over: () => '<div class="tp-ov-title tp-red">game over</div>' +
                '<div class="tp-ov-score"><span class="tp-yellow">★ ' + score + '</span>' + (score > 0 && score >= best ? '<span class="tp-ov-badge">new best</span>' : '<span class="tp-dim">best ★ ' + best + '</span>') + '</div>' +
                '<div class="tp-ov-row"><button type="button" class="tp-ov-btn tp-ov-primary" data-act="start">' + (touch ? '' : '<kbd>enter</kbd>') + 'play again</button><button type="button" class="tp-ov-btn" data-act="quit">' + (touch ? '' : '<kbd>q</kbd>') + 'quit</button></div>'
        };
        function setState(next) {
            state = next;
            overlay.innerHTML = overlays[next] ? overlays[next]() : '';
            overlay.classList.toggle('tp-show', !!overlays[next]);
            el.dataset.state = next;
        }

        function start() {
            if (state === 'over' || !segs) reset();
            lastTick = performance.now();
            setState('playing');
        }
        function pause() { if (state === 'playing') setState('paused'); }
        function resume() { if (state === 'paused') { lastTick = performance.now(); setState('playing'); } }
        function quit() { const played = state !== 'ready'; session.close(); afterSnake(played ? score : null, best); }

        function steer(x, y) {
            if (state === 'dying') return;
            if (state === 'over') { if (performance.now() - diedAt < 900) return; start(); }
            else if (state === 'ready') start();
            else if (state === 'paused') resume();
            const last = queue.length ? queue[queue.length - 1] : dir;
            if ((last.x === x && last.y === y) || (last.x === -x && last.y === -y)) return;
            if (queue.length < 3) queue.push({ x, y });
        }

        function die(now) {
            diedAt = now;
            if (score > best) { best = score; store.set(SNAKE_BEST, best); bestEl.textContent = String(best); }
            setState('dying');
            if (smooth && typeof board.animate === 'function') board.animate([{ transform: 'translate(0,0)' }, { transform: 'translate(-5px,2px)' }, { transform: 'translate(4px,-2px)' }, { transform: 'translate(-2px,1px)' }, { transform: 'translate(0,0)' }], { duration: 280 });
            setTimeout(() => { if (alt === session && state === 'dying') setState('over'); }, smooth ? 620 : 200);
        }

        function tick(now) {
            if (queue.length) dir = queue.shift();
            const head = { x: segs[0].x + dir.x, y: segs[0].y + dir.y };
            const eating = !!food && head.x === food.x && head.y === food.y;
            const bodyToCheck = eating ? segs : segs.slice(0, -1);      // the tail moves out of the way
            if (head.x < 0 || head.y < 0 || head.x >= cols || head.y >= rows || bodyToCheck.some((s) => s.x === head.x && s.y === head.y)) return die(now);
            prev = segs.map((s) => ({ x: s.x, y: s.y }));
            segs.unshift(head);
            grew = eating;
            if (eating) {
                score++;
                scoreEl.textContent = String(score);
                if (smooth && typeof scoreEl.animate === 'function') scoreEl.animate([{ transform: 'scale(1.45)', color: cssColor('--ctp-yellow') }, { transform: 'scale(1)' }], { duration: 260, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
                tickMs = Math.max(72, 132 - score * 2.5);
                eatenAt = now;
                if (smooth) for (let i = 0; i < 10; i++) { const a = Math.random() * Math.PI * 2, v = 0.04 + Math.random() * 0.09; particles.push({ x: food.x + 0.5, y: food.y + 0.5, vx: Math.cos(a) * v, vy: Math.sin(a) * v, born: now, hue: i % 2 }); }
                placeFood();
                if (!food) return die(now);       // board full: you win, technically
            } else segs.pop();
        }

        function star(cx, cy, outer, inner, rot) {
            ctx.beginPath();
            for (let i = 0; i < 10; i++) {
                const r = i % 2 ? inner : outer, a = rot + (i * Math.PI) / 5;
                ctx[i ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * r, cy + Math.sin(a) * r);
            }
            ctx.closePath();
        }

        function draw(now) {
            const cw = cols * cell, ch = rows * cell;
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, cw, ch);
            ctx.fillStyle = rgba(pal.text, 0.09);
            for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) ctx.fillRect(x * cell + cell / 2 - 1, y * cell + cell / 2 - 1, 2, 2);
            if (!segs) return;
            const center = (p) => ({ x: (p.x + 0.5) * cell, y: (p.y + 0.5) * cell });
            const dying = state === 'dying' || state === 'over';
            const t = state === 'playing' && smooth ? Math.min(1, (now - lastTick) / tickMs) : 1;

            if (food) {
                const f = center(food), pulse = smooth ? 1 + Math.sin(now / 260) * 0.08 : 1, born = smooth ? Math.min(1, (now - eatenAt) / 220) : 1;
                const glow = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, cell * 1.1);
                glow.addColorStop(0, rgba(pal.yellow, 0.3)); glow.addColorStop(1, rgba(pal.yellow, 0));
                ctx.fillStyle = glow; ctx.fillRect(f.x - cell * 1.2, f.y - cell * 1.2, cell * 2.4, cell * 2.4);
                star(f.x, f.y, cell * 0.46 * pulse * born, cell * 0.21 * pulse * born, -Math.PI / 2 + (smooth ? now / 1400 : 0));
                ctx.fillStyle = rgba(currentTheme() === 'latte' ? pal.peach : pal.yellow, 1); ctx.fill();
            }

            // body: one continuous rounded line through the cells, eased between ticks
            const pts = [];
            const h0 = center(segs[0]);
            if (t < 1 && prev.length) {
                const p0 = center(prev[0]);
                pts.push({ x: p0.x + (h0.x - p0.x) * t, y: p0.y + (h0.y - p0.y) * t });
                for (let i = 0; i < prev.length - 1; i++) pts.push(center(prev[i]));
                const last = center(prev[prev.length - 1]);
                if (grew || prev.length < 2) pts.push(last); else { const before = center(prev[prev.length - 2]); pts.push({ x: last.x + (before.x - last.x) * t, y: last.y + (before.y - last.y) * t }); }
            } else for (let i = 0; i < segs.length; i++) pts.push(center(segs[i]));
            const flash = dying ? (smooth && state === 'dying' ? 0.5 + 0.5 * Math.sin((now - diedAt) / 45) : 0.85) : 0;
            const headCol = mix(pal.green, pal.red, flash), tailCol = mix(pal.sapphire, pal.red, flash);
            ctx.lineCap = 'round'; ctx.lineJoin = 'round';
            for (let i = pts.length - 1; i > 0; i--) {
                const k = i / Math.max(1, pts.length - 1);
                ctx.strokeStyle = rgba(mix(headCol, tailCol, k), 1);
                ctx.lineWidth = cell * (0.82 - 0.24 * k);
                ctx.beginPath(); ctx.moveTo(pts[i].x, pts[i].y); ctx.lineTo(pts[i - 1].x, pts[i - 1].y); ctx.stroke();
            }
            const hp = pts[0];
            ctx.fillStyle = rgba(headCol, 1);
            ctx.beginPath(); ctx.arc(hp.x, hp.y, cell * 0.45, 0, Math.PI * 2); ctx.fill();
            const px = -dir.y, py = dir.x;
            ctx.fillStyle = rgba(pal.ink, 0.92);
            [-1, 1].forEach((side) => {
                ctx.beginPath();
                ctx.arc(hp.x + dir.x * cell * 0.14 + px * side * cell * 0.2, hp.y + dir.y * cell * 0.14 + py * side * cell * 0.2, Math.max(1.4, cell * 0.085), 0, Math.PI * 2);
                ctx.fill();
            });

            particles = particles.filter((p) => now - p.born < 520);
            particles.forEach((p) => {
                const age = (now - p.born) / 520, d = (now - p.born) / 16;
                ctx.fillStyle = rgba(p.hue ? pal.yellow : pal.peach, 1 - age);
                const s = Math.max(1.5, cell * 0.16 * (1 - age));
                ctx.fillRect((p.x + p.vx * d) * cell - s / 2, (p.y + p.vy * d) * cell - s / 2, s, s);
            });
        }

        function frame(now) {
            raf = requestAnimationFrame(frame);
            // nothing moves while paused or out of sight: draw once, then rest
            if (document.hidden || !onScreen || state === 'paused') { if (!stale) return; stale = false; } else stale = true;
            if (state === 'playing') {
                let guard = 0;
                while (state === 'playing' && now - lastTick >= tickMs && guard++ < 3) { lastTick += tickMs; tick(now); }
                if (guard >= 3) lastTick = now;
            }
            draw(now);
        }

        const KEYS = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0], w: [0, -1], s: [0, 1], a: [-1, 0], d: [1, 0], k: [0, -1], j: [0, 1], h: [-1, 0], l: [1, 0] };
        el.addEventListener('keydown', (e) => {
            if (e.metaKey || e.altKey) return;
            const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
            if (e.ctrlKey) { if (key === 'c') { e.preventDefault(); quit(); } return; }
            if ((key === 'Enter' || key === ' ') && e.target.closest('button')) return;     // a focused button handles its own activation
            if (KEYS[key]) { e.preventDefault(); steer(KEYS[key][0], KEYS[key][1]); }
            else if (key === 'q' || key === 'Escape') { e.preventDefault(); quit(); }
            else if (key === 'p' || key === ' ') { e.preventDefault(); if (state === 'playing') pause(); else if (state === 'paused') resume(); else if (state !== 'dying') start(); }
            else if (key === 'Enter') { e.preventDefault(); if (state === 'paused') resume(); else if (state !== 'playing' && state !== 'dying') start(); }
        });
        el.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-act]');
            el.focus({ preventScroll: true });
            if (!btn) { if (state === 'paused') resume(); return; }
            const act = btn.dataset.act;
            if (act === 'quit') quit();
            else if (act === 'pause') { if (state === 'playing') pause(); else if (state === 'paused') resume(); }
            else if (act === 'resume') resume();
            else if (act === 'start') start();
        });
        el.addEventListener('focusout', () => { setTimeout(() => { if (alt === session && !el.contains(document.activeElement)) pause(); }, 0); });
        // swipe: every 22px of travel is one turn, so a thumb can stay on the glass
        let touchAt = null;
        board.addEventListener('touchstart', (e) => { const p = e.changedTouches[0]; touchAt = { x: p.clientX, y: p.clientY }; }, { passive: true });
        board.addEventListener('touchmove', (e) => {
            if (e.cancelable) e.preventDefault();
            if (!touchAt) return;
            const p = e.changedTouches[0], dx = p.clientX - touchAt.x, dy = p.clientY - touchAt.y;
            if (Math.max(Math.abs(dx), Math.abs(dy)) < 22) return;
            if (Math.abs(dx) > Math.abs(dy)) steer(dx > 0 ? 1 : -1, 0); else steer(0, dy > 0 ? 1 : -1);
            touchAt = { x: p.clientX, y: p.clientY };
        }, { passive: false });
        function onVisibility() { if (document.hidden) pause(); }
        document.addEventListener('visibilitychange', onVisibility);
        if ('IntersectionObserver' in window) { io = new IntersectionObserver((entries) => { onScreen = entries[0].isIntersecting; if (!onScreen) pause(); }); io.observe(el); }
        if ('ResizeObserver' in window) { ro = new ResizeObserver(() => { layout(false); stale = true; }); ro.observe(board); }

        layout(true);
        reset();
        setState('ready');
        raf = requestAnimationFrame(frame);
    }

    function afterSnake(score, best) {
        if (score == null) { print(c('dim', 'snake: quit before playing. relatable.')); return scrollToBottom(); }
        const quip = score === 0 ? 'speedrun, any%.'
            : score < 5 ? 'about as many stars as my average repo.'
                : score < 15 ? 'more stars than most of my repos.'
                    : score < 30 ? 'okay, you should be maintaining Ankimon.'
                        : 'please go outside. (respectfully.)';
        print('<div>snake: ' + c('yellow', '★ ' + score) + ' ' + c('dim', '· best ★ ' + best + ' —') + ' ' + esc(quip) + ' ' + runBtn('snake', 'again?', 'tp-more') + '</div>');
        scrollToBottom();
    }
    def('snake', 'play', 'the game. arrows, wasd or swipe.', 'snake', () => snake(), {
        details: 'Eat the stars, avoid the walls and yourself. The high score is kept in this browser.<br><kbd>←</kbd><kbd>↑</kbd><kbd>↓</kbd><kbd>→</kbd> or <kbd>w</kbd><kbd>a</kbd><kbd>s</kbd><kbd>d</kbd> (vim keys work too), swipe on touch · <kbd>p</kbd> pause · <kbd>q</kbd> quit'
    });

    // ---- matrix ---------------------------------------------------------
    function matrix() {
        if (reducedMotion.matches) return print('<div class="tp-green">Wake up, h0tp…</div><div class="tp-green">The CI has you.</div><div class="tp-dim">Follow the white cat.</div>');
        let raf = 0, stopTheme = null;
        const timers = [];
        const session = enterAlt('matrix', () => { cancelAnimationFrame(raf); timers.forEach(clearTimeout); if (stopTheme) stopTheme(); });
        const el = session.el;
        el.innerHTML = '<canvas aria-hidden="true"></canvas><div class="tp-matrix-msg"></div>';
        const canvas = el.querySelector('canvas'), msg = el.querySelector('.tp-matrix-msg'), ctx = canvas.getContext('2d');
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = el.clientWidth, h = el.clientHeight, size = 15;
        canvas.width = w * dpr; canvas.height = h * dpr;
        ctx.scale(dpr, dpr);
        const glyphs = 'ｦｱｳｴｵｶｷｹｺｻｼｽｾｿﾀﾂﾃﾅﾆﾇﾈﾊﾋﾎﾏﾐﾑﾒﾓﾔﾕﾗﾘﾜ0123456789h0tp<>/{}';
        const count = Math.ceil(w / size);
        const drops = Array.from({ length: count }, () => ({ y: -Math.random() * 30, speed: 0.35 + Math.random() * 0.5, last: '' }));
        let pal = palette();
        stopTheme = onThemeChange(() => { pal = palette(); });
        let lastStep = 0, dim = 0.1;
        ctx.fillStyle = rgba(pal.mantle, 1);
        ctx.fillRect(0, 0, w, h);
        function frame(now) {
            raf = requestAnimationFrame(frame);
            if (document.hidden) { lastStep = now; return; }
            // fixed 24 steps a second, catching up (a little) if a frame was late
            let steps = Math.min(3, Math.floor((now - lastStep) / 42));
            if (!lastStep) { lastStep = now; steps = 1; }
            if (steps < 1) return;
            lastStep = steps >= 3 ? now : lastStep + steps * 42;
            while (steps-- > 0) step();
        }
        function step() {
            ctx.fillStyle = rgba(pal.mantle, dim);
            ctx.fillRect(0, 0, w, h);
            ctx.font = '600 ' + size + 'px "JetBrains Mono", "Fira Code", monospace';
            ctx.textBaseline = 'top';
            drops.forEach((d, i) => {
                const row = Math.floor(d.y), before = Math.floor(d.y - d.speed);
                if (row !== before && row >= 0) {
                    if (d.last) { ctx.fillStyle = rgba(pal.mantle, 1); ctx.fillRect(i * size, (row - 1) * size, size, size); ctx.fillStyle = rgba(pal.green, 0.9); ctx.fillText(d.last, i * size + 2, (row - 1) * size); }
                    d.last = glyphs[Math.floor(Math.random() * glyphs.length)];
                    ctx.fillStyle = rgba(pal.text, 1);
                    ctx.fillText(d.last, i * size + 2, row * size);
                }
                d.y += d.speed;
                if (d.y * size > h + 40 && Math.random() > 0.96) { d.y = -Math.random() * 8; d.last = ''; }
            });
        }
        raf = requestAnimationFrame(frame);
        const later = (ms, fn) => timers.push(setTimeout(fn, ms));
        const type = (text, at) => {
            later(at, () => { msg.innerHTML = '<span></span><i class="tp-caret"></i>'; msg.classList.add('tp-show'); dim = 0.15; });
            text.split('').forEach((ch, i) => later(at + 80 + i * 55, () => { const span = msg.firstChild; if (span) span.textContent += ch; }));
            return at + 80 + text.length * 55;
        };
        let at = type('Wake up, h0tp…', 2600);
        at = type('The CI has you.', at + 1100);
        at = type('Follow the white cat.', at + 1100);
        const done = () => { if (alt !== session) return; session.close(); print(c('dim', 'matrix: connection closed. ') + c('green', 'follow the white cat.')); scrollToBottom(); };
        later(at + 1600, done);
        el.addEventListener('keydown', (e) => { if (e.key === 'Tab' || e.key === 'Shift' || e.metaKey) return; e.preventDefault(); done(); });
        el.addEventListener('click', done);
    }
    def('matrix', 'play', 'take the red pill', 'matrix', () => matrix(), { details: 'Digital rain in your current flavour. Any key gets you out.' });

    // ------------------------------------------------------------------
    // Running commands
    // ------------------------------------------------------------------
    function tokenize(line) {
        const tokens = [];
        let cur = '', quote = null, has = false;
        for (const ch of line) {
            if (quote) { if (ch === quote) quote = null; else cur += ch; }
            else if (ch === '"' || ch === "'") { quote = ch; has = true; }
            else if (/\s/.test(ch)) { if (cur || has) tokens.push(cur); cur = ''; has = false; }
            else cur += ch;
        }
        if (cur || has) tokens.push(cur);
        return tokens;
    }

    function splitChain(line) {
        const parts = [];
        let cur = '', quote = null;
        for (let i = 0; i < line.length; i++) {
            const ch = line[i];
            if (quote) { if (ch === quote) quote = null; cur += ch; continue; }
            if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
            if (ch === ';' || (ch === '&' && line[i + 1] === '&')) { parts.push(cur); cur = ''; if (ch === '&') i++; continue; }
            cur += ch;
        }
        parts.push(cur);
        return parts.map((p) => p.trim()).filter(Boolean);
    }

    // Edit distance where swapping two neighbours ("gti") counts as one slip.
    function levenshtein(a, b) {
        const d = [];
        for (let i = 0; i <= a.length; i++) {
            d[i] = [i];
            for (let j = 1; j <= b.length; j++) {
                if (i === 0) { d[i][j] = j; continue; }
                d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
                if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
            }
        }
        return d[a.length][b.length];
    }
    function nearest(word, candidates) {
        const w = String(word).toLowerCase();
        if (!w) return null;
        let bestName = null, bestScore = Infinity;
        candidates.forEach((cand) => {
            const k = cand.toLowerCase();
            const score = w.length > 1 && (k.indexOf(w) === 0 || w.indexOf(k) === 0) ? 0.5 : levenshtein(w, k);
            if (score < bestScore) { bestScore = score; bestName = cand; }
        });
        return bestScore <= Math.max(1, Math.floor(w.length / 3)) + 0.5 ? bestName : null;
    }

    let silentEcho = false;   // true while running the parts of an "a && b" chain
    let batch = null;         // collects the outcome of a chain so it is announced once

    // Tell the rest of the page how a command went:
    //   document 'terminal:command'  detail { line, name, ok }   (once per entered line)
    function report(line, name, ok) {
        if (batch) { batch.ok = batch.ok && ok; if (!batch.name) batch.name = name; return; }
        emit('terminal:command', { line: String(line), name, ok: !!ok });
    }

    // Returns true when handled here; false hands over to the built-in switch.
    function exec(raw) {
        if (passThrough) return false;
        if (alt) alt.close();
        if (busy) return true;
        const tokens = tokenize(String(raw).trim());
        if (!tokens.length) return true;
        const name = tokens[0].toLowerCase();
        const args = tokens.slice(1);
        const fn = Object.prototype.hasOwnProperty.call(commands, name) ? commands[name] : null;
        touched = true;
        failed = false;
        if (fn) {
            if (!silentEcho && name !== 'clear') echo(raw);
            try { fn(args, raw); } catch (e) { print(err(esc(name) + ': something broke. it is not you, it is me.')); if (window.console) console.error(e); }
            scrollToBottom();
            report(raw, name, !failed);
            failed = false;
            return true;
        }
        if (BUILTINS.includes(name)) { report(raw, name, true); return false; }
        if (!silentEcho) echo(raw);
        notFound(tokens[0]);
        scrollToBottom();
        report(raw, name, false);
        failed = false;
        return true;
    }

    function notFound(word) {
        let hint = '';
        const asPath = /^[\w.~\/-]+$/.test(word) ? resolve(word) || resolve('~/projects/' + word) : null;
        const near = nearest(word, allCommandNames());
        if (asPath && asPath.abs !== '/' && asPath.node.type === 'dir') hint = esc(word) + ' is a directory — ' + runBtn('cd ' + quotePath(displayPath(asPath.abs)) + ' && ls', 'cd ' + displayPath(asPath.abs)) + (asPath.node.url ? ' or ' + runBtn('open ' + asPath.abs.split('/').pop()) : '');
        else if (asPath && asPath.node.type === 'file') hint = 'that is a file — ' + runBtn('cat ' + quotePath(displayPath(asPath.abs)));
        else if (near) hint = 'did you mean ' + runBtn(near) + '?';
        else hint = 'type ' + runBtn('help') + ' to see what works.';
        failed = true;
        print('<div class="tp-red">command not found: ' + esc(word) + '</div><div class="tp-dim">' + hint + '</div>');
    }

    function remember(line) {
        const h = HT.state.history;
        if (h[h.length - 1] !== line) h.push(line);
        if (h.length > 100) h.splice(0, h.length - 100);
        HT.state.historyIndex = h.length;
        store.set(HISTORY_KEY, h.slice(-60));
    }

    // A full line from the prompt (or from a clickable word in the output).
    function submit(line) {
        line = String(line).trim();
        finishBoot();
        hideCompletions();
        if (busy) return;
        if (!line) { echo(''); return scrollToBottom(); }
        if (line === '!!') { const last = HT.state.history[HT.state.history.length - 1]; if (last) line = last; }
        remember(line);
        const parts = splitChain(line);
        if (parts.length <= 1) { window.executeTerminalCommand(line); return scrollToBottom(); }
        echo(line);
        batch = { ok: true, name: null };
        for (const part of parts) {
            const mark = out.childElementCount;
            silentEcho = true;
            try { window.executeTerminalCommand(part); } finally { silentEcho = false; }
            // Built-ins echo their own prompt line; inside a chain that is one echo too many.
            const first = out.children[mark];
            if (first && first.classList.contains('terminal-history-entry')) first.remove();
            if (alt || busy) break;
        }
        const outcome = batch;
        batch = null;
        report(line, outcome.name || '', outcome.ok);
        scrollToBottom();
    }

    // ------------------------------------------------------------------
    // Tab completion (cycles on repeated Tab, Shift+Tab goes back)
    // ------------------------------------------------------------------
    const completionsEl = document.createElement('div');
    completionsEl.className = 'tp-completions';
    completionsEl.setAttribute('aria-hidden', 'true');
    body.appendChild(completionsEl);
    let completion = null;     // { base, items, index }

    function hideCompletions() { completion = null; completionsEl.innerHTML = ''; completionsEl.classList.remove('tp-show'); }

    function candidatesFor(value) {
        const chainStart = Math.max(value.lastIndexOf('&&') + 2, value.lastIndexOf(';') + 1, 0);
        const head = value.slice(0, value.lastIndexOf('&&') < 0 && value.lastIndexOf(';') < 0 ? 0 : chainStart);
        const tail = value.slice(head.length);
        const segment = tail.replace(/^\s+/, '');
        const lead = tail.slice(0, tail.length - segment.length);
        const words = segment.split(/\s+/);
        const word = words[words.length - 1];
        const base = head + lead + segment.slice(0, segment.length - word.length);
        const first = words[0].toLowerCase();
        let items = [];
        if (words.length === 1) {
            items = allCommandNames().filter((n) => n.indexOf(word.toLowerCase()) === 0 && MAN[n]).map((n) => ({ text: n, label: n, tail: ' ' }));
            if (!items.length) items = allCommandNames().filter((n) => n.indexOf(word.toLowerCase()) === 0).map((n) => ({ text: n, label: n, tail: ' ' }));
        } else {
            const cmd = first === 'sudo' && words.length > 2 ? words[1].toLowerCase() : first;
            const fixed = (list) => list.filter((n) => n.indexOf(word.toLowerCase()) === 0).map((n) => ({ text: n, label: n, tail: ' ' }));
            if (cmd === 'theme' || cmd === 'coffee') items = fixed(THEMES.map((t) => t.id));
            else if (cmd === 'man' || cmd === 'help' || (first === 'sudo' && words.length === 2)) items = fixed(allCommandNames().filter((n) => MAN[n]));
            else if (cmd === 'history') items = fixed(['-c']);
            else if (cmd === 'guestbook' && words.length === 2 && hasGuestbook()) items = fixed(['sign']);
            else {
                const slash = word.lastIndexOf('/');
                const dirPart = slash >= 0 ? word.slice(0, slash + 1) : '';
                const stub = word.slice(slash + 1).toLowerCase();
                const hit = resolve(dirPart || '.');
                if (hit && hit.node.type === 'dir') {
                    items = listNames(hit.node, stub[0] === '.').filter((n) => n.toLowerCase().indexOf(stub) === 0)
                        .filter((n) => !(cmd === 'cd' && hit.node.children[n].type !== 'dir'))
                        .map((n) => { const isDir = hit.node.children[n].type === 'dir'; return { text: dirPart + n + (isDir ? '/' : ''), label: n + (isDir ? '/' : ''), tail: isDir ? '' : ' ', dir: isDir }; });
                }
                if (cmd === 'open' && !dirPart) {
                    const seen = new Set(items.map((i) => i.label.replace(/\/$/, '').toLowerCase()));
                    data.repos.forEach((r) => { if (r.name.toLowerCase().indexOf(stub) === 0 && !seen.has(r.name.toLowerCase())) items.push({ text: r.name, label: r.name, tail: ' ' }); });
                    ['github', 'discord'].forEach((n) => { if (stub && n.indexOf(stub) === 0) items.push({ text: n, label: n, tail: ' ' }); });
                }
            }
        }
        return { base, word, items };
    }

    function renderCompletions() {
        if (!completion || completion.items.length < 2) return hideCompletions();
        const max = 14;
        const start = completion.index < 0 ? 0 : Math.max(0, Math.min(completion.index - 5, completion.items.length - max));
        completionsEl.innerHTML = completion.items.slice(start, start + max).map((item, i) =>
            '<span class="' + (item.dir ? 'tp-dir ' : '') + (start + i === completion.index ? 'tp-sel' : '') + '">' + esc(item.label) + '</span>').join('') +
            (completion.items.length > start + max ? '<span class="tp-dim">+' + (completion.items.length - start - max) + '</span>' : '');
        completionsEl.classList.add('tp-show');
        scrollToBottom();
    }

    function complete(backwards) {
        if (completion) {
            const n = completion.items.length;
            completion.index = completion.index < 0 ? (backwards ? n - 1 : 0) : (completion.index + (backwards ? n - 1 : 1)) % n;
            input.value = completion.base + completion.items[completion.index].text;
            return renderCompletions();
        }
        const { base, word, items } = candidatesFor(input.value);
        if (!items.length) return;
        if (items.length === 1) { input.value = base + items[0].text + items[0].tail; return; }
        // extend to the longest shared prefix first, like a real shell
        let prefix = items[0].text;
        items.forEach((item) => { while (prefix && item.text.toLowerCase().indexOf(prefix.toLowerCase()) !== 0) prefix = prefix.slice(0, -1); });
        if (prefix.length > word.length) input.value = base + prefix;
        completion = { base, items, index: -1, typed: input.value };
        renderCompletions();
    }

    // ------------------------------------------------------------------
    // Keys
    // ------------------------------------------------------------------
    let draft = '';
    HT.onKeydown = function (e) {
        finishBoot();
        const key = e.key;
        if (key === 'Tab') {
            // Tab is only ours while there is really something to complete. Otherwise it does what Tab
            // does everywhere else, so the terminal is never a keyboard trap:
            //   · a completion row is open            -> Tab / Shift+Tab walk through it
            //   · Shift+Tab with no row open          -> leaves (backwards)
            //   · the word at the caret can be extended -> Tab completes it
            //   · empty prompt, finished word, no match -> leaves
            if (e.ctrlKey || e.metaKey || e.altKey) return true;
            if (completion) { e.preventDefault(); complete(e.shiftKey); return true; }
            if (e.shiftKey || !input.value.trim() || (input.selectionStart != null && input.selectionStart < input.value.length)) return true;
            const pending = candidatesFor(input.value);
            const extendable = pending.word && pending.items.length > 0 && !(pending.items.length === 1 && pending.items[0].text === pending.word);
            if (!extendable) return true;
            e.preventDefault();
            complete(false);
            return true;
        }
        if (key === 'Shift' || key === 'Control' || key === 'Alt' || key === 'Meta') return true;
        if (key === 'Escape') {
            // Esc steps back out: close the completion row (restoring what was typed), then clear the line, then let go of the prompt.
            if (completion) { e.preventDefault(); if (completion.index >= 0) input.value = completion.typed; hideCompletions(); return true; }
            if (input.value) { e.preventDefault(); input.value = ''; draft = ''; HT.state.historyIndex = HT.state.history.length; return true; }
            input.blur();
            return true;
        }
        // "dir/" was just completed and the hand types "/" anyway: one slash is enough
        if (key === '/' && completion && completion.index >= 0 && /\/$/.test(input.value) && input.selectionStart === input.value.length) e.preventDefault();
        hideCompletions();
        const h = HT.state.history;
        if (key === 'Enter') {
            e.preventDefault();
            const line = input.value;
            input.value = '';
            draft = '';
            submit(line);
            return true;
        }
        if (e.ctrlKey && !e.metaKey && !e.altKey) {
            const k = key.toLowerCase();
            if (k === 'l') { e.preventDefault(); out.innerHTML = ''; return true; }
            if (k === 'c') {
                const selecting = input.selectionStart !== input.selectionEnd || String(window.getSelection ? window.getSelection() : '').length > 0;
                if (selecting) return true;     // let the browser copy
                e.preventDefault();
                if (busy) { busy.cancel(); return true; }
                echo(input.value, '<span class="tp-dim">^C</span>');
                input.value = '';
                HT.state.historyIndex = h.length;
                scrollToBottom();
                return true;
            }
            if (k === 'u') { e.preventDefault(); input.value = input.value.slice(input.selectionStart || 0); input.setSelectionRange(0, 0); return true; }
            if (k === 'k') { e.preventDefault(); input.value = input.value.slice(0, input.selectionStart || 0); return true; }
            if (k === 'a') { e.preventDefault(); input.setSelectionRange(0, 0); return true; }
            if (k === 'e') { e.preventDefault(); input.setSelectionRange(input.value.length, input.value.length); return true; }
            return true;
        }
        if (key === 'ArrowUp') {
            e.preventDefault();
            if (!h.length) return true;
            if (HT.state.historyIndex >= h.length || HT.state.historyIndex < 0) { draft = input.value; HT.state.historyIndex = h.length; }
            if (HT.state.historyIndex > 0) HT.state.historyIndex--;
            input.value = h[HT.state.historyIndex] || '';
            requestAnimationFrame(() => input.setSelectionRange(input.value.length, input.value.length));
            return true;
        }
        if (key === 'ArrowDown') {
            e.preventDefault();
            if (HT.state.historyIndex < h.length - 1) { HT.state.historyIndex++; input.value = h[HT.state.historyIndex] || ''; }
            else { HT.state.historyIndex = h.length; input.value = draft; }
            return true;
        }
        return true;
    };
    HT.exec = exec;
    // For other scripts: run a line as if it was typed, list what exists, or add a command of their own.
    HT.run = (line) => submit(line);
    HT.commands = () => allCommandNames().filter((n) => MAN[n]).map((n) => ({ name: n, summary: MAN[n].summary, usage: MAN[n].synopsis }));
    HT.register = (name, handler, summary) => {
        name = String(name || '').toLowerCase();
        if (!name || typeof handler !== 'function') return;
        def(name, summary ? 'shell' : null, summary || null, name, (args, raw) => handler(args, { raw, print, escape: esc }));
    };
    input.addEventListener('blur', hideCompletions);

    // Clickable words in the output run as if typed.
    out.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-run]');
        if (!btn || !out.contains(btn)) return;
        e.stopPropagation();
        e.preventDefault();
        submit(btn.getAttribute('data-run'));
        if (!coarsePointer.matches && !alt) input.focus({ preventScroll: true });
    });

    // ------------------------------------------------------------------
    // Boot: type the three commands that are already on the page.
    // The prompt below is live the whole time; any key or click skips ahead.
    // ------------------------------------------------------------------
    let bootTimers = null;
    let bootSteps = [];
    function addMotd() {
        if (out.querySelector('.tp-motd')) return null;
        const el = document.createElement('div');
        el.className = 'tp-motd';
        el.innerHTML = '<span class="tp-motd-label"># try</span>' + ['help', 'neofetch', 'snake', 'ls'].map((n) => runBtn(n, n, 'tp-chip')).join('');
        out.appendChild(el);
        return el;
    }
    let afterBoot = null;   // set in init(): re-measure the resting box and keep the prompt in sight
    function finishBoot() {
        if (!bootTimers) return;
        bootTimers.forEach(clearTimeout);
        bootTimers = null;
        bootSteps.forEach((step) => step());
        bootSteps = [];
        root.classList.remove('tp-booting');
        // The box was measured while the intro lines were still hidden; now that they (and the
        // "# try" row, which wraps to two rows on narrow phones) are all in, fit again.
        if (afterBoot) afterBoot();
    }
    function boot() {
        const lines = Array.from(out.children);
        const looksStatic = lines.length === 6 && lines.every((l) => !l.classList.contains('terminal-history-entry'));
        const motd = addMotd();
        // If the hero has been on screen for a while already (slow script), do not yank the lines away.
        // Only take the lines over while they are still arriving (the hero is fading in, or the motion
        // layer is still lifting the window in). Once a visitor has seen them, they stay as they are.
        const hero = win.closest('.hero-content');
        const entrance = (el) => (el && typeof el.getAnimations === 'function' ? el.getAnimations().filter((a) => a.playState === 'running' || a.playState === 'pending') : []);
        const arriving = (hero && Number(getComputedStyle(hero).opacity) < 0.4) || entrance(win).length > 0 || entrance(lines[5]).length > 0;
        if (reducedMotion.matches || !looksStatic || (!arriving && performance.now() > 1200)) return;
        const typed = [];
        for (let i = 0; i < 6; i += 2) {
            const node = lines[i].lastChild;
            if (!node || node.nodeType !== 3) return;
            typed.push({ line: lines[i], node, text: node.textContent.replace(/^\$\s*/, ''), result: lines[i + 1] });
        }
        root.classList.add('tp-js', 'tp-booting');
        bootTimers = [];
        const later = (ms, fn) => bootTimers.push(setTimeout(fn, ms));
        const caret = document.createElement('i');
        caret.className = 'tp-caret';
        // Start typing as the window lands, not while it is still travelling.
        let at = 420;
        entrance(win).forEach((a) => {
            try { const timing = a.effect.getComputedTiming(); at = Math.max(at, Math.min(1500, Number(timing.endTime) - Number(a.currentTime || 0) - 260)); } catch (_) { /* keep the default */ }
        });
        typed.forEach((t, index) => {
            const span = document.createElement('span');
            t.node.textContent = '$ ';
            t.line.appendChild(span);
            t.result.classList.add('tp-wait');
            if (index) t.line.classList.add('tp-wait');
            bootSteps.push(() => { span.textContent = t.text; t.line.classList.remove('tp-wait'); t.result.classList.remove('tp-wait'); });
            later(at, () => { t.line.classList.remove('tp-wait'); t.line.appendChild(caret); });
            t.text.split('').forEach((ch, i) => { at += 34 + (ch === ' ' ? 40 : 0) + ((i * 7) % 3) * 9; later(at, () => { span.textContent += ch; }); });
            at += 170;
            later(at, () => { t.result.classList.remove('tp-wait'); t.result.classList.add('tp-reveal'); });
            at += 300;
        });
        if (motd) { motd.classList.add('tp-wait'); bootSteps.push(() => motd.classList.remove('tp-wait')); later(at, () => { motd.classList.remove('tp-wait'); motd.classList.add('tp-reveal'); }); }
        bootSteps.push(() => caret.remove());
        later(at + 60, finishBoot);
        win.addEventListener('pointerdown', finishBoot, { once: true });
    }

    // ------------------------------------------------------------------
    // Resting size: the body is a fixed-height viewport. Until the visitor runs something it is
    // sized to hold the intro exactly (measured with the longest rotating word, so the typewriter
    // in line two can never push the prompt out of view), within sensible limits.
    // ------------------------------------------------------------------
    const fullPlaceholder = input.placeholder;
    function fitBody() {
        input.placeholder = win.clientWidth && win.clientWidth < 470 ? "type 'help'…" : fullPlaceholder;
        if (touched || alt || busy) return;
        const rot = $('rotating-text');
        const words = typeof ROTATING_WORDS !== 'undefined' && Array.isArray(ROTATING_WORDS) ? ROTATING_WORDS : [];
        const longest = words.reduce((a, b) => (String(b).length > a.length ? String(b) : a), '');
        const shown = rot ? rot.textContent : '';
        const line = rot ? rot.parentElement : null;
        const inline = body.style.height;
        body.style.height = 'auto';
        if (line && longest) {
            // Where the sentence fits on one line except for the longest words, keep it on one line
            // (clipped with an ellipsis for those few seconds) rather than let every line below jump.
            line.classList.remove('tp-oneline');
            rot.textContent = '';
            const single = line.offsetHeight;
            rot.textContent = longest;
            if (line.offsetHeight > single * 1.4 && single > 0) line.classList.add('tp-oneline');
        }
        const natural = body.offsetHeight;
        body.style.height = inline;
        if (rot) rot.textContent = shown;
        if (!natural) return;
        const rem = parseFloat(getComputedStyle(root).fontSize) || 16;
        win.style.setProperty('--tp-body-h', Math.round(Math.max(21 * rem, Math.min(27 * rem, natural))) + 'px');
    }

    // ------------------------------------------------------------------
    // Init
    // ------------------------------------------------------------------
    function init() {
        root.classList.add('tp-ready');
        const saved = store.get(HISTORY_KEY, []);
        if (Array.isArray(saved) && !HT.state.history.length) {
            saved.filter((s) => typeof s === 'string').slice(-60).forEach((s) => HT.state.history.push(s.slice(0, 300)));
            HT.state.historyIndex = HT.state.history.length;
        }
        buildFs();
        setCwd(HOME);
        loadData().catch(() => { /* the terminal works without the snapshots */ });
        // Let the command palette (it reads this list) offer the new commands too.
        try {
            if (typeof COMMANDS_LIST !== 'undefined' && Array.isArray(COMMANDS_LIST)) {
                ['snake', 'ls', 'tree', 'fortune', 'clawdsay', 'coffee', 'weather', 'history', 'uptime'].concat(hasPets() ? ['pets', 'clawd'] : [])
                    .forEach((n) => { if (!COMMANDS_LIST.includes(n)) COMMANDS_LIST.push(n); });
            }
        } catch (_) { /* the list is only a convenience */ }
        boot();
        // Keep the resting box honest, and the prompt in sight, whenever the intro changes under us:
        // fonts arriving, the window resizing, and above all the live Discord presence, which rewrites
        // the "cat status.txt" line (one short word, or two lines of song title) at any moment.
        let pinned = true;      // is the visitor looking at the bottom (the prompt)?
        body.addEventListener('scroll', () => { pinned = body.scrollHeight - body.scrollTop - body.clientHeight < 28; }, { passive: true });
        const refit = () => {
            const stick = pinned;
            fitBody();
            if (stick && !alt) scrollToBottom();
        };
        refit();
        afterBoot = refit;
        if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function') document.fonts.ready.then(refit);
        let resizeTimer = 0;
        window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(refit, 160); }, { passive: true });
        const liveStatus = $('terminal-live-status');
        if (liveStatus && 'MutationObserver' in window) {
            const onPresence = () => {
                refit();
                // the line is clamped to two rows in CSS; the full text stays one hover away
                const full = liveStatus.textContent.replace(/\s+/g, ' ').trim();
                if (liveStatus.scrollHeight > liveStatus.clientHeight + 2) liveStatus.title = full; else liveStatus.removeAttribute('title');
            };
            new MutationObserver(onPresence).observe(liveStatus, { childList: true, characterData: true, subtree: true });
            onPresence();
        }
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
