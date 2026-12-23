/* Listen Together guide — behaviour.
   Everything here is an enhancement: the page reads, links and expands without it. */
(() => {
  'use strict';
  const root = document.documentElement;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const FLAVOURS = ['frappe', 'macchiato', 'mocha', 'latte'];

  /* ---- Flavour switcher (shares the 'theme' key with the home page) ---- */
  const flavourButtons = $$('.flavour');
  function showFlavour(name) {
    if (!FLAVOURS.includes(name)) name = 'frappe';
    root.setAttribute('data-theme', name);
    document.body.setAttribute('data-theme', name);
    flavourButtons.forEach((b) => {
      const on = b.dataset.flavour === name;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    });
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) { const base = getComputedStyle(root).getPropertyValue('--ctp-base').trim(); if (base) themeMeta.setAttribute('content', base); }
  }
  function saveFlavour(name) {
    showFlavour(name);
    try { localStorage.setItem('theme', name); } catch (_) { /* private mode */ }
  }
  showFlavour(root.getAttribute('data-theme'));
  flavourButtons.forEach((b, i) => {
    b.addEventListener('click', () => saveFlavour(b.dataset.flavour));
    b.addEventListener('keydown', (e) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const next = flavourButtons[(i + step + flavourButtons.length) % flavourButtons.length];
      saveFlavour(next.dataset.flavour);
      next.focus();
    });
  });
  // Follow a change made in another tab (e.g. on the portfolio).
  window.addEventListener('storage', (e) => { if (e.key === 'theme' && e.newValue) showFlavour(e.newValue); });

  /* ---- Scroll-linked bits: progress bar, contents rail, step timeline ---- */
  const topbar = $('#topbar');
  const progress = $('#progress');
  const toc = $('#toc');
  const tocLinks = toc ? $$('ol a', toc) : [];
  const tocMarker = toc ? $('.toc-marker', toc) : null;
  const sections = tocLinks.map((a) => document.getElementById(a.hash.slice(1))).filter(Boolean);
  const steps = $('#steps');
  const stepItems = steps ? $$('.step', steps) : [];
  let activeId = null;

  function setActive(id) {
    if (id === activeId) return;
    activeId = id;
    let current = null;
    tocLinks.forEach((a) => {
      const on = a.hash === '#' + id;
      if (on) { a.setAttribute('aria-current', 'true'); current = a; } else a.removeAttribute('aria-current');
    });
    if (tocMarker) {
      if (current) {
        tocMarker.style.setProperty('--y', current.offsetTop + 4 + 'px');
        tocMarker.style.height = current.offsetHeight - 8 + 'px';
        tocMarker.style.setProperty('--on', '1');
      } else tocMarker.style.setProperty('--on', '0');
    }
  }

  function onScroll() {
    const y = window.scrollY;
    const vh = window.innerHeight;
    const max = root.scrollHeight - vh;
    if (progress) progress.style.setProperty('--read', max > 0 ? Math.min(1, Math.max(0, y / max)).toFixed(4) : '0');
    if (topbar) topbar.classList.toggle('is-stuck', y > 12);

    // Contents: the last section whose top has passed the reading line.
    const line = vh * 0.3;
    let id = null;
    for (const s of sections) { if (s.getBoundingClientRect().top <= line) id = s.id; else break; }
    if (max > 0 && y >= max - 2 && sections.length) id = sections[sections.length - 1].id;
    setActive(id);

    // Timeline: fill the rail down to the reading line and light the steps it has passed.
    if (steps) {
      const r = steps.getBoundingClientRect();
      const rail = Math.max(1, r.height - 44);
      const reach = vh * 0.62 - (r.top + 22);
      steps.style.setProperty('--fill', Math.min(1, Math.max(0, reach / rail)).toFixed(4));
      stepItems.forEach((li) => li.classList.toggle('is-reached', li.getBoundingClientRect().top + 22 <= vh * 0.62));
    }
  }
  let ticking = false;
  function requestTick() {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => { ticking = false; onScroll(); });
  }
  window.addEventListener('scroll', requestTick, { passive: true });
  window.addEventListener('resize', requestTick, { passive: true });
  window.addEventListener('load', requestTick);
  onScroll();

  /* ---- Copy buttons + "copy link to section" anchors ---- */
  function writeClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    return new Promise((resolve, reject) => {
      const ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy') ? resolve() : reject(new Error('copy failed')); } catch (err) { reject(err); }
      ta.remove();
    });
  }
  const live = document.createElement('div');
  live.className = 'sr-only'; live.setAttribute('role', 'status'); live.setAttribute('aria-live', 'polite');
  document.body.appendChild(live);
  const timers = new WeakMap();
  function flash(el, message, after) {
    el.classList.add('is-copied');
    live.textContent = message;
    clearTimeout(timers.get(el));
    timers.set(el, setTimeout(() => { el.classList.remove('is-copied'); live.textContent = ''; if (after) after(); }, 1800));
  }

  $$('.copy-btn[data-copy]').forEach((btn) => {
    const label = $('.copy-label', btn);
    btn.addEventListener('click', () => {
      const src = $(btn.dataset.copy);
      if (!src) return;
      const text = src.textContent.replace(/\s+/g, ' ').trim();
      writeClipboard(text).then(() => {
        if (label) label.textContent = 'copied';
        flash(btn, 'Copied: ' + text, () => { if (label) label.textContent = 'copy'; });
      }).catch(() => { if (label) label.textContent = 'press ctrl+c'; });
    });
  });

  $$('.anchor').forEach((a) => {
    a.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      const url = location.origin + location.pathname + a.hash;
      history.replaceState(null, '', a.hash);
      const target = document.getElementById(a.hash.slice(1));
      if (target) target.scrollIntoView({ behavior: reduced.matches ? 'auto' : 'smooth', block: 'start' });
      const glyph = a.textContent;
      writeClipboard(url).then(() => {
        a.textContent = '\u2713';
        flash(a, 'Link copied', () => { a.textContent = glyph; });
      }).catch(() => {});
    });
  });

  /* ---- Gentle reveal as blocks scroll in (never hides content if this fails) ---- */
  if ('IntersectionObserver' in window && !reduced.matches) {
    const targets = $$('.article .section > *:not(.kicker):not(h2), .steps > .step, .roles > .role, .tips > li, .finale');
    const inView = (el) => el.getBoundingClientRect().top < window.innerHeight * 0.92;
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (!en.isIntersecting) return;
        en.target.classList.add('is-in');
        io.unobserve(en.target);
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.05 });
    targets.forEach((el) => {
      if (el.matches('.steps, .roles, .tips') || inView(el)) return; // containers animate via their children
      el.classList.add('reveal');
      const sibs = el.parentElement.matches('.roles, .tips') ? Array.from(el.parentElement.children) : [];
      if (sibs.length) el.style.transitionDelay = sibs.indexOf(el) * 70 + 'ms';
      io.observe(el);
    });
    // Safety net: a jump link or find-in-page must never land on invisible text.
    window.addEventListener('hashchange', () => $$('.reveal:not(.is-in)').forEach((el) => { if (inView(el)) el.classList.add('is-in'); }));
    window.addEventListener('beforeprint', () => $$('.reveal').forEach((el) => el.classList.add('is-in')));
  }

  /* ---- Pause decorative loops while off-screen or the tab is hidden ---- */
  if ('IntersectionObserver' in window) {
    const loops = $$('[data-pause-offscreen], .pairing');
    const vis = new IntersectionObserver((entries) => {
      entries.forEach((en) => en.target.classList.toggle('is-offscreen', !en.isIntersecting));
    });
    loops.forEach((el) => vis.observe(el));
  }

  /* ---- FAQ: deep links open their answer; printing opens them all ---- */
  const faqs = $$('.faq details');
  let reopened = [];
  window.addEventListener('beforeprint', () => {
    reopened = faqs.filter((d) => !d.open);
    faqs.forEach((d) => { d.removeAttribute('name'); d.open = true; });
  });
  window.addEventListener('afterprint', () => {
    faqs.forEach((d) => d.setAttribute('name', 'faq'));
    reopened.forEach((d) => { d.open = false; });
  });
})();
