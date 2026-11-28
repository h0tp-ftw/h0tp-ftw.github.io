/*
 * living-bg.js — the living background.
 *
 * One fixed WebGL canvas inside .background-animation draws slow sheets of
 * "liquid silk" in the current Catppuccin flavour, with film grain, a soft
 * vignette and a sparse starfield. It eases toward the pointer, calms down once
 * you scroll past the hero, and cross-fades when the theme changes.
 *
 * Colours are read from the --ctp-* CSS variables at runtime; nothing is hard-coded.
 * Text contrast is protected inside the shader: a luminance limiter derived from
 * the flavour's text colours keeps the field at or beyond WCAG AA behind body text.
 *
 * Degrades gracefully: no WebGL / lost context / software renderer -> the pure-CSS
 * gradient in living-bg.css (or one still frame); prefers-reduced-motion -> a
 * single still frame; hidden tab -> paused.
 *
 * Turn it off:  localStorage.setItem('living-bg', 'off')   (or ?living-bg=off)
 * Debug hook:   window.__livingBg  (setTime, play, pause, info, ...)
 */
(() => {
  'use strict';

  const host = document.querySelector('.background-animation');
  if (!host || host.querySelector('canvas.living-bg')) return;

  // ---- switches -----------------------------------------------------------
  let mode = '';
  try {
    mode = new URLSearchParams(location.search).get('living-bg') || localStorage.getItem('living-bg') || '';
  } catch (_) { /* storage can be unavailable */ }
  if (mode === 'off') return;

  const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const smallQuery = window.matchMedia('(max-width: 768px), (pointer: coarse)');
  const root = document.documentElement;

  // ---- tuning -------------------------------------------------------------
  const START_TIME = 296;         // the first frame is a composed one, not a random one
  const THEME_FADE_MS = 900;
  const INTRO_MS = 2200;
  const MAX_PIXELS = 1.3e6;       // internal resolution budget (desktop)
  const MAX_PIXELS_SMALL = 0.5e6; // phones / touch
  const AA = 4.75;                // contrast target behind text (WCAG AA is 4.5; the rest is margin for grain)
  const PALETTE = ['mauve', 'pink', 'blue', 'lavender', 'teal'];

  // ---- shaders ------------------------------------------------------------
  const VERT = 'attribute vec2 aPos; void main(){ gl_Position = vec4(aPos, 0.0, 1.0); }';

  const FRAG = `
#ifdef DERIV
#extension GL_OES_standard_derivatives : enable
#define FW(x) fwidth(x)
#else
#define FW(x) (3.0 / uRes.y)
#endif
precision highp float;

uniform vec2  uRes;      // drawing buffer size in px
uniform float uPx;       // buffer px per CSS px
uniform float uTime;
uniform vec3  uPointer;  // xy: eased pointer in field space, z: presence 0..1
uniform float uScroll;   // scroll offset, in viewport heights
uniform float uCalm;     // 0 at the hero -> 1 once scrolled past it
uniform float uHero;     // where the hero ends, as a fraction of the viewport from the top
uniform vec4  uQuiet[3]; // boxes (x0, y0, x1, y1; viewport fractions from the top-left) holding small text on the bare background
uniform float uQuietLim[3]; // the ceiling each of those boxes needs for its own text colour
uniform float uIntro;    // 0 -> 1 entrance
uniform float uLight;    // 0 dark flavour, 1 light flavour
uniform vec2  uLimit;    // luminance ceiling (dark) / darkness ceiling (light): x hero, y calm
uniform float uGrain;    // grain seed (changes per frame, constant when still)
uniform vec3  uBase;     // page colour        (linear)
uniform vec3  uDeep;     // crust              (linear)
uniform vec3  uInk;      // text colour        (linear)
uniform vec3  uPal[5];   // mauve, pink, blue, lavender, teal (linear)

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
// gradient noise, roughly -0.7..0.7
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = dot(hash22(i) * 2.0 - 1.0, f);
  float b = dot(hash22(i + vec2(1.0, 0.0)) * 2.0 - 1.0, f - vec2(1.0, 0.0));
  float c = dot(hash22(i + vec2(0.0, 1.0)) * 2.0 - 1.0, f - vec2(0.0, 1.0));
  float d = dot(hash22(i + vec2(1.0, 1.0)) * 2.0 - 1.0, f - vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

vec3 palette(float x) {
  x = fract(x) * 5.0;
  vec3 c = mix(uPal[0], uPal[1], smoothstep(0.0, 1.0, x));
  c = mix(c, uPal[2], smoothstep(1.0, 2.0, x));
  c = mix(c, uPal[3], smoothstep(2.0, 3.0, x));
  c = mix(c, uPal[4], smoothstep(3.0, 4.0, x));
  c = mix(c, uPal[0], smoothstep(4.0, 5.0, x));
  return c;
}

// soft ceiling: ~linear below 0.7, never above 1
float knee(float x) {
  float x2 = x * x;
  return x / sqrt(sqrt(1.0 + x2 * x2));
}

vec3 rich(vec3 c) {
  float l = dot(c, LUMA);
  return max(mix(vec3(l), c, 1.0 + 1.0 * (1.0 - uLight)), 0.0);
}

// sparse twinkling dust, one candidate per grid cell
float stars(vec2 px, float cell, float seed, float t) {
  vec2 g = px / cell;
  vec2 id = floor(g);
  vec2 h = hash22(id + seed);
  float pick = step(0.66, hash12(id * 1.7 + seed + 3.1));
  vec2 d = (fract(g) - (0.15 + 0.7 * h)) * cell;
  float r = mix(0.55, 1.25, h.x * h.y) * uPx;
  float tw = 0.55 + 0.45 * sin(t * (0.6 + 1.6 * h.y) + h.x * 40.0);
  return pick * tw * exp(-dot(d, d) / (r * r));
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  vec2 uv = frag / uRes;
  float aspect = uRes.x / uRes.y;
  vec2 p = (frag - 0.5 * uRes) / uRes.y;      // y: -0.5..0.5, up is +
  // portrait screens: zoom out a little so the composition still reads
  p *= mix(1.0, 0.72, smoothstep(1.0, 0.55, aspect));

  float t = uTime;
  float presence = uPointer.z;
  vec2 m = uPointer.xy;

  // the pointer gently gathers the fabric toward itself
  vec2 toM = m - p;
  float near = exp(-dot(toM, toM) / 0.10) * presence;
  p += toM * near * 0.14;

  vec2 pf = p;
  pf.y -= uScroll * 0.16;                     // slow parallax against the page

  float energy = uIntro * mix(1.0, 0.7, uCalm);
  // Only the hero (big type, its own panels) gets the generous ceiling; everything
  // below its edge — wherever that is on screen right now — gets the strict one.
  float strict = smoothstep(uHero - 0.24, uHero, 1.0 - uv.y);
  float lim = mix(uLimit.x, uLimit.y, strict);
  // Small text sitting on the bare background inside the hero gets a soft-edged calm pool
  // behind it, only as calm as its own colour needs — the drama stays everywhere else.
  vec2 tp = vec2(uv.x, 1.0 - uv.y);
  float pool = 0.0;
  for (int i = 0; i < 3; i++) {
    vec4 r = uQuiet[i];
    vec2 dd = abs(tp - 0.5 * (r.xy + r.zw)) - 0.5 * (r.zw - r.xy);
    dd.x *= aspect;
    float k = step(r.x, r.z - 1e-4) * (1.0 - smoothstep(0.0, 0.17, length(max(dd, 0.0))));
    lim = mix(lim, min(lim, uQuietLim[i]), k);
    pool = max(pool, k);
  }
  strict = max(strict, pool);   // the hairline rim light also steps aside there

  // ---- ground -------------------------------------------------------------
  float g0 = noise(pf * 0.55 + vec2(t * 0.012, -t * 0.009));
  float g1 = noise(pf * 0.95 + vec2(-t * 0.010, t * 0.014) + 7.3);
  float lift = smoothstep(-0.55, 0.6, g0 + 0.4 * g1);
  vec3 haze = palette(0.18 + 0.35 * g1 + 0.02 * t);

  vec3 colD = mix(uDeep * 0.6, uBase * 0.75, 0.1 + 0.6 * lift);
  colD += rich(haze) * (0.03 * lift * energy);
  vec3 colL = mix(uBase, vec3(1.0), 0.6 * lift);
  colL = mix(colL, haze, 0.07 * (1.0 - lift) * energy);

  // ---- silk sheets --------------------------------------------------------
  vec3 rim = vec3(0.0);
  for (int i = 0; i < SHEETS; i++) {
    float fi = float(i);
    vec2 q = pf + m * presence * (0.012 + 0.009 * fi);
    float ang = -0.52 + 0.23 * fi;
    float warp = noise(vec2(q.x * 0.48 + fi * 3.71 + t * 0.021, q.y * 0.42 - fi * 1.93 - t * 0.017)) * 1.05
               + noise(vec2(q.x * 1.15 - fi * 5.17 - t * 0.030, q.y * 1.05 + fi * 2.31 + t * 0.024)) * 0.28;
    float y = q.x * sin(ang) + q.y * cos(ang) + warp * 0.62;
    float along = q.x * cos(ang) - q.y * sin(ang);
    float ph = y * (0.68 + 0.07 * fi) + fi * 0.29 + t * 0.0065 * (1.0 + 0.35 * fi)
             - (1.0 - uIntro) * (0.10 + 0.05 * fi);       // entrance: the sheets glide into place
    float v = fract(ph);
    float d = 1.0 - v;                                   // distance behind the fold
    float edge = smoothstep(0.0, FW(ph) * 1.5 + 0.0006, d);
    float sa = along + warp * 0.35;
    float twist = 0.5 + 0.5 * sin(sa * 1.7 + fi * 4.3 - t * 0.031) * sin(sa * 0.83 - fi * 2.9 + t * 0.017 + 1.3);
    twist = smoothstep(0.15, 0.85, twist);
    float glow = exp(-d * mix(4.0, 13.0, twist)) * edge;  // the ribbon turns: wide face, then edge-on
    float crest = exp(-d * 90.0) * edge;                 // sheen on the fold itself
    // drapery: soft secondary folds running through the sheet
    float drape = sin(d * 21.0 + 2.4 * sin(sa * 2.1 + fi * 2.7 + t * 0.02) + fi * 1.7);
    glow *= 1.0 + 0.22 * drape * smoothstep(0.0, 0.1, d);
    float shade = exp(-v * 16.0);                        // the fold's soft shadow on what lies beneath
    float env = 0.62 + 0.38 * sin(sa * 1.25 + fi * 9.1 + t * 0.02) * sin(q.y * 1.9 - fi * 3.3 - t * 0.013 + warp);
    vec3 tint = rich(palette(fi * 0.21 + 0.10 * warp + along * 0.14 + t * 0.004));
    float a = env * energy * (1.0 + 0.35 * near);        // the fabric catches a little more light near the pointer

    colD *= 1.0 - 0.35 * shade * a;
    vec3 lit = tint / max(dot(tint, LUMA), 0.05) * lim;     // the tint at exactly the contrast ceiling
    colD += lit * glow * 0.85 * a;
    float fw = FW(ph);
    float core = exp(-d / (fw * 2.0 + 0.0004)) * edge;   // a hairline of light on the fold
    rim += mix(tint, uInk, 0.35) * (core * 0.28 + crest * 0.045) * a * (1.0 + 0.6 * near);
    colL = mix(colL, uInk, shade * 0.04 * a);
    colL = mix(colL, tint, min(glow * 0.7 * a, 0.8));
    colL = mix(colL, vec3(1.0), crest * 0.8 * a);
  }

  // ---- vignette -----------------------------------------------------------
  vec2 vuv = uv - 0.5;
  float vig = smoothstep(0.35, 1.05, length(vuv * vec2(1.15, 1.0)) * 1.55);
  colD = mix(colD, uDeep * 0.82, vig * 0.55);
  colL = mix(colL, uBase, vig * 0.5);

  // Below the hero the rim light is folded in before the guard, so it can never cost contrast.
  colD += rim * strict * 0.6;

  // ---- contrast guard -------------------------------------------------------
  // soft-limit luminance (dark) / darkness (light) so text stays AA
  float lD = max(dot(colD, LUMA), 1e-5);
  colD *= knee(lD / lim) * lim / lD;
  vec3 inv = 1.0 - colL;
  float lL = max(dot(inv, LUMA), 1e-5);
  colL = 1.0 - inv * (knee(lL / lim) * lim / lL);

  // ---- starfield (dark flavours only) ---------------------------------------
  float st = stars(frag + vec2(m.x, -m.y) * presence * 10.0 * uPx + vec2(0.0, -uScroll * 0.05 * uRes.y), 150.0 * uPx, 11.0, t)
           + 0.6 * stars(frag + vec2(m.x, -m.y) * presence * 4.0 * uPx + vec2(0.0, -uScroll * 0.02 * uRes.y), 97.0 * uPx, 47.0, t * 0.7);
  colD += uInk * st * 0.5 * uIntro * mix(1.0, 0.6, uCalm);
  // In the hero the folds' rim light sits above the ceiling on purpose (hairlines only).
  colD += rim * (1.0 - strict);

  vec3 col = mix(colD, colL, uLight);

  // ---- encode + grain (doubles as dither: no banding) -----------------------
  col = clamp(col, 0.0, 1.0);
  col = mix(col * 12.92, 1.055 * pow(col, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, col));   // exact sRGB, so the guard's numbers hold
  float n1 = hash12(frag + uGrain);
  float n2 = hash12(frag * 1.31 + uGrain + 17.0);
  float grain = (n1 + n2 - 1.0);                          // triangular, -1..1
  col += grain * mix(0.020, 0.012, uLight);

  gl_FragColor = vec4(col, 1.0);
}
`;

  // ---- colour helpers -----------------------------------------------------
  const probe = document.createElement('span');
  probe.style.cssText = 'position:absolute;width:0;height:0;visibility:hidden;transition:none;';
  host.appendChild(probe);

  const toLinear = (c) => {
    c /= 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  function readVar(name) {
    probe.style.color = '';
    probe.style.color = 'var(--ctp-' + name + ')';
    const mm = getComputedStyle(probe).color.match(/[\d.]+/g);
    if (!mm || mm.length < 3) return [0, 0, 0];
    return [toLinear(+mm[0]), toLinear(+mm[1]), toLinear(+mm[2])];
  }
  const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

  // A flat list of floats so themes can be lerped as one vector.
  function readTheme() {
    const base = readVar('base'), deep = readVar('crust'), ink = readVar('text'), soft = readVar('subtext0');
    const light = luma(base) > 0.4 ? 1 : 0;
    const lb = luma(base), lt = luma(ink), ls = luma(soft);
    let limHero, limCalm;
    if (light) {
      // darkness ceiling: how far below white the field may go and keep 4.5:1
      limHero = 1 - Math.min(AA * (lt + 0.05) - 0.05, 1);
      limCalm = 1 - Math.min(AA * (ls + 0.05) - 0.05, 1);
      // the flavour's own page colour is the reference: never darker than it by more than a hair
      limHero = Math.max(limHero, 1 - lb);
      limCalm = Math.max(limCalm, 1 - lb);
    } else {
      limHero = (lt + 0.05) / AA - 0.05;
      limCalm = (ls + 0.05) / AA - 0.05;
      limHero = Math.max(limHero, lb);
      limCalm = Math.max(limCalm, lb);
    }
    const out = [light, limHero, limCalm, ...base, ...deep, ...ink];
    for (const n of PALETTE) out.push(...readVar(n));
    return out;
  }

  // ---- GL setup -----------------------------------------------------------
  const canvas = document.createElement('canvas');
  canvas.className = 'living-bg';
  canvas.setAttribute('aria-hidden', 'true');
  host.appendChild(canvas);

  let gl = null, prog = null, U = {};
  let software = false;

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(s);
      gl.deleteShader(s);
      throw new Error('living-bg shader: ' + log);
    }
    return s;
  }

  function initGL() {
    const attrs = { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, powerPreference: 'default', preserveDrawingBuffer: false };
    gl = canvas.getContext('webgl', attrs) || canvas.getContext('experimental-webgl', attrs);
    if (!gl) return false;
    const hp = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
    if (!hp || hp.precision < 23) return false; // hashes need highp; fall back to CSS
    try {
      // Firefox reports the real renderer directly (and warns about the extension)
      let renderer = String(gl.getParameter(gl.RENDERER) || '');
      if (!/firefox/i.test(navigator.userAgent)) {
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        if (dbg) renderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || renderer);
      }
      // only names that are unmistakably CPU rasterisers; anything unknown or hidden counts as a real GPU
      software = /swiftshader|llvmpipe|softpipe|swrast|software rasterizer|software renderer|basic render driver/i.test(renderer);
    } catch (_) { software = false; }
    const sheets = smallQuery.matches ? 3 : 4;
    const vs = compile(gl.VERTEX_SHADER, VERT);
    const fs = compile(gl.FRAGMENT_SHADER, (gl.getExtension('OES_standard_derivatives') ? '#define DERIV\n' : '') + '#define SHEETS ' + sheets + '\n' + FRAG);
    prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('living-bg link: ' + gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    U = {};
    for (const n of ['uRes', 'uPx', 'uTime', 'uPointer', 'uScroll', 'uCalm', 'uHero', 'uQuiet', 'uQuietLim', 'uIntro', 'uLight', 'uLimit', 'uGrain', 'uBase', 'uDeep', 'uInk', 'uPal']) {
      U[n] = gl.getUniformLocation(prog, n);
    }
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    return true;
  }

  // ---- state --------------------------------------------------------------
  let cssW = 1, cssH = 1, scale = 1, quality = 1;
  let time = START_TIME, frozenTime = null;
  let last = 0, lastTick = 0, raf = 0, running = false, lost = false, still = false;
  let intro = 0, introStart = 0;
  let calm = 0, scrollV = 0, edgeV = 0, heroEnd = 0;
  const heroEl = document.getElementById('hero') || document.querySelector('.hero');
  // Small text that sits directly on the background inside the hero. Each gets a calm pool
  // behind it (strict contrast ceiling). Add data-living-bg-quiet to opt another element in.
  const QUIET_SELECTOR = '[data-living-bg-quiet], .hero-eyebrow, .hero-lede, .scroll-cue';
  const QUIET_PAD = 14;
  let quiet = [], remeasureTimer = 0;
  const quietUv = new Float32Array(12), quietLim = new Float32Array(3);

  // luminance of the hardest-to-read text colour inside el (its own or a descendant's)
  function textLuma(el, light) {
    let worst = null;
    const nodes = [el, ...el.querySelectorAll('*')];
    for (let i = 0; i < nodes.length && i < 24; i++) {
      const mm = getComputedStyle(nodes[i]).color.match(/[\d.]+/g);
      if (!mm || mm.length < 3 || (mm.length > 3 && +mm[3] === 0)) continue;
      const l = luma([toLinear(+mm[0]), toLinear(+mm[1]), toLinear(+mm[2])]);
      if (worst == null || (light ? l > worst : l < worst)) worst = l;
    }
    return worst == null ? (light ? 1 : 0) : worst;
  }

  // layout box in page px, ignoring transforms (entrance and parallax animations move these elements)
  function pageBox(el) {
    let x = 0, y = 0;
    for (let n = el; n; n = n.offsetParent) { x += n.offsetLeft; y += n.offsetTop; }
    return [x - QUIET_PAD, y - QUIET_PAD, x + el.offsetWidth + QUIET_PAD, y + el.offsetHeight + QUIET_PAD];
  }
  let measureSig = '';
  // returns true when something the frame depends on actually moved
  function measure() {
    measureBoxes();
    const sig = Math.round(heroEnd) + '|' + quiet.map((q) => q.slice(0, 4).map(Math.round).join(',') + ',' + q[4].toFixed(3)).join('|');
    const changed = sig !== measureSig;
    measureSig = sig;
    if (changed) placeCalm();
    return changed;
  }
  function measureBoxes() {
    // bottom edge of the hero in page px (0 if there is no hero: strict everywhere)
    heroEnd = heroEl ? heroEl.getBoundingClientRect().bottom + (window.scrollY || 0) : 0;
    const prev = quiet;
    quiet = [];
    if (!heroEl) return;
    const light = !!(themeTo && themeTo[0] > 0.5);
    const els = heroEl.querySelectorAll(QUIET_SELECTOR);
    for (let i = 0; i < els.length && quiet.length < 3; i++) {
      if (!els[i].offsetWidth || !els[i].offsetHeight) continue;
      const q = pageBox(els[i]);
      q[4] = textLuma(els[i], light);
      q[5] = prev[quiet.length] ? prev[quiet.length][5] : null;   // keep easing from where it was
      quiet.push(q);
    }
  }
  const pointer = { x: 0, y: 0, tx: 0, ty: 0, p: 0, tp: 0 };
  let themeFrom = null, themeTo = null, themeNow = null, themeStart = 0;
  let slowMs = 0, frameEma = 16, skip = false, grainSeed = 0;
  let draws = 0;
  let heavy = false;              // drawing is expensive here (software GL, or it proved too slow)

  function resize() {
    measure();
    const r = host.getBoundingClientRect();
    cssW = Math.max(1, r.width);
    cssH = Math.max(1, r.height);
    const budget = smallQuery.matches ? MAX_PIXELS_SMALL : MAX_PIXELS;
    const dpr = Math.min(window.devicePixelRatio || 1, smallQuery.matches ? 1.25 : 1.5);
    scale = Math.min(dpr, Math.sqrt(budget / (cssW * cssH))) * quality;
    const w = Math.max(2, Math.round(cssW * scale)), h = Math.max(2, Math.round(cssH * scale));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      if (gl) gl.viewport(0, 0, w, h);
    }
  }

  function lerpTheme(now) {
    if (!themeFrom) { themeNow = themeTo; return false; }
    let k = (now - themeStart) / THEME_FADE_MS;
    if (k >= 1) { themeFrom = null; themeNow = themeTo; return false; }
    k = k * k * (3 - 2 * k);
    themeNow = themeTo.map((v, i) => themeFrom[i] + (v - themeFrom[i]) * k);
    return true;
  }

  function setTheme(animate, quietly) {
    const next = readTheme();
    if (animate && themeNow && !still) {
      themeFrom = themeNow.slice();
      themeStart = performance.now();
    } else {
      themeFrom = null;
    }
    themeTo = next;
    if (!themeNow) themeNow = next;
    // text colours may still be transitioning: measure now (errs on the calm side) and again once settled
    measure();
    clearTimeout(remeasureTimer);
    remeasureTimer = setTimeout(() => { if (measure()) requestDraw(); }, 500);
    placeCalm();
    if (quietly) return;
    if (!running || !themeFrom) draw(performance.now()); // a snap must be on screen this very frame
  }

  function scrollState() {
    const vh = window.innerHeight || cssH;
    const y = window.scrollY || 0;
    return { v: y / vh, calm: Math.min(1, Math.max(0, (y / vh - 0.12) / 0.78)) };
  }

  function draw(now) {
    if (!gl || lost) return;
    lerpTheme(now);
    const T = themeNow;
    gl.uniform2f(U.uRes, canvas.width, canvas.height);
    gl.uniform1f(U.uPx, canvas.width / cssW);
    gl.uniform1f(U.uTime, frozenTime != null ? frozenTime : time);
    const fieldH = cssH;
    gl.uniform3f(U.uPointer, (pointer.x - cssW / 2) / fieldH, -(pointer.y - cssH / 2) / fieldH, pointer.p);
    gl.uniform1f(U.uScroll, scrollV);
    gl.uniform1f(U.uCalm, calm);
    const vh = window.innerHeight || cssH;
    const scrollPx = edgeV * vh;
    // (heavy mode draws one frame for every scroll position: no strict zone in the shader,
    //  the CSS calm layer below does that job on the compositor instead)
    gl.uniform1f(U.uHero, heavy ? 9 : (heroEnd - scrollPx) / cssH);
    for (let i = 0; i < 3; i++) {
      const q = quiet[i];
      quietUv[i * 4] = q ? q[0] / cssW : 0;
      quietUv[i * 4 + 1] = q ? (q[1] - scrollPx) / cssH : 0;
      quietUv[i * 4 + 2] = q ? q[2] / cssW : 0;
      quietUv[i * 4 + 3] = q ? (q[3] - scrollPx) / cssH : 0;
    }
    gl.uniform4fv(U.uQuiet, quietUv);
    // per-pool ceiling from that text's own luminance, never looser than the hero's, never tighter than the strict one
    for (let i = 0; i < 3; i++) {
      const q = quiet[i];
      let target = T[2];
      if (q) {
        const want = T[0] > 0.5 ? 1 - (AA * (q[4] + 0.05) - 0.05) : (q[4] + 0.05) / AA - 0.05;
        target = Math.min(T[1], Math.max(T[2], want));
        q[5] = running && q[5] != null ? q[5] + (target - q[5]) * 0.12 : target;
        target = q[5];
      }
      quietLim[i] = target;
    }
    gl.uniform1fv(U.uQuietLim, quietLim);
    gl.uniform1f(U.uIntro, intro);
    gl.uniform1f(U.uLight, T[0]);
    gl.uniform2f(U.uLimit, T[1], T[2]);
    gl.uniform1f(U.uGrain, grainSeed);
    gl.uniform3f(U.uBase, T[3], T[4], T[5]);
    gl.uniform3f(U.uDeep, T[6], T[7], T[8]);
    gl.uniform3f(U.uInk, T[9], T[10], T[11]);
    gl.uniform3fv(U.uPal, new Float32Array(T.slice(12, 27)));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    draws++;
  }

  function frame() {
    raf = requestAnimationFrame(frame);
    const now = performance.now();
    const rawMs = Math.max(0, now - lastTick);
    lastTick = now;

    // adaptive resolution: if the display can't keep up for a while, render fewer pixels
    // (the first seconds of a page load are janky for reasons that are not ours: don't count them)
    if (now - introStart > 4000 && rawMs < 250) {
      frameEma += (rawMs - frameEma) * 0.05;
      if (frameEma > 40) slowMs += rawMs; else slowMs = Math.max(0, slowMs - rawMs);
    }
    if (slowMs > 2500 && mode !== 'live') {
      slowMs = 0;
      frameEma = 16;
      if (quality > 0.5) { quality *= 0.8; resize(); }
      else { freeze(true); return; } // still too slow at the floor: keep one frame, stop animating
    }

    // The drift is slow enough that 30fps is indistinguishable; go full rate only
    // while something quick is happening (entrance, theme fade, pointer, scrolling).
    const s = scrollState();
    const busy = intro < 1 || themeFrom
      || Math.abs(pointer.tx - pointer.x) > 0.5 || Math.abs(pointer.ty - pointer.y) > 0.5 || Math.abs(pointer.tp - pointer.p) > 0.01
      || Math.abs(s.v - scrollV) > 0.002 || Math.abs(s.calm - calm) > 0.002;
    if (!busy || smallQuery.matches) {
      skip = !skip;
      if (skip) return;
    } else {
      skip = false;
    }
    const dt = Math.min(0.1, Math.max(0, now - last) / 1000);
    last = now;

    const ease = (k) => 1 - Math.exp(-dt * k);
    scrollV += (s.v - scrollV) * ease(7);
    edgeV = scrollV;
    calm += (s.calm - calm) * ease(5);
    pointer.x += (pointer.tx - pointer.x) * ease(2.2);
    pointer.y += (pointer.ty - pointer.y) * ease(2.2);
    pointer.p += (pointer.tp - pointer.p) * ease(1.6);
    if (intro < 1) {
      const k = Math.min(1, (now - introStart) / INTRO_MS);
      intro = 1 - Math.pow(1 - k, 3);
    }
    time += dt * (1 - 0.45 * calm);
    grainSeed = (grainSeed + 7.31) % 289;
    draw(now);
  }

  function start() {
    if (running || lost || still || document.hidden) return;
    running = true;
    last = lastTick = performance.now();
    if (!introStart) introStart = last;
    raf = requestAnimationFrame(frame);
  }
  function stop() {
    running = false;
    cancelAnimationFrame(raf);
  }
  // one composed frame, no animation (reduced motion, software GL, or too slow)
  function freeze(slow) {
    stop();
    still = true;
    if (slow) heavy = true;
    intro = 1;
    pointer.p = pointer.tp = 0;
    syncStill(true);
  }
  // A still frame depends on scroll in just two ways: how calm it is, and where the hero's
  // edge sits on screen. Once the hero is off-screen neither changes, so nothing is redrawn.
  let stillKey = '';
  function syncStill(force) {
    const s = scrollState();
    if (heavy) {
      // one frame serves every scroll position; the calm layer is moved instead (no GL work)
      placeCalm();
      if (force !== true) return;
      scrollV = edgeV = 0;
      calm = 0;
      draw(performance.now());
      return;
    }
    const edge = Math.max(-0.02, Math.min(1.3, heroEnd / (window.innerHeight || cssH) - s.v));
    const key = s.calm.toFixed(3) + '|' + edge.toFixed(3);
    if (force !== true && key === stillKey) return;
    stillKey = key;
    scrollV = 0;       // no parallax when still...
    edgeV = s.v;       // ...but the hero's edge is still where it is
    calm = s.calm;
    draw(performance.now());
  }

  // Heavy mode (software GL / too slow): drawing even one frame costs real time, so below the hero
  // the field is calmed by a plain CSS layer — a veil of the page colour that starts at the hero's
  // edge and is moved with a transform. Scrolling then needs no GL draw at all.
  let calmEl = null;
  function placeCalm() {
    if (!heavy) return;
    if (!calmEl) {
      calmEl = document.createElement('div');
      calmEl.className = 'living-bg-calm';
      host.appendChild(calmEl);
      host.classList.add('is-heavy');
    }
    const vh = window.innerHeight || cssH;
    const y = Math.max(-0.3 * vh, Math.min(1.02 * cssH, heroEnd - (window.scrollY || 0) - 0.24 * vh));
    calmEl.style.transform = 'translate3d(0,' + Math.round(y) + 'px,0)';
    // how opaque the veil must be for the hero-strength field to meet the strict ceiling under it
    const T = themeTo;
    if (T) {
      const baseTerm = T[0] > 0.5 ? 1 - luma(T.slice(3, 6)) : luma(T.slice(3, 6));
      const a = T[1] - baseTerm > 1e-4 ? (T[1] - T[2]) / (T[1] - baseTerm) + 0.04 : 1;
      host.style.setProperty('--lbg-calm', Math.round(Math.max(0, Math.min(1, a)) * 100) + '%');
    }
  }

  // ---- events -------------------------------------------------------------
  // Nothing heavy ever runs on the scroll path. While animating, the loop reads scrollY itself.
  // When still: a capable GPU redraws at most once per frame (and not at all once the hero is
  // off-screen); a slow/software one never redraws for scroll — it only moves a CSS layer.
  let stillRaf = 0;
  function onScroll() {
    if (!still) return;
    if (!stillRaf) {
      stillRaf = requestAnimationFrame(() => { stillRaf = 0; syncStill(); });
    }
  }
  // one coalesced draw for everything else that happens outside the loop (resize, re-measure)
  let drawRaf = 0;
  function requestDraw(evenIfRunning) {
    if ((running && !evenIfRunning) || drawRaf) return;
    drawRaf = requestAnimationFrame(() => { drawRaf = 0; draw(performance.now()); });
  }

  function onPointer(e) {
    if (e.pointerType && e.pointerType !== 'mouse') return;
    pointer.tx = e.clientX;
    pointer.ty = e.clientY;
    if (!pointer.tp) { pointer.x = e.clientX; pointer.y = e.clientY; }
    pointer.tp = 1;
  }

  function boot() {
    let ok = false;
    try { ok = initGL(); } catch (err) { ok = false; if (window.console) console.warn(err); }
    if (!ok) { canvas.remove(); probe.remove(); return; }

    resize();
    setTheme(false, true);
    heavy = software && mode !== 'live';
    const s = scrollState();
    scrollV = edgeV = s.v;
    calm = s.calm;
    if (heroEl && window.ResizeObserver) {
      // the terminal grows as commands run; keep the hero's edge current
      new ResizeObserver(() => { if (measure()) requestDraw(); }).observe(heroEl);
    }
    // web fonts change the text boxes without resizing the hero
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (measure()) requestDraw(); });
    window.addEventListener('load', () => { if (measure()) requestDraw(); }, { once: true });

    if (reducedQuery.matches || (software && mode !== 'live') || mode === 'still') freeze();
    else { draw(performance.now()); start(); }
    host.classList.add('is-live');

    // Cross-fade on a plain theme change; snap when the page is revealing the new theme itself
    // (motion.js marks <html class="m-theming"> around its circular view transition) so the
    // new-theme snapshot never shows old colours.
    new MutationObserver(() => setTheme(!root.classList.contains('m-theming')))
      .observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    window.addEventListener('resize', () => { resize(); requestDraw(true); }, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('pointermove', onPointer, { passive: true });
    document.documentElement.addEventListener('pointerleave', () => { pointer.tp = 0; }, { passive: true });
    document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); else start(); });
    const onMotionPref = () => {
      if (reducedQuery.matches) freeze();
      else if (still && !(software && mode !== 'live')) { still = false; start(); }
    };
    if (reducedQuery.addEventListener) reducedQuery.addEventListener('change', onMotionPref);

    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      lost = true;
      stop();
      host.classList.remove('is-live'); // the CSS gradient underneath takes over
    });
    canvas.addEventListener('webglcontextrestored', () => {
      lost = false;
      try {
        if (!initGL()) return;
        gl.viewport(0, 0, canvas.width, canvas.height);
        host.classList.add('is-live');
        if (still) syncStill(); else { draw(performance.now()); start(); }
      } catch (_) { /* stay on the CSS fallback */ }
    });
  }

  boot();
  if (!gl) return;

  // ---- debug / tuning hook ------------------------------------------------
  window.__livingBg = {
    /** Freeze on an exact time (seconds) and draw that frame. */
    setTime(t) { stop(); frozenTime = +t; intro = 1; const s = scrollState(); scrollV = edgeV = s.v; calm = s.calm; themeFrom = null; draw(performance.now()); },
    play() { frozenTime = null; if (!still) start(); },
    pause() { stop(); },
    redraw() { const s = scrollState(); scrollV = edgeV = s.v; calm = s.calm; draw(performance.now()); },
    set(o) { if ('calm' in o) calm = o.calm; if ('intro' in o) intro = o.intro; if ('scroll' in o) scrollV = o.scroll; if ('pointer' in o) { pointer.x = pointer.tx = o.pointer[0]; pointer.y = pointer.ty = o.pointer[1]; pointer.p = pointer.tp = 1; } draw(performance.now()); },
    info() { return { running, still, heavy, draws, lost, software, scale, quality, size: [canvas.width, canvas.height], time, calm, frameEma, theme: themeNow && themeNow.slice(0, 3) }; },
    /** Read back the rendered frame (RGBA, bottom-up) — used to verify text contrast. */
    pixels() { draw(performance.now()); const px = new Uint8Array(canvas.width * canvas.height * 4); gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, px); return { w: canvas.width, h: canvas.height, px }; },
  };
})();
