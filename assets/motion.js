/* ============================================
   MOTION LAYER  (assets/motion.js + assets/motion.css)
   --------------------------------------------
   Loaded synchronously in <head> so the holding states in motion.css are
   in place before first paint. Everything is progressive enhancement:
   if this file fails to load, or throws, the page is simply static.

   Turn it off:  add ?motion=off to the URL, or run
                 localStorage.setItem('motion', 'off')   (remove the key to re-enable)

   What it does
     1. hero entrance         orchestrated ~1.2s load sequence
     2. scroll reveals        IntersectionObserver, staggered by grid position
     3. theme switch          circular reveal via the View Transitions API
     4. micro-interactions    magnetic buttons, pointer light, count-ups,
                              eased anchor scrolling, scroll progress
   ============================================ */
(function () {
  'use strict';

  var root = document.documentElement;
  var EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

  var off = /[?&]motion=off\b/.test(location.search);
  try { off = off || localStorage.getItem('motion') === 'off'; } catch (_) { /* storage blocked */ }
  if (off) return;

  var mqReduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  var mqFine = window.matchMedia('(hover: hover) and (pointer: fine)');
  var capable = 'IntersectionObserver' in window && 'MutationObserver' in window &&
    typeof Element.prototype.animate === 'function' &&
    window.CSS && CSS.supports && CSS.supports('translate', '0 1px');

  // Full motion only when the visitor has not asked for less.
  var full = capable && !mqReduce.matches;

  root.classList.add('m-js');
  if (full) root.classList.add('motion');

  var ready = false;
  function bail() {
    // Never leave content hidden: drop every holding state.
    root.classList.remove('motion');
    root.classList.add('m-hero-init', 'm-ready');
    var hidden = document.querySelectorAll('.m-reveal');
    for (var i = 0; i < hidden.length; i++) hidden[i].classList.remove('m-reveal');
  }
  // Watchdog: if wiring has not finished a few seconds in, show everything.
  setTimeout(function () { if (!ready) bail(); }, 4000);

  function safe(fn) {
    return function () {
      try { return fn.apply(this, arguments); } catch (err) {
        if (window.console) console.warn('[motion]', err);
      }
    };
  }

  function $all(sel, ctx) {
    return Array.prototype.slice.call((ctx || document).querySelectorAll(sel));
  }

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  // ------------------------------------------------------------------
  // 1. HERO ENTRANCE
  // ------------------------------------------------------------------
  var heroDone = false;

  // Split the text of a headline into animatable units and return them in
  // reading order, plus an undo that puts the original text nodes back.
  //   by 'char'  every character is its own unit
  //   by 'word'  every word sits behind a clip edge (mask) and its inner span is the unit
  // Elements holding anything other than plain text (links, images, nested
  // markup) are never taken apart: they come back as one 'block' unit.
  var segmenter = (window.Intl && Intl.Segmenter) ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
  function graphemes(str) {
    if (!segmenter) return Array.from(str);
    var out = [];
    var it = segmenter.segment(str)[Symbol.iterator]();
    for (var s = it.next(); !s.done; s = it.next()) out.push(s.value.segment);
    return out;
  }

  function splitHeadline(el, by) {
    var units = [];
    var undo = [];

    function splitText(node, gradientHost) {
      var text = node.nodeValue;
      if (!text || !text.trim()) return;
      var wrap = document.createElement('span');
      wrap.className = 'm-split';
      var pieces = [];
      text.split(/(\s+)/).forEach(function (part) {
        if (!part) return;
        if (/^\s+$/.test(part)) { wrap.appendChild(document.createTextNode(part)); return; }
        var word = document.createElement('span');
        word.className = 'm-word';
        if (by === 'word') {
          word.className = 'm-word m-mask';
          var inner = document.createElement('span');
          inner.className = 'm-ch';
          inner.textContent = part;
          word.appendChild(inner);
          pieces.push(inner);
        } else {
          graphemes(part).forEach(function (c) {
            var ch = document.createElement('span');
            ch.className = 'm-ch';
            ch.textContent = c;
            word.appendChild(ch);
            pieces.push(ch);
          });
        }
        wrap.appendChild(word);
      });
      node.parentNode.replaceChild(wrap, node);
      undo.push(function () { if (wrap.parentNode) wrap.parentNode.replaceChild(node, wrap); });

      if (gradientHost) {
        // Gradient text is painted by the parent's background clipped to its
        // glyphs, and animated children drop out of that. So each piece paints
        // the same background itself: padding (cancelled by negative margin)
        // stretches its background box to coincide with the parent's, which
        // makes size, position and any running shimmer line up exactly.
        var hcs = getComputedStyle(gradientHost);
        var host = gradientHost.getBoundingClientRect();
        var hostAnim = null;
        if (hcs.animationName && hcs.animationName !== 'none' && gradientHost.getAnimations) {
          gradientHost.getAnimations().forEach(function (a) { if (!hostAnim && a.animationName) hostAnim = a; });
        }
        var rects = pieces.map(function (p) { return p.getBoundingClientRect(); });
        // A phrase that wraps is painted as if its lines were laid end to end.
        var frags = Array.prototype.slice.call(gradientHost.getClientRects());
        var total = 0;
        var starts = frags.map(function (f) { var s = total; total += f.width; return s; });
        pieces.forEach(function (p, i) {
          var r = rects[i];
          var pad;
          if (frags.length > 1) {
            var mid = r.top + r.height / 2, k = 0;
            for (var j = 0; j < frags.length; j++) if (mid >= frags[j].top && mid <= frags[j].bottom) { k = j; break; }
            var f = frags[k];
            var before = starts[k] + (r.left - f.left);
            pad = [r.top - f.top, total - before - r.width, f.bottom - r.bottom, before];
          } else {
            pad = [r.top - host.top, host.right - r.right, host.bottom - r.bottom, r.left - host.left];
          }
          pad = pad.map(function (v) { return Math.max(0, v); });
          var s = p.style;
          s.padding = pad.map(function (v) { return v + 'px'; }).join(' ');
          s.margin = pad.map(function (v) { return -v + 'px'; }).join(' ');
          s.backgroundImage = hcs.backgroundImage;
          s.backgroundSize = hcs.backgroundSize;
          s.backgroundPosition = hcs.backgroundPosition;
          s.backgroundRepeat = hcs.backgroundRepeat;
          s.webkitBackgroundClip = 'text';
          s.backgroundClip = 'text';
          if (hostAnim) s.animation = hcs.animation;
        });
        if (hostAnim) {
          pieces.forEach(function (p) {
            p.getAnimations().forEach(function (a) {
              if (a.animationName === hostAnim.animationName) a.startTime = hostAnim.startTime;
            });
          });
        }
      }
      pieces.forEach(function (p) { units.push({ el: p, kind: 'text' }); });
    }

    function isGradientText(node) {
      var cs = getComputedStyle(node);
      var fill = cs.webkitTextFillColor || '';
      return cs.backgroundImage !== 'none' && /rgba\(0, 0, 0, 0\)|transparent/.test(fill);
    }

    Array.prototype.slice.call(el.childNodes).forEach(function (node) {
      if (node.nodeType === 3) {
        splitText(node, null);
      } else if (node.nodeType === 1) {
        var plain = node.children.length === 0 && node.childNodes.length === 1 &&
          node.firstChild.nodeType === 3 && node.tagName !== 'A' && node.tagName !== 'BUTTON';
        if (plain) {
          splitText(node.firstChild, isGradientText(node) ? node : null);
        } else {
          units.push({ el: node, kind: 'block' });
        }
      }
    });

    return { units: units, undo: function () { undo.forEach(function (f) { f(); }); } };
  }

  function rise(el, delay, opts) {
    opts = opts || {};
    var from = { opacity: 0, translate: '0 ' + (opts.y == null ? 24 : opts.y) + 'px' };
    if (opts.scale) from.scale = String(opts.scale);
    if (opts.blur) from.filter = 'blur(' + opts.blur + 'px)';
    var to = { opacity: 1, translate: '0 0' };
    if (opts.scale) to.scale = '1';
    if (opts.blur) to.filter = 'blur(0px)';
    return el.animate([from, to], {
      duration: opts.duration || 800,
      delay: delay || 0,
      easing: opts.easing || EASE,
      fill: 'backwards'
    });
  }

  var initHero = safe(function () {
    if (heroDone) return;
    heroDone = true;
    var hero = document.getElementById('hero') || document.querySelector('.hero');
    if (!full || !hero) { root.classList.add('m-hero-init'); return; }

    // If the page opened scrolled past the hero (reload, #anchor) skip the show.
    var skip = (window.scrollY || 0) > window.innerHeight * 0.6;
    if (skip) { root.classList.add('m-hero-init'); return; }

    var avatar = hero.querySelector('.profile-image');
    var title = hero.querySelector('.username') || hero.querySelector('h1');
    var term = hero.querySelector('.terminal-window');
    var links = $all('.hero-links > *', hero);
    if (!links.length) links = $all('.hero-link', hero);
    var known = [avatar, title, term].concat(links).filter(Boolean);
    var last = null;
    var anims = [];
    function track(a) { anims.push(a); return a; }

    // t = 0       avatar settles out of a soft blur
    if (avatar) track(rise(avatar, 0, { y: 14, scale: 0.82, blur: 10, duration: 900 }));

    // t = 120ms   headline, character by character
    var split = null;
    if (title) {
      split = splitHeadline(title, 'char');
      var t = 140;
      split.units.forEach(function (u) {
        if (u.kind === 'text') {
          track(u.el.animate(
            [{ opacity: 0, translate: '0 0.55em', filter: 'blur(6px)' },
             { opacity: 1, translate: '0 0', filter: 'blur(0px)' }],
            { duration: 700, delay: t, easing: EASE, fill: 'backwards' }));
          t += 34;
        } else {
          // mascots and other inline elements pop in with a little spring
          t += 60;
          track(u.el.animate(
            [{ opacity: 0, translate: '0 0.4em', scale: '0.6' },
             { opacity: 1, translate: '0 0', scale: '1' }],
            { duration: 700, delay: t, easing: 'cubic-bezier(0.3, 1.45, 0.5, 1)', fill: 'backwards' }));
          t += 34;
        }
      });
    }

    // t = 380ms   terminal window lifts in, its lines print one after another
    if (term) {
      track(rise(term, 380, { y: 36, scale: 0.965, duration: 900 }));
      var lines = $all('.terminal-output > *', term);
      var prompt = term.querySelector('.terminal-interactive-line');
      if (prompt) lines.push(prompt);
      lines.forEach(function (line, i) {
        track(line.animate(
          [{ opacity: 0, translate: '-6px 0' }, { opacity: 1, translate: '0 0' }],
          { duration: 420, delay: 580 + i * 55, easing: EASE, fill: 'backwards' }));
      });
    }

    // t = 660ms   the two calls to action
    links.forEach(function (link, i) {
      last = track(rise(link, 660 + i * 80, { y: 18, duration: 650 }));
    });

    // Anything else a redesign adds to the hero still gets a graceful entrance.
    var container = hero.querySelector('.hero-content') || hero;
    var others = $all(':scope > *', container).filter(function (child) {
      return !known.some(function (k) { return k === child || child.contains(k); });
    });
    others.forEach(function (child, i) { track(rise(child, 300 + i * 90, { y: 20 })); });
    if (container !== hero) {
      $all(':scope > *', hero).forEach(function (child) {
        if (child !== container && !child.contains(container)) track(rise(child, 300, { y: 20 }));
      });
    }

    root.classList.add('m-hero-init');

    // Put the headline back exactly as it was once the characters have landed.
    var finish = safe(function () {
      if (split) { split.undo(); split = null; }
      root.classList.add('m-hero-done');
    });
    Promise.all(anims.map(function (a) { return a.finished.catch(function () {}); })).then(finish);
    setTimeout(finish, 2600);
  });

  // Arm the hero as soon as the parser has moved past it, without waiting
  // for the scripts at the end of <body>.
  if (full) {
    var heroWatch = new MutationObserver(function () {
      var hero = document.getElementById('hero') || document.querySelector('.hero');
      if (hero && hero.nextElementSibling) { heroWatch.disconnect(); initHero(); }
    });
    heroWatch.observe(root, { childList: true, subtree: true });
    document.addEventListener('DOMContentLoaded', function () { heroWatch.disconnect(); });
  }

  // ------------------------------------------------------------------
  // 2. SCROLL REVEALS
  // ------------------------------------------------------------------
  var CARD_SEL = '.project-card, .person-card';
  var GRID_SEL = '#featured-projects-grid, #surprise-cards-grid, #stars-grid, #people-grid, .projects-grid, .people-grid';
  var io = null;

  function isTyping() {
    var a = document.activeElement;
    return !!a && (a.tagName === 'INPUT' || a.tagName === 'SELECT' || a.tagName === 'TEXTAREA') &&
      !a.closest('.terminal-window');
  }

  function tag(el, kind) {
    if (!io || el.__motion) return;
    el.__motion = kind;
    if (kind === 'card' && isTyping()) el.__motionQuick = true;
    el.classList.add('m-reveal');
    io.observe(el);
  }

  function showNow(el) {
    el.classList.remove('m-reveal');
    el.classList.add('m-in');
  }

  // Section titles: each word rises from behind its own clip edge (a mask-up
  // built from a static clip and a transform), then the markup is restored.
  function playTitle(el, delay) {
    var split = null;
    try { split = splitHeadline(el, 'word'); } catch (err) { split = null; }
    if (!split || !split.units.length) {
      if (split) split.undo();
      return el.animate(
        [{ opacity: 0, translate: '0 22px' }, { opacity: 1, translate: '0 0' }],
        { duration: 760, delay: delay, easing: EASE, fill: 'backwards' });
    }
    var anims = [];
    split.units.forEach(function (u, i) {
      var d = delay + Math.min(i * 70, 420);
      anims.push(u.kind === 'text'
        ? u.el.animate(
            [{ translate: '0 118%' }, { translate: '0 0' }],
            { duration: 900, delay: d, easing: EASE, fill: 'backwards' })
        : u.el.animate(
            [{ opacity: 0, translate: '0 0.5em' }, { opacity: 1, translate: '0 0' }],
            { duration: 800, delay: d, easing: EASE, fill: 'backwards' }));
    });
    // A decorative underline, if the title has one, draws in underneath.
    try {
      el.animate(
        [{ opacity: 0, scale: '0 1', transformOrigin: '0 50%' }, { opacity: 1, scale: '1 1', transformOrigin: '0 50%' }],
        { duration: 900, delay: delay + 260, easing: EASE, fill: 'backwards', pseudoElement: '::after' });
    } catch (_) { /* no pseudo-element animation support */ }
    var undo = safe(function () { if (split) { split.undo(); split = null; } });
    Promise.all(anims.map(function (a) { return a.finished.catch(function () {}); })).then(undo);
    setTimeout(undo, delay + 2600);
    return anims[anims.length - 1];
  }

  function play(el, delay) {
    var kind = el.__motion;
    var anim;
    if (kind === 'title') {
      anim = playTitle(el, delay);
    } else if (kind === 'card') {
      var quick = el.__motionQuick;
      anim = el.animate(
        [{ opacity: 0, translate: '0 ' + (quick ? 12 : 34) + 'px', scale: quick ? '1' : '0.97' },
         { opacity: 1, translate: '0 0', scale: '1' }],
        { duration: quick ? 380 : 760, delay: delay, easing: EASE, fill: 'backwards' });
      if (!quick) {
        countUpWithin(el, delay + 150);
        // chips inside a setup panel follow their panel in, one by one
        $all('.setup-chip', el).slice(0, 12).forEach(function (chip, i) {
          chip.animate(
            [{ opacity: 0, translate: '-10px 0' }, { opacity: 1, translate: '0 0' }],
            { duration: 520, delay: delay + 220 + i * 55, easing: EASE, fill: 'backwards' });
        });
      }
    } else {
      anim = el.animate(
        [{ opacity: 0, translate: '0 22px' }, { opacity: 1, translate: '0 0' }],
        { duration: 760, delay: delay, easing: EASE, fill: 'backwards' });
    }
    showNow(el);
    return anim;
  }

  var onIntersect = safe(function (entries) {
    var batch = [];
    entries.forEach(function (entry) {
      var el = entry.target;
      if (entry.isIntersecting) {
        batch.push({ el: el, rect: entry.boundingClientRect });
        io.unobserve(el);
      } else if (entry.boundingClientRect.bottom < 0 && entry.boundingClientRect.height > 0) {
        // Already scrolled past (reload mid-page, jump links): no show needed.
        showNow(el);
        io.unobserve(el);
      }
    });
    if (!batch.length) return;

    // Group by parent so each header / grid choreographs on its own,
    // then cascade the groups from top to bottom.
    var groups = [];
    batch.forEach(function (item) {
      var parent = item.el.parentNode;
      var g = null;
      for (var i = 0; i < groups.length; i++) if (groups[i].parent === parent) { g = groups[i]; break; }
      if (!g) { g = { parent: parent, items: [], top: Infinity }; groups.push(g); }
      g.items.push(item);
      g.top = Math.min(g.top, item.rect.top);
    });
    groups.sort(function (a, b) { return a.top - b.top; });

    var base = 0;
    groups.forEach(function (g) {
      var items = g.items.sort(function (a, b) {
        return Math.abs(a.rect.top - b.rect.top) > 12 ? a.rect.top - b.rect.top : a.rect.left - b.rect.left;
      });
      // Rows and columns from geometry: a diagonal wave across the grid.
      var row = -1, col = 0, rowTop = -Infinity, maxDelay = 0;
      var hasTitle = items.some(function (item) { return item.el.__motion === 'title'; });
      items.forEach(function (item) {
        if (item.rect.top - rowTop > 12) { row++; col = 0; rowTop = item.rect.top; } else { col++; }
        var quick = item.el.__motionQuick;
        var step = quick ? 28 : (item.el.__motion === 'card' ? 70 : 100);
        var d = Math.min((row + col) * step, quick ? 200 : 560);
        // a subtitle waits for its title's words to land
        if (hasTitle && item.el.__motion !== 'title') d += 220;
        maxDelay = Math.max(maxDelay, d);
        play(item.el, base + d);
      });
      base += Math.min(maxDelay, 160) + 90;
    });
  });

  function tagCards(scope) {
    if (scope.matches && scope.matches(CARD_SEL)) tag(scope, 'card');
    if (scope.querySelectorAll) $all(CARD_SEL, scope).forEach(function (c) { tag(c, 'card'); });
  }

  var initReveals = safe(function () {
    if (!full) return;
    io = new IntersectionObserver(onIntersect, { threshold: 0, rootMargin: '0px 0px -7% 0px' });

    var inHero = function (el) { return !!el.closest('.hero, #hero'); };

    // Section headers: the title masks up, everything else in the header follows.
    $all('.section-header').forEach(function (header) {
      if (inHero(header)) return;
      var kids = $all(':scope > *', header);
      if (!kids.length) { tag(header, 'block'); return; }
      kids.forEach(function (kid) {
        var isTitle = kid.matches('.section-title, h1, h2, h3');
        tag(kid, isTitle ? 'title' : 'block');
      });
    });

    // Existing reveal hooks + panels.
    $all('.fade-in-up, .fade-in-left, .fade-in-right, .setup-panel, .surprise-actions').forEach(function (el) {
      if (inHero(el) || el.matches('.section-header, .hero-content')) return;
      tag(el, el.matches('.setup-panel') ? 'card' : 'block');
    });

    // Cards: the ones already rendered, and every one injected later.
    $all(GRID_SEL).forEach(function (grid) {
      tagCards(grid);
      new MutationObserver(safe(function (records) {
        records.forEach(function (rec) {
          for (var i = 0; i < rec.addedNodes.length; i++) {
            if (rec.addedNodes[i].nodeType === 1) tagCards(rec.addedNodes[i]);
          }
        });
      })).observe(grid, { childList: true, subtree: true });

      // "Show all" style controls appended next to a grid join the choreography.
      if (grid.parentNode && !grid.parentNode.__motionWatched) {
        grid.parentNode.__motionWatched = true;
        new MutationObserver(safe(function (records) {
          records.forEach(function (rec) {
            for (var i = 0; i < rec.addedNodes.length; i++) {
              var node = rec.addedNodes[i];
              if (node.nodeType !== 1 || node.matches(GRID_SEL) || node.matches(CARD_SEL)) continue;
              if (node.matches('button, a') || node.querySelector('button, a')) {
                if (!node.querySelector(GRID_SEL)) tag(node, 'block');
              }
            }
          });
        })).observe(grid.parentNode, { childList: true });
      }
    });

    root.classList.add('m-ready');
  });

  // ------------------------------------------------------------------
  // Count-ups: numbers inside stat chips tick up as their card arrives.
  // Works on text nodes, so it does not care how the chip is built.
  // ------------------------------------------------------------------
  var NUM_RE = /^([^\dA-Za-z]*?)(\d+(?:\.\d+)?)(\s*[kKmM]?)([^\dA-Za-z]*)$/;

  function countUp(node, delay) {
    var m = NUM_RE.exec(node.nodeValue || '');
    if (!m) return;
    var value = parseFloat(m[2]);
    if (!(value >= 10) && !m[3].trim()) return; // tiny integers are not worth a show
    var decimals = (m[2].split('.')[1] || '').length;
    var host = node.parentElement;
    if (!host || host.__motionCount) return;
    host.__motionCount = true;
    var finalText = node.nodeValue;
    var width = host.getBoundingClientRect().width;
    var inline = getComputedStyle(host).display === 'inline';
    var prev = { minWidth: host.style.minWidth, display: host.style.display };
    if (inline) host.style.display = 'inline-block';
    if (width) host.style.minWidth = width + 'px';
    host.classList.add('m-counting');
    var fmt = function (v) { return m[1] + v.toFixed(decimals) + m[3] + m[4]; };
    node.nodeValue = fmt(0);
    var start = null;
    var DURATION = 900;
    function frame(now) {
      if (!node.parentNode || node.parentNode !== host) return cleanup();
      if (start === null) start = now + (delay || 0);
      var p = clamp((now - start) / DURATION, 0, 1);
      var eased = 1 - Math.pow(1 - p, 4);
      node.nodeValue = p >= 1 ? finalText : fmt(value * eased);
      if (p < 1) requestAnimationFrame(frame); else cleanup();
    }
    function cleanup() {
      host.style.minWidth = prev.minWidth;
      host.style.display = prev.display;
      host.classList.remove('m-counting');
    }
    requestAnimationFrame(frame);
  }

  function countUpWithin(el, delay) {
    var hosts = $all('[class*="stat"], [class*="count"], [data-count]', el);
    hosts.forEach(function (host) {
      if (host.children.length > 2) return; // a row of chips, not a chip
      for (var i = 0; i < host.childNodes.length; i++) {
        var n = host.childNodes[i];
        if (n.nodeType === 3 && /\d/.test(n.nodeValue)) { safe(countUp)(n, delay); break; }
      }
    });
  }

  // ------------------------------------------------------------------
  // 3. THEME SWITCH: circular reveal from wherever the change came from
  // ------------------------------------------------------------------
  var lastClick = { t: 0, x: 0, y: 0, target: null };
  document.addEventListener('click', function (e) {
    lastClick = { t: performance.now(), x: e.clientX, y: e.clientY, target: e.target };
  }, true);

  function centreOf(el) {
    var r = el.getBoundingClientRect();
    if (!r.width && !r.height) return null;
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }

  function themeOrigin(name) {
    var o = null;
    if (performance.now() - lastClick.t < 700 && lastClick.target && lastClick.target.closest) {
      var btn = lastClick.target.closest('.theme-btn, [data-theme-val]');
      if (btn) o = centreOf(btn);
      else if (lastClick.x || lastClick.y) o = { x: lastClick.x, y: lastClick.y };
    }
    if (!o) {
      // typed "theme mocha" in the terminal: bloom out of the prompt
      var a = document.activeElement;
      if (a && a.closest && a.closest('.terminal-window')) {
        var r = a.getBoundingClientRect();
        if (r.width) o = { x: r.left + 12, y: r.top + r.height / 2 };
      }
    }
    if (!o) {
      var target = document.querySelector('.theme-btn[data-theme-val="' + name + '"]');
      if (target) o = centreOf(target);
    }
    if (!o) o = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    o.x = clamp(o.x, 0, window.innerWidth);
    o.y = clamp(o.y, 0, window.innerHeight);
    return o;
  }

  var initTheme = safe(function () {
    var original = window.applyTheme;
    if (typeof original !== 'function' || original.__motion) return;

    function applyThemeWithReveal(name) {
      var self = this, args = arguments;
      var run = function () { return original.apply(self, args); };
      var current = root.getAttribute('data-theme');
      if (!full || mqReduce.matches || document.hidden ||
          typeof document.startViewTransition !== 'function' ||
          !name || name === current ||
          !(window.CSS && CSS.registerProperty)) {
        return run();
      }
      var o = themeOrigin(name);
      var feather = clamp(Math.round(window.innerWidth * 0.05), 28, 72);
      var radius = Math.hypot(Math.max(o.x, window.innerWidth - o.x), Math.max(o.y, window.innerHeight - o.y)) + feather + 2;
      root.style.setProperty('--m-vt-x', o.x + 'px');
      root.style.setProperty('--m-vt-y', o.y + 'px');
      root.style.setProperty('--m-vt-r', radius + 'px');
      root.style.setProperty('--m-vt-feather', feather + 'px');
      root.classList.add('m-theming');

      var transition;
      try {
        transition = document.startViewTransition(function () {
          root.classList.add('m-theme-snap');
          run();
        });
      } catch (err) {
        root.classList.remove('m-theming', 'm-theme-snap');
        return run();
      }
      var unsnap = function () {
        requestAnimationFrame(function () {
          requestAnimationFrame(function () { root.classList.remove('m-theme-snap'); });
        });
      };
      transition.ready.then(unsnap, unsnap);
      var token = (applyThemeWithReveal.__token = {});
      transition.finished.then(null, function () {}).then(function () {
        if (applyThemeWithReveal.__token !== token) return; // a newer switch owns the class
        root.classList.remove('m-theming', 'm-theme-snap');
      });
    }
    applyThemeWithReveal.__motion = true;
    window.applyTheme = applyThemeWithReveal;
  });

  // ------------------------------------------------------------------
  // 4a. MAGNETIC BUTTONS (fine pointers only)
  // ------------------------------------------------------------------
  var initMagnets = safe(function () {
    if (!full || !mqFine.matches) return;
    var magnets = [];
    function add(sel, strength, max, reach) {
      $all(sel).forEach(function (el) {
        el.classList.add('m-magnet');
        magnets.push({ el: el, k: strength, max: max, reach: reach, x: 0, y: 0, on: false });
      });
    }
    add('.hero-link', 0.22, 6, 30);
    add('.floating-nav .nav-item', 0.25, 4, 4);
    if (!magnets.length) return;

    var px = -1e4, py = -1e4, queued = false;

    function currentOffset(el) {
      var t = getComputedStyle(el).translate;
      if (!t || t === 'none') return [0, 0];
      var p = t.split(' ');
      return [parseFloat(p[0]) || 0, parseFloat(p[1]) || 0];
    }

    function update() {
      queued = false;
      magnets.forEach(function (m) {
        var r = m.el.getBoundingClientRect();
        var tx = 0, ty = 0, on = false;
        // cheap reject before anything that forces style
        if (px > r.left - 80 && px < r.right + 80 && py > r.top - 80 && py < r.bottom + 80 && r.width) {
          var off = currentOffset(m.el);
          var cx = r.left + r.width / 2 - off[0];
          var cy = r.top + r.height / 2 - off[1];
          var dx = px - cx, dy = py - cy;
          var ox = Math.max(Math.abs(dx) - r.width / 2, 0);
          var oy = Math.max(Math.abs(dy) - r.height / 2, 0);
          var dist = Math.hypot(ox, oy);
          if (dist < m.reach) {
            var f = 1 - dist / m.reach;
            f = f * f * (3 - 2 * f);
            tx = clamp(dx * m.k * f, -m.max, m.max);
            ty = clamp(dy * m.k * f, -m.max, m.max);
            on = true;
          }
        }
        if (on !== m.on) { m.on = on; m.el.classList.toggle('m-mag-on', on); }
        if (Math.abs(tx - m.x) > 0.1 || Math.abs(ty - m.y) > 0.1) {
          m.x = tx; m.y = ty;
          m.el.style.setProperty('--m-mx', tx.toFixed(1) + 'px');
          m.el.style.setProperty('--m-my', ty.toFixed(1) + 'px');
        }
      });
    }
    function request() { if (!queued) { queued = true; requestAnimationFrame(update); } }

    window.addEventListener('pointermove', function (e) {
      if (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
      px = e.clientX; py = e.clientY; request();
    }, { passive: true });
    window.addEventListener('scroll', request, { passive: true });
    document.addEventListener('pointerleave', function () { px = py = -1e4; request(); });
    window.addEventListener('blur', function () { px = py = -1e4; request(); });
  });

  // ------------------------------------------------------------------
  // 4b. POINTER LIGHT: a soft wash of accent that trails the cursor
  // ------------------------------------------------------------------
  var initLight = safe(function () {
    if (!full || !mqFine.matches || window.innerWidth < 768) return;
    var light = document.createElement('div');
    light.className = 'm-light';
    light.setAttribute('aria-hidden', 'true');
    var bg = document.querySelector('.background-animation');
    if (bg && bg.parentNode) bg.parentNode.insertBefore(light, bg.nextSibling);
    else document.body.insertBefore(light, document.body.firstChild);

    var tx = 0, ty = 0, x = 0, y = 0, running = false, seen = false;
    function loop() {
      x += (tx - x) * 0.09;
      y += (ty - y) * 0.09;
      light.style.transform = 'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0)';
      if (Math.abs(tx - x) + Math.abs(ty - y) > 0.3 && !document.hidden) requestAnimationFrame(loop);
      else running = false;
    }
    window.addEventListener('pointermove', function (e) {
      if (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
      tx = e.clientX; ty = e.clientY;
      if (!seen) { seen = true; x = tx; y = ty; light.classList.add('m-light-on'); }
      if (!running) { running = true; requestAnimationFrame(loop); }
    }, { passive: true });
    document.addEventListener('pointerleave', function () { light.classList.remove('m-light-on'); seen = false; });
  });

  // ------------------------------------------------------------------
  // 4c. SCROLL PROGRESS (JS fallback where scroll-driven CSS is missing)
  // ------------------------------------------------------------------
  var initProgress = safe(function () {
    var bar = document.getElementById('scroll-progress') || document.querySelector('.scroll-progress');
    if (!bar) return;
    var cssDriven = full && window.CSS && CSS.supports && CSS.supports('animation-timeline: scroll()');
    if (cssDriven) return;
    var queued = false;
    function update() {
      queued = false;
      var max = root.scrollHeight - root.clientHeight;
      var p = max > 0 ? clamp((window.scrollY || root.scrollTop) / max, 0, 1) : 0;
      bar.style.setProperty('--m-progress', p.toFixed(4));
    }
    window.addEventListener('scroll', function () {
      if (!queued) { queued = true; requestAnimationFrame(update); }
    }, { passive: true });
    window.addEventListener('resize', update, { passive: true });
    update();
  });

  // ------------------------------------------------------------------
  // 4d. EASED ANCHOR SCROLLING
  // No scroll-jacking: only programmatic jumps (nav dots, #links) are eased,
  // and any wheel / touch / key input hands control straight back.
  // ------------------------------------------------------------------
  var scrollAnim = null;

  function easeInOut(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }

  function cancelScroll() {
    if (scrollAnim) { cancelAnimationFrame(scrollAnim.raf); scrollAnim = null; }
  }

  function scrollToY(targetY) {
    cancelScroll();
    var max = Math.max(0, root.scrollHeight - window.innerHeight);
    var to = clamp(Math.round(targetY), 0, max);
    var from = window.scrollY;
    var dist = to - from;
    if (Math.abs(dist) < 2) return;
    if (mqReduce.matches) { window.scrollTo({ top: to, behavior: 'instant' }); return; }
    var duration = clamp(420 + Math.abs(dist) * 0.22, 520, 1150);
    var start = null;
    var state = { raf: 0 };
    scrollAnim = state;
    function frame(now) {
      if (scrollAnim !== state) return;
      if (start === null) start = now;
      var p = clamp((now - start) / duration, 0, 1);
      // the page can grow while we travel (lazy cards): keep aiming at the live max
      var liveMax = Math.max(0, root.scrollHeight - window.innerHeight);
      var y = from + (Math.min(to, liveMax) - from) * easeInOut(p);
      window.scrollTo({ top: y, behavior: 'instant' });
      if (p < 1) state.raf = requestAnimationFrame(frame); else scrollAnim = null;
    }
    state.raf = requestAnimationFrame(frame);
  }

  function scrollToElement(el) {
    var top = el.getBoundingClientRect().top + window.scrollY;
    var margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
    scrollToY(top - margin);
  }

  var initScroll = safe(function () {
    ['wheel', 'touchstart', 'keydown', 'mousedown'].forEach(function (type) {
      window.addEventListener(type, function (e) {
        if (type === 'keydown' && !/^(Arrow|Page|Home|End| |Space)/.test(e.key)) return;
        cancelScroll();
      }, { passive: true, capture: true });
    });

    document.addEventListener('click', function (e) {
      if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      if (mqReduce.matches || !e.target.closest) return;

      // Floating nav dots: the site calls section.scrollIntoView(); take that
      // one call over so the two scrolls do not fight, then ease there ourselves.
      var dot = e.target.closest('.nav-item[data-section]');
      if (dot) {
        var section = document.getElementById(dot.getAttribute('data-section'));
        if (!section) return;
        section.scrollIntoView = function () {};
        setTimeout(function () { delete section.scrollIntoView; }, 0);
        scrollToElement(section);
        return;
      }

      // In-page #links
      var link = e.target.closest('a[href^="#"]');
      if (link) {
        var id = decodeURIComponent(link.getAttribute('href').slice(1));
        var target = id ? document.getElementById(id) : root;
        if (!target) return;
        e.preventDefault();
        if (target === root) scrollToY(0); else scrollToElement(target);
        if (id && history.pushState) history.pushState(null, '', '#' + id);
        if (target !== root) {
          if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
          target.focus({ preventScroll: true });
        }
      }
    }, true);
  });

  // ------------------------------------------------------------------
  // BOOT
  // ------------------------------------------------------------------
  function boot() {
    initHero();
    initReveals();
    initTheme();
    initMagnets();
    initLight();
    initProgress();
    initScroll();
    ready = true;
    if (full && !root.classList.contains('m-ready')) bail();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', safe(boot));
  else safe(boot)();

  // If the visitor turns on "reduce motion" mid-visit, stop hiding things.
  var onReduce = function () { if (mqReduce.matches) { full = false; bail(); } };
  if (mqReduce.addEventListener) mqReduce.addEventListener('change', onReduce);
  else if (mqReduce.addListener) mqReduce.addListener(onReduce);

  window.h0tpMotion = { scrollTo: scrollToElement, countUp: countUpWithin };
})();
