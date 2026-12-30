/* ============================================================
   pets.js — gives Clawd (hero mascot) and the oneko cat a life.

   Clawd is drawn from assets/clawd-sprite.webp (the full Petdex
   sheet, 8 x 9 cells of 192 x 208) onto a small canvas that sits
   exactly over the original <img id="clawd-mascot">. The <img>
   stays in the page as layout box and fallback: if this script or
   the sheet fails to load, the GIF mascot keeps working as before.

   Public surface (for the terminal, a command palette, ...):
     Pets.enabled            -> boolean
     Pets.set(true|false)    -> turn the pets on/off (persisted)
     Pets.toggle()
     Pets.say('text')        -> Clawd speech bubble (desktop only)
     Pets.clawd.state        -> 'idle' | 'sleep' | 'patrol' | ...
     Pets.clawd.do(name)     -> 'sleep' 'wake' 'jump' 'celebrate'
                                'error' 'think' 'patrol'
                                (true | 'queued' | false)
     document 'pets:change'  -> CustomEvent, detail.enabled
   ============================================================ */
(function () {
  'use strict';
  if (window.Pets) return;

  var VERSION = '20261127a';
  var STORE_KEY = 'pets';
  var doc = document, win = window, root = doc.documentElement;
  var base = ((doc.currentScript && doc.currentScript.src) || 'assets/pets.js').replace(/[^/]*$/, '');

  var mqReduce = win.matchMedia('(prefers-reduced-motion: reduce)');
  var finePointer = win.matchMedia('(hover: hover) and (pointer: fine)').matches;

  var rand = function (a, b) { return a + Math.random() * (b - a); };
  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  var pick = function (arr) { return arr[Math.floor(Math.random() * arr.length)]; };
  var now = function () { return performance.now(); };

  var enabled = true;
  try { enabled = localStorage.getItem(STORE_KEY) !== 'off'; } catch (e) {}
  function lively() { return enabled && !mqReduce.matches; }

  /* ------------------------------------------------------------
     Pixel particles: tiny box-shadow glyphs animated with WAAPI
     ------------------------------------------------------------ */
  var GLYPHS = {
    z: ['#####', '...#.', '..#..', '.#...', '#####'],
    heart: ['.#.#.', '#####', '#####', '.###.', '..#..'],
    spark: ['.#.', '###', '.#.'],
    dot: ['#']
  };
  var CONFETTI = ['mauve', 'pink', 'blue', 'green', 'yellow', 'peach', 'teal', 'sky'];

  function particle(layer, glyph, x, y, o) {
    var rows = GLYPHS[glyph], u = o.unit || 2;
    var el = doc.createElement('span');
    if (!el.animate || !layer) return;
    var sh = [];
    for (var r = 0; r < rows.length; r++) {
      for (var c = 0; c < rows[r].length; c++) {
        if (rows[r].charAt(c) === '#') sh.push((c + 1) * u + 'px ' + (r + 1) * u + 'px 0 0 currentColor');
      }
    }
    el.className = 'pets-px';
    el.setAttribute('aria-hidden', 'true');
    // the element itself is one (transparent) cell up-left of the glyph; centre the glyph on x,y
    el.style.cssText = 'left:' + Math.round(x - (rows[0].length / 2 + 1) * u) + 'px;top:' +
      Math.round(y - (rows.length / 2 + 1) * u) + 'px;width:' + u + 'px;height:' + u + 'px;color:' +
      o.color + ';box-shadow:' + sh.join(',');
    layer.appendChild(el);
    var a = el.animate(o.keyframes, { duration: o.dur, delay: o.delay || 0, easing: o.easing || 'linear', fill: 'both' });
    a.onfinish = a.oncancel = function () { el.remove(); };
  }

  // Keyframes that move in whole pixels at a low frame rate, like the sprites do
  function stepped(n, fn) {
    var kf = [];
    for (var i = 0; i <= n; i++) {
      var p = fn(i / n);
      kf.push({ transform: 'translate(' + Math.round(p.x) + 'px,' + Math.round(p.y) + 'px)', opacity: p.o, easing: 'steps(1, end)' });
    }
    return kf;
  }

  var fixedLayer = null;
  function getFixedLayer() {
    if (!fixedLayer || !fixedLayer.isConnected) {
      fixedLayer = doc.createElement('div');
      fixedLayer.className = 'pets-fixed';
      fixedLayer.setAttribute('aria-hidden', 'true');
      doc.body.appendChild(fixedLayer);
    }
    return fixedLayer;
  }

  function hearts(x, y) {
    if (!lively()) return;
    var layer = getFixedLayer();
    for (var i = 0; i < 3; i++) {
      (function (dx, rise) {
        particle(layer, 'heart', x + dx, y - 10, {
          unit: 2, color: i === 1 ? 'var(--ctp-red)' : 'var(--ctp-pink)', dur: 950, delay: i * 120,
          keyframes: stepped(10, function (u) {
            var e = 1 - (1 - u) * (1 - u);
            return { x: dx * 0.5 * e, y: -rise * e, o: u > 0.75 ? (1 - u) * 4 : 1 };
          })
        });
      })((i - 1) * 9 + rand(-3, 3), rand(22, 32));
    }
  }

  /* ------------------------------------------------------------
     Clawd
     ------------------------------------------------------------ */
  var link = doc.querySelector('.clawd-mascot-link');
  var img = doc.getElementById('clawd-mascot');

  // Sprite sheet geometry (source pixels)
  var CELL_W = 192, CELL_H = 208;
  // The stage is a canvas larger than one cell so every pose (monitor, "!" mark, ERROR
  // sign) fits once each row is normalised to the idle body size and stood on one ground line.
  var STAGE_W = 336, STAGE_H = 310, GROUND = 288;
  var BOX_CX = 96, BOX_GY = 155;          // where the idle pose stands inside the legacy <img> box
  var BODY = [222, 136, 109];

  // row: sheet row · n: frames · ms: frame time · s: scale that makes the torso as wide as idle's ·
  // cx: torso centre · gy: y just below the feet · drift: per-frame x drift baked into the run rows
  var ANIMS = {
    idle:  { row: 0, n: 6, ms: 180, s: 1, cx: 96, gy: 155, eyes: { tops: [52, 55, 59, 57, 52, 52], dy: 34, h: 21 } },
    runR:  { row: 1, n: 8, ms: 95, s: 1.076, cx: 90, gy: 158, drift: [0, 1, 2, 3, 5, 7, 10, 13] },
    runL:  { row: 2, n: 8, ms: 95, s: 1.076, cx: 102, gy: 158, drift: [0, -1, -2, -3, -5, -7, -10, -13] },
    hop:   { row: 3, n: 4, ms: 130, s: 1.65, cx: 96, gy: 176 },
    air:   { row: 3, n: 1, ms: 1000, s: 1.65, cx: 96, gy: 101, first: 1 },   // the airborne frames, stood on the
    fall:  { row: 3, n: 1, ms: 1000, s: 1.65, cx: 96, gy: 166, first: 2 },   // ground: the arc is tweened instead
    alert: { row: 4, n: 5, ms: 160, s: 1.477, cx: 95.5, gy: 188 },
    error: { row: 5, n: 8, ms: 170, s: 1.2, cx: 92, gy: 197 },
    sleep: { row: 6, n: 6, ms: 430, s: 1.03, cx: 96, gy: 145, eyes: { tops: [64, 67, 72, 73, 70, 65], dy: 29.5, h: 2, shut: true } },
    type:  { row: 7, n: 6, ms: 120, s: 1.46, cx: 95.5, gy: 198 },
    think: { row: 8, n: 6, ms: 230, s: 1.283, cx: 105, gy: 191 }
  };
  Object.keys(ANIMS).forEach(function (k) { ANIMS[k].name = k; });
  // eyes: the idle and sleep rows get their eyes painted out and redrawn as exact rectangles
  // (tops = torso top per frame, dy = eye centre below it, h = eye height) so the two eyes are
  // always the same size on every screen, and so they can blink and look around.

  var QUIPS = ['unpaid.', 'ship it.', 'it works on my machine', 'will code for coffee', 'lgtm',
    'git push --force?', "it's not a bug.", '0 sponsors. all vibes.', 'have you starred Ankimon?', 'todo: sleep'];
  var QUIPS_WAKE = ['i was resting my eyes', 'five more minutes', "i wasn't asleep.", 'zzz— huh?'];
  var QUIPS_OK = ['ship it.', 'lgtm', 'nice.', 'exit 0'];
  var QUIPS_ERR = ['it works on my machine', 'have you tried sudo?', 'skill issue', "that's a feature"];

  var C = {
    ready: false, state: 'boot', since: 0,
    anim: ANIMS.idle, seq: null, fi: 0, ft: 0, loop: true, onEnd: null,
    x: 0, y: 0, tween: null, home: true,
    hover: false, onscreen: true,
    eyeOpen: 1, gazeX: 0, gazeY: 0, blinkAt: 0, blinkEnd: 0,
    lastActivity: 0, sleepAfter: 0, lastJump: -1e9, lastCelebrate: -1e9,
    nextPatrol: 0, nextQuip: 0, quipsLeft: 6, nextThink: 0,
    typingUntil: 0, zAt: 0, zN: 0, catNapSince: 0, petNote: false,
    patrol: null, lookAt: -1e9, lookX: 0, lookY: 0, screen: null, partyHold: false, queued: null
  };
  var L = null;                 // layout (sizes in css + device px)
  var rows = null, cellCtx = null, cache = {};     // rows[r] = { src, y }: where sheet row r can be copied from
  var stage, canvas, ctx, fx, bubble = null, bubbleTimers = [];
  var raf = 0, dirty = true, lastDecide = 0, snapTick = 0, snapCalm = 0;   // snapCalm: checks in a row that found nothing to fix
  var pointer = { x: -1e4, y: -1e4, t: -1e9 };
  var night = (function () { var h = new Date().getHours(); return h < 6; })();

  /* ---------- sprite resampling ---------- */

  // One cell of the sheet as ImageData. For the idle row the eyes are painted out:
  // they are redrawn as exact rectangles so both are always the same size.
  function cellData(a, col) {
    // only this one cell is ever copied out of the (already decoded) sheet
    cellCtx.clearRect(0, 0, CELL_W, CELL_H);
    var from = rows[a.row];
    cellCtx.drawImage(from.src, col * CELL_W, from.y, CELL_W, CELL_H, 0, 0, CELL_W, CELL_H);
    var d = cellCtx.getImageData(0, 0, CELL_W, CELL_H);
    if (a.eyes) {
      var p = d.data;
      var tops = a.eyes.tops, y0 = Math.floor(Math.min.apply(null, tops) + a.eyes.dy - a.eyes.h / 2 - 4),
          y1 = Math.ceil(Math.max.apply(null, tops) + a.eyes.dy + a.eyes.h / 2 + 4);
      for (var y = y0; y < y1; y++) {
        for (var x = 48; x < 145; x++) {
          if (x > 74 && x < 117) continue;
          var i = (y * CELL_W + x) * 4;
          if (p[i + 3] > 0) { p[i] = BODY[0]; p[i + 1] = BODY[1]; p[i + 2] = BODY[2]; p[i + 3] = 255; }
        }
      }
    }
    return d;
  }

  // for destination index i in [n0, n1): which source samples (and weights) fall under it
  function spans(n0, n1, a, b, lim) {
    var out = [];
    for (var i = n0; i < n1; i++) {
      var lo = a * i + b, hi = lo + a;
      var j0 = Math.max(0, Math.floor(lo)), j1 = Math.min(lim, Math.ceil(hi));
      var idx = [], w = [];
      for (var j = j0; j < j1; j++) {
        var ww = Math.min(j + 1, hi) - Math.max(j, lo);
        if (ww > 0) { idx.push(j); w.push(ww / a); }
      }
      out.push([idx, w]);
    }
    return out;
  }

  // Render one sprite frame at the exact device-pixel size of the stage.
  // The sheet is big soft-edged art (192 x 208 per cell) shown ~4x smaller, so how it is shrunk
  // decides how it looks. Per destination pixel: take the colour that covers most of it (crisp,
  // pixel-art edges; stable widths from frame to frame), and only fall back to an area average
  // where no colour has a majority or a thin detail (an eye line, the "!" mark, ERROR text)
  // would otherwise vanish. Deterministic, unlike GIF + image-rendering: pixelated.
  var bK = new Int32Array(48), bW = new Float32Array(48), bR = new Float32Array(48),
      bG = new Float32Array(48), bB = new Float32Array(48), bA = new Float32Array(48);

  function buildFrame(a, col, cx, gy) {
    var c = doc.createElement('canvas');
    c.width = L.pw; c.height = L.ph;
    var src = cellData(a, col).data;
    var ax = 1 / (L.P * a.s);
    var bx = cx - L.cpx * ax, by = gy - L.gpx * ax;
    var X0 = Math.max(0, Math.floor(-bx / ax)), X1 = Math.min(L.pw, Math.ceil((CELL_W - bx) / ax));
    var Y0 = Math.max(0, Math.floor(-by / ax)), Y1 = Math.min(L.ph, Math.ceil((CELL_H - by) / ax));
    var dw = X1 - X0, dh = Y1 - Y0;
    if (dw <= 0 || dh <= 0) return c;
    var sx = spans(X0, X1, ax, bx, CELL_W), sy = spans(Y0, Y1, ax, by, CELL_H);
    var g2 = c.getContext('2d');
    var out = g2.createImageData(dw, dh), od = out.data;
    var x, y, i, j, k, n, o, p, w, key, al, r, g, b;
    for (y = 0; y < dh; y++) {
      var iy = sy[y][0], wy = sy[y][1];
      for (x = 0; x < dw; x++) {
        var ix = sx[x][0], wx = sx[x][1];
        n = 1; bK[0] = 0; bW[0] = 0;              // bucket 0 = transparent
        var covered = 0;
        for (j = 0; j < iy.length; j++) {
          for (i = 0; i < ix.length; i++) {
            p = (iy[j] * CELL_W + ix[i]) * 4;
            w = wy[j] * wx[i];
            covered += w;
            al = src[p + 3];
            if (al < 12) { bW[0] += w; continue; }
            r = src[p]; g = src[p + 1]; b = src[p + 2];
            if (al < 250 && Math.abs(r - BODY[0]) + Math.abs(g - BODY[1]) + Math.abs(b - BODY[2]) < 96) {
              // the body's own soft edge: snap it to body or nothing so outlines stay hard
              if (al < 128) { bW[0] += w; continue; }
              al = 255;
            }
            key = 1 + (r >> 4) + ((g >> 4) << 4) + ((b >> 4) << 8) + ((al >> 5) << 12);
            for (k = 1; k < n; k++) if (bK[k] === key) break;
            if (k === n) { if (n === 48) k = n - 1; else { n++; bK[k] = key; bW[k] = bR[k] = bG[k] = bB[k] = bA[k] = 0; } }
            bW[k] += w; bR[k] += r * w; bG[k] += g * w; bB[k] += b * w; bA[k] += al * w;
          }
        }
        bW[0] += Math.max(0, 1 - covered);        // outside the cell counts as transparent
        var win = 0, detail = 0;
        for (k = 1; k < n; k++) if (bW[k] > bW[win]) win = k;
        for (k = 1; k < n; k++) {
          if (k === win) continue;
          r = bR[k] / bW[k]; g = bG[k] / bW[k]; b = bB[k] / bW[k];
          if (Math.abs(r - BODY[0]) + Math.abs(g - BODY[1]) + Math.abs(b - BODY[2]) > 60 && bW[k] > detail) detail = bW[k];
        }
        o = (y * dw + x) * 4;
        if (bW[win] >= 0.5 && detail < 0.3) {
          if (win) {
            od[o] = Math.round(bR[win] / bW[win]); od[o + 1] = Math.round(bG[win] / bW[win]);
            od[o + 2] = Math.round(bB[win] / bW[win]); od[o + 3] = Math.round(bA[win] / bW[win]);
          }
        } else {
          var R = 0, G = 0, B = 0, A = 0;       // premultiplied area average
          for (k = 1; k < n; k++) { al = bA[k] / bW[k] / 255; R += bR[k] * al; G += bG[k] * al; B += bB[k] * al; A += bW[k] * al; }
          if (A > 0.004) { od[o] = Math.round(R / A); od[o + 1] = Math.round(G / A); od[o + 2] = Math.round(B / A); od[o + 3] = Math.round(A * 255); }
        }
      }
    }
    g2.putImageData(out, X0, Y0);
    return c;
  }

  function frameCanvas(a, f) {
    var key = a.name + ':' + f;
    if (!cache[key]) {
      var col = (a.first || 0) + f;
      cache[key] = buildFrame(a, col, a.cx + (a.drift ? a.drift[f] : 0), a.gy);
    }
    return cache[key];
  }

  /* ---------- layout ---------- */

  function layout() {
    if (!img || !canvas) return false;
    var cs = getComputedStyle(img);
    var h = parseFloat(cs.height), w = parseFloat(cs.width);
    if (!(h > 8)) return false;
    var dpr = Math.min(win.devicePixelRatio || 1, 3);
    var k = h / CELL_H;
    var P = k * dpr;
    var pw = Math.ceil(STAGE_W * P), ph = Math.ceil(STAGE_H * P);
    var cpx = Math.round(STAGE_W / 2 * P), gpx = Math.round(GROUND * P);
    if (L && L.pw === pw && L.ph === ph && L.P === P) return true;
    L = { h: h, w: w, k: k, dpr: dpr, P: P, pw: pw, ph: ph, cpx: cpx, gpx: gpx, nudgeX: 0, nudgeY: 0 };
    cache = {};
    canvas.width = pw; canvas.height = ph;
    canvas.style.width = pw / dpr + 'px';
    canvas.style.height = ph / dpr + 'px';
    place();
    dirty = true;
    return true;
  }

  function place() {
    // idle pose lands exactly where the GIF stood: torso centre on BOX_CX, feet on BOX_GY
    canvas.style.left = (BOX_CX * L.k - L.cpx / L.dpr + L.nudgeX) + 'px';
    canvas.style.top = (BOX_GY * L.k - L.gpx / L.dpr + L.nudgeY) + 'px';
  }

  // Text is centred, so the box usually starts on a fractional pixel: nudge the canvas onto the
  // device-pixel grid, otherwise the browser resamples (blurs) it.
  // Only acts once the box has stopped moving (the hero animates in), and is re-checked now and then.
  var snapSeen = '';
  function snap() {
    if (!L || !C.home || C.hover || C.tween) { snapSeen = ''; return; }
    var t = getComputedStyle(link).transform;
    if (t && t !== 'none' && t !== 'matrix(1, 0, 0, 1, 0, 0)') { snapSeen = ''; return; }
    var r = canvas.getBoundingClientRect();
    var seen = r.left + ',' + (r.top + win.scrollY) + ',' + r.width;
    if (seen !== snapSeen) { snapSeen = seen; snapCalm = 0; return; }      // still settling: look again next time
    if (Math.abs(r.width - L.pw / L.dpr) > 0.05) return;      // an ancestor is scaling us: leave it
    var fxp = r.left * L.dpr, fyp = r.top * L.dpr;
    var ex = (fxp - Math.round(fxp)) / L.dpr, ey = (fyp - Math.round(fyp)) / L.dpr;
    snapCalm++;
    if (Math.abs(ex) > 0.01 || Math.abs(ey) > 0.01) {
      snapCalm = 0;
      L.nudgeX -= ex; L.nudgeY -= ey;
      place();
      snapSeen = '';
    }
  }

  function settle() {            // for when the loop is not running (resting / off-screen)
    [120, 400, 800, 1400, 2200, 3200].forEach(function (ms) { setTimeout(snap, ms); });
  }

  function setPos(x, y) {
    C.x = x; C.y = y;
    var d = L ? L.dpr : 1;
    stage.style.transform = (x || y) ? 'translate(' + Math.round(x * d) / d + 'px,' + Math.round(y * d) / d + 'px)' : '';
  }

  /* ---------- drawing ---------- */

  function draw() {
    dirty = false;
    if (!L) return;
    var a = C.anim, f = C.seq ? C.seq[C.fi][0] : C.fi;
    ctx.clearRect(0, 0, L.pw, L.ph);
    ctx.drawImage(frameCanvas(a, f), 0, 0);
    if (a.eyes) drawEyes(a, f);
  }

  function drawEyes(a, f) {
    var e = a.eyes, P = L.P * a.s;
    var ew = Math.max(1, Math.round(11.5 * P));
    var gap = Math.round(58 * P);
    var eh = Math.max(1, Math.round(e.h * P * (e.shut ? 1 : C.eyeOpen)));
    var cy = L.gpx - (a.gy - (e.tops[f] + e.dy)) * P;
    var gx = e.shut ? 0 : Math.round(C.gazeX * P), gyy = e.shut ? 0 : Math.round(C.gazeY * P);
    var xl = Math.round(L.cpx - gap / 2) - ew + gx;
    var top = Math.round(cy - eh / 2) + gyy;
    ctx.fillStyle = '#000';
    ctx.fillRect(xl, top, ew, eh);
    ctx.fillRect(xl + ew + gap, top, ew, eh);
  }

  /* ---------- animation plumbing ---------- */

  function play(name, o) {
    o = o || {};
    C.anim = ANIMS[name];
    C.seq = o.seq || null;
    C.fi = 0; C.ft = now();
    C.loop = !!o.loop;
    C.loops = o.loops || 0;
    C.onEnd = o.onEnd || null;
    dirty = true;
  }

  function frameMs() { return C.seq ? C.seq[C.fi][1] : C.anim.ms; }
  function frameCount() { return C.seq ? C.seq.length : C.anim.n; }

  function tweenTo(x, y, dur, o) {
    o = o || {};
    C.tween = { t0: now(), dur: Math.max(1, dur), x0: C.x, y0: C.y, x1: x, y1: y, arc: o.arc || 0, at: o.at || 0, mid: o.mid || null, done: o.done || null };
  }

  function setState(s) { C.state = s; C.since = now(); }

  // Clawd's current centre in viewport coordinates. His home box is measured at most about once
  // a second (and kept in page coordinates, so scrolling needs no new measurement).
  var home = null, homeAt = -1e9, scrollX0 = 0, scrollY0 = 0;
  win.addEventListener('scroll', function () { scrollX0 = win.scrollX; scrollY0 = win.scrollY; }, { passive: true });
  function measureHome() {
    var r = img.getBoundingClientRect();
    scrollX0 = win.scrollX; scrollY0 = win.scrollY;
    home = { x: r.left + r.width / 2 + scrollX0, y: r.top + r.height / 2 + scrollY0 };
    homeAt = now();
  }
  function centre() {
    if (!home || now() - homeAt > 1000) measureHome();
    return { x: home.x - scrollX0 + C.x, y: home.y - scrollY0 + C.y };
  }

  /* ---------- effects around Clawd ---------- */

  function fxPoint(px, py) {       // a point in box fractions -> css px inside the fx layer
    return { x: L.w * px, y: L.h * py };
  }

  function emitZ() {
    var p = fxPoint(0.8, 0.3), big = C.zN++ % 3 === 2;
    var dx = rand(9, 14), dy = -rand(20, 26);
    particle(fx, 'z', p.x, p.y, {
      unit: big ? 3 : 2, color: 'var(--ctp-subtext1)', dur: 2400,
      keyframes: stepped(14, function (u) {
        return { x: dx * u + Math.sin(u * 7) * 1.5, y: dy * u, o: u < 0.1 ? 0.5 : u > 0.7 ? Math.max(0, (1 - u) / 0.3) : 1 };
      })
    });
  }

  function confetti() {
    var p = fxPoint(0.5, 0.2);
    for (var i = 0; i < 14; i++) {
      (function (i, vx, up, spark) {
        var g = up + rand(10, 24);               // ends a little below where it started
        particle(fx, spark ? 'spark' : 'dot', p.x + rand(-5, 5), p.y + rand(-2, 3), {
          unit: spark ? 2 : 3,
          color: 'var(--ctp-' + (spark ? 'yellow' : CONFETTI[i % CONFETTI.length]) + ')',
          dur: rand(900, 1250), delay: rand(0, 80),
          keyframes: stepped(12, function (u) {
            return { x: vx * u, y: -up * 2 * u + (up + g) * u * u, o: u > 0.8 ? (1 - u) * 5 : 1 };
          })
        });
      })(i, rand(10, 46) * (i % 2 ? 1 : -1), rand(26, 50), i % 5 === 0);
    }
  }

  function clearBubble() {
    bubbleTimers.forEach(clearTimeout); bubbleTimers = [];
    if (bubble) { bubble.remove(); bubble = null; }
  }

  function say(text) {
    if (!C.ready || !lively() || !C.home || !C.onscreen || doc.hidden) return false;
    if (win.innerWidth < 600) return false;           // cramped on phones: stay quiet
    text = String(text).slice(0, 40);
    clearBubble();
    var b = doc.createElement('span'), body = doc.createElement('span'), tail = doc.createElement('span');
    b.className = 'pets-bubble'; body.className = 'pets-bubble-body'; tail.className = 'pets-bubble-tail';
    b.setAttribute('aria-hidden', 'true');
    body.textContent = text;
    b.appendChild(body); b.appendChild(tail);
    stage.appendChild(b);
    var r = b.getBoundingClientRect();
    if (r.right > win.innerWidth - 12) {
      b.classList.add('pets-bubble--flip');
      r = b.getBoundingClientRect();
    }
    if (r.left < 12 || r.top < 8) { b.remove(); return false; }
    bubble = b;
    // type it out, terminal style (width is reserved up front so the bubble doesn't grow)
    body.style.width = (body.offsetWidth + 1) + 'px';
    body.style.boxSizing = 'border-box';
    body.textContent = '';
    var i = 0;
    (function typeNext() {
      if (bubble !== b) return;
      body.textContent = text.slice(0, ++i);
      if (i < text.length) bubbleTimers.push(setTimeout(typeNext, 34));
    })();
    bubbleTimers.push(setTimeout(function () {
      if (bubble !== b) return;
      b.classList.add('pets-bubble--out');
      bubbleTimers.push(setTimeout(function () { if (bubble === b) clearBubble(); }, 160));
    }, 1500 + text.length * 75));
    return true;
  }

  /* ---------- behaviours ---------- */

  function idle() {
    setState('idle');
    C.eyeOpen = 1;
    C.blinkAt = now() + rand(1200, 3500);
    play('idle', { loop: true });
  }

  function jumpOnce(then) {
    C.lastJump = now();
    play('alert', { onEnd: then || idle });
  }

  function hoverJump() {
    setState('hover');
    C.lastJump = now();
    play('alert', { onEnd: function () { if (C.hover && lively()) hoverJump(); else idle(); } });
  }

  function drowse() {
    setState('drowsy');
    play('idle', { loop: true });
    C.eyeOpen = 0.43;
  }

  function sleep() {
    setState('sleep');
    clearBubble();
    C.zAt = now() + 700; C.zN = 0;
    play('sleep', { loop: true });
  }

  function wake(quiet) {
    var t = now();
    if (fx) fx.textContent = '';
    C.lastActivity = t;
    C.sleepAfter = rand(30000, 45000);
    C.catNapSince = 0;
    setState('react');
    jumpOnce(function () {
      idle();
      if (!quiet && C.quipsLeft > 0 && Math.random() < 0.45) { C.quipsLeft--; say(night ? "it's " + clock() + '. go to bed.' : pick(QUIPS_WAKE)); }
    });
  }

  function clock() {
    var d = new Date();
    return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }

  // Cat bumped into him / he was clicked. Same contract as the old window.triggerClawdJump.
  function startle(force) {
    if (!C.ready || !lively()) return;
    if (C.state === 'sleep' || C.state === 'drowsy') { wake(); return; }
    if (C.state !== 'idle' && C.state !== 'think') return;
    if (!force && now() - C.lastJump < 2500) return;
    setState('react');
    jumpOnce();
  }

  // a hop with a smooth arc: crouch -> airborne frame carried along a parabola -> land
  function hopTo(x, y, arc, dur, done, onAir) {
    play('hop', { seq: [[0, 110]], onEnd: function () {
      play('air', { loop: true });
      if (onAir) onAir();
      tweenTo(x, y, dur, { arc: arc, at: 0.62, mid: function () { play('fall', { loop: true }); }, done: function () {
        play('hop', { seq: [[3, 150]], onEnd: done });
      } });
    } });
  }

  function celebrate(line) {
    if (!C.ready || !lively()) return false;
    if (C.state === 'sleep' || C.state === 'drowsy') { wake(true); return true; }
    if (C.state !== 'idle' && C.state !== 'hover' && C.state !== 'type' && C.state !== 'think') return false;
    if (!C.home) return false;
    // A theme switch may run as a view transition, which shows a frozen picture of the page
    // until it ends: hold the party until the page is live again.
    if (root.classList.contains('m-theming')) {
      if (!C.partyHold) {
        C.partyHold = true;
        var tries = 0;
        (function wait() {
          if (root.classList.contains('m-theming') && tries++ < 25) { setTimeout(wait, 80); return; }
          C.partyHold = false;
          celebrate(line);
        })();
      }
      return true;
    }
    C.lastCelebrate = now();
    setState('react');
    hopTo(0, 0, L.h * 0.55, 480, function () {
      idle();
      if (line && C.quipsLeft > 0) { C.quipsLeft--; say(line); }
    }, confetti);
    return true;
  }

  function fail(line) {
    if (!C.ready || !lively()) return false;
    if (C.state === 'sleep' || C.state === 'drowsy') { wake(true); return true; }
    if ((C.state !== 'idle' && C.state !== 'type' && C.state !== 'think') || !C.home) return false;
    setState('react');
    clearBubble();
    play('error', { loop: true, loops: 2, onEnd: function () {
      jumpOnce(function () {
        idle();
        if (line && C.quipsLeft > 0) { C.quipsLeft--; say(line); }
      });
    } });
    return true;
  }

  // an idle fidget: anything more interesting (typing, a command result, a poke) cuts it short
  function think() {
    if (C.state !== 'idle' || !C.home) return false;
    setState('think');
    clearBubble();
    play('think', { seq: [[0, 200], [1, 200], [2, 220], [3, 260], [4, 360], [5, 360], [4, 360], [5, 360], [4, 360], [5, 420], [1, 140]], onEnd: idle });
    return true;
  }

  function startTyping() {
    setState('type');
    clearBubble();
    play('type', { loop: true });
  }

  /* ---------- patrol: hop down onto the terminal's top edge, run along it, come back ---------- */

  // Is this viewport point free of page content? (only the hero's own containers, or nothing)
  function freeAt(x, y) {
    if (x < 0 || y < 0 || x >= win.innerWidth || y >= win.innerHeight) return false;
    var el = doc.elementFromPoint(x, y);
    return !el || el === doc.body || el === root || el.contains(link);
  }

  // All geometry is read live, so this keeps working when the hero is laid out differently.
  // Plan A: the terminal sits right below him with nothing in between -> hop onto its top edge.
  // Plan B: otherwise a short stroll along his own baseline into the empty space beside him.
  function patrolPlan() {
    if (!L) return null;
    var B = img.getBoundingClientRect();
    if (B.width < 8 || B.top < 70 || B.bottom > win.innerHeight - 8) return null;
    var bx = B.left + B.width / 2;
    var feet = B.top + B.height * (BOX_GY / CELL_H);
    var inset = Math.max(30, L.w * 0.8);
    var term = doc.getElementById('terminal-window');
    var T = term && term.getBoundingClientRect();

    if (T && T.width >= 200) {
      var dy = T.top - feet;
      var lo = Math.max(T.left + inset, inset), hi = Math.min(T.right - inset, win.innerWidth - inset);
      var land = clamp(bx, lo, hi);
      var ok = dy >= 6 && dy <= 220 && T.top < win.innerHeight - 24 && hi - lo >= 80 && Math.abs(land - bx) <= 160;
      for (var y = feet + 6; ok && y < T.top - 3; y += 8) ok = freeAt(land, y) && freeAt(bx, y);
      if (ok) {
        var left = land - lo, right = hi - land;
        var dir = left >= right ? -1 : 1, room = Math.max(left, right);
        if (room >= 70) {
          var dist = clamp(room * rand(0.45, 0.95), 70, 460);
          // a first little hop inward, so he lands already on his way
          var first = (room - dist > 18 ? 18 : 0) * dir;
          var from = land - bx + first, far = from + dir * dist;
          // the cat may be napping on the same ledge: never run through it, sometimes go say hi
          var cat = win.oneko;
          if (cat && cat.visible && cat.anchored && Math.abs(cat.y - (T.top - 13)) < 26) {
            var stop = cat.x - bx - dir * (20 + L.w * 0.5);
            if ((stop - from) * dir > 0 && ((far - stop) * dir > 0 || Math.random() < 0.5)) far = stop;
            else if ((stop - from) * dir <= 0 && (cat.x - bx - from) * dir > -20) far = from;
          }
          return { dy: dy, land: from, far: far, dir: dir };
        }
      }
    }

    var yMid = B.top + B.height * 0.55, free = 0;
    var max = Math.min(200, win.innerWidth - 10 - L.w * 0.7 - B.right);
    for (var x = B.right + 6; x - B.right < max; x += 8) {
      if (!freeAt(x, yMid) || !freeAt(x, feet - 2)) break;
      free = x - B.right;
    }
    free -= L.w * 0.35;                      // keep his far arm clear of whatever stopped the scan
    if (free < 44) return null;
    return { dy: 0, land: 0, far: clamp(free * rand(0.6, 1), 44, 170), dir: 1, flat: true };
  }

  function canPatrol() {
    if (!C.home || C.hover || !C.onscreen || doc.hidden) return false;
    var ae = doc.activeElement;
    if (ae && ae.closest && ae.closest('#terminal-window') && /INPUT|TEXTAREA/.test(ae.tagName)) return false;
    if (finePointer && now() - pointer.t < 60000) {
      var c = centre();
      if (Math.hypot(pointer.x - c.x, pointer.y - c.y) < 150) return false;
    }
    return true;
  }

  function runTo(x, speed, done) {
    var d = Math.abs(x - C.x);
    play(x < C.x ? 'runL' : 'runR', { loop: true });
    tweenTo(x, C.y, d / speed * 1000, { done: done });
  }

  function patrol() {
    var p = patrolPlan();
    if (!p || !canPatrol()) return false;
    var speed = L.h * 1.25;                    // css px per second
    C.patrol = p; p.spooked = false; p.phase = 'down';
    C.home = false;
    setState('patrol');
    clearBubble();
    (p.flat ? function (go) { go(); } : function (go) { hopTo(p.land, p.dy, L.h * 0.35, 420, go); })(function () {
      p.phase = 'out';
      runTo(p.far, speed, function () {
        p.phase = 'look';
        C.eyeOpen = 1; C.blinkAt = now() + 500;
        play('idle', { seq: pause(rand(1300, 2600)), onEnd: function () { patrolHome(speed); } });
        var cat = win.oneko;
        if (cat && cat.startle && Math.hypot(cat.x - (centre().x), cat.y - centre().y) < 90) cat.startle();
      });
    });
    return true;
  }

  function pause(ms) {               // an idle sequence lasting about ms
    var seq = [], n = Math.max(1, Math.round(ms / 180));
    for (var i = 0; i < n; i++) seq.push([i % 6, 180]);
    return seq;
  }

  function patrolHome(speed) {
    var p = C.patrol;
    if (!p) return;
    p.phase = 'back';
    runTo(p.land, speed, function () {
      var end = function () {
        C.patrol = null; C.home = true;
        setPos(0, 0);
        C.nextPatrol = now() + rand(50000, 90000);
        idle();
      };
      p.phase = 'up';
      if (p.flat) end(); else hopTo(0, 0, L.h * 0.12 + p.dy * 0.4, 460, end);
    });
  }

  function spook() {
    var p = C.patrol;
    if (!p || p.spooked || (p.phase !== 'out' && p.phase !== 'look')) return;
    p.spooked = true;
    C.tween = null;
    p.phase = 'spooked';
    jumpOnce(function () { patrolHome(L.h * 2.2); });
  }

  function snapHome() {
    C.tween = null; C.patrol = null; C.home = true;
    setPos(0, 0);
    if (C.state === 'patrol') idle();
  }

  /* ---------- the brain: runs a few times a second while Clawd is idle-ish ---------- */

  function catNear(limit) {
    var cat = win.oneko;
    if (!cat || !cat.visible) return null;
    var c = centre();
    var d = Math.hypot(cat.x - c.x, cat.y - c.y);
    return d < limit ? { cat: cat, d: d, c: c } : null;
  }

  function decide(t) {
    switch (C.state) {
      case 'idle':
        if (C.hover && C.home) return hoverJump();
        if (t < C.typingUntil && C.home && !C.screen) return startTyping();
        if (t - C.since < 400) return;
        if (C.queued) {                              // something asked for while he was busy
          var q = C.queued; C.queued = null;
          if (t < q.until && act(q.what)) return;
        }
        var near = catNear(150);
        if (near && near.cat.state === 'sleeping') { if (!C.catNapSince) C.catNapSince = t; } else C.catNapSince = 0;
        if (t - C.lastActivity > C.sleepAfter || (C.catNapSince && t - C.catNapSince > 5000 && t - C.lastJump > 8000 && t - C.lastActivity > 6000)) return drowse();
        if (C.screen) return;                        // a game is on: sit still and watch
        if (t > C.nextPatrol && t - C.since > 3000) {
          if (patrol()) return;
          C.nextPatrol = t + 8000;
        }
        if (t > C.nextQuip && t - C.since > 2500 && C.quipsLeft > 0 && C.home) {
          C.nextQuip = t + rand(70000, 150000);
          if (say(nextQuip())) C.quipsLeft--;
          return;
        }
        if (t > C.nextThink && t - C.since > 4000 && C.home) {
          C.nextThink = t + rand(60000, 120000);
          return think();
        }
        return;
      case 'drowsy':
        if (C.hover || C.lastActivity > C.since + 150) { C.lastActivity = t; return idle(); }   // stirred: stay up
        // nod off: eyes half shut, a last look, then out
        var e = t - C.since;
        C.eyeOpen = e < 900 ? 0.43 : e < 1350 ? 1 : 0.43;
        dirty = true;
        if (e > 2100) return sleep();
        return;
      case 'type':
        if (t > C.typingUntil) return idle();
        return;
      case 'think':
        if (C.hover) return hoverJump();
        if (t < C.typingUntil && !C.screen) return startTyping();
        return;
    }
  }

  var quipBag = [];
  function nextQuip() {
    if (!quipBag.length) quipBag = QUIPS.slice().sort(function () { return Math.random() - 0.5; });
    return quipBag.pop();
  }

  /* ---------- main loop ---------- */

  function step(t) {
    // sprite frames
    if (t - C.ft > 1200) C.ft = t;                  // came back from a pause: don't fast-forward
    var guard = 0;
    while (t - C.ft >= frameMs() && guard++ < 8) {
      C.ft += frameMs();
      C.fi++;
      dirty = true;
      if (C.fi >= frameCount()) {
        if (C.loop && !(C.loops && --C.loops === 0)) { C.fi = 0; }
        else {
          C.fi = frameCount() - 1;
          var cb = C.onEnd; C.onEnd = null;
          if (cb) { cb(); break; }
          C.loop = true; C.fi = 0;                  // nothing queued: keep breathing
        }
      }
    }

    // movement
    var tw = C.tween;
    if (tw) {
      var u = clamp((t - tw.t0) / tw.dur, 0, 1);
      var x = tw.x0 + (tw.x1 - tw.x0) * u;
      var y = tw.y0 + (tw.y1 - tw.y0) * u - tw.arc * 4 * u * (1 - u);
      setPos(x, y);
      if (tw.mid && u >= tw.at) { var mid = tw.mid; tw.mid = null; mid(); }
      if (u >= 1) { C.tween = null; if (tw.done) tw.done(); }
    }

    // eyes: blink + look toward the pointer (or the cat when the pointer is quiet)
    if (C.anim === ANIMS.idle && (C.state === 'idle' || C.state === 'patrol')) {
      if (t > C.blinkAt) { C.blinkEnd = t + 110; C.blinkAt = t + (Math.random() < 0.18 ? 260 : rand(2400, 6200)); }
      var open = t < C.blinkEnd ? 0.43 : 1;
      if (open !== C.eyeOpen) { C.eyeOpen = open; dirty = true; }
      if (t - C.lookAt > 110) {                     // where to look: re-read a few times a second
        C.lookAt = t;
        var target = null;
        if (finePointer && t - pointer.t < 4000) target = pointer;
        else { var n = catNear(320); if (n) target = { x: n.cat.x, y: n.cat.y }; }
        C.lookX = C.lookY = 0;
        if (target) {
          var c = centre();
          var dx = target.x - c.x, dy = target.y - c.y, d = Math.hypot(dx, dy) || 1;
          var amt = clamp(d / 120, 0, 1);
          C.lookX = dx / d * 9 * amt; C.lookY = dy / d * 5 * amt;
        }
      }
      var ngx = C.gazeX + (C.lookX - C.gazeX) * 0.18, ngy = C.gazeY + (C.lookY - C.gazeY) * 0.18;
      if (Math.round(ngx * L.P) !== Math.round(C.gazeX * L.P) || Math.round(ngy * L.P) !== Math.round(C.gazeY * L.P)) dirty = true;
      C.gazeX = ngx; C.gazeY = ngy;
    }

    // sleeping: z z z, and wake when the pointer comes close
    if (C.state === 'sleep') {
      if (t > C.zAt) { C.zAt = t + 1500; emitZ(); }
      if (C.hover) wake();
    }

    if (C.state === 'patrol' && finePointer && t - pointer.t < 1500) {
      var pc = centre();
      if (Math.hypot(pointer.x - pc.x, pointer.y - pc.y) < 70) spook();
    }

    if (t - lastDecide > 200) { lastDecide = t; decide(t); if (++snapTick % (snapCalm > 3 ? 15 : 2) === 0) snap(); }
    if (dirty) draw();
  }

  function loop() {
    raf = 0;
    if (!shouldRun()) return;
    step(now());            // one clock for everything (frame times are stamped with now() too)
    raf = win.requestAnimationFrame(loop);
  }

  function shouldRun() { return C.ready && C.state !== 'pose' && lively() && !doc.hidden && (C.onscreen || !C.home); }

  function kick() {
    if (!C.ready) return;
    if (shouldRun()) {
      if (C.state === 'rest' || C.state === 'boot') { idle(); C.lastActivity = now(); }
      if (!raf) raf = win.requestAnimationFrame(loop);
    } else if (!lively()) {
      rest();
    }
  }

  // Pets off, or the visitor prefers reduced motion: a still, sleeping Clawd. He opens his
  // eyes while hovered/focused, and that is all.
  function rest() {
    if (!C.ready) return;
    if (raf) { win.cancelAnimationFrame(raf); raf = 0; }
    C.tween = null; C.patrol = null; C.home = true;
    setPos(0, 0);
    clearBubble();
    if (fx) fx.textContent = '';
    C.state = 'rest';
    C.gazeX = C.gazeY = 0; C.eyeOpen = 1;
    if (C.hover) { C.anim = ANIMS.idle; C.seq = null; C.fi = 4; }
    else { C.anim = ANIMS.sleep; C.seq = null; C.fi = 0; }
    draw();
  }

  /* ---------- wiring ---------- */

  function onPointer(e) {
    pointer.x = e.clientX; pointer.y = e.clientY; pointer.t = now();
    C.lastActivity = pointer.t;
    // asleep: the pointer coming close (or a tap nearby) wakes him with a start
    if (C.state === 'sleep' && C.onscreen && (finePointer || e.type === 'pointerdown')) {
      var c = centre();
      if (Math.hypot(pointer.x - c.x, pointer.y - c.y) < 110) wake();
    }
  }

  function activity() { C.lastActivity = now(); }

  function watchTerminal() {
    var term = doc.getElementById('terminal-window');
    var out = doc.getElementById('terminal-output');
    if (!term) return;
    var awaiting = 0, added = [], timer = 0, explicit = false;

    function react(ok) {
      C.typingUntil = 0;
      if (!ok) fail(Math.random() < 0.5 ? pick(QUIPS_ERR) : null);
      else if (now() - C.lastCelebrate > 9000) celebrate(Math.random() < 0.35 ? pick(QUIPS_OK) : null);
    }

    // The terminal says how each user-entered command went ('terminal:command', detail.ok) and
    // when a full-screen program (snake, matrix) is up ('terminal:screen', detail.mode).
    // Once such an event has been seen, the DOM-reading fallback below stays out of it.
    doc.addEventListener('terminal:command', function (e) {
      explicit = true;
      clearTimeout(timer); awaiting = 0; added = [];
      C.lastActivity = now();
      react(!(e.detail && e.detail.ok === false));
    });
    doc.addEventListener('terminal:screen', function (e) {
      explicit = true;
      C.screen = (e.detail && e.detail.mode) || null;
      if (C.screen) { C.typingUntil = 0; clearBubble(); }
    });

    term.addEventListener('input', function (e) {
      if (!e.target || !/INPUT|TEXTAREA/.test(e.target.tagName)) return;
      var t = now();
      C.lastActivity = t;
      if (C.state === 'sleep' || C.state === 'drowsy') { wake(true); return; }
      C.typingUntil = t + 1300;
    });
    term.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' || !e.target || !/INPUT|TEXTAREA/.test(e.target.tagName)) return;
      if (!String(e.target.value || '').trim()) return;
      awaiting = now(); added = [];
      C.typingUntil = 0;
    }, true);
    term.addEventListener('click', function (e) {          // clickable command chips
      if (e.target && e.target.closest && e.target.closest('[data-run]')) { awaiting = now(); added = []; }
    }, true);
    term.addEventListener('focusin', function (e) {
      if (!e.target || !/INPUT|TEXTAREA/.test(e.target.tagName)) return;
      C.nextThink = Math.min(C.nextThink, now() + 2500);
    });

    if (!out || !win.MutationObserver) return;
    new MutationObserver(function (muts) {
      if (explicit || !awaiting || now() - awaiting > 4000) return;
      muts.forEach(function (m) { for (var i = 0; i < m.addedNodes.length; i++) added.push(m.addedNodes[i]); });
      if (!added.length) return;
      clearTimeout(timer);
      timer = setTimeout(function () {
        if (explicit) return;
        // Read the result the way a person would: error wording, or output that is mostly red.
        // (Nothing here depends on how the terminal is implemented.)
        var text = '', redLen = 0, flagged = false;
        added.forEach(function (n) {
          if (n.nodeType === 1) {
            text += ' ' + n.textContent;
            if (n.matches('.tp-red') || n.querySelector('.tp-red')) flagged = true;
            var marked = (n.matches('[style*="ctp-red"], [class*="error"]') ? [n] : []).concat(
              [].slice.call(n.querySelectorAll('[style*="ctp-red"], [class*="error"]')));
            marked.forEach(function (m) { if (!marked.some(function (o) { return o !== m && o.contains(m); })) redLen += m.textContent.trim().length; });
          } else if (n.nodeType === 3) text += ' ' + n.nodeValue;
        });
        awaiting = 0; added = [];
        var len = text.replace(/s+/g, ' ').trim().length;
        var bad = flagged || (redLen >= 12 && redLen >= len * 0.5) ||
          /command not found|permission denied|no such file|unknown command|not recognized/i.test(text);
        react(!bad);
      }, 140);
    }).observe(out, { childList: true, subtree: true });
  }

  function watchTheme() {
    if (!win.MutationObserver) return;
    var last = root.getAttribute('data-theme');
    new MutationObserver(function () {
      // the command palette previews flavours while you arrow through them: not a real change yet
      if (root.classList.contains('cmdk-previewing')) return;
      var cur = root.getAttribute('data-theme');
      if (cur === last) return;
      last = cur;
      if (!C.ready || !lively() || !C.onscreen) return;
      if (now() - C.lastCelebrate < 2500 || C.partyHold) return;     // once per change
      celebrate(cur === 'latte' && Math.random() < 0.5 ? 'my eyes!' : null);
    }).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  }

  // Nothing here is on the page's critical path: the GIF mascot is already showing. Wait for the
  // page to load and the hero entrance to finish, then for an idle moment; decode the sheet off
  // the main thread; resample frames one at a time (first use, or idle time).
  function whenCalm(fn) {
    var fired = false;
    var go = function () {
      if (fired) return;
      fired = true;
      if (win.requestIdleCallback) win.requestIdleCallback(fn, { timeout: 1500 }); else setTimeout(fn, 200);
    };
    var settled = function () { return !root.classList.contains('motion') || root.classList.contains('m-hero-done'); };
    var start = function () {
      if (settled() || !win.MutationObserver) return go();
      var mo = new MutationObserver(function () { if (settled()) { mo.disconnect(); go(); } });
      mo.observe(root, { attributes: true, attributeFilter: ['class'] });
      setTimeout(function () { mo.disconnect(); go(); }, 4500);
    };
    if (doc.readyState === 'complete') start(); else win.addEventListener('load', start, { once: true });
  }

  function initClawd() {
    if (!link || !img || !doc.createElement('canvas').getContext) return;
    whenCalm(loadSheet);
  }

  function loadSheet() {
    var url = base + 'clawd-sprite.webp?v=' + VERSION;
    var ROWS = 9;
    var use = function (list) {
      try {
        var cc = doc.createElement('canvas');
        cc.width = CELL_W; cc.height = CELL_H;
        cellCtx = cc.getContext('2d', { willReadFrequently: true });
        rows = list;
        cellCtx.drawImage(rows[0].src, 0, rows[0].y, 1, 1, 0, 0, 1, 1);
        cellCtx.getImageData(0, 0, 1, 1);             // throws if the sheet is not readable
        mount();
      } catch (e) { /* keep the GIF mascot */ }
    };
    var viaImg = function () {                        // older browsers: one decoded <img>, rows by offset
      var im = new Image();
      im.decoding = 'async';
      im.onload = function () {
        var ready = function () {
          var list = [];
          for (var r = 0; r < ROWS; r++) list.push({ src: im, y: r * CELL_H });
          use(list);
        };
        if (im.decode) im.decode().then(ready, ready); else ready();
      };
      im.src = url;
    };
    if (!(win.createImageBitmap && win.fetch)) return viaImg();
    // Decode off the main thread, one sheet row at a time, so no later draw ever has to touch
    // (or upload) the whole 1536 x 1872 image at once.
    win.fetch(url).then(function (r) { if (!r.ok) throw 0; return r.blob(); }).then(function (blob) {
      var list = [];
      var next = function (r) {
        if (r === ROWS) return list;
        return win.createImageBitmap(blob, 0, r * CELL_H, CELL_W * 8, CELL_H).then(function (bmp) {
          list.push({ src: bmp, y: 0 });
          return next(r + 1);
        });
      };
      return next(0);
    }).then(use, viaImg);
  }

  // A little later, in idle time and one frame per callback, build the frames he is most likely
  // to need next (breathing, the hover jump, falling asleep). Every other frame is built the
  // first time it is shown (a few ms).
  function prewarm() {
    if (!win.requestIdleCallback) return;
    var stamp = L, list = [];
    ['idle', 'alert', 'sleep'].forEach(function (n) {
      for (var f = 0; f < ANIMS[n].n; f++) list.push([ANIMS[n], f]);
    });
    var next = function () {
      if (L !== stamp || !list.length) return;        // resized: relayout starts a new pass
      var it = list.shift();
      if (!cache[it[0].name + ':' + it[1]]) frameCanvas(it[0], it[1]);
      if (list.length) win.requestIdleCallback(next, { timeout: 5000 });
    };
    setTimeout(function () { win.requestIdleCallback(next, { timeout: 5000 }); }, 2500);
  }

  function mount() {
    stage = doc.createElement('span');
    stage.className = 'pets-stage';
    stage.setAttribute('aria-hidden', 'true');
    canvas = doc.createElement('canvas');
    canvas.className = 'pets-clawd';
    ctx = canvas.getContext('2d');
    fx = doc.createElement('span');
    fx.className = 'pets-fx';
    stage.appendChild(canvas); stage.appendChild(fx);
    link.appendChild(stage);
    if (!layout()) { stage.remove(); return; }

    var t = now();
    C.ready = true;
    C.lastActivity = t;
    C.sleepAfter = night ? rand(9000, 14000) : rand(30000, 45000);
    C.nextPatrol = t + rand(16000, 26000);
    C.nextQuip = t + rand(38000, 60000);
    C.nextThink = t + rand(70000, 120000);
    C.hover = link.matches(':hover');

    if (lively()) idle(); else rest();
    draw();
    link.classList.add('pets-live');                  // hides the GIF now that the canvas is painted

    // the old global hook oneko.js calls when the cat bumps into Clawd
    win.triggerClawdJump = function (force) { startle(!!force); };

    link.addEventListener('mouseenter', function () { C.hover = true; activity(); if (!lively()) rest(); });
    link.addEventListener('mouseleave', function () { C.hover = false; if (!lively()) rest(); });
    link.addEventListener('focus', function () { if (link.matches(':focus-visible')) { C.hover = true; if (!lively()) rest(); } });
    link.addEventListener('blur', function () { C.hover = link.matches(':hover'); if (!lively()) rest(); });
    link.addEventListener('click', function () { startle(true); });

    doc.addEventListener('pointermove', onPointer, { passive: true });
    doc.addEventListener('pointerdown', onPointer, { passive: true });
    doc.addEventListener('keydown', activity, { passive: true });
    win.addEventListener('scroll', activity, { passive: true });

    doc.addEventListener('visibilitychange', function () { if (!doc.hidden) kick(); });
    if (win.IntersectionObserver) {
      new IntersectionObserver(function (es) {
        C.onscreen = es[es.length - 1].isIntersecting;
        if (!C.onscreen && !C.home) snapHome();
        kick();
      }, { rootMargin: '80px' }).observe(link);
    }
    var relayout = function () {
      if (!C.home) snapHome();
      if (L) { L.nudgeX = 0; L.nudgeY = 0; place(); }
      var before = L;
      layout();
      if (!lively()) rest(); else draw();
      settle();
      if (L !== before) prewarm();
    };
    var rz = 0;
    win.addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(relayout, 120); });
    if (win.ResizeObserver) new ResizeObserver(function () { clearTimeout(rz); rz = setTimeout(relayout, 120); }).observe(img);
    if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(settle);
    settle();

    watchTerminal();
    watchTheme();
    kick();
    prewarm();
  }

  /* ------------------------------------------------------------
     The cat
     ------------------------------------------------------------ */
  doc.addEventListener('oneko:pet', function (e) {
    var d = e.detail || {};
    hearts(d.x, d.y);
    if (C.ready && lively() && C.state === 'idle' && C.home && d.count >= 3 && !C.petNote) {
      C.petNote = true;
      setTimeout(function () { if (C.state === 'idle') say('…me next?'); }, 700);
    }
  });

  /* ------------------------------------------------------------
     On / off
     ------------------------------------------------------------ */
  var toggleBtn = null;

  function syncToggle() {
    if (!toggleBtn) return;
    toggleBtn.setAttribute('aria-pressed', String(enabled));
    var val = toggleBtn.querySelector('.pets-toggle-val');
    val.textContent = !enabled ? 'asleep' : mqReduce.matches ? 'resting' : 'awake';
    // the accessible name starts with the visible label (WCAG 2.5.3), then says what pressing does
    toggleBtn.setAttribute('aria-label', '~/pets ' + val.textContent + ' — ' +
      (enabled ? 'put Clawd and the cat to sleep' : 'wake Clawd and the cat'));
    toggleBtn.title = !enabled ? 'Wake Clawd and the cat'
      : mqReduce.matches ? 'Resting because your system asks for reduced motion' : 'Let Clawd and the cat sleep';
  }

  function set(on) {
    on = !!on;
    var was = lively();
    enabled = on;
    try { localStorage.setItem(STORE_KEY, on ? 'on' : 'off'); } catch (e) {}
    root.setAttribute('data-pets', on ? 'on' : 'off');
    syncToggle();
    doc.dispatchEvent(new CustomEvent('pets:change', { detail: { enabled: on } }));
    if (!C.ready) return;
    if (lively() && !was) { C.state = 'sleep'; C.lastActivity = now(); if (!raf) raf = win.requestAnimationFrame(loop); wake(true); }
    else if (!lively()) rest();
  }

  function buildToggle() {
    toggleBtn = doc.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'pets-toggle';
    toggleBtn.innerHTML = '<span class="pets-toggle-dot" aria-hidden="true"></span><span>~/pets</span><span class="pets-toggle-val"></span>';
    toggleBtn.addEventListener('click', function () { set(!enabled); });
    // Where it lives: an explicit [data-pets-slot] if the page has one, else next to the
    // footer's "back to top" control, else on its own line at the end of the footer.
    var footer = doc.querySelector('footer');
    var slot = doc.querySelector('[data-pets-slot]');
    var bar = footer && footer.querySelector('.footer-bottom');
    if (slot) {
      slot.appendChild(toggleBtn);
    } else if (bar) {
      toggleBtn.classList.add('pets-toggle--inline');
      bar.insertBefore(toggleBtn, bar.querySelector('.footer-top'));
    } else if (footer) {
      var wrap = doc.createElement('div');
      wrap.className = 'pets-toggle-row';
      wrap.appendChild(toggleBtn);
      footer.appendChild(wrap);
    } else {
      toggleBtn.classList.add('pets-toggle--floating');
      doc.body.appendChild(toggleBtn);
    }
    syncToggle();
  }

  var onReduce = function () {
    syncToggle();
    if (!C.ready) return;
    if (lively()) { C.state = 'rest'; kick(); } else rest();
  };
  if (mqReduce.addEventListener) mqReduce.addEventListener('change', onReduce);
  else if (mqReduce.addListener) mqReduce.addListener(onReduce);

  root.setAttribute('data-pets', enabled ? 'on' : 'off');

  win.Pets = {
    get enabled() { return enabled; },
    set: set,
    toggle: function () { set(!enabled); return enabled; },
    say: say,
    hearts: hearts,
    clawd: {
      get state() { return C.state; },
      get ready() { return C.ready; },
      // debugging aid: freeze on one frame of one animation, e.g. pose('alert', 3); pose() resumes
      pose: function (name, f) {
        if (!C.ready) return false;
        if (!name) { C.state = 'rest'; kick(); return true; }
        if (!ANIMS[name]) return false;
        if (raf) { win.cancelAnimationFrame(raf); raf = 0; }
        C.state = 'pose'; C.eyeOpen = 1; C.gazeX = C.gazeY = 0; C.anim = ANIMS[name]; C.seq = null; C.fi = (f || 0) % ANIMS[name].n;
        draw();
        return true;
      },
      // Returns true when it started, 'queued' when he is busy (typing, mid-reaction, on patrol):
      // the request then runs the next time he is idle, if that is within ~8 s (latest wins).
      do: function (what) {
        if (!C.ready || !lively()) return false;
        var done = act(what);
        if (done) { C.queued = null; return done; }
        if (C.state !== 'idle' && /^(sleep|celebrate|error|think|patrol)$/.test(what)) {
          C.queued = { what: what, until: now() + 8000 };
          return 'queued';
        }
        return false;
      }
    }
  };

  function act(what) {
    switch (what) {
      case 'sleep': if (C.home && C.state === 'idle') { drowse(); return true; } return false;
      case 'wake': if (C.state === 'sleep' || C.state === 'drowsy') { wake(); return true; } return false;
      case 'jump': startle(true); return true;
      case 'celebrate': return celebrate();
      case 'error': return fail();
      case 'think': return think();
      case 'patrol': return C.state === 'idle' ? patrol() : false;
    }
    return false;
  }

  function boot() {
    buildToggle();
    initClawd();
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
