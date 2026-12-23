// ============================================
// GUESTBOOK — notes from visitors (section "05 / ~/guestbook").
//
// Reads assets/data/guestbook.json (written by .github/scripts/snapshot.py from the
// issues the owner approved) through port-logic's loadSnapshot(); the page never calls
// GitHub for this. Signing is just a link to the repository's issue form.
//
// Other people's text: everything is put on the page with textContent, never as HTML.
//
// Classic script, no dependencies. Remove this file's <script> and the #guestbook
// section from index.html to turn the feature off; the terminal command and the
// palette entries hide themselves when window.Guestbook is missing.
// ============================================
(function () {
    'use strict';

    const section = document.getElementById('guestbook');
    const list = document.getElementById('guestbook-list');
    const signLink = document.getElementById('guestbook-sign');
    if (!section || !list || !signLink) return;

    const countEl = document.getElementById('guestbook-count');
    const emptyEl = document.getElementById('guestbook-empty');
    const moreBtn = document.getElementById('guestbook-more');

    const FIRST = 5;            // notes shown at first
    const STEP = 10;            // ...and per "Show more"
    const MAX_NOTES = 50;       // the data job keeps this many; never draw more
    const MAX_CHARS = 280;      // the data job cuts there too; this is the safety net
    const FALLBACK_AVATAR = 'assets/avatar-fallback.svg';

    // The one place the "sign" address lives: the link in index.html (it also works without JS).
    const signUrl = signLink.href;

    // ---- reading the data defensively ------------------------------------
    const isLogin = (v) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9-]{0,38}(\[bot\])?$/.test(v);
    const githubUrl = (v) => (typeof v === 'string' && /^https:\/\/github\.com\/[^\s]*$/.test(v) ? v : '');
    // Avatars come from GitHub's two avatar addresses and nowhere else: a data file that was
    // tampered with must not be able to make visitors' browsers call some other host.
    const imageUrl = (v) => (typeof v === 'string' &&
        /^https:\/\/(avatars\.githubusercontent\.com\/[^\s]*|github\.com\/[A-Za-z0-9-]+(\[bot\])?\.png)$/.test(v) ? v : '');
    // Direction overrides / isolates, zero-width and control characters. The data job removes
    // them already; the page does not rely on that. (U+200D stays: it joins emoji.)
    const INVISIBLE = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b\u200c\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb]/g;

    function clamp(text) {
        text = String(text).replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();
        const chars = Array.from(text);
        if (chars.length <= MAX_CHARS) return text;
        let cut = chars.slice(0, MAX_CHARS - 1).join('');
        const space = cut.lastIndexOf(' ');
        if (space > cut.length - 60 && chars[MAX_CHARS - 1] !== ' ') cut = cut.slice(0, space);
        return cut.replace(/[\s.,;:!?\u200d-]+$/, '') + '…';
    }

    function normalise(raw, trusted) {
        if (!Array.isArray(raw)) return [];
        const out = [];
        raw.forEach((e) => {
            if (!e || typeof e !== 'object' || typeof e.text !== 'string') return;
            const text = clamp(e.text);
            if (!text) return;
            const login = isLogin(e.login) ? e.login : 'ghost';
            out.push({
                number: Number.isSafeInteger(e.number) && e.number > 0 ? e.number : null,
                login,
                avatar: trusted ? e.avatar_url : imageUrl(e.avatar_url),      // trusted = the built-in demo notes
                url: githubUrl(e.html_url),
                profile: githubUrl(e.profile_url),
                date: typeof e.date === 'string' && !Number.isNaN(Date.parse(e.date)) ? e.date : null,
                text
            });
        });
        return out.slice(0, MAX_NOTES);
    }

    // "3 days ago". Coarse on purpose: nobody needs the minute a note was written.
    function ago(iso, now) {
        const then = Date.parse(iso);
        if (Number.isNaN(then)) return '';
        const days = Math.floor(((now || Date.now()) - then) / 86400000);
        const n = (count, unit) => count + ' ' + unit + (count === 1 ? '' : 's') + ' ago';
        if (days < 0) return 'just now';
        if (days < 1) return 'today';
        if (days < 2) return 'yesterday';
        if (days < 14) return n(days, 'day');
        if (days < 60) return n(Math.floor(days / 7), 'week');
        if (days < 365) return n(Math.min(11, Math.max(2, Math.round(days / 30.44))), 'month');
        return n(Math.floor(days / 365), 'year');
    }

    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    function fullDate(iso) {
        const d = new Date(iso);
        return Number.isNaN(d.getTime()) ? '' : d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear();
    }

    // ---- preview data: ?guestbook=demo ------------------------------------
    // Made-up notes so a filled guestbook can be looked at before anyone has signed.
    // Nothing here is read from or written to the data files; the names are invented
    // and deliberately link nowhere.
    function demoEntries() {
        const hues = ['#a6d189', '#8caaee', '#f4b8e4', '#ef9f76', '#81c8be', '#ca9ee6', '#e5c890', '#babbf1'];
        const face = (login, i) => 'data:image/svg+xml,' + encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" fill="' + hues[i % hues.length] + '"/>' +
            '<text x="40" y="53" font-family="monospace" font-size="36" font-weight="700" text-anchor="middle" fill="#303446">' + login[0].toUpperCase() + '</text></svg>');
        const day = 86400000;
        return [
            ['pixel-otter', 0.2, 'Came for the Anki add-on, stayed to play snake in the terminal. 10/10, would procrastinate again.'],
            ['byte-heron', 1.1, 'Lovely site! 🎉 The cat stole my cursor and I am not even mad 🐈'],
            ['sudo-sandwich', 3, 'sudo make me a guestbook entry'],
            ['null-pointer-nina', 5, 'Okay, long one. I found this page at 2am while looking for a way to make my flashcards less boring, typed "help" into the terminal as a joke, and forty minutes later I had read every fortune, switched the theme four times, lost at snake twice and somehow starred three repositories I will absolutely never get around to trying out properly, so thanks for that I guess'],
            ['tab-hoarder', 15, 'Switched to Latte just to feel something. Switched back.'],
            ['segfault-sam', 23, 'first'],
            ['a-very-long-login-that-never-ends-0123', 40, 'Checking that long names and Supercalifragilisticexpialidocious_unbroken_identifiers_without_any_spaces_at_all_0123456789 wrap instead of breaking the page.'],
            ['lint-roller', 75, 'Your todo.md says “touch grass”. Same, friend. Same.']
        ].map(([login, daysAgo, text], i) => ({
            number: 40 - i * 3, login, avatar_url: face(login, i), html_url: '', profile_url: '',
            date: new Date(Date.now() - daysAgo * day).toISOString(), text
        }));
    }

    let demo = false;
    try { demo = new URLSearchParams(window.location.search).get('guestbook') === 'demo'; } catch (_) { demo = false; }

    // ---- drawing ------------------------------------------------------------
    const el = (tag, cls, text) => {
        const node = document.createElement(tag);
        if (cls) node.className = cls;
        if (text != null) node.textContent = text;
        return node;
    };

    function noteItem(e) {
        const li = el('li', 'gb-note');

        const img = el('img', 'gb-avatar');
        img.alt = '';
        img.width = 40;
        img.height = 40;
        img.loading = 'lazy';
        img.decoding = 'async';
        img.addEventListener('error', () => { if (!img.dataset.fallback) { img.dataset.fallback = '1'; img.src = FALLBACK_AVATAR; } });
        let src = e.avatar || FALLBACK_AVATAR;
        if (/^https:\/\/avatars\.githubusercontent\.com\//.test(src)) src += (src.indexOf('?') < 0 ? '?' : '&') + 's=80';
        img.src = src;
        li.appendChild(img);

        const body = el('div', 'gb-body');
        const meta = el('p', 'gb-meta');
        let who;
        if (e.profile) {
            who = el('a', 'gb-login', '@' + e.login);
            who.href = e.profile;
            who.target = '_blank';
            who.rel = 'noopener';
        } else {
            who = el('span', 'gb-login', '@' + e.login);
        }
        meta.appendChild(who);
        if (e.date) {
            const time = el('time', 'gb-time', ago(e.date));
            time.dateTime = e.date;
            time.title = fullDate(e.date);
            meta.appendChild(time);
        }
        if (e.number != null) {
            let ref;
            if (e.url) {
                ref = el('a', 'gb-ref');
                ref.href = e.url;
                ref.target = '_blank';
                ref.rel = 'noopener';
            } else {
                ref = el('span', 'gb-ref');
            }
            ref.appendChild(el('span', 'sr-only', 'note '));
            ref.appendChild(document.createTextNode('#' + e.number));
            meta.appendChild(ref);
        }
        body.appendChild(meta);
        body.appendChild(el('p', 'gb-text', e.text));
        li.appendChild(body);
        return li;
    }

    let entries = [];
    let shown = 0;

    function reveal(upTo, moveFocus) {
        const items = list.children;
        const from = shown;
        shown = Math.min(entries.length, upTo);
        for (let i = from; i < shown; i++) {
            items[i].hidden = false;
            if (moveFocus) items[i].classList.add('gb-note--new');
        }
        const left = entries.length - shown;
        if (moreBtn) {
            moreBtn.hidden = left <= 0;
            const badge = moreBtn.querySelector('.gb-btn-count');      // read out as "Show more notes, 3 left"
            if (badge) badge.textContent = String(left);
        }
        if (moveFocus && items[from]) {
            // keep keyboard and screen-reader users at the first newly shown note
            const target = items[from].querySelector('a') || items[from];
            if (target === items[from]) target.tabIndex = -1;
            target.focus({ preventScroll: true });
        }
    }

    function draw() {
        list.textContent = '';
        shown = 0;
        entries.forEach((e) => {
            const li = noteItem(e);
            li.hidden = true;
            list.appendChild(li);
        });
        const has = entries.length > 0;
        list.hidden = !has;
        if (emptyEl) emptyEl.hidden = has;
        if (countEl) countEl.textContent = has ? entries.length + (entries.length === 1 ? ' note' : ' notes') + (demo ? ' · made-up preview' : '') : '';
        section.classList.toggle('gb-is-empty', !has);
        reveal(FIRST, false);
    }

    if (moreBtn) moreBtn.addEventListener('click', () => reveal(shown + STEP, true));

    function load() {
        if (demo) return Promise.resolve(demoEntries());
        let pending = null;
        try { if (typeof window.loadSnapshot === 'function') pending = window.loadSnapshot('guestbook'); } catch (_) { pending = null; }
        if (!pending || typeof pending.then !== 'function') {
            pending = fetch('assets/data/guestbook.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : []));
        }
        return Promise.resolve(pending).catch(() => []);
    }

    let loaded = false;
    const ready = load().then((raw) => {
        entries = normalise(raw, demo);
    }).catch(() => {
        entries = [];
    }).then(() => {
        loaded = true;
        draw();
        return entries.slice();
    });

    function sign() {
        try { window.open(signUrl, '_blank', 'noopener'); } catch (_) { /* popup blocked: the link in the section still works */ }
    }

    window.Guestbook = {
        ready,                                   // resolves with the notes once they are drawn
        get loaded() { return loaded; },
        entries: () => entries.slice(),          // [{ number, login, avatar, url, profile, date, text }], newest first
        ago,
        signUrl,
        sign,
        demo
    };
})();
