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
 * Start-up never competes with the page: the pure-CSS gradient in living-bg.css shows
 * first; WebGL is set up after load + idle and the canvas fades in over it.
 * Degrades gracefully: no WebGL / lost context -> the CSS gradient stays;
 * prefers-reduced-motion -> one still frame; software GL or a machine that cannot keep
 * up -> one small, soft still frame that is never redrawn for scroll (it breathes, and a wash of
 * light wanders over it, a step every few seconds); hidden tab -> paused.
 *
 * Other colours: window.__livingBg.setPalette([[r, g, b], …] | null, { fade, origin }) blends the
 * veils toward a guest palette (assets/music.js passes the playing track's cover colours),
 * re-shaped to the flavour's own lightness so the contrast guard and the look both hold.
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

  // Per-page temperament, set on the host: data-living-bg="quiet" (long reading pages: dimmer,
  // 30fps) or "full" (no hero/body split: the whole page gets the hero treatment).
  const variant = host.getAttribute('data-living-bg') || '';
  const GAIN = variant === 'quiet' ? 0.6 : 1;
  // With the script running, text below the hero is always guarded (shader or CSS veil), so the
  // CSS sketch of the opening frame may show; without it only the plain, safe ground does.
  host.classList.add('lbg-on');

  const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const smallQuery = window.matchMedia('(max-width: 768px), (pointer: coarse)');
  const root = document.documentElement;

  // ---- tuning -------------------------------------------------------------
  const START_TIME = 296;         // the first frame is a composed one, not a random one
  const THEME_FADE_MS = 900;
  const INTRO_MS = 2200;
  const MAX_PIXELS = 1.3e6;       // internal resolution budget (desktop)
  const MAX_PIXELS_SMALL = 0.5e6;
  let MAX_PIXELS_HEAVY = 0.2e6;   // software GL / too slow: one soft still frame, cheap to draw // phones / touch
  const AA = 4.75;                // contrast target behind text (WCAG AA is 4.5; the rest is margin for grain)
  const PALETTE = ['mauve', 'pink', 'blue', 'lavender', 'teal'];
  // Guest palettes (setPalette): how far the veils go toward them, and how the change travels.
  const GUEST_MIX = 0.86;         // 1 would replace the flavour's colours outright
  const GUEST_NEUTRAL = 0.45;     // …and a grey / cream / black / white guest goes only this share of that way: it calms the flavour, it does not replace it with grey
  const GUEST_FADE_MS = 3600;     // a new palette arriving
  const GUEST_LEAVE_MS = 4000;    // drifting back to the flavour
  const GUEST_BLOOM = 0.55;       // how much more light the fabric catches as the new colours pass
  const GUEST_LIVELY = 0.3;       // the drift is this much faster while a guest palette is up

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
uniform float uGain;     // overall strength of the veils (lower on quiet pages)
uniform float uLight;    // 0 dark flavour, 1 light flavour
uniform vec2  uLimit;    // luminance ceiling (dark) / darkness ceiling (light): x hero, y calm
uniform float uGrain;    // grain seed (changes per frame, constant when still)
uniform float uGrainAmt; // 1 normally; just enough to dither when the frame is upscaled (CSS adds the grain then)
uniform vec3  uBase;     // page colour        (linear)
uniform vec3  uDeep;     // crust              (linear)
uniform vec3  uInk;      // text colour        (linear)
uniform vec3  uPal[5];   // mauve, pink, blue, lavender, teal (linear)
uniform vec3  uPal2[5];  // the palette arriving behind the wave front (same as uPal when nothing is arriving)
uniform vec4  uWave;     // xy: where the new palette spreads from (field space), z: front radius, w: front softness (0 = no wave)
uniform float uBloom;    // extra light on the fabric as the front passes

vec3 gPal[5];            // the palette at this pixel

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
  vec3 c = mix(gPal[0], gPal[1], smoothstep(0.0, 1.0, x));
  c = mix(c, gPal[2], smoothstep(1.0, 2.0, x));
  c = mix(c, gPal[3], smoothstep(2.0, 3.0, x));
  c = mix(c, gPal[4], smoothstep(3.0, 4.0, x));
  c = mix(c, gPal[0], smoothstep(4.0, 5.0, x));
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
  float r = max(mix(0.55, 1.25, h.x * h.y) * uPx, 0.55);   // never thinner than a buffer pixel can show
  float tw = 0.55 + 0.45 * sin(t * (0.6 + 1.6 * h.y) + h.x * 40.0);
  return pick * tw * exp(-dot(d, d) / (r * r));
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  vec2 uv = frag / uRes;
  float aspect = uRes.x / uRes.y;
  vec2 p = (frag - 0.5 * uRes) / uRes.y;      // y: -0.5..0.5, up is +
  vec2 p0 = p;                                // the same before any zoom or pull (the pointer's space)
  // portrait screens: zoom out a little so the composition still reads
  p *= mix(0.72, 1.0, smoothstep(0.55, 1.0, aspect));

  float t = uTime;
  float presence = uPointer.z;
  vec2 m = uPointer.xy;

  // the pointer gently gathers the fabric toward itself
  vec2 toM = m - p;
  float near = exp(-dot(toM, toM) / 0.10) * presence;
  p += toM * near * 0.14;

  vec2 pf = p;
  pf.y -= uScroll * 0.16;                     // slow parallax against the page

  float energy = uIntro * uGain * mix(1.0, 0.7, uCalm);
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

  // A guest palette arrives as a slow, soft wave from where it was announced (the now-playing
  // card); the front follows the fabric's own folds a little instead of being a perfect circle.
  float wk = 0.0;
  if (uWave.w > 0.0) {
    float wd = length(p0 - uWave.xy) + 0.22 * g0 + 0.08 * g1;
    wk = 1.0 - smoothstep(uWave.z - uWave.w, uWave.z, wd);
  }
  for (int i = 0; i < 5; i++) gPal[i] = mix(uPal[i], uPal2[i], wk);
  float bloom = uBloom * 4.0 * wk * (1.0 - wk);   // only inside the soft front itself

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
    float a = env * energy * (1.0 + 0.35 * near + bloom); // the fabric catches a little more light near the pointer (and as new colours pass)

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
  colD += uInk * st * 0.5 * uIntro * uGain * mix(1.0, 0.6, uCalm) * min(1.0, uPx * 1.5);   // upscaled stars are bigger: dim them
  // In the hero the folds' rim light sits above the ceiling on purpose (hairlines only).
  colD += rim * (1.0 - strict);

  vec3 col = mix(colD, colL, uLight);

  // ---- encode + grain (doubles as dither: no banding) -----------------------
  col = clamp(col, 0.0, 1.0);
  col = mix(col * 12.92, 1.055 * pow(col, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, col));   // exact sRGB, so the guard's numbers hold
  float n1 = hash12(frag + uGrain);
  float n2 = hash12(frag * 1.31 + uGrain + 17.0);
  float grain = (n1 + n2 - 1.0);                          // triangular, -1..1
  col += grain * mix(0.020, 0.012, uLight) * uGrainAmt;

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
      // the flavour's own page colour is the reference: never darker than it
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

  // ---- renderer -----------------------------------------------------------
  // Everything that touches WebGL lives in this one function.
  // A frame is one Float32Array: [time, px, pointer xyz, scroll, calm, hero, intro, light,
  // limit xy, grain, grainAmt, base, deep, ink, pal x5, quiet x3 (vec4), quietLim x3, width, height, gain,
  // pal2 x5, wave (vec4), bloom].
  function createRenderer(canvas, cfg, report) {
    const attrs = { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, powerPreference: 'default', preserveDrawingBuffer: false };
    const NAMES = ['uRes', 'uPx', 'uTime', 'uPointer', 'uScroll', 'uCalm', 'uHero', 'uQuiet', 'uQuietLim', 'uIntro', 'uLight', 'uLimit', 'uGrain', 'uGrainAmt', 'uGain', 'uBase', 'uDeep', 'uInk', 'uPal', 'uPal2', 'uWave', 'uBloom'];
    let gl = null, U = null, w0 = 0, h0 = 0;

    function init() {
      U = null;
      gl = canvas.getContext('webgl', attrs) || canvas.getContext('experimental-webgl', attrs);
      if (!gl) return report({ t: 'ready', ok: false });
      const hp = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
      if (!hp || hp.precision < 23) return report({ t: 'ready', ok: false }); // the hashes need highp
      let renderer = '';
      try {
        // Firefox reports the real renderer directly (and warns about the extension)
        renderer = String(gl.getParameter(gl.RENDERER) || '');
        if (!cfg.firefox) {
          const dbg = gl.getExtension('WEBGL_debug_renderer_info');
          if (dbg) renderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || renderer);
        }
      } catch (_) { /* unknown renderer: treated as a real GPU */ }

      // Compile and link without asking for the result until the driver says it is done
      // (KHR_parallel_shader_compile), so a slow compile stalls nobody.
      const parallel = gl.getExtension('KHR_parallel_shader_compile');
      const vs = gl.createShader(gl.VERTEX_SHADER);
      gl.shaderSource(vs, cfg.vert);
      gl.compileShader(vs);
      const fs = gl.createShader(gl.FRAGMENT_SHADER);
      gl.shaderSource(fs, (gl.getExtension('OES_standard_derivatives') ? '#define DERIV\n' : '') + '#define SHEETS ' + cfg.sheets + '\n' + cfg.frag);
      gl.compileShader(fs);
      const p = gl.createProgram();
      gl.attachShader(p, vs);
      gl.attachShader(p, fs);
      gl.linkProgram(p);

      const finish = () => {
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
          console.warn('living-bg: ' + (gl.getShaderInfoLog(fs) || gl.getShaderInfoLog(vs) || gl.getProgramInfoLog(p)));
          return report({ t: 'ready', ok: false });
        }
        gl.useProgram(p);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        const loc = gl.getAttribLocation(p, 'aPos');
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        const u = {};
        for (let i = 0; i < NAMES.length; i++) u[NAMES[i]] = gl.getUniformLocation(p, NAMES[i]);
        U = u;
        w0 = h0 = 0;
        report({ t: 'ready', ok: true, renderer: renderer });
      };
      if (!parallel) return finish();
      const poll = () => {
        if (gl.isContextLost()) return;
        if (gl.getProgramParameter(p, parallel.COMPLETION_STATUS_KHR)) finish();
        else setTimeout(poll, 40);
      };
      poll();
    }

    function render(f) {
      if (!gl || !U) return;
      const w = f[53], h = f[54];
      if (w !== w0 || h !== h0) {
        canvas.width = w0 = w;
        canvas.height = h0 = h;
        gl.viewport(0, 0, w, h);
      }
      gl.uniform2f(U.uRes, w, h);
      gl.uniform1f(U.uTime, f[0]);
      gl.uniform1f(U.uPx, f[1]);
      gl.uniform3f(U.uPointer, f[2], f[3], f[4]);
      gl.uniform1f(U.uScroll, f[5]);
      gl.uniform1f(U.uCalm, f[6]);
      gl.uniform1f(U.uHero, f[7]);
      gl.uniform1f(U.uIntro, f[8]);
      gl.uniform1f(U.uLight, f[9]);
      gl.uniform2f(U.uLimit, f[10], f[11]);
      gl.uniform1f(U.uGrain, f[12]);
      gl.uniform1f(U.uGrainAmt, f[13]);
      gl.uniform1f(U.uGain, f[55]);
      gl.uniform3f(U.uBase, f[14], f[15], f[16]);
      gl.uniform3f(U.uDeep, f[17], f[18], f[19]);
      gl.uniform3f(U.uInk, f[20], f[21], f[22]);
      gl.uniform3fv(U.uPal, f.subarray(23, 38));
      gl.uniform3fv(U.uPal2, f.subarray(56, 71));
      gl.uniform4f(U.uWave, f[71], f[72], f[73], f[74]);
      gl.uniform1f(U.uBloom, f[75]);
      gl.uniform4fv(U.uQuiet, f.subarray(38, 50));
      gl.uniform1fv(U.uQuietLim, f.subarray(50, 53));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); U = null; report({ t: 'lost' }); });
    canvas.addEventListener('webglcontextrestored', init);
    init();

    return {
      render: render,
      // debug only: wait for the GPU to finish (ms), or read the frame back
      finish: function () { const t = performance.now(); if (gl && U) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); return performance.now() - t; },
      pixels: function () { if (!gl || !U) return { w: 0, h: 0, px: new Uint8Array(0) }; const px = new Uint8Array(w0 * h0 * 4); gl.readPixels(0, 0, w0, h0, gl.RGBA, gl.UNSIGNED_BYTE, px); return { w: w0, h: h0, px: px }; },
    };
  }

  // ---- state --------------------------------------------------------------
  const canvas = document.createElement('canvas');
  canvas.className = 'living-bg';
  canvas.setAttribute('aria-hidden', 'true');
  host.appendChild(canvas);

  let local = null, glReady = false, everReady = false, software = false;
  let cssW = 1, cssH = 1, bufW = 2, bufH = 2, scale = 1, quality = 1;
  let time = START_TIME, frozenTime = null;
  let last = 0, lastTick = 0, raf = 0, running = false, lost = false, still = false;
  let intro = 0, introStart = 0;
  let calm = 0, scrollV = 0, edgeV = 0, heroEnd = 0;
  const pointer = { x: 0, y: 0, tx: 0, ty: 0, p: 0, tp: 0 };
  let themeFrom = null, themeTo = null, themeNow = null, themeStart = 0;
  let slowMs = 0, frameEma = 16, grainSeed = 0;
  let paceAfter = 0, winBest = 1e9, winSpan = 0, winTicks = 0, winBusy = false, retried = false;
  let draws = 0;
  let heavy = false;              // drawing is expensive here (software GL, or it proved too slow)
  const frameData = new Float32Array(76);

  const heroEl = document.getElementById('hero') || document.querySelector('.hero');
  // Small text that sits directly on the background inside the hero. Each gets a calm pool
  // behind it (its own contrast ceiling). Add data-living-bg-quiet to opt another element in.
  const QUIET_SELECTOR = '[data-living-bg-quiet], #hero .hero-eyebrow, #hero .hero-lede, #hero .scroll-cue';
  const QUIET_PAD = 14;
  let quiet = [], remeasureTimer = 0;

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
    // bottom edge of the hero in page px (0 if there is no hero: strict everywhere;
    // "full" pages have no such edge: everything gets the hero treatment)
    heroEnd = variant === 'full' ? 1e7 : heroEl ? heroEl.getBoundingClientRect().bottom + (window.scrollY || 0) : 0;
    const prev = quiet;
    quiet = [];
    const light = !!(themeTo && themeTo[0] > 0.5);
    const els = document.querySelectorAll(QUIET_SELECTOR);
    for (let i = 0; i < els.length && quiet.length < 3; i++) {
      if (!els[i].offsetWidth || !els[i].offsetHeight) continue;
      const q = pageBox(els[i]);
      q[4] = textLuma(els[i], light);
      q[5] = prev[quiet.length] ? prev[quiet.length][5] : null;   // keep easing from where it was
      quiet.push(q);
    }
  }

  function resize() {
    measure();
    const r = host.getBoundingClientRect();
    cssW = Math.max(1, r.width);
    cssH = Math.max(1, r.height);
    const budget = heavy ? MAX_PIXELS_HEAVY : smallQuery.matches ? MAX_PIXELS_SMALL : MAX_PIXELS;
    const dpr = Math.min(window.devicePixelRatio || 1, smallQuery.matches ? 1.25 : 1.5);
    scale = Math.min(dpr, Math.sqrt(budget / (cssW * cssH))) * quality;
    bufW = Math.max(2, Math.round(cssW * scale));   // the renderer resizes the canvas itself
    bufH = Math.max(2, Math.round(cssH * scale));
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
    guestRetheme(next, !!themeFrom);   // a guest palette is re-shaped for the new flavour, in step
    // text colours may still be transitioning: measure now (errs on the calm side) and again once settled
    measure();
    clearTimeout(remeasureTimer);
    remeasureTimer = setTimeout(() => { if (measure()) requestDraw(); }, 500);
    placeCalm();
    if (quietly) return;
    if (!running || !themeFrom) draw(performance.now()); // a snap must be on screen this very frame
    if (guest) guestKick(true);
  }

  function scrollState() {
    const vh = window.innerHeight || cssH;
    const y = window.scrollY || 0;
    return { v: y / vh, calm: Math.min(1, Math.max(0, (y / vh - 0.12) / 0.78)) };
  }

  // Pack one frame and hand it to the renderer.
  function draw(now) {
    if (!glReady || lost || !local) return;
    lerpTheme(now);
    const T = themeNow, f = frameData;
    const vh = window.innerHeight || cssH;
    const scrollPx = edgeV * vh;
    f[0] = frozenTime != null ? frozenTime : time;
    f[1] = bufW / cssW;
    f[2] = (pointer.x - cssW / 2) / cssH;
    f[3] = -(pointer.y - cssH / 2) / cssH;
    f[4] = pointer.p;
    f[5] = scrollV;
    f[6] = calm;
    // (heavy mode draws one frame for every scroll position: no strict zone in the shader,
    //  the CSS calm layer does that job on the compositor instead)
    f[7] = heavy ? 9 : (heroEnd - scrollPx) / cssH;
    f[8] = intro;
    f[9] = T[0];
    f[10] = T[1];
    f[11] = T[2];
    f[12] = grainSeed;
    f[13] = heavy ? 0.3 : 1;
    for (let i = 0; i < 24; i++) f[14 + i] = T[3 + i];          // base, deep, ink, palette
    // a guest palette (setPalette): A is on screen, B arrives behind the wave front
    f[71] = f[72] = f[73] = f[74] = f[75] = 0;
    if (guest) guestStep(now, T);
    if (guest) {
      const A = guest.A.now, B = guest.B.now, wv = guest.wave;
      for (let i = 0; i < 15; i++) { f[23 + i] = A[i]; f[56 + i] = B[i]; }
      if (wv) {
        let k = Math.min(1, Math.max(0, (now - wv.t0) / wv.dur));
        const s = Math.sin(Math.PI * k);
        k = 1 - Math.pow(1 - k, 1.6);             // sets off at once, arrives gently
        f[71] = wv.x;
        f[72] = wv.y;
        f[73] = -0.15 + (wv.reach + 0.95) * k;   // from nothing showing to past the farthest corner
        f[74] = 0.5;
        f[75] = wv.bloom * s * s;
      }
    } else {
      for (let i = 0; i < 15; i++) f[56 + i] = T[12 + i];
      if (guestDirty) guestCss();               // back to the flavour: the CSS layers follow
    }
    if (guest && !guestMoving && guestDirty) guestCss();
    for (let i = 0; i < 3; i++) {
      const q = quiet[i];
      f[38 + i * 4] = q ? q[0] / cssW : 0;
      f[39 + i * 4] = q ? (q[1] - scrollPx) / cssH : 0;
      f[40 + i * 4] = q ? q[2] / cssW : 0;
      f[41 + i * 4] = q ? (q[3] - scrollPx) / cssH : 0;
      // per-pool ceiling from that text's own luminance: never looser than the hero's, never tighter than the strict one
      let target = T[2];
      if (q) {
        const want = T[0] > 0.5 ? 1 - (AA * (q[4] + 0.05) - 0.05) : (q[4] + 0.05) / AA - 0.05;
        target = Math.min(T[1], Math.max(T[2], want));
        q[5] = running && q[5] != null ? q[5] + (target - q[5]) * 0.12 : target;
        target = q[5];
      }
      f[50 + i] = target;
    }
    f[53] = bufW;
    f[54] = bufH;
    f[55] = GAIN;
    draws++;
    local.render(f);
  }

  // If the display cannot keep up for a sustained while, render fewer pixels; if that is not
  // enough, settle for one still frame — and give animation one more chance a minute later.
  // (The first seconds after a start are janky for reasons that are not ours: they don't count.)
  function pace(bestMs, spanMs, now) {
    if (!running || now < paceAfter) return false;
    if (bestMs > 40) slowMs += spanMs; else slowMs = Math.max(0, slowMs - spanMs);
    if (slowMs <= 2500 || mode === 'live') return false;
    slowMs = 0;
    if (quality > 0.5) { quality *= 0.8; resize(); return false; }
    freeze(true); // still too slow at the floor: keep one frame, stop animating
    if (!retried) { retried = true; setTimeout(recover, 60000); }
    return true;
  }
  function recover() {
    if (software || !still || !heavy || lost || reducedQuery.matches || mode === 'still') return;
    if (document.hidden) { document.addEventListener('visibilitychange', recover, { once: true }); return; }
    heavy = false;
    still = false;
    quality = 0.64;
    host.classList.remove('is-heavy');
    syncDrift();
    resize();
    syncScroll();
    draw(performance.now());
    start();
  }
  function syncScroll() {
    const s = scrollState();
    scrollV = edgeV = s.v;
    calm = s.calm;
  }

  function frame() {
    raf = requestAnimationFrame(frame);
    const now = performance.now();
    const rawMs = Math.max(0, now - lastTick);
    lastTick = now;

    // Pace check, in windows of 30 ticks. A window only counts as slow if even its BEST tick was
    // slow — other scripts' jank makes some ticks long, a struggling GPU makes all of them long —
    // and windows in which the browser reported a long task are thrown away.
    if (rawMs < 250) {
      frameEma += (rawMs - frameEma) * 0.05;
      winBest = Math.min(winBest, rawMs);
      winSpan += rawMs;
      if (++winTicks >= 30) {
        const fair = !winBusy;
        const best = winBest, span = winSpan;
        winBest = 1e9; winSpan = 0; winTicks = 0; winBusy = false;
        if (fair && pace(best, span, now)) return;
      }
    } else {
      winBusy = true; // a stall or a tab switch: not a measurement
    }

    // The drift is slow enough that ~30fps is indistinguishable; draw faster (up to ~60-70fps,
    // whatever the display's refresh rate) only while something quick is happening:
    // entrance, theme fade, pointer, scrolling.
    const s = scrollState();
    const busy = intro < 1 || themeFrom || (guest && guest.wave)
      || Math.abs(pointer.tx - pointer.x) > 0.5 || Math.abs(pointer.ty - pointer.y) > 0.5 || Math.abs(pointer.tp - pointer.p) > 0.01
      || Math.abs(s.v - scrollV) > 0.002 || Math.abs(s.calm - calm) > 0.002;
    if (now - last < (busy && !smallQuery.matches && variant !== 'quiet' ? 13 : 30)) return;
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
    // while a guest palette is up (music is playing) the drift is a touch quicker
    lively += ((guest && guest.B.cols ? 1 : 0) - lively) * ease(0.5);
    time += dt * (1 - 0.45 * calm) * (1 + GUEST_LIVELY * lively);
    grainSeed = (grainSeed + 7.31) % 289;
    draw(now);
  }

  function start() {
    if (running || lost || still || !glReady || document.hidden) return;
    running = true;
    last = lastTick = performance.now();
    if (!introStart) introStart = last;
    paceAfter = last + 4000;
    winBest = 1e9; winSpan = 0; winTicks = 0; winBusy = false;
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
    if (slow && !heavy) { heavy = true; resize(); }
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

  // Heavy mode (software GL / too slow): even one frame costs real time there, so the frame is
  // small and soft, and below the hero the field is calmed by a plain CSS layer — a veil of the
  // page colour that starts at the hero's edge and is moved with a transform. Scrolling then
  // needs no GL work at all.
  let calmEl = null, grainEl = null, lightEl = null, calmY = null, calmPct = '';
  // The still's slow life (heavy and no-WebGL modes): the picture breathes and a wash of light
  // wanders over it — two transforms, handed to living-bg.css as custom properties from a
  // slow timer. Not CSS animations, on purpose: on the software-compositing Chrome
  // these modes exist for, every composited layer is painted into one and a compositor
  // animation repaints and recomposites the whole viewport every frame (measured on the
  // owner's desktop: 75-95% of a core). Stepping is paid per step instead, and the steps are
  // far below a pixel (breath) or a few px of a very soft gradient (light), so the motion
  // reads as continuous. The light, a patch, moves 6 times a second — that is what one sees
  // move; the breath repaints the whole layer, so it steps only every 3s, and stays below a
  // pixel per step even at the layer's edges (the still's hairlines and stars would show a
  // whole-pixel hop). Without WebGL only the light moves: repainting the CSS sketch (five
  // full-size gradients) for a breath costs a long task each time, and even the light's patch
  // costs ~110ms of raster there, so it moves 1.5 times a second. Both stand still once the
  // page is scrolled more than a sixth of the viewport and the hero's edge has risen into the
  // top sixth: from there down the calm veil hides them, and a step there was twice as dear
  // (measured) as at the top. (Pages with a short hero, like the guide, still move at the top.)
  const DRIFT_MS = 167;
  const BREATH_EVERY = 18;            // ticks
  const DRIFT = variant === 'quiet' ? 0.5 : 1;    // quiet pages: half the amplitude, slower
  let driftTimer = 0, driftT0 = 0, driftTick = 0;
  function driftStep(force) {
    const vh = window.innerHeight || cssH, sy = window.scrollY || 0;
    if (!force && sy > 0.15 * vh && heroEnd - sy < 0.85 * vh) return;
    const t = (performance.now() - driftT0) / 1000 * (variant === 'quiet' ? 0.7 : 1);
    const tick = driftTick++;
    if (!noGL && (force || tick % BREATH_EVERY === 0)) {
      const k = 0.5 - 0.5 * Math.cos(t * Math.PI / 60);     // 0 -> 1 -> 0, ease-in-out, 60s each way
      host.style.setProperty('--lbg-breathe', 'translate3d(' + ((-0.4 + 0.8 * k) * DRIFT).toFixed(3) + '%,' + ((0.3 - 0.6 * k) * DRIFT).toFixed(3) + '%,0) scale(' + (1.015 + 0.015 * k * DRIFT).toFixed(4) + ')');
    }
    // two incommensurate periods: the light never retraces its path (units: % of its own size)
    if (noGL && !force && tick % 4 !== 0) return;
    host.style.setProperty('--lbg-wander', 'translate3d(' + (46 * Math.sin(t * Math.PI * 2 / 31)).toFixed(2) + '%,' + (40 * Math.cos(t * Math.PI * 2 / 23)).toFixed(2) + '%,0)');
  }
  function syncDrift() {
    const want = (noGL || (heavy && still && !lost)) && !document.hidden && !reducedQuery.matches;
    if (want && !driftTimer) {
      if (!driftT0) driftT0 = performance.now();
      driftStep(true);
      driftTimer = setInterval(driftStep, DRIFT_MS);
    } else if (!want && driftTimer) {
      clearInterval(driftTimer);
      driftTimer = 0;
    }
    // back to a live shader: the canvas stands straight again
    if (!want && !noGL && !heavy) { host.style.removeProperty('--lbg-breathe'); host.style.removeProperty('--lbg-wander'); }
  }
  document.addEventListener('visibilitychange', syncDrift);
  // No WebGL (never got a context, or lost it): the CSS sketch is all there is, and it has no
  // contrast guard of its own — so the same veil calms it below the hero. Scroll only moves it.
  let noGL = false, veilWired = false, veilRaf = 0;
  function fallbackVeil() {
    noGL = true;
    const again = () => {
      if (!noGL) return;
      cssH = Math.max(1, host.getBoundingClientRect().height);
      measureBoxes();
      placeCalm();
    };
    again();
    if (veilWired) return;
    veilWired = true;
    installHook();   // (debug hook: the drift can be seeked here too)
    window.addEventListener('scroll', () => {
      if (noGL && !veilRaf) veilRaf = requestAnimationFrame(() => { veilRaf = 0; placeCalm(); });
    }, { passive: true });
    window.addEventListener('resize', again, { passive: true });
    window.addEventListener('load', again, { once: true });
    if (heroEl && window.ResizeObserver) new ResizeObserver(again).observe(heroEl);
  }
  // The heavy-mode frame is upscaled, so its film grain is laid over it at native resolution
  // instead: a tiny random tile, generated once.
  function grainLayer() {
    const el = document.createElement('div');
    el.className = 'living-bg-grain';
    try {
      const n = 160, c = document.createElement('canvas');
      c.width = c.height = n;
      const ctx = c.getContext('2d'), img = ctx.createImageData(n, n), d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        const v = Math.random() + Math.random() - 1;          // triangular, like the shader's
        d[i] = d[i + 1] = d[i + 2] = v > 0 ? 255 : 0;
        d[i + 3] = Math.abs(v) * 11;
      }
      ctx.putImageData(img, 0, 0);
      el.style.backgroundImage = 'url(' + c.toDataURL('image/png') + ')';
    } catch (_) { /* no grain is fine */ }
    return el;
  }
  function placeCalm() {
    if (!heavy && !noGL) return;
    if (!calmEl) {
      // a wash of light that wanders over the still (moved by syncDrift's timer); under the
      // veil, so the text below the hero is guarded from it too
      lightEl = document.createElement('div');
      lightEl.className = 'living-bg-light';
      host.appendChild(lightEl);
      calmEl = document.createElement('div');
      calmEl.className = 'living-bg-calm';
      host.appendChild(calmEl);
    }
    if (heavy && !grainEl) host.appendChild(grainEl = grainLayer());
    const cls = heavy ? 'is-heavy' : 'is-veiled';
    if (!host.classList.contains(cls)) host.classList.add(cls);
    syncDrift();
    // (style is only written when a value actually changes: this runs on the scroll path)
    const vh = window.innerHeight || cssH;
    const y = Math.round(Math.max(-0.3 * vh, Math.min(1.02 * cssH, heroEnd - (window.scrollY || 0) - 0.24 * vh)));
    if (y !== calmY) {
      calmY = y;
      calmEl.style.transform = 'translate3d(0,' + y + 'px,0)';
    }
    // how opaque the veil must be for the hero-strength field to meet the strict ceiling under it
    const T = themeTo;
    if (noGL && !heavy) {
      // over the CSS sketch (no WebGL): a fixed, nearly opaque veil
      if (calmPct !== '88%') calmEl.style.setProperty('--lbg-calm', calmPct = '88%');
    } else if (T) {
      const baseTerm = T[0] > 0.5 ? 1 - luma(T.slice(3, 6)) : luma(T.slice(3, 6));
      const a = T[1] - baseTerm > 1e-4 ? (T[1] - T[2]) / (T[1] - baseTerm) + 0.04 : 1;
      const pct = Math.round(Math.max(0, Math.min(1, a)) * 100) + '%';
      if (pct !== calmPct) {
        calmPct = pct;
        calmEl.style.setProperty('--lbg-calm', pct);
      }
    }
  }

  // ---- guest palette -------------------------------------------------------
  // setPalette() lets another script (assets/music.js: the playing track's cover) lend the veils
  // its colours. They are never used raw. Each guest colour gives its hue and chroma to one of
  // the five palette slots and takes that slot's lightness from the flavour, so a dark flavour
  // keeps soft light veils and latte keeps thin washes; its luminance is then held at or below
  // (dark) / at or above (latte) the flavour colour it stands in for, after blending it with
  // that colour (GUEST_MIX: not a replacement; a near-neutral guest colour, or one the caller
  // gave a low weight, moves its slot less still). Whatever the guest, each slot is therefore no brighter
  // (dark) / no darker (latte) than without it — and the shader's own limiter does not look at
  // the palette at all.
  // Two layers: A is what the screen shows; B is what arrives behind a wave front (a new
  // track's colours spread from the now-playing card). Without a wave, B is A.

  // OKLab (Björn Ottosson) from / to linear sRGB
  function toOklab(c) {
    const l = Math.cbrt(0.4122214708 * c[0] + 0.5363325363 * c[1] + 0.0514459929 * c[2]);
    const m = Math.cbrt(0.2119034982 * c[0] + 0.6806995451 * c[1] + 0.1073969566 * c[2]);
    const s = Math.cbrt(0.0883024619 * c[0] + 0.2817188376 * c[1] + 0.6299787005 * c[2]);
    return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
  }
  function fromOklab(L, a, b) {
    const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
    const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
    const s = Math.pow(L - 0.0894841775 * a - 1.2914855480 * b, 3);
    return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s];
  }
  const toSrgb = (c) => Math.round(255 * Math.min(1, Math.max(0, c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)));
  const smooth = (a, b, x) => { x = Math.min(1, Math.max(0, (x - a) / (b - a))); return x * x * (3 - 2 * x); };
  // which guest colour each of the five slots takes when there are fewer than five
  const SLOT_ORDER = [[0, 0, 0, 0, 0], [0, 1, 0, 1, 0], [0, 1, 2, 0, 1], [0, 1, 2, 3, 0], [0, 1, 2, 3, 4]];

  // guest colours (sRGB 0-255, most prominent first) -> 15 floats: the five slots, linear, for flavour T
  function adapt(cols, T) {
    const light = T[0] > 0.5, out = new Float32Array(15);
    const order = SLOT_ORDER[Math.min(cols.length, 5) - 1];
    const flav = [];
    let cTop = 0;
    for (let i = 0; i < 5; i++) {
      const c = [T[12 + i * 3], T[13 + i * 3], T[14 + i * 3]], lab = toOklab(c);
      flav.push({ c: c, L: lab[0], a: lab[1], b: lab[2], C: Math.hypot(lab[1], lab[2]), Y: luma(c) });
      cTop = Math.max(cTop, flav[i].C);
    }
    cTop *= 1.2;                       // a guest may be a little more colourful than the flavour's own veils
    for (let i = 0; i < 5; i++) {
      const g = cols[order[i]], F = flav[i];
      const lab = toOklab([toLinear(g[0]), toLinear(g[1]), toLinear(g[2])]);
      const Cg = Math.hypot(lab[1], lab[2]);
      // muted covers are lifted to the veils' usual saturation; greys stay grey (their hue means nothing)
      let C = Math.min(cTop, Cg + (Math.max(Cg, 0.85 * F.C) - Cg) * smooth(0.012, 0.045, Cg));
      // the slot's own lightness, nudged by whether the guest colour was a light or a dark one
      let L = F.L + 0.03 * Math.max(-1, Math.min(1, (lab[0] - 0.62) / 0.3));
      const ca = Cg > 1e-6 ? lab[1] / Cg : 0, cb = Cg > 1e-6 ? lab[2] / Cg : 0;
      let c, got;
      const fit = () => {
        got = C;
        c = fromOklab(L, ca * got, cb * got);
        for (let n = 0; n < 40 && (Math.min(c[0], c[1], c[2]) < -0.0005 || Math.max(c[0], c[1], c[2]) > 1.0005); n++) {
          got *= 0.93;                 // pull toward grey until the colour exists in sRGB
          c = fromOklab(L, ca * got, cb * got);
        }
      };
      fit();
      // latte's pigments are deep; a hue that turns to mud that deep (yellow, lime, cyan) may sit lighter — lighter is always safe there
      for (let n = 0; light && n < 6 && got < 0.8 * C; n++) { L += 0.04; fit(); }
      // A blend, not a replacement — in OKLab, where mixing two hues keeps more of both than mixing
      // light does. How far: GUEST_MIX; less for a colour the caller marked as minor (its weight:
      // an accent that covers little of the cover only tints its slot); less for a near-neutral
      // colour (the slot stays the flavour's, calmed).
      const k = GUEST_MIX * (g.length > 3 ? g[3] : 1) * (GUEST_NEUTRAL + (1 - GUEST_NEUTRAL) * smooth(0.012, 0.06, Cg));
      c = fromOklab(F.L + (L - F.L) * k, F.a + (ca * got - F.a) * k, F.b + (cb * got - F.b) * k)
        .map((v) => Math.min(1, Math.max(0, v)));
      // never brighter (dark) / darker (latte) than the flavour colour it stands in for
      const Y = luma(c);
      if (!light && Y > F.Y) c = c.map((v) => v * F.Y / Y);
      else if (light && Y < F.Y) { const k = (F.Y - Y) / Math.max(1e-6, 1 - Y); c = c.map((v) => v + (1 - v) * k); }
      for (let j = 0; j < 3; j++) out[i * 3 + j] = c[j];
    }
    return out;
  }

  let guest = null;            // null: the flavour's colours only. { A, B, wave } while a guest palette is up or leaving
  let guestMoving = false, guestDirty = false, guestTimer = 0, guestCssKey = '', guestT = null, lively = 0;
  const palOf = (T) => Float32Array.from(T.slice(12, 27));
  const newLayer = (cols, to, now) => ({ cols: cols, to: to, from: null, t0: 0, dur: 0, now: now });
  function retarget(layer, cols, to, now, dur) {
    layer.from = dur > 0 ? Float32Array.from(layer.now) : null;
    layer.cols = cols;
    layer.to = to;
    layer.t0 = now;
    layer.dur = dur;
  }
  // advance one layer; T is the flavour as it is on screen right now. True while it is fading.
  function layerStep(layer, T, now) {
    const tgt = layer.cols ? layer.to : T, o = layer.cols ? 0 : 12, out = layer.now;
    if (layer.from) {
      let k = (now - layer.t0) / layer.dur;
      if (k < 1) {
        k = k <= 0 ? 0 : k * k * k * (k * (k * 6 - 15) + 10);
        for (let i = 0; i < 15; i++) out[i] = layer.from[i] + (tgt[o + i] - layer.from[i]) * k;
        return true;
      }
      layer.from = null;
    }
    for (let i = 0; i < 15; i++) out[i] = tgt[o + i];
    return false;
  }
  function guestStep(now, T) {
    const g = guest;
    let moving = layerStep(g.A, T, now);
    if (g.B !== g.A) moving = layerStep(g.B, T, now) || moving;
    if (g.wave) {
      if (now - g.wave.t0 >= g.wave.dur) { g.A = g.B; g.wave = null; }   // the front has left the screen
      else moving = true;
    }
    if (!moving && !g.A.cols && !g.B.cols) guest = null;                // back to the flavour: nothing left to do
    guestMoving = moving;
    return moving;
  }
  // The CSS layers (the sketch without WebGL, the wandering light) take the same colours through
  // custom properties. Their 18%-over-the-ground mixes happen in gamma space, so each colour is
  // also held to its flavour colour's brightness there.
  function guestCss() {
    guestDirty = false;
    let key = '';
    const vals = [];
    if (guest) {
      const T = themeNow || guestT || (guestT = readTheme()), light = T[0] > 0.5, p = guest.B.now;
      const ground = light ? [255, 255, 255] : [toSrgb(T[6]), toSrgb(T[7]), toSrgb(T[8])];
      const mixY = (c) => luma([0, 1, 2].map((j) => toLinear(0.18 * c[j] + 0.82 * ground[j])));
      for (let i = 0; i < 5; i++) {
        let c = [toSrgb(p[i * 3]), toSrgb(p[i * 3 + 1]), toSrgb(p[i * 3 + 2])];
        const ref = mixY([toSrgb(T[12 + i * 3]), toSrgb(T[13 + i * 3]), toSrgb(T[14 + i * 3])]);
        for (let n = 0; n < 24 && (light ? mixY(c) < ref - 1e-4 : mixY(c) > ref + 1e-4); n++) {
          c = c.map((v) => (light ? Math.min(255, Math.round(v + (255 - v) * 0.08 + 0.5)) : Math.floor(v * 0.95)));
        }
        vals.push('rgb(' + c.join(' ') + ')');
      }
      key = vals.join('|');
    }
    if (key === guestCssKey) return;
    guestCssKey = key;
    for (let i = 0; i < 5; i++) {
      if (key) host.style.setProperty('--lbg-c' + (i + 1), vals[i]);
      else host.style.removeProperty('--lbg-c' + (i + 1));
    }
  }
  // While the loop runs it draws the change by itself. When nothing animates (a still frame, no
  // WebGL, a hidden tab) the change is stepped: a real GPU redraws every frame; software GL,
  // where a redraw is a ~50ms frame for the page, about three times a second (ten redraws for a
  // new palette, then none); the CSS sketch, dearer still to repaint, twice a second.
  // In a hidden tab nothing is drawn at all: the palette's state is kept (its fades run on the
  // clock), and the picture is brought up to date with one step when the tab is seen again.
  let guestRaf = 0, guestUnseen = false;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !guestUnseen) return;
    guestUnseen = false;
    guestKick();
  });
  function guestKick(drawn) {
    guestDirty = true;
    if (running) return;
    clearTimeout(guestTimer);
    cancelAnimationFrame(guestRaf);
    const step = (skipDraw) => {
      guestTimer = guestRaf = 0;
      if (running) return;
      if (document.hidden) { guestUnseen = true; return; }
      const now = performance.now(), gl = glReady && !lost && local && themeNow;
      if (gl && skipDraw !== true) draw(now);
      else if (!gl && guest) guestStep(now, guestT || (guestT = readTheme()));
      guestCss();
      if (!guest || !guestMoving) return;
      if (gl && !heavy) guestRaf = requestAnimationFrame(step);      // a real GPU: a frame is cheap
      else guestTimer = setTimeout(step, gl ? 360 : 500);
    };
    step(drawn);
  }
  function guestRetheme(T, animate) {
    guestT = T;
    if (!guest) return;
    const now = performance.now(), dur = animate ? THEME_FADE_MS : 0;
    if (guest.A.cols) retarget(guest.A, guest.A.cols, adapt(guest.A.cols, T), now, dur);
    if (guest.B !== guest.A && guest.B.cols) retarget(guest.B, guest.B.cols, adapt(guest.B.cols, T), now, dur);
    guestDirty = true;
  }
  // Without WebGL nobody else watches the flavour (ready() never ran): re-shape the guest here.
  new MutationObserver(() => {
    if (everReady) return;               // setTheme() does it, in step with the canvas
    guestRetheme(readTheme(), false);
    if (guest) guestKick();
  }).observe(root, { attributes: true, attributeFilter: ['data-theme'] });

  function parseColour(c) {
    if (typeof c === 'string') {
      const mm = /^#?([0-9a-f]{6})$/i.exec(c.trim());
      if (!mm) return null;
      const n = parseInt(mm[1], 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    if (!c || typeof c.length !== 'number' || c.length < 3) return null;
    const out = [+c[0], +c[1], +c[2]];
    for (let i = 0; i < 3; i++) { if (!isFinite(out[i])) return null; out[i] = Math.min(255, Math.max(0, out[i])); }
    if (c.length > 3 && isFinite(+c[3])) out.push(Math.min(1, Math.max(0, +c[3])));   // optional weight
    return out;
  }
  // where a wave starts: an element's centre or { x, y } in viewport px -> field space, plus how far the screen reaches from there
  function waveOrigin(o) {
    let x = NaN, y = NaN;
    if (o && typeof o.getBoundingClientRect === 'function') {
      const r = o.getBoundingClientRect();
      if (r.width || r.height) { x = r.left + r.width / 2; y = r.top + r.height / 2; }
    } else if (o) { x = +o.x; y = +o.y; }
    if (!isFinite(x) || !isFinite(y)) return null;
    const fx = (x - cssW / 2) / cssH, fy = -(y - cssH / 2) / cssH, hx = cssW / cssH / 2;
    return { x: fx, y: fy, reach: Math.hypot(Math.abs(fx) + hx, Math.abs(fy) + 0.5) };
  }
  /**
   * Lend the veils a palette, or take it back.
   *   colours  up to five [r, g, b] (0-255) or '#rrggbb', most prominent first; null / [] = the flavour's own colours.
   *            A colour may carry a weight, [r, g, b, w] with w 0..1: how far its slot goes toward it (1 if absent).
   *   opts     { fade: ms, origin: Element | { x, y } (viewport px; the colours spread from there), bloom: false to skip the extra light }
   * Returns true when a guest palette is (now) up. Never throws; calling it again with the same colours does nothing.
   */
  function setPalette(colours, opts) {
    try {
      opts = opts || {};
      const list = [];
      if (colours && typeof colours !== 'string' && typeof colours.length === 'number') {
        for (let i = 0; i < colours.length && list.length < 5; i++) { const c = parseColour(colours[i]); if (c) list.push(c); }
      }
      const cols = list.length ? list : null;
      const key = (c) => (c ? c.join('|') : '');
      if (key(cols) === key(guest ? guest.B.cols : null)) return !!cols;
      const reduced = reducedQuery.matches, live = glReady && !lost && !!themeNow;
      let fade = +opts.fade;
      if (!(fade >= 0)) fade = cols ? GUEST_FADE_MS : GUEST_LEAVE_MS;
      fade = Math.min(fade, 20000);
      // reduced motion: a plain quick fade where a frame is cheap, one redraw where it is not
      if (reduced) fade = live && !heavy ? Math.min(fade, 400) : 0;
      const now = performance.now(), T = themeTo || readTheme();
      guestT = T;
      if (!guest) {
        const showing = palOf(themeNow || T);
        guest = { A: newLayer(null, null, showing), B: null, wave: null };
        guest.B = guest.A;
      }
      const g = guest, to = cols ? adapt(cols, T) : null;
      const from = cols && running && !reduced && fade > 0 && !g.wave ? waveOrigin(opts.origin) : null;
      if (from) {
        // outside the front everything stays as it is; behind it the new palette is already complete
        g.B = newLayer(cols, to, Float32Array.from(to));
        g.wave = { t0: now, dur: fade, x: from.x, y: from.y, reach: from.reach, bloom: opts.bloom === false ? 0 : GUEST_BLOOM };
      } else if (g.wave) {
        // a wave is still travelling: both sides cross-fade where they are
        retarget(g.B, cols, to, now, Math.min(fade, 1400));
        if (!cols) retarget(g.A, null, null, now, fade);
      } else {
        retarget(g.A, cols, to, now, fade);
        g.B = g.A;
      }
      guestKick();
      return !!cols;
    } catch (err) {
      if (window.console) console.warn('living-bg: setPalette', err);
      return false;
    }
  }
  /**
   * One soft bloom through the veils from origin, colours unchanged (a new track of the same
   * album). Only while a guest palette is up, the picture is animating, and no wave is on its way.
   */
  function pulse(origin) {
    try {
      if (!guest || guest.wave || !guest.A.cols || !running || reducedQuery.matches) return false;
      const from = waveOrigin(origin);
      if (!from) return false;
      const A = guest.A;
      guest.B = { cols: A.cols, to: A.to, from: A.from, t0: A.t0, dur: A.dur, now: Float32Array.from(A.now) };
      guest.wave = { t0: performance.now(), dur: GUEST_FADE_MS, x: from.x, y: from.y, reach: from.reach, bloom: GUEST_BLOOM };
      return true;
    } catch (_) { return false; }
  }
  const api = window.__livingBg = window.__livingBg || {};
  api.setPalette = setPalette;
  api.pulse = pulse;

  // ---- events -------------------------------------------------------------
  // Nothing heavy ever runs on the scroll path. While animating, the loop reads scrollY itself.
  // When still: a capable GPU gets at most one frame per tick (and none once the hero is
  // off-screen); a slow/software one never redraws for scroll — it only moves a CSS layer.
  let stillRaf = 0;
  function onScroll() {
    if (!still || stillRaf) return;
    stillRaf = requestAnimationFrame(() => { stillRaf = 0; syncStill(); });
  }
  // one coalesced draw for everything else that happens outside the loop (resize, re-measure)
  // (Never for a tab nobody sees: the request is kept and made good when the tab is seen again.)
  let drawRaf = 0, drawUnseen = false;
  function requestDraw(evenIfRunning) {
    if (document.hidden) { drawUnseen = true; return; }
    if ((running && !evenIfRunning) || drawRaf) return;
    drawRaf = requestAnimationFrame(() => { drawRaf = 0; draw(performance.now()); });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !drawUnseen) return;
    drawUnseen = false;
    requestDraw(true);
  });

  function onPointer(e) {
    if (e.pointerType && e.pointerType !== 'mouse') return;
    pointer.tx = e.clientX;
    pointer.ty = e.clientY;
    if (!pointer.tp) { pointer.x = e.clientX; pointer.y = e.clientY; }
    pointer.tp = 1;
  }

  // performance.mark('living-bg:…') breadcrumbs: init → context → linked → first-frame
  const mark = (name) => { try { performance.mark('living-bg:' + name); } catch (_) { /* fine */ } };

  // first successful context: wire the page up and show the canvas
  function ready() {
    mark('linked');
    heavy = software && mode !== 'live';
    resize();
    setTheme(false, true);
    const s = scrollState();
    scrollV = edgeV = s.v;
    calm = s.calm;
    if (heroEl && window.ResizeObserver) {
      // the terminal grows as commands run; keep the hero's edge current
      new ResizeObserver(() => { if (measure()) requestDraw(); }).observe(heroEl);
    }
    // web fonts change the text boxes without resizing the hero
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (measure()) requestDraw(); });
    // …and so does their own content: the identity block widens when a track's line joins the
    // status word, and a calm pool that stayed the old size would leave the end of that line
    // on the bare silk. Any size change of a pooled text box is re-measured, once per frame
    // (and, like every redraw outside the loop, not at all while the tab is hidden: rAF waits).
    if (window.ResizeObserver) {
      let quietRaf = 0;
      const pooled = new ResizeObserver(() => {
        if (!quietRaf) quietRaf = requestAnimationFrame(() => { quietRaf = 0; if (measure()) requestDraw(); });
      });
      document.querySelectorAll(QUIET_SELECTOR).forEach((el) => pooled.observe(el));
    }

    if (reducedQuery.matches || heavy || mode === 'still') freeze();
    else { draw(performance.now()); start(); }
    host.classList.add('is-live'); // the canvas fades in over the CSS gradient
    mark('first-frame');
    // once the opaque canvas has faded in, the gradient underneath no longer needs painting
    setTimeout(() => { if (glReady && !lost) host.classList.add('is-covered'); }, 1000);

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
      else if (still && !heavy && mode !== 'still') { still = false; start(); }
      syncDrift();
    };
    if (reducedQuery.addEventListener) reducedQuery.addEventListener('change', onMotionPref);
    // the page being busy is not the GPU being slow: such windows are not measured
    try { new PerformanceObserver(() => { winBusy = true; }).observe({ entryTypes: ['longtask'] }); } catch (_) { /* not everywhere */ }
    // a zoom, or a move to another monitor, changes devicePixelRatio without a resize event
    const watchDpr = () => {
      if (!window.matchMedia) return;
      const mq = window.matchMedia('(resolution: ' + (window.devicePixelRatio || 1) + 'dppx)');
      const changed = () => { resize(); requestDraw(true); watchDpr(); };
      if (mq.addEventListener) mq.addEventListener('change', changed, { once: true });
    };
    watchDpr();
    installHook();
  }

  // ---- start-up ---------------------------------------------------------
  function giveUp() {
    glReady = false;
    stop();
    host.classList.remove('is-live', 'is-covered'); // the CSS gradient stays
    fallbackVeil();
  }
  function onRenderer(m) {
    if (m.t === 'ready') {
      if (!m.ok) return giveUp();
      // only names that are unmistakably CPU rasterisers; anything unknown or hidden counts as a real GPU
      software = /swiftshader|llvmpipe|softpipe|swrast|software rasterizer|software renderer|basic render driver/i.test(m.renderer || '');
      glReady = true;
      lost = false;
      noGL = false;
      host.classList.remove('is-veiled');
      syncDrift();
      // Remember a software-GL machine: its synchronous context creation is slow enough to
      // freeze the page, so next time it is kept out of the hero's entrance (see boot()).
      try {
        if (software) localStorage.setItem('living-bg-sw', '1');
        else localStorage.removeItem('living-bg-sw');
      } catch (_) { /* storage can be unavailable */ }
      if (!everReady) { everReady = true; ready(); return; }
      host.classList.add('is-live');               // context restored
      setTimeout(() => { if (glReady && !lost) host.classList.add('is-covered'); }, 1000);
      if (still) syncStill(true); else { draw(performance.now()); start(); }
    } else if (m.t === 'lost') {
      lost = true;
      stop();
      host.classList.remove('is-live', 'is-covered'); // the CSS gradient underneath takes over
      fallbackVeil();
    }
  }

  // The CSS gradient is what shows first. WebGL is set up in the first idle moment after
  // DOMContentLoaded (500ms at most); the canvas then fades in over the gradient as part of
  // the page's entrance.
  let booted = false;
  function boot() {
    if (booted) return;
    booted = true;
    const go = () => {
      mark('init');
      // reports are deferred a tick so that 'local' is assigned before the first one arrives
      try {
        local = createRenderer(canvas, { vert: VERT, frag: FRAG, sheets: smallQuery.matches ? 3 : 4, firefox: /firefox/i.test(navigator.userAgent) },
          (m) => Promise.resolve().then(() => onRenderer(m)));
      } catch (err) {
        local = null;
        giveUp();
        if (window.console) console.warn(err);
      }
      mark('context');
    };
    if (!late) {
      if (window.requestIdleCallback) requestIdleCallback(go, { timeout: 500 }); else setTimeout(go, 60);
      return;
    }
    // late ordering: after load, after the hero's entrance (motion.js marks <html class="m-hero-done">;
    // 2.5s cap), then idle
    const idle = () => { if (window.requestIdleCallback) requestIdleCallback(go, { timeout: 1200 }); else setTimeout(go, 120); };
    const entranceDone = () => !root.classList.contains('motion') || root.classList.contains('m-hero-done');
    const t0 = performance.now();
    const wait = () => { if (entranceDone() || performance.now() - t0 > 2500) idle(); else setTimeout(wait, 100); };
    wait();
  }
  // Normally: the first idle moment after DOMContentLoaded (as a deferred script this runs just
  // before it) — the earliest point that does not delay the page's own first paint.
  // On a machine remembered as software-GL (or with ?living-bg=late): only after load.
  let late = mode === 'late';
  try { late = late || localStorage.getItem('living-bg-sw') === '1'; } catch (_) { /* storage can be unavailable */ }
  if (document.readyState === 'complete') boot();
  else if (!late) document.addEventListener('DOMContentLoaded', boot, { once: true });
  window.addEventListener('load', boot, { once: true });

  // ---- debug / tuning hook ------------------------------------------------
  function installHook() {
    const sync = () => { const s = scrollState(); scrollV = edgeV = s.v; calm = s.calm; };
    Object.assign(api, {
      /** Freeze on an exact time (seconds) and draw that frame. */
      setTime(t) { stop(); frozenTime = +t; intro = 1; sync(); themeFrom = null; draw(performance.now()); },
      play() { frozenTime = null; if (!still) start(); },
      /** Seek the still's slow motion (heavy / no-WebGL modes) to t seconds; false stops it. */
      drift(t) { if (t === false) { clearInterval(driftTimer); driftTimer = 0; return; } driftT0 = performance.now() - t * 1000; driftStep(true); syncDrift(); },
      pause() { stop(); },
      redraw() { sync(); draw(performance.now()); },
      set(o) { if ('calm' in o) calm = o.calm; if ('intro' in o) intro = o.intro; if ('scroll' in o) scrollV = o.scroll; if ('pointer' in o) { pointer.x = pointer.tx = o.pointer[0]; pointer.y = pointer.ty = o.pointer[1]; pointer.p = pointer.tp = 1; } draw(performance.now()); },
      info() { return { running, still, heavy, draws, guest: guest ? { colours: guest.B.cols, adapted: guest.B.to ? Array.from(guest.B.to, toSrgb) : null, wave: !!guest.wave, moving: guestMoving, css: guestCssKey } : null, quiet: quiet.map((q) => q.map((v) => (v == null ? null : +v.toFixed(3)))), heroEnd, lost, software, scale, quality, size: [bufW, bufH], time, calm, frameEma, theme: themeNow && themeNow.slice(0, 3) }; },
      /** The rendered frame (RGBA, bottom-up) — used to verify text contrast. */
      pixels() { draw(performance.now()); return local.pixels(); },
      /** Time one finished draw (ms), optionally at another heavy-mode pixel budget. */
      cost(budget) {
        if (budget) { MAX_PIXELS_HEAVY = budget; resize(); }
        draw(performance.now());
        local.finish();
        const t0 = performance.now();
        local.render(frameData);
        local.finish();
        return { ms: performance.now() - t0, size: [bufW, bufH] };
      },
      /** Hold a guest palette's wave at a fraction (0..1) of its way, for looking at it. */
      seekGuest(k) { if (guest && guest.wave) { guest.wave.dur = 1e9; guest.wave.t0 = performance.now() - k * 1e9; } requestDraw(true); },
    });
  }
})();
