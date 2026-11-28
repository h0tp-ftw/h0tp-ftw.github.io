// ============================================
// FOUNDATION
// Small, independent helpers for the page chrome. Everything here is an
// enhancement: the page reads and works the same if this file never loads.
// ============================================

(function () {
    'use strict';

    const root = document.documentElement;

    // Keep <meta name="theme-color"> (the browser chrome on phones) in step with
    // the Catppuccin flavour, including changes made by the switcher or the terminal.
    const themeMeta = document.getElementById('theme-color-meta');
    function syncThemeColor() {
        if (!themeMeta) return;
        const base = getComputedStyle(root).getPropertyValue('--ctp-base').trim();
        if (base) themeMeta.setAttribute('content', base);
    }
    syncThemeColor();
    new MutationObserver(syncThemeColor).observe(root, { attributes: true, attributeFilter: ['data-theme'] });

    // The flavour switcher is a radiogroup: one Tab stop (the current flavour), and the
    // arrow keys move through it. Follows every theme change, whoever makes it.
    const switcher = document.getElementById('theme-switcher');
    function syncRovingTabindex() {
        if (!switcher) return;
        const current = root.getAttribute('data-theme') || 'frappe';
        switcher.querySelectorAll('.theme-btn').forEach(function (button) {
            button.tabIndex = button.getAttribute('data-theme-val') === current ? 0 : -1;
        });
    }
    syncRovingTabindex();
    new MutationObserver(syncRovingTabindex).observe(root, { attributes: true, attributeFilter: ['data-theme'] });

    // A flavour picked in another tab (or on the guide / 404 page) applies here too.
    window.addEventListener('storage', function (event) {
        if (event.key !== 'theme' || !event.newValue || event.newValue === root.getAttribute('data-theme')) return;
        if (typeof applyTheme === 'function') applyTheme(event.newValue);
    });

    // After a rail / dock jump, keyboard focus follows to the section, so the next
    // Tab continues from there instead of from the nav.
    document.querySelectorAll('.floating-nav .nav-item').forEach(function (item) {
        item.addEventListener('click', function () {
            const target = document.getElementById(item.dataset.section);
            if (!target) return;
            if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
            target.focus({ preventScroll: true });
        });
    });

    if (switcher) {
        switcher.addEventListener('keydown', function (event) {
            const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
            if (!step) return;
            const buttons = Array.from(switcher.querySelectorAll('.theme-btn'));
            const index = buttons.indexOf(document.activeElement);
            if (index === -1) return;
            event.preventDefault();
            const next = buttons[(index + step + buttons.length) % buttons.length];
            next.focus();
            next.click();
        });
    }

    // html.is-footer: below 1024px the bottom dock bows out once the footer reaches it
    // (the footer carries the same section links), so it never covers the sign-off.
    const footer = document.getElementById('footer');
    if (footer && 'IntersectionObserver' in window) {
        root.classList.add('dock-yields');
        new IntersectionObserver(function (entries) {
            root.classList.toggle('is-footer', entries[0].isIntersecting);
            // …and the sign-off caret only blinks while the footer is on screen.
            root.classList.toggle('footer-away', !entries[0].isIntersecting);
        }, { rootMargin: '0px 0px -88px 0px' }).observe(footer);
    }

    // html.is-top / html.is-scrolled: the scroll cue fades once the page has moved,
    // the theme switcher folds down to one icon, and on small screens the dock
    // waits until the first screen has been left.
    // html.is-scrolling-down: on small screens the top-right controls slide away
    // while reading downwards and return on the first scroll up (they would
    // otherwise sit on top of the content).
    let ticking = false;
    let lastY = window.scrollY;
    function markScrolled() {
        const y = window.scrollY;
        const scrolled = y > 48;
        root.classList.toggle('is-scrolled', scrolled);
        root.classList.toggle('is-top', !scrolled);
        if (Math.abs(y - lastY) > 8) {
            root.classList.toggle('is-scrolling-down', y > lastY && y > 160);
            lastY = y;
        }
        ticking = false;
    }
    window.addEventListener('scroll', function () {
        if (!ticking) {
            ticking = true;
            requestAnimationFrame(markScrolled);
        }
    }, { passive: true });
    markScrolled();
})();
