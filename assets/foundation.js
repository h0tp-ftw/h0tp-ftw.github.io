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

    // html.is-top / html.is-scrolled: the scroll cue fades once the page has moved,
    // the theme switcher folds down to one icon, and on small screens the dock
    // waits until the first screen has been left.
    let ticking = false;
    function markScrolled() {
        const scrolled = window.scrollY > 48;
        root.classList.toggle('is-scrolled', scrolled);
        root.classList.toggle('is-top', !scrolled);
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
