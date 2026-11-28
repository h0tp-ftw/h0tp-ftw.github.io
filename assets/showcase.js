// ============================================
// PROJECT SHOWCASE
// Bento "My Projects", the starred-repo shuffle + explorer, and the
// "Cool People" marquee. Loaded as a classic <script>; port-logic.js hands
// its data to window.Showcase when this file is present and falls back to
// its classic cards when it is not. Styles: assets/showcase.css.
// ============================================
(function () {
    'use strict';
    if (window.Showcase) return;

    var doc = document;
    var mqReduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    var mqHover = window.matchMedia('(hover: hover) and (pointer: fine)');
    var EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
    var canAnimate = typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function';

    // Canonical GitHub (linguist) language colours — data, not theme.
    var LANG_COLORS = {
        'Python': '#3572A5', 'TypeScript': '#3178c6', 'JavaScript': '#f1e05a', 'HTML': '#e34c26',
        'CSS': '#663399', 'SCSS': '#c6538c', 'Java': '#b07219', 'C#': '#178600', 'C++': '#f34b7d',
        'C': '#555555', 'Go': '#00ADD8', 'Rust': '#dea584', 'PHP': '#4F5D95', 'Ruby': '#701516',
        'Swift': '#F05138', 'Kotlin': '#A97BFF', 'Dart': '#00B4AB', 'Shell': '#89e051',
        'PowerShell': '#012456', 'Vue': '#41b883', 'Svelte': '#ff3e00', 'Astro': '#ff5a03',
        'Lua': '#000080', 'Just': '#384d54', 'CMake': '#DA3434', 'Makefile': '#427819',
        'Dockerfile': '#384d54', 'Jupyter Notebook': '#DA5B0B', 'Nix': '#7e7eff', 'Zig': '#ec915c',
        'Haskell': '#5e5086', 'Elixir': '#6e4a7e', 'Scala': '#c22d40', 'R': '#198CE7',
        'Julia': '#a270ba', 'Perl': '#0298c3', 'OCaml': '#ef7a08', 'Clojure': '#db5855',
        'Objective-C': '#438eff', 'Vim Script': '#199f4b', 'TeX': '#3D6117', 'MDX': '#fcb32c',
        'Markdown': '#083fa1', 'Batchfile': '#C1F12E', 'GDScript': '#355570', 'Solidity': '#AA6746',
        'Roff': '#ecdebe', 'Mustache': '#724b3b', 'Nunjucks': '#3d8137', 'QML': '#44a51c'
    };

    var ICON = {
        star: '<svg class="sc-ico sc-ico--star" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M8 .25a.75.75 0 0 1 .673.418l1.882 3.815 4.21.612a.75.75 0 0 1 .416 1.279l-3.046 2.97.719 4.192a.751.751 0 0 1-1.088.791L8 12.347l-3.766 1.98a.75.75 0 0 1-1.088-.79l.72-4.194L.818 6.374a.75.75 0 0 1 .416-1.28l4.21-.611L7.327.668A.75.75 0 0 1 8 .25Z"/></svg>',
        fork: '<svg class="sc-ico" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M5 5.372v.878c0 .414.336.75.75.75h4.5a.75.75 0 0 0 .75-.75v-.878a2.25 2.25 0 1 1 1.5 0v.878a2.25 2.25 0 0 1-2.25 2.25h-1.5v2.128a2.251 2.251 0 1 1-1.5 0V8.5h-1.5A2.25 2.25 0 0 1 3.5 6.25v-.878a2.25 2.25 0 1 1 1.5 0ZM5 3.25a.75.75 0 1 0-1.5 0 .75.75 0 0 0 1.5 0Zm6.75.75a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Zm-3 8.75a.75.75 0 1 0-1.5 0 .75.75 0 0 0 1.5 0Z"/></svg>',
        arrow: '<svg class="sc-arrow" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" d="M4.5 11.5l7-7M6 4.5h5.5V10"/></svg>',
        chevron: '<svg class="sc-chevron" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" d="M4 6l4 4 4-4"/></svg>'
    };

    // ---------- small utilities ----------

    function esc(value) {
        return String(value == null ? '' : value).replace(/[&<>'"]/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c];
        });
    }

    // Outfit's t and f crossbars run into a following t / f ("prettify", "ftw") — that is
    // the glyph design, not a ligature — so those pairs get a hair of extra space.
    function nameHtml(value) {
        return esc(value).replace(/([tf])(?=[tf])/g, '<span class="sc-gap">$1</span>');
    }

    function el(tag, className, html) {
        var node = doc.createElement(tag);
        if (className) node.className = className;
        if (html != null) node.innerHTML = html;
        return node;
    }

    function compact(num) {
        num = Number(num) || 0;
        if (num >= 1e6) return (num / 1e6).toFixed(num >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M';
        if (num >= 1e4) return Math.round(num / 1e3) + 'k';
        if (num >= 1e3) return (num / 1e3).toFixed(1).replace(/\.0$/, '') + 'k';
        return String(num);
    }

    function safeUrl(url) {
        return /^https:\/\//i.test(url || '') ? url : '#';
    }

    function langDot(language) {
        if (!language) return '';
        var color = LANG_COLORS[language];
        return '<span class="sc-lang"><i class="sc-lang-dot"' + (color ? ' style="--lang:' + color + '"' : '') +
            ' aria-hidden="true"></i>' + esc(language) + '</span>';
    }

    function cleanText(text) {
        return String(text || '')
            .replace(/(^|\s):[a-z0-9_+-]+:(?=\s|$)/gi, '$1')   // GitHub emoji shortcodes (":rocket:") render as noise here
            .replace(/\s+/g, ' ').trim();
    }

    function timeAgo(iso) {
        var t = Date.parse(iso || '');
        if (!t) return '';
        var days = Math.max(0, Math.round((Date.now() - t) / 864e5));
        if (days < 1) return 'today';
        if (days < 2) return 'yesterday';
        if (days < 30) return days + ' days ago';
        if (days < 365) { var m = Math.round(days / 30); return m + (m === 1 ? ' month ago' : ' months ago'); }
        var y = Math.round(days / 365);
        return y + (y === 1 ? ' year ago' : ' years ago');
    }

    // Optional one-liner for repos with no description (site-config.js).
    // His own repos get his one-liner; other people's starred repos get a neutral one.
    function placeholderText(starred) {
        var text = starred
            ? (typeof STARRED_NO_DESCRIPTION !== 'undefined' ? STARRED_NO_DESCRIPTION : '# no description')
            : (typeof PROJECT_NO_DESCRIPTION !== 'undefined' ? PROJECT_NO_DESCRIPTION : '');
        return cleanText(text);
    }

    function notesFor(name) {
        var all = (typeof PROJECT_NOTES !== 'undefined' && PROJECT_NOTES) || {};
        var key = String(name || '').toLowerCase();
        for (var k in all) {
            if (Object.prototype.hasOwnProperty.call(all, k) && k.toLowerCase() === key) return all[k] || {};
        }
        return {};
    }

    // ---------- scroll reveal (hidden state is only ever applied from JS) ----------

    var revealCallbacks = new WeakMap();
    var revealIO = 'IntersectionObserver' in window ? new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
            if (entry.isIntersecting) settleReveal(entry.target, true);
            else if (entry.boundingClientRect.bottom <= 0 && entry.boundingClientRect.height > 0) settleReveal(entry.target, false);
        });
    }, { threshold: 0.04, rootMargin: '0px 0px -2% 0px' }) : null;

    function showRevealed(node) {
        var cb = revealCallbacks.get(node);
        var done = function () { node.classList.remove('sc-reveal', 'is-in'); node.style.removeProperty('--i'); };
        if (!node.classList.contains('sc-reveal')) { if (cb) cb(); return; }
        if (canAnimate) {
            // WAAPI with its start pinned to the revealing frame: if frames drop, the
            // reveal catches up and lands on time instead of starting late.
            var index = parseFloat(node.style.getPropertyValue('--i')) || 0;
            var reduced = mqReduce.matches;
            var anim = node.animate(reduced
                ? [{ opacity: 0 }, { opacity: 1 }]
                : [{ opacity: 0, transform: 'translateY(16px)' }, { opacity: 1, transform: 'translateY(0)' }],
                { duration: reduced ? 200 : 480, delay: reduced ? 0 : index * 40, easing: EASE, fill: 'backwards' });
            try {
                var now = doc.timeline && doc.timeline.currentTime;
                if (typeof now === 'number') anim.startTime = now;
            } catch (err) { /* keep the default start */ }
            done();
            if (cb) cb();
            return;
        }
        node.classList.add('is-in');
        node.addEventListener('animationend', function onEnd(e) {
            if (e.target !== node) return;
            node.removeEventListener('animationend', onEnd);
            done();
        });
        setTimeout(done, 1400); // safety net if the animation never runs
        if (cb) cb();
    }

    // The observer normally fires within a frame, but it is asynchronous: after an
    // instant jump (End key, rail button, restored scroll) on a busy main thread the
    // hidden state could linger. So positions are also checked synchronously — when
    // a node is registered and on every scroll — and anything already on screen is
    // shown right away; anything already scrolled past is shown without a show.
    var pendingReveals = [];
    var lastRevealCheck = 0;

    function settleReveal(node, animate) {
        var at = pendingReveals.indexOf(node);
        if (at < 0) return;
        pendingReveals.splice(at, 1);
        if (revealIO) revealIO.unobserve(node);
        if (animate) { showRevealed(node); return; }
        node.classList.remove('sc-reveal', 'is-in');
        node.style.removeProperty('--i');
    }

    function checkReveals(force) {
        if (!pendingReveals.length) return;
        var now = performance.now();
        if (!force && now - lastRevealCheck < 40) return;
        lastRevealCheck = now;
        var vh = window.innerHeight || doc.documentElement.clientHeight;
        pendingReveals.slice().forEach(function (node) {
            var r = node.getBoundingClientRect();
            if (!r.width && !r.height) return;              // not laid out (collapsed drawer)
            if (r.bottom <= 0) settleReveal(node, false);
            else if (r.top < vh * 0.98) settleReveal(node, true);
        });
    }

    window.addEventListener('scroll', function () { checkReveals(false); }, { passive: true });
    window.addEventListener('resize', function () { checkReveals(true); }, { passive: true });

    function reveal(node, index, callback) {
        if (callback) revealCallbacks.set(node, callback);
        if (!revealIO) { if (callback) callback(); return; }
        node.classList.add('sc-reveal');
        node.style.setProperty('--i', index || 0);
        pendingReveals.push(node);
        revealIO.observe(node);
        // registered while already on screen (data arrived late, or a jump landed here)
        clearTimeout(reveal.timer);
        reveal.timer = setTimeout(function () { checkReveals(true); }, 0);
    }

    // ---------- pointer spotlight (CSS vars, rAF-throttled, fine pointers only) ----------

    var REACH = 380;   // px beyond a card's edge at which its glow can still be seen

    function spotlight(container) {
        if (container.__scSpot) return;
        container.__scSpot = true;
        var pending = null, raf = 0;
        container.addEventListener('pointermove', function (e) {
            if (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
            pending = e;
            if (raf) return;
            raf = requestAnimationFrame(function () {
                raf = 0;
                var cards = container.querySelectorAll('.sc-card');
                var rects = [], i;
                for (i = 0; i < cards.length; i++) rects.push(cards[i].getBoundingClientRect());   // read…
                for (i = 0; i < cards.length; i++) {                                                // …then write
                    var r = rects[i], x = pending.clientX, y = pending.clientY;
                    var far = x < r.left - REACH || x > r.right + REACH || y < r.top - REACH || y > r.bottom + REACH;
                    if (far) {
                        if (!cards[i].__scFar) {          // park the glow once, then leave the card alone
                            cards[i].__scFar = true;
                            cards[i].style.setProperty('--mx', '-999px');
                            cards[i].style.setProperty('--my', '-999px');
                        }
                        continue;
                    }
                    cards[i].__scFar = false;
                    cards[i].style.setProperty('--mx', (x - r.left).toFixed(1) + 'px');
                    cards[i].style.setProperty('--my', (y - r.top).toFixed(1) + 'px');
                }
            });
        }, { passive: true });
    }

    // ---------- generative pixel sprites (seeded, symmetric, original) ----------

    function hash(str) {
        var h = 2166136261;
        for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
        return h >>> 0;
    }

    function rng(seed) {
        var a = seed >>> 0;
        return function () {
            a = (a + 0x6D2B79F5) | 0;
            var t = Math.imul(a ^ (a >>> 15), 1 | a);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    // A 7x7 mirrored critter: denser toward the middle, with two eyes punched out.
    function spriteRects(seed) {
        var rand = rng(seed), grid = [], x, y;
        for (y = 0; y < 7; y++) {
            grid.push([]);
            for (x = 0; x < 4; x++) {
                var dist = Math.hypot((3 - x) / 3.2, (y - 3) / 3.6);
                grid[y][x] = rand() < 0.98 - dist * 0.62;
            }
        }
        var eyeRow = 2 + (rand() < 0.45 ? 1 : 0);
        for (y = eyeRow - 1; y <= eyeRow + 1; y++) for (x = 1; x < 4; x++) grid[y][x] = true;
        grid[eyeRow][2] = false;
        if (rand() < 0.5) grid[0][3] = false;          // ears / antennae
        grid[6][3] = rand() < 0.3;                      // feet
        grid[6][1] = rand() < 0.75;
        var out = '';
        for (y = 0; y < 7; y++) for (x = 0; x < 7; x++) {
            if (grid[y][x < 4 ? x : 6 - x]) out += '<rect x="' + x + '" y="' + y + '" width="1.02" height="1.02"/>';
        }
        return out;
    }

    var SPRITE_TONES = ['mauve', 'blue', 'teal', 'pink', 'green', 'lavender', 'peach', 'sapphire', 'yellow', 'sky', 'flamingo', 'red'];

    function spriteSvg(seed, className) {
        var svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 7 7');
        svg.setAttribute('class', className);
        svg.setAttribute('shape-rendering', 'crispEdges');
        svg.setAttribute('aria-hidden', 'true');
        svg.innerHTML = spriteRects(seed);
        return svg;
    }

    function buildSpriteField(host, name) {
        var seed = hash(name || 'sprite');
        var pick = rng(seed ^ 0x9e3779b9);
        var count = 15, sprites = [];
        for (var i = 0; i < count; i++) {
            var svg = spriteSvg(seed + i * 7919, 'sc-sprite');
            svg.style.color = 'var(--ctp-' + SPRITE_TONES[(i * 5 + (seed % 7)) % SPRITE_TONES.length] + ')';
            host.appendChild(svg);
            sprites.push(svg);
        }
        var generation = count, timer = 0, visible = false, lit = null;

        function step() {
            var target = sprites[Math.floor(pick() * sprites.length)];
            if (lit) lit.classList.remove('is-lit');
            lit = target;
            generation++;
            var next = spriteRects(seed + generation * 7919);
            if (canAnimate) {
                target.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, easing: 'steps(3, end)' })
                    .onfinish = function () {
                        target.innerHTML = next;
                        target.classList.add('is-lit');
                        target.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: 'steps(4, end)' });
                    };
            } else {
                target.innerHTML = next;
                target.classList.add('is-lit');
            }
        }

        function sync() {
            var run = visible && !doc.hidden && !mqReduce.matches;
            if (run && !timer) timer = setInterval(step, 1700);
            if (!run && timer) { clearInterval(timer); timer = 0; }
        }

        if ('IntersectionObserver' in window) {
            new IntersectionObserver(function (entries) {
                visible = entries[0].isIntersecting;
                sync();
            }, { threshold: 0.15 }).observe(host);
        }

        // The critters notice the pointer: the ones nearest to it wake up.
        var card = host.parentNode, centres = null, move = null, raf = 0;
        if (card && mqHover.matches) {
            var measure = function () {
                centres = sprites.map(function (svg) {
                    var r = svg.getBoundingClientRect();
                    return r.width ? [r.left + r.width / 2, r.top + r.height / 2] : null;
                });
            };
            card.addEventListener('pointermove', function (e) {
                if (mqReduce.matches) return;
                if (!centres) measure();
                move = e;
                if (raf) return;
                raf = requestAnimationFrame(function () {
                    raf = 0;
                    if (!centres) return;
                    for (var k = 0; k < sprites.length; k++) {
                        if (!centres[k]) continue;
                        var d = Math.hypot(move.clientX - centres[k][0], move.clientY - centres[k][1]);
                        var near = Math.max(0, 1 - d / 150);
                        sprites[k].style.setProperty('--near', (near * near).toFixed(3));
                    }
                });
            }, { passive: true });
            card.addEventListener('pointerleave', function () {
                centres = null;
                sprites.forEach(function (svg) { svg.style.removeProperty('--near'); });
            });
            window.addEventListener('scroll', function () { if (centres) centres = null; }, { passive: true });
        }
        doc.addEventListener('visibilitychange', sync);
        if (mqReduce.addEventListener) mqReduce.addEventListener('change', sync);
    }

    // ---------- count-up ----------

    function countUp(node) {
        var target = Number(node.getAttribute('data-count')) || 0;
        if (mqReduce.matches || target < 2 || doc.hidden) return;   // the markup already holds the real number
        var duration = Math.min(850, 450 + target * 5), start = performance.now();
        node.textContent = '0';
        function frame() {
            var p = Math.min(1, (performance.now() - start) / duration);   // wall clock: lands on time even if frames drop
            node.textContent = String(Math.round(target * (1 - Math.pow(1 - p, 4))));
            if (p < 1) requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame);
    }

    // ---------- skeletons ----------

    function skeletonTile(extra) {
        return '<div class="sc-skel-tile ' + (extra || '') + '"><span class="sc-skel-line w40"></span>' +
            '<span class="sc-skel-line w90"></span><span class="sc-skel-line w70"></span><span class="sc-skel-line w30 sc-skel-foot"></span></div>';
    }

    function installSkeletons() {
        var projects = doc.getElementById('featured-projects-grid');
        var loading = projects && projects.querySelector('.loading-state');
        if (loading && !loading.classList.contains('state-panel')) {
            projects.classList.add('sc-bento');
            loading.className = 'loading-state sc-skel sc-skel-bento';
            loading.setAttribute('aria-busy', 'true');
            loading.innerHTML = '<span class="sr-only">Loading projects…</span>' +
                skeletonTile('sc-skel-feature') + skeletonTile('sc-skel-side') + skeletonTile('sc-skel-side') +
                skeletonTile('sc-skel-third') + skeletonTile('sc-skel-third') + skeletonTile('sc-skel-third');
        }
        var surprise = doc.getElementById('surprise-cards-grid');
        if (surprise && !surprise.children.length) {
            surprise.classList.add('sc-stars-grid');
            var html = '<span class="sr-only">Loading starred projects…</span>';
            for (var i = 0; i < 6; i++) html += skeletonTile('sc-skel-star');
            surprise.appendChild(el('div', 'loading-state sc-skel sc-skel-stars', html));
        }
        // The "all stars" drawer starts collapsed: no skeleton (and no spinner) in there —
        // an invisible infinite animation would still cost style + paint every frame.
        // showStarsSkeleton() adds one only while the drawer is open and still empty.
        var stars = doc.getElementById('stars-grid');
        var starsLoading = stars && stars.querySelector('.loading-state');
        if (starsLoading && !starsLoading.classList.contains('state-panel')) {
            stars.classList.add('sc-stars-grid');
            starsLoading.remove();
        }
        var people = doc.getElementById('people-grid');
        var peopleLoading = people && people.querySelector('.loading-state');
        if (peopleLoading && !peopleLoading.classList.contains('state-panel')) {
            people.classList.add('sc-people');
            var chips = '<span class="sr-only">Loading people…</span>';
            for (var k = 0; k < 8; k++) chips += '<span class="sc-skel-chip"></span>';
            peopleLoading.className = 'loading-state sc-skel sc-skel-people';
            peopleLoading.innerHTML = chips;
        }
        // Let the "all stars" drawer animate its real height instead of a max-height guess.
        var drawer = doc.getElementById('all-stars-inline');
        if (drawer && !drawer.querySelector(':scope > .sc-collapse-inner')) {
            var inner = el('div', 'sc-collapse-inner');
            while (drawer.firstChild) inner.appendChild(drawer.firstChild);
            drawer.appendChild(inner);
            drawer.classList.add('sc-collapse');
        }
    }

    // ---------- empty / error states ----------
    // port-logic's renderState() drops a generic panel into a grid when data is
    // missing. Inside our grids it is dressed as a terminal listing with a way out.

    var STATE_KINDS = {
        'featured-projects-grid': { path: '~/projects', tab: 'repositories', data: 'repos', noun: 'projects' },
        'surprise-cards-grid': { path: '~/stars', tab: 'stars', data: 'starred', noun: 'starred repos' },
        'stars-grid': { path: '~/stars', tab: 'stars', data: 'starred', noun: 'starred repos' },
        'people-grid': { path: '~/people', tab: 'following', data: 'following', noun: 'this list' }
    };

    // port-logic's fetchers swallow network errors and hand back [], so a failed
    // load arrives here looking like "nothing to show". If the snapshot for this
    // section never loaded, say so honestly instead.
    function loadFailed(kind) {
        try { return typeof snapshotCache !== 'undefined' && snapshotCache[kind.data] === null; }
        catch (err) { return false; }
    }

    function dressState(grid, kind) {
        var panel = grid.querySelector(':scope > .state-panel:not(.sc-state)');
        if (!panel) return;
        var user = typeof GITHUB_USERNAME !== 'undefined' ? GITHUB_USERNAME : 'h0tp-ftw';
        panel.classList.add('sc-state');
        panel.insertBefore(el('p', 'sc-empty-cmd', '$ ls ' + esc(kind.path)), panel.firstChild);
        var actions = el('div', 'sc-state-actions');
        var retry = panel.querySelector('.state-retry');
        if (!retry && loadFailed(kind)) {
            var title = panel.querySelector('.state-title');
            var detail = panel.querySelector('.state-detail');
            if (title) title.textContent = "cannot access '" + kind.path + "': no answer from GitHub";
            if (!detail) { detail = el('p', 'state-detail'); if (title) title.after(detail); else panel.appendChild(detail); }
            detail.textContent = "Couldn't load " + kind.noun + ' right now — it all lives on GitHub too.';
        }
        if (retry) { retry.classList.add('sc-btn', 'sc-btn--small'); actions.appendChild(retry); }
        var link = el('a', 'sc-btn sc-btn--small', 'Browse on GitHub' + ICON.arrow);
        link.href = 'https://github.com/' + encodeURIComponent(user) + '?tab=' + kind.tab;
        link.target = '_blank';
        link.rel = 'noopener';
        actions.appendChild(link);
        panel.appendChild(actions);
    }

    function watchStates() {
        Object.keys(STATE_KINDS).forEach(function (id) {
            var grid = doc.getElementById(id);
            if (!grid) return;
            var run = function () { try { dressState(grid, STATE_KINDS[id]); } catch (err) { /* cosmetic only */ } };
            run();
            if ('MutationObserver' in window) new MutationObserver(run).observe(grid, { childList: true });
        });
    }

    function showStarsSkeleton() {
        var stars = doc.getElementById('stars-grid');
        if (!stars || stars.children.length) return;
        stars.classList.add('sc-stars-grid');
        var html = '<span class="sr-only">Loading starred projects…</span>';
        for (var j = 0; j < 6; j++) html += skeletonTile('sc-skel-star');
        stars.appendChild(el('div', 'loading-state sc-skel sc-skel-stars', html));
    }

    // ============================================
    // MY PROJECTS — bento
    // ============================================

    var MEDIUM_TILES = 5;

    function rankProjects(repos) {
        return repos.map(function (repo, index) {
            var note = notesFor(repo.name);
            return {
                repo: repo, note: note, index: index,
                stars: Number(repo.stargazers_count) || 0,
                text: cleanText(note.tagline || repo.description),
                pushed: Date.parse(repo.pushed_at || '') || 0
            };
        }).sort(function (a, b) {
            return (b.note.featured ? 1 : 0) - (a.note.featured ? 1 : 0) ||
                b.stars - a.stars ||
                (b.text ? 1 : 0) - (a.text ? 1 : 0) ||
                b.pushed - a.pushed ||
                a.index - b.index;   // snapshot order is "recently updated first"
        });
    }

    function statHtml(item, opts) {
        var repo = item.repo, forks = Number(repo.forks_count) || 0, out = '';
        if (item.stars > 0 || (opts && opts.alwaysStars)) {
            out += '<span class="sc-stat" title="' + item.stars + ' stars">' + ICON.star + '<span>' + compact(item.stars) + '</span><span class="sr-only"> stars</span></span>';
        }
        if (forks > 0) {
            out += '<span class="sc-stat" title="' + forks + ' forks">' + ICON.fork + '<span>' + compact(forks) + '</span><span class="sr-only"> forks</span></span>';
        }
        return out;
    }

    function featureTile(item) {
        var repo = item.repo, note = item.note;
        var forks = Number(repo.forks_count) || 0;
        var topics = Array.isArray(repo.topics) ? repo.topics.slice(0, 4) : [];
        var updated = timeAgo(repo.pushed_at);
        var card = el('a', 'sc-card sc-feature');
        card.href = safeUrl(repo.html_url);
        card.target = '_blank';
        card.rel = 'noopener';
        if (note.accent && /^[a-z0-9]+$/i.test(note.accent)) card.style.setProperty('--tile-accent', 'var(--ctp-' + note.accent.toLowerCase() + ')');
        card.innerHTML =
            '<span class="sc-glow" aria-hidden="true"></span>' +
            '<span class="sc-feature-art" aria-hidden="true"></span>' +
            '<span class="sc-feature-body">' +
                '<span class="sc-kicker"><span class="sc-path">~/projects/' + esc(repo.name) + '</span><span class="sc-badge">flagship</span></span>' +
                '<h3 class="sc-feature-title">' + nameHtml(note.title || repo.name) + '</h3>' +
                (item.text ? '<p class="sc-feature-tagline">' + esc(item.text) + '</p>' : '') +
                (topics.length ? '<span class="sc-topics">' + topics.map(function (t) { return '<span class="sc-topic">' + esc(t) + '</span>'; }).join('') + '</span>' : '') +
                '<span class="sc-feature-foot">' +
                    '<span class="sc-bigstat"><b class="sc-num" data-count="' + item.stars + '">' + item.stars + '</b><span class="sc-bigstat-label">' + ICON.star + 'stars</span></span>' +
                    '<span class="sc-bigstat"><b class="sc-num" data-count="' + forks + '">' + forks + '</b><span class="sc-bigstat-label">' + ICON.fork + 'forks</span></span>' +
                    '<span class="sc-feature-meta">' + langDot(repo.language) +
                        (updated ? '<span class="sc-updated">updated ' + esc(updated) + '</span>' : '') + '</span>' +
                    '<span class="sc-open">Open on GitHub' + ICON.arrow + '</span>' +
                '</span>' +
            '</span>';
        buildSpriteField(card.querySelector('.sc-feature-art'), repo.name);
        return card;
    }

    function mediumTile(item) {
        var repo = item.repo;
        var hint = item.text ? '' : placeholderText();
        var card = el('a', 'sc-card sc-tile' + (item.text ? '' : ' sc-tile--bare'));
        card.href = safeUrl(repo.html_url);
        card.target = '_blank';
        card.rel = 'noopener';
        if (item.note.accent && /^[a-z0-9]+$/i.test(item.note.accent)) card.style.setProperty('--tile-accent', 'var(--ctp-' + item.note.accent.toLowerCase() + ')');
        card.innerHTML =
            '<span class="sc-glow" aria-hidden="true"></span>' +
            '<span class="sc-tile-head"><h3 class="sc-tile-name">' + nameHtml(item.note.title || repo.name) + '</h3>' +
                '<span class="sc-go" aria-hidden="true">' + ICON.arrow + '</span></span>' +
            (item.text ? '<p class="sc-tile-text">' + esc(item.text) + '</p>'
                : (hint ? '<p class="sc-tile-text sc-placeholder">' + esc(hint) + '</p>' : '')) +
            '<span class="sc-meta">' + langDot(repo.language) + statHtml(item) + '</span>' +
            '<span class="sr-only"> — open on GitHub</span>';
        return card;
    }

    function indexRow(item) {
        var repo = item.repo;
        var row = el('a', 'sc-card sc-row');
        row.href = safeUrl(repo.html_url);
        row.target = '_blank';
        row.rel = 'noopener';
        row.innerHTML =
            '<span class="sc-glow" aria-hidden="true"></span>' +
            '<span class="sc-row-main"><span class="sc-row-name">' + esc(item.note.title || repo.name) + '</span>' +
                (item.text ? '<span class="sc-row-text">' + esc(item.text) + '</span>' : '') + '</span>' +
            '<span class="sc-meta">' + langDot(repo.language) + statHtml(item) + '</span>' +
            '<span class="sc-go" aria-hidden="true">' + ICON.arrow + '</span>';
        return row;
    }

    function renderProjects(container, repos) {
        var section = container.parentNode;
        ['projects-more', 'projects-load-more-container'].forEach(function (id) {
            var old = doc.getElementById(id);
            if (old) old.remove();
        });
        container.innerHTML = '';
        container.classList.add('sc-bento');
        spotlight(container);

        var ranked = rankProjects(repos);
        var hasFeature = ranked.length > 0 && (ranked[0].note.featured || ranked[0].stars >= 10);
        var feature = hasFeature ? ranked[0] : null;
        var rest = hasFeature ? ranked.slice(1) : ranked;
        var medium = rest.slice(0, hasFeature ? MEDIUM_TILES : 6);
        var others = rest.slice(medium.length);
        var order = 0;

        if (feature) {
            var big = featureTile(feature);
            container.appendChild(big);
            reveal(big, order++, function () {
                big.querySelectorAll('.sc-num').forEach(countUp);
            });
        }

        // Spans on a 12-column grid: two tiles sit beside the flagship, the rest share a row.
        var beside = feature ? Math.min(2, medium.length) : 0;
        var below = medium.length - beside;
        medium.forEach(function (item, i) {
            var tile = mediumTile(item);
            var span;
            if (i < beside) { span = 5; tile.classList.add('sc-tile--side'); if (beside === 1) tile.classList.add('sc-tile--tall'); }
            else if (feature) span = below === 1 ? 12 : below === 2 ? 6 : 4;
            else span = medium.length === 1 ? 12 : medium.length === 2 || medium.length === 4 ? 6 : 4;
            tile.style.setProperty('--span', span);
            container.appendChild(tile);
            reveal(tile, order++);
        });

        realignSoon();
        if (!others.length) return;

        var more = el('div', 'sc-more');
        more.id = 'projects-more';
        more.setAttribute('aria-hidden', 'true');
        more.setAttribute('inert', '');
        var inner = el('div', 'sc-more-inner');
        var list = el('div', 'sc-index');
        spotlight(list);
        list.appendChild(el('p', 'sc-index-label', '<span>~/projects</span> — everything else, ' + others.length + ' more'));
        others.forEach(function (item, i) {
            var row = indexRow(item);
            row.style.setProperty('--i', i);
            list.appendChild(row);
        });
        inner.appendChild(list);
        more.appendChild(inner);

        var actions = el('div', 'sc-actions');
        actions.id = 'projects-load-more-container';
        var btn = el('button', 'sc-btn');
        btn.type = 'button';
        btn.id = 'projects-load-more-btn';
        btn.setAttribute('aria-expanded', 'false');
        btn.setAttribute('aria-controls', 'projects-more');
        btn.innerHTML = '<span class="sc-btn-label">Show all projects</span><span class="sc-btn-count">' + ranked.length + '</span>' + ICON.chevron;
        actions.appendChild(btn);

        section.insertBefore(more, container.nextSibling);
        section.insertBefore(actions, more.nextSibling);

        var open = false;
        btn.addEventListener('click', function () {
            open = !open;
            btn.setAttribute('aria-expanded', String(open));
            btn.querySelector('.sc-btn-label').textContent = open ? 'Show fewer' : 'Show all projects';
            more.setAttribute('aria-hidden', String(!open));
            if (open) more.removeAttribute('inert'); else more.setAttribute('inert', '');
            // Keep the button under the reader's eye while the drawer closes above it.
            var anchorTop = btn.getBoundingClientRect().top;
            more.classList.toggle('is-open', open);
            if (!open) {
                var holding = true;
                var settle = function () {
                    var drift = btn.getBoundingClientRect().top - anchorTop;
                    if (Math.abs(drift) > 0.5) window.scrollBy({ top: drift, behavior: 'instant' });
                };
                var release = function (e) {
                    if (e && (e.target !== more || e.propertyName !== 'grid-template-rows')) return;
                    if (!holding) return;
                    holding = false;
                    more.removeEventListener('transitionend', release);
                    if (!open) settle();
                };
                more.addEventListener('transitionend', release);
                setTimeout(release, 2000);
                (function hold() {
                    if (!holding || open) return;
                    settle();
                    requestAnimationFrame(hold);
                })();
            }
        });
    }

    // ============================================
    // STARRED — cards, the "Surprise me" deal, and the explorer
    // ============================================

    function avatarHtml(login, size) {
        var initial = esc(String(login || '?').charAt(0).toUpperCase());
        return '<span class="sc-avatar" data-initial="' + initial + '">' +
            '<img src="https://github.com/' + encodeURIComponent(login || '') + '.png?size=' + (size || 64) + '" alt="" width="32" height="32" loading="lazy" decoding="async" />' +
            '</span>';
    }

    // Broken / blocked avatars fall back to the owner's initial (CSS draws it).
    doc.addEventListener('error', function (e) {
        var img = e.target;
        if (img && img.tagName === 'IMG' && img.parentNode && img.parentNode.classList && img.parentNode.classList.contains('sc-avatar')) {
            img.parentNode.classList.add('is-broken');
            img.remove();
        }
    }, true);

    function starCard(repo) {
        var full = repo.full_name || repo.name || '';
        var owner = (repo.owner && repo.owner.login) || full.split('/')[0] || '';
        var name = repo.name || full.split('/')[1] || full;
        var text = cleanText(repo.description);
        var card = el('a', 'sc-card sc-star' + (text ? '' : ' sc-star--bare'));
        card.href = safeUrl(repo.html_url);
        card.target = '_blank';
        card.rel = 'noopener';
        card.innerHTML =
            '<span class="sc-glow" aria-hidden="true"></span>' +
            '<span class="sc-star-head">' + avatarHtml(owner) +
                '<span class="sc-star-id"><span class="sc-star-owner">' + esc(owner) + '/</span>' +
                '<h3 class="sc-star-name">' + nameHtml(name) + '</h3></span>' +
                '<span class="sc-go" aria-hidden="true">' + ICON.arrow + '</span></span>' +
            (text ? '<p class="sc-star-text">' + esc(text) + '</p>'
                : (placeholderText(true) ? '<p class="sc-star-text sc-placeholder">' + esc(placeholderText(true)) + '</p>' : '')) +
            '<span class="sc-meta">' + langDot(repo.language) +
                '<span class="sc-stat" title="' + (Number(repo.stargazers_count) || 0).toLocaleString('en-US') + ' stars">' + ICON.star + '<span>' + compact(repo.stargazers_count) + '</span><span class="sr-only"> stars</span></span></span>' +
            '<span class="sr-only"> — open on GitHub</span>';
        return card;
    }

    var dealRun = 0;

    // Deal a fresh hand into the grid: the old hand is swept away, the new cards
    // fly out from the button (the "deck") and settle with a stagger.
    function deal(grid, repos, opts) {
        opts = opts || {};
        var run = ++dealRun;
        var first = !grid.__scDealt;
        grid.__scDealt = true;
        grid.classList.add('sc-stars-grid');
        spotlight(grid);

        var oldCards = Array.prototype.slice.call(grid.querySelectorAll('.sc-star'));
        var animated = canAnimate && !mqReduce.matches;

        function place() {
            if (run !== dealRun) return;
            grid.style.minHeight = grid.offsetHeight ? grid.offsetHeight + 'px' : '';
            grid.innerHTML = '';
            var cards = repos.map(function (repo) {
                var card = starCard(repo);
                grid.appendChild(card);
                return card;
            });
            grid.style.minHeight = '';

            if (first) {                       // first paint: a calm staggered rise when scrolled to
                cards.forEach(function (card, i) { reveal(card, i); });
                realignSoon();
                return;
            }
            if (!animated) {
                if (canAnimate) cards.forEach(function (card) { card.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200 }); });
                return;
            }
            var deck = opts.origin ? opts.origin.getBoundingClientRect() : grid.getBoundingClientRect();
            var deckX = deck.left + deck.width / 2, deckY = deck.top + deck.height / 2;
            cards.forEach(function (card, i) {
                var r = card.getBoundingClientRect();
                var dx = deckX - (r.left + r.width / 2), dy = deckY - (r.top + r.height / 2);
                var spin = (i % 2 ? 1 : -1) * (5 + (i * 3) % 7);
                card.style.zIndex = String(20 - i);
                var anim = card.animate([
                    { transform: 'translate(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px) rotate(' + spin + 'deg) scale(0.32)', opacity: 0 },
                    { opacity: 1, offset: 0.3 },
                    { transform: 'translate(0,0) rotate(0deg) scale(1)', opacity: 1 }
                ], { duration: 560, delay: i * 55, easing: EASE, fill: 'backwards' });
                anim.onfinish = anim.oncancel = function () { card.style.zIndex = ''; };
            });
        }

        if (!first && animated && oldCards.length) {
            oldCards.forEach(function (card, i) {
                card.animate([
                    { transform: 'translateY(0) scale(1)', opacity: 1 },
                    { transform: 'translateY(10px) scale(0.97)', opacity: 0 }
                ], { duration: 170, delay: i * 18, easing: 'ease-in', fill: 'forwards' });
            });
            setTimeout(place, 170 + oldCards.length * 18);
        } else {
            place();
        }
    }

    function mountStars(cfg) {
        var repos = cfg.repos || [];
        var grid = cfg.grid, search = cfg.search, select = cfg.select, moreBtn = cfg.moreBtn;
        var PAGE = 12;
        var state = { lang: '', sort: 'recent', shown: PAGE };
        var filters = search && search.parentNode;

        grid.classList.add('sc-stars-grid');
        spotlight(grid);

        // --- toolbar: search + sort, language chips, live result count
        if (select) { select.hidden = true; select.setAttribute('aria-hidden', 'true'); select.tabIndex = -1; }
        var old = filters && filters.parentNode.querySelectorAll('.sc-chips, .sc-result, .sc-sort');
        if (old) old.forEach(function (n) { n.remove(); });

        if (search) {
            search.classList.add('sc-search');
            search.placeholder = 'search ' + repos.length + ' starred repos…';
            search.setAttribute('spellcheck', 'false');
        }
        if (filters) filters.classList.add('sc-filters');

        var sort = el('div', 'sc-sort');
        sort.setAttribute('role', 'group');
        sort.setAttribute('aria-label', 'Sort starred projects');
        sort.innerHTML = '<button type="button" class="sc-seg" data-sort="recent" aria-pressed="true">recent</button>' +
            '<button type="button" class="sc-seg" data-sort="stars" aria-pressed="false">most stars</button>';
        if (filters) filters.appendChild(sort);

        var chips = el('div', 'sc-chips');
        chips.setAttribute('role', 'group');
        chips.setAttribute('aria-label', 'Filter starred projects by language');
        var result = el('p', 'sc-result');
        result.setAttribute('role', 'status');
        result.setAttribute('aria-live', 'polite');
        if (filters) { filters.after(chips); chips.after(result); }

        // Languages with 2+ repos get their own chip (max 8); the long tail shares "other".
        var counts = {};
        repos.forEach(function (r) { if (r.language) counts[r.language] = (counts[r.language] || 0) + 1; });
        var named = Object.keys(counts).filter(function (l) { return counts[l] >= 2; })
            .sort(function (a, b) { return counts[b] - counts[a] || a.localeCompare(b); }).slice(0, 8);
        var hasOther = repos.some(function (r) { return named.indexOf(r.language) < 0; });
        var chipDefs = [{ key: '', label: 'all' }].concat(named.map(function (l) { return { key: l, label: l }; }));
        if (hasOther && named.length) chipDefs.push({ key: '__other', label: 'other' });

        chipDefs.forEach(function (def) {
            var color = LANG_COLORS[def.key];
            var chip = el('button', 'sc-chip');
            chip.type = 'button';
            chip.dataset.lang = def.key;
            chip.setAttribute('aria-pressed', String(def.key === ''));
            chip.innerHTML = (def.key && def.key !== '__other' ? '<i class="sc-lang-dot"' + (color ? ' style="--lang:' + color + '"' : '') + ' aria-hidden="true"></i>' : '') +
                '<span>' + esc(def.label) + '</span><span class="sc-chip-count"></span>';
            chips.appendChild(chip);
        });

        if (chipDefs.length < 2) chips.hidden = true;

        function matchesLang(repo, lang) {
            if (!lang) return true;
            if (lang === '__other') return named.indexOf(repo.language) < 0;
            return repo.language === lang;
        }

        function matchesTerm(repo, term) {
            if (!term) return true;
            var hay = ((repo.full_name || repo.name || '') + ' ' + (repo.description || '') + ' ' + (repo.language || '') + ' ' +
                (Array.isArray(repo.topics) ? repo.topics.join(' ') : '')).toLowerCase();
            return term.split(/\s+/).every(function (word) { return hay.indexOf(word) >= 0; });
        }

        function currentTerm() { return search ? search.value.trim().toLowerCase() : ''; }

        function render(opts) {
            var term = currentTerm();
            var byTerm = repos.filter(function (r) { return matchesTerm(r, term); });
            var list = byTerm.filter(function (r) { return matchesLang(r, state.lang); });
            if (state.sort === 'stars') {
                list = list.slice().sort(function (a, b) { return (b.stargazers_count || 0) - (a.stargazers_count || 0); });
            }

            // facet counts follow the search box
            chips.querySelectorAll('.sc-chip').forEach(function (chip) {
                var n = byTerm.filter(function (r) { return matchesLang(r, chip.dataset.lang); }).length;
                chip.querySelector('.sc-chip-count').textContent = n;
                var empty = n === 0 && chip.dataset.lang !== state.lang;
                chip.classList.toggle('is-empty', empty);
                chip.disabled = empty;   // nothing behind it for this search
                chip.setAttribute('aria-pressed', String(chip.dataset.lang === state.lang));
            });
            sort.querySelectorAll('.sc-seg').forEach(function (seg) {
                seg.setAttribute('aria-pressed', String(seg.dataset.sort === state.sort));
            });

            var append = opts && opts.append;
            var from = append ? grid.querySelectorAll('.sc-star').length : 0;
            if (!append) grid.innerHTML = '';

            if (!list.length) {
                var label = state.lang === '__other' ? 'other' : state.lang;
                var cmd = '$ grep -i ' + (term ? '"' + esc(term) + '"' : '""') + ' ~/stars' + (label ? ' --lang ' + esc(label.toLowerCase()) : '');
                var empty = el('div', 'sc-empty',
                    '<p class="sc-empty-cmd">' + cmd + '</p>' +
                    '<p class="sc-empty-out">0 matches. Nothing starred fits that — yet.</p>' +
                    '<button type="button" class="sc-btn sc-btn--small">Clear filters</button>');
                empty.querySelector('button').addEventListener('click', function () {
                    if (search) search.value = '';
                    state.lang = '';
                    state.shown = PAGE;
                    render();
                    if (search) search.focus();
                });
                grid.appendChild(empty);
                result.textContent = 'no matches';
                if (moreBtn) moreBtn.style.display = 'none';
                return;
            }

            var visible = list.slice(from, state.shown);
            var frag = doc.createDocumentFragment();
            var fresh = visible.map(function (repo) { var c = starCard(repo); frag.appendChild(c); return c; });
            grid.appendChild(frag);
            if (canAnimate && !mqReduce.matches) {
                fresh.forEach(function (card, i) {
                    card.animate([
                        { opacity: 0, transform: 'translateY(10px)' },
                        { opacity: 1, transform: 'translateY(0)' }
                    ], { duration: 300, delay: Math.min(i, 11) * 18, easing: EASE, fill: 'backwards' });
                });
            }

            var shown = Math.min(state.shown, list.length);
            var filtered = term || state.lang;
            result.innerHTML = filtered
                ? '<b>' + list.length + '</b> of ' + repos.length + ' match' + (shown < list.length ? ' · showing ' + shown : '')
                : '<b>' + repos.length + '</b> starred repos' + (shown < list.length ? ' · showing ' + shown : '');
            if (moreBtn) {
                var left = list.length - shown;
                moreBtn.style.display = left > 0 ? '' : 'none';
                moreBtn.innerHTML = 'Show ' + Math.min(PAGE, left) + ' more <span class="sc-btn-count">' + left + ' left</span>';
            }
        }

        var inputTimer = 0;
        if (search) search.addEventListener('input', function () {
            clearTimeout(inputTimer);
            inputTimer = setTimeout(function () { state.shown = PAGE; render(); }, 90);
        });
        if (search) search.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && search.value) { search.value = ''; state.shown = PAGE; render(); e.stopPropagation(); }
        });
        chips.addEventListener('click', function (e) {
            var chip = e.target.closest('.sc-chip');
            if (!chip) return;
            state.lang = chip.dataset.lang === state.lang ? '' : chip.dataset.lang;
            state.shown = PAGE;
            render();
        });
        sort.addEventListener('click', function (e) {
            var seg = e.target.closest('.sc-seg');
            if (!seg || seg.dataset.sort === state.sort) return;
            state.sort = seg.dataset.sort;
            state.shown = PAGE;
            render();
        });
        if (moreBtn) {
            moreBtn.classList.add('sc-btn');
            moreBtn.type = 'button';
            moreBtn.addEventListener('click', function () {
                state.shown += PAGE;
                render({ append: true });
            });
        }

        render();
        return { refresh: render };
    }

    // ============================================
    // COOL PEOPLE — a drifting roster with a bio card on hover / focus
    // ============================================

    var peopleState = null;

    function personChip(user, duplicate) {
        var name = cleanText(user.name) || user.login;
        var bio = cleanText(user.bio);
        var chip = el('a', 'sc-person' + (bio ? '' : ' sc-person--nobio'));
        chip.href = safeUrl(user.html_url);
        chip.target = '_blank';
        chip.rel = 'noopener';
        chip.dataset.login = String(user.login || '');
        chip.innerHTML =
            '<span class="sc-person-avatar" data-initial="' + esc(String(user.login || '?').charAt(0).toUpperCase()) + '">' +
                '<img src="' + esc(safeUrl(user.avatar_url)) + '" alt="" width="64" height="64" loading="lazy" decoding="async" /></span>' +
            '<span class="sc-person-id"><span class="sc-person-name">' + nameHtml(name) + '</span> ' +
                '<span class="sc-person-login">@' + esc(user.login) + '</span></span> ' +
            '<span class="sc-person-go" aria-hidden="true">' + ICON.arrow + '</span>' +
            '<span class="sc-person-bio"></span>';
        chip.querySelector('.sc-person-bio').textContent = bio;
        chip.__user = { login: String(user.login || ''), name: name, bio: bio, avatar: safeUrl(user.avatar_url) };
        if (duplicate) { chip.setAttribute('aria-hidden', 'true'); chip.tabIndex = -1; chip.classList.add('is-clone'); }
        else chip.appendChild(el('span', 'sr-only', ' — GitHub profile'));
        return chip;
    }

    doc.addEventListener('error', function (e) {
        var img = e.target;
        if (img && img.tagName === 'IMG' && img.parentNode && img.parentNode.classList &&
            (img.parentNode.classList.contains('sc-person-avatar') || img.parentNode.classList.contains('sc-pop-avatar'))) {
            img.parentNode.classList.add('is-broken');
            img.remove();
        }
    }, true);

    function renderPeople(container, users) {
        container.innerHTML = '';
        container.classList.add('sc-people');
        // A small roster gets fuller cards (bio on the card) in two offset rows;
        // a big one gets compact chips with the bio in a popover.
        var rich = users.length <= 16;
        var rowsWanted = rich ? (users.length > 6 ? 2 : 1) : (users.length <= 36 ? 2 : 3);
        container.classList.toggle('sc-people--rich', rich);
        var rows = [];
        for (var r = 0; r < rowsWanted; r++) {
            var row = el('div', 'sc-marquee');
            var track = el('div', 'sc-marquee-track');
            var set = el('div', 'sc-marquee-set');
            track.appendChild(set);
            row.appendChild(track);
            container.appendChild(row);
            rows.push({ row: row, track: track, set: set, clone: null, users: [] });
        }
        users.forEach(function (user, i) {
            var target = rows[i % rowsWanted];
            target.users.push(user);
            target.set.appendChild(personChip(user, false));
        });

        var pop = el('div', 'sc-pop');
        pop.setAttribute('aria-hidden', 'true');
        container.appendChild(pop);

        peopleState = { container: container, rows: rows, pop: pop, active: null, rich: rich };
        layoutPeople();
        reveal(container, 0);
        realignSoon();

        if ('ResizeObserver' in window) {
            var last = container.clientWidth;
            new ResizeObserver(function () {
                if (container.clientWidth !== last) { last = container.clientWidth; layoutPeople(); }
            }).observe(container);
        }
        if ('IntersectionObserver' in window) {
            new IntersectionObserver(function (entries) {
                container.classList.toggle('is-offscreen', !entries[0].isIntersecting);
            }).observe(container);
        }
        var relayout = function () { layoutPeople(); };
        if (mqReduce.addEventListener) mqReduce.addEventListener('change', relayout);
        if (mqHover.addEventListener) mqHover.addEventListener('change', relayout);

        // bio card
        container.addEventListener('pointerover', function (e) {
            if (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
            var chip = e.target.closest && e.target.closest('.sc-person');
            if (chip) showPop(chip);
        });
        container.addEventListener('pointerleave', hidePop);
        container.addEventListener('focusin', function (e) {
            var chip = e.target.closest && e.target.closest('.sc-person');
            if (!chip) return;
            bringIntoView(chip);
            showPop(chip);
        });
        container.addEventListener('focusout', function (e) {
            if (!container.contains(e.relatedTarget)) {
                hidePop();
                peopleState.rows.forEach(function (rw) { rw.track.style.removeProperty('--shift'); });
            }
        });
    }

    // Marquee only when the roster is wider than its window and motion is welcome;
    // otherwise a centred, wrapping cluster (or a swipeable row on touch screens).
    function layoutPeople() {
        var s = peopleState;
        if (!s) return;
        var motionOk = !mqReduce.matches && mqHover.matches;
        s.rows.forEach(function (rw, i) {
            rw.track.style.removeProperty('--shift');
            var overflow = rw.set.scrollWidth > rw.row.clientWidth + 40;
            var run = motionOk && overflow;
            rw.row.classList.toggle('is-running', run);
            rw.row.classList.toggle('is-static', !run);
            rw.row.classList.toggle('is-reverse', i % 2 === 1);
            if (run && !rw.clone) {
                rw.clone = el('div', 'sc-marquee-set');
                rw.clone.setAttribute('aria-hidden', 'true');
                rw.users.forEach(function (user) { rw.clone.appendChild(personChip(user, true)); });
                rw.track.appendChild(rw.clone);
            }
            if (run) {
                var distance = rw.set.getBoundingClientRect().width;
                rw.track.style.setProperty('--distance', distance.toFixed(1) + 'px');
                rw.track.style.setProperty('--duration', (distance / (s.rich ? 24 : 34)).toFixed(1) + 's');   // px per second
            }
        });
    }

    // A focused chip may have drifted out of the window: nudge the (paused) row so it is visible.
    function bringIntoView(chip) {
        var row = chip.closest('.sc-marquee');
        if (!row) return;
        if (!row.classList.contains('is-running')) {
            // static swipe strip (touch screens): scroll the row so the card is fully visible
            if (row.scrollWidth > row.clientWidth + 4 && typeof chip.scrollIntoView === 'function') {
                try { chip.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: mqReduce.matches ? 'auto' : 'smooth' }); }
                catch (err) { chip.scrollIntoView(false); }
            }
            return;
        }
        var track = row.querySelector('.sc-marquee-track');
        // Work in un-nudged coordinates: the track may still be easing back from the
        // previous card's nudge, so subtract whatever translate it has right now.
        var tx = 0;
        try { tx = new DOMMatrixReadOnly(getComputedStyle(track).transform).m41 || 0; } catch (err) { tx = 0; }
        var c = chip.getBoundingClientRect(), w = row.getBoundingClientRect();
        var left = c.left - tx, right = c.right - tx;
        var pad = Math.min(48, Math.max(0, (w.width - c.width) / 2)), shift = 0;
        if (left < w.left + pad) shift = w.left + pad - left;
        else if (right > w.right - pad) shift = w.right - pad - right;
        if (shift) track.style.setProperty('--shift', shift.toFixed(1) + 'px');
        else track.style.removeProperty('--shift');
    }

    function showPop(chip) {
        var s = peopleState;
        if (!s || !mqHover.matches && doc.activeElement !== chip) return;
        var u = chip.__user;
        if (!u) return;
        if (s.rich) {   // the card already shows the bio — only pop when it had to be cut short
            var shown = chip.querySelector('.sc-person-bio');
            if (!shown || shown.scrollHeight <= shown.clientHeight + 1) { hidePop(); return; }
        }
        s.active = chip;
        s.pop.innerHTML =
            '<span class="sc-pop-avatar" data-initial="' + esc(u.login.charAt(0).toUpperCase()) + '"><img src="' + esc(u.avatar) + '" alt="" width="48" height="48" /></span>' +
            '<span class="sc-pop-id"><span class="sc-pop-name">' + nameHtml(u.name) + '</span><span class="sc-pop-login">@' + esc(u.login) + '</span></span>' +
            (u.bio ? '<p class="sc-pop-bio"></p>' : '') +
            '<span class="sc-pop-go">view profile' + ICON.arrow + '</span>';
        if (u.bio) s.pop.querySelector('.sc-pop-bio').textContent = u.bio;
        requestAnimationFrame(function () {
            if (s.active !== chip) return;
            var host = s.container.getBoundingClientRect(), c = chip.getBoundingClientRect();
            var width = s.pop.offsetWidth, height = s.pop.offsetHeight;
            var left = c.left + c.width / 2 - host.left - width / 2;
            left = Math.max(8, Math.min(left, host.width - width - 8));
            // Below the chip by default (clear of the section heading); above when the viewport runs out.
            var below = c.bottom + height + 24 <= window.innerHeight || c.top - height - 24 < 0;
            s.pop.style.left = left.toFixed(1) + 'px';
            s.pop.style.top = (below ? c.bottom - host.top + 12 : c.top - host.top - height - 12).toFixed(1) + 'px';
            s.pop.style.setProperty('--arrow-x', Math.max(22, Math.min(width - 22, c.left + c.width / 2 - host.left - left)).toFixed(1) + 'px');
            s.pop.classList.toggle('is-below', below);
            s.pop.classList.add('is-open');
        });
    }

    function hidePop() {
        var s = peopleState;
        if (!s) return;
        s.active = null;
        s.pop.classList.remove('is-open');
    }

    // Live-API fallback fills bios in after the fact.
    function setPersonBio(login, name, bio) {
        var s = peopleState;
        if (!s) return;
        s.container.querySelectorAll('.sc-person').forEach(function (chip) {
            if (chip.dataset.login !== login || !chip.__user) return;
            if (name) { chip.__user.name = name; chip.querySelector('.sc-person-name').textContent = name; }
            if (bio) {
                chip.__user.bio = cleanText(bio);
                chip.querySelector('.sc-person-bio').textContent = chip.__user.bio;
                chip.classList.toggle('sc-person--nobio', !chip.__user.bio);
            }
        });
    }

    // ---------- deep links (/#surprise-section, /#cool-people) ----------
    // The browser jumps to the hash before the lists above it have their data, so the
    // target ends up pushed down the screen. Re-align to it once our grids have
    // rendered, and a couple more times while fonts/images settle — only within the
    // first seconds of the visit and only while the visitor hasn't scrolled themselves.
    var hashMoved = false;
    var hashDeadline = performance.now() + 2600;
    ['wheel', 'touchstart', 'keydown', 'mousedown'].forEach(function (type) {
        window.addEventListener(type, function () { hashMoved = true; }, { passive: true, capture: true, once: true });
    });
    window.addEventListener('hashchange', function () { hashMoved = true; });

    function realignToHash() {
        if (hashMoved || performance.now() > hashDeadline) return;
        var id = (window.location.hash || '').slice(1);
        if (!id) return;
        var target = null;
        try { target = doc.getElementById(decodeURIComponent(id)); } catch (err) { target = null; }
        if (!target) return;
        var margin = (parseFloat(getComputedStyle(target).scrollMarginTop) || 0) +
            (parseFloat(getComputedStyle(doc.documentElement).scrollPaddingTop) || 0);
        if (Math.abs(target.getBoundingClientRect().top - margin) < 3) return;
        try { target.scrollIntoView({ block: 'start', behavior: 'instant' }); }
        catch (err) { target.scrollIntoView(true); }
    }

    function realignSoon() {
        if (hashMoved || !window.location.hash) return;
        requestAnimationFrame(realignToHash);
    }

    if (window.location.hash) {
        var settleRealign = function () { [150, 600, 1200, 2000].forEach(function (ms) { setTimeout(realignToHash, ms); }); };
        if (doc.readyState === 'complete') settleRealign();
        else window.addEventListener('load', function () { hashDeadline = performance.now() + 2600; settleRealign(); });
    }

    window.Showcase = {
        renderProjects: renderProjects,
        deal: deal,
        mountStars: mountStars,
        renderPeople: renderPeople,
        setPersonBio: setPersonBio,
        LANG_COLORS: LANG_COLORS
    };

    try { installSkeletons(); } catch (err) { console.warn('[showcase] skeletons skipped:', err); }
    try { watchStates(); } catch (err) { console.warn('[showcase] state panels left as-is:', err); }

    // "show all stars": the drawer opens below the dealt hand, often off-screen —
    // bring its search box up under the top chrome, and hand keyboard users the field.
    (function () {
        var toggle = doc.getElementById('show-all-stars-btn');
        var drawer = doc.getElementById('all-stars-inline');
        if (!toggle || !drawer) return;
        var label = toggle.querySelector('span:not(.btn-count)');
        var relabel = function () {
            if (label) label.textContent = toggle.getAttribute('aria-expanded') === 'true' ? 'Hide all stars' : 'Show all stars';
        };
        relabel();
        toggle.addEventListener('click', function (e) {
            var byKeyboard = e.detail === 0;
            relabel();
            setTimeout(function () {
                if (toggle.getAttribute('aria-expanded') !== 'true') return;
                showStarsSkeleton();   // only if the list is still on its way
                var top = drawer.getBoundingClientRect().top;
                var vh = window.innerHeight || doc.documentElement.clientHeight;
                if (top < 0 || top > vh * 0.4) {
                    if (!mqReduce.matches && window.h0tpMotion && typeof window.h0tpMotion.scrollTo === 'function') {
                        window.h0tpMotion.scrollTo(drawer);
                    } else {
                        drawer.scrollIntoView({ behavior: mqReduce.matches ? 'auto' : 'smooth', block: 'start' });
                    }
                }
                var field = doc.getElementById('search-stars');
                if (byKeyboard && field) { try { field.focus({ preventScroll: true }); } catch (err) { field.focus(); } }
            }, 30);
        });
    })();
})();
