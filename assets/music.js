/*
 * music.js — the page listens along.
 *
 * When Discord says a track is playing (the presence that port-logic.js already receives from
 * Lanyard: no second connection, no polling), three things happen:
 *   1. the track's cover is loaded once, small, and a palette of up to five colours is read from
 *      it (or, when the picture cannot be read, derived from the title + artist, so every song
 *      still has its own look);
 *   2. that palette is handed to the living background (window.__livingBg.setPalette), which
 *      re-shapes it to the current flavour and lets it spread through the silk from the card;
 *   3. a small "now playing" card appears in the hero (a docked card on desktop, one line in
 *      the identity block on small screens) with cover, title, artist and progress.
 * When the music stops, the card leaves and the background drifts back to the flavour.
 *
 * Nothing here runs, loads or is added to the page while nothing plays.
 * Turn it off:  localStorage.setItem('music-bg', 'off')   (or ?music-bg=off)
 * See it without playing anything:  ?music-bg=demo
 * Debug hook:   window.__music  (info(), demo(presence) — see AGENTS.md)
 */
(() => {
  'use strict';

  let sw = '';
  try {
    sw = (new URLSearchParams(location.search).get('music-bg') || localStorage.getItem('music-bg') || '').trim().toLowerCase();
  } catch (_) { /* storage can be unavailable */ }
  if (sw === 'off') return;

  const root = document.documentElement;
  const hero = document.getElementById('hero');
  if (!hero) return;
  const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

  // ---- tuning -------------------------------------------------------------
  const FADE_IN_MS = 3600;        // a cover's colours spreading through the background
  const FADE_OUT_MS = 4000;       // drifting back to the flavour when the music stops
  const COVER_TIMEOUT_MS = 7000;  // per attempt at loading the cover
  const COVER_PATIENCE_MS = 1200; // the card waits this long for its cover before showing without it
  const END_GRACE_MS = 90000;     // a track that ended this long ago (by this device's clock) with no word from Discord since: the presence went stale
  const CACHE_KEY = 'music-bg:covers:v3';
  const CACHE_MAX = 24;
  const HOSTS_KEY = 'music-bg:hosts:v1';
  const FLAG_MS = 10 * 60e3;      // how long a failed cover, or what was learnt about a host, is believed before it is tried afresh
  const COVER_URL_MAX = 1000;     // longer than any real cover address
  const LINK_URL_MAX = 500;
  const PIXEL_BUDGET = 1.5e6;     // a picture with more pixels than this (about 1200x1200) is shown but not read: decoding it to read its colours would hold the page up
  // The only hosts a cover is ever requested from (what Discord / Lanyard presence points to).
  const okHost = (h) => h === 'i.scdn.co' || h === 'media.discordapp.net' || h === 'cdn.discordapp.com' || /^lh\d\.googleusercontent\.com$/.test(h);
  // The only hosts the card ever links to.
  const LINK_HOSTS = ['open.spotify.com', 'music.youtube.com', 'www.youtube.com', 'youtube.com', 'youtu.be', 'soundcloud.com', 'music.apple.com', 'tidal.com', 'listen.tidal.com', 'www.deezer.com', 'deezer.com'];
  const linkHost = (h) => LINK_HOSTS.indexOf(h) !== -1;
  // "Is this activity music?" is port-logic's rule (isMusicActivity: Discord's "listening" type, or a
  // known player by exact name), shared with the terminal's and the hero's status lines.
  const isMusic = (x) => (typeof window.isMusicActivity === 'function' ? window.isMusicActivity(x) : !!x && x.type === 2);

  // ---- reading the presence -------------------------------------------------
  const str = (v) => (typeof v === 'string' ? v.trim() : '');
  const stamp = (v) => { v = +v; return isFinite(v) && v > 0 ? (v < 1e11 ? v * 1000 : v) : 0; };   // ms (tolerates seconds)
  // An address is only used if, once the browser has parsed and normalised it, it is plain https
  // on an expected host: exact hostname, no user or password, the default port, not overlong, and
  // (where given) still under the path it was built for — '..', '%2e%2e' and backslashes are
  // resolved by the parser before that last check. Anything else is ''.
  function cleanUrl(u, host, max, under) {
    if (typeof u !== 'string' || !u || u.length > max) return '';
    try {
      const url = new URL(u);
      if (url.protocol !== 'https:' || url.username || url.password || url.port || !host(url.hostname)) return '';
      if (under && url.pathname.indexOf(under) !== 0) return '';
      return url.href.length <= max ? url.href : '';
    } catch (_) { return ''; }
  }
  // Discord's rules for an activity's assets.large_image
  function coverUrl(image, appId) {
    image = str(image);
    appId = appId == null ? '' : String(appId);
    if (!image || image.length > COVER_URL_MAX) return '';
    if (image.indexOf('mp:external/') === 0) return cleanUrl('https://media.discordapp.net/external/' + image.slice(12), okHost, COVER_URL_MAX, '/external/');
    if (image.indexOf('spotify:') === 0) return /^spotify:[A-Za-z0-9]{16,64}$/.test(image) ? 'https://i.scdn.co/image/' + image.slice(8) : '';
    if (image.indexOf('mp:') === 0) return /^mp:[a-z-]+\//.test(image) ? cleanUrl('https://media.discordapp.net/' + image.slice(3), okHost, COVER_URL_MAX, '/' + image.slice(3, image.indexOf('/') + 1)) : '';
    if (/^https:\/\//i.test(image)) return cleanUrl(image, okHost, COVER_URL_MAX);
    if (/^\d{6,24}$/.test(image) && /^\d{6,24}$/.test(appId)) return 'https://cdn.discordapp.com/app-assets/' + appId + '/' + image + '.png';
    return '';
  }
  // the same picture at thumbnail size, where the host has a documented way to ask for one
  function smaller(u) {
    try {
      const url = new URL(u);
      if (url.hostname === 'i.scdn.co') return u.replace('/image/ab67616d0000b273', '/image/ab67616d00001e02');   // 640px -> 300px
      if (url.hostname === 'media.discordapp.net') {
        if (!url.searchParams.has('width')) { url.searchParams.set('width', '160'); url.searchParams.set('height', '160'); }
        return url.href;
      }
      if (url.hostname === 'cdn.discordapp.com') {
        if (!url.searchParams.has('size')) url.searchParams.set('size', '128');
        return url.href;
      }
      return u.replace(/=w\d+-h\d+[^/?#]*$/, '=w160-h160-l90-rj');   // googleusercontent
    } catch (_) { return u; }
  }

  // presence -> { key, title, artist, album, source, cover, link, start, end, paused } or null
  function readTrack(data) {
    if (!data || typeof data !== 'object') return null;
    if (data.discord_status === 'offline') return null;       // both status lines say "offline": no card contradicting them
    const sp = data.spotify;
    if (data.listening_to_spotify && sp && typeof sp === 'object' && str(sp.song)) {
      const ts = sp.timestamps && typeof sp.timestamps === 'object' ? sp.timestamps : {};
      const id = /^[A-Za-z0-9]{10,40}$/.test(str(sp.track_id)) ? str(sp.track_id) : '';
      return track({
        id: id, title: str(sp.song), artist: str(sp.artist).replace(/\s*;\s*/g, ', '), album: str(sp.album), source: 'Spotify',
        cover: cleanUrl(str(sp.album_art_url), okHost, COVER_URL_MAX), link: id ? 'https://open.spotify.com/track/' + id : '',
        start: stamp(ts.start), end: stamp(ts.end), paused: false,
      });
    }
    const acts = Array.isArray(data.activities) ? data.activities : [];
    // the first activity that is music (the same pick as the terminal's status line)
    let a = null;
    for (let i = 0; i < acts.length && !a; i++) {
      const x = acts[i];
      if (x && typeof x === 'object' && isMusic(x)) a = x;
    }
    if (!a) return null;
    const details = str(a.details), state = str(a.state);
    const title = details || state;
    if (!title) return null;                                   // a bare "listening to <app>": nothing to show on a card
    const assets = a.assets && typeof a.assets === 'object' ? a.assets : {};
    const ts = a.timestamps && typeof a.timestamps === 'object' ? a.timestamps : {};
    const isSpotify = /^spotify$/i.test(str(a.name));
    const sync = isSpotify && /^[A-Za-z0-9]{10,40}$/.test(str(a.sync_id)) ? str(a.sync_id) : '';
    return track({
      id: sync, title: title, artist: details ? state : '', album: str(assets.large_text), source: str(a.name) || 'Music',
      cover: coverUrl(assets.large_image, a.application_id),
      link: sync ? 'https://open.spotify.com/track/' + sync
        : cleanUrl(str(a.details_url), linkHost, LINK_URL_MAX) || cleanUrl(str(a.state_url), linkHost, LINK_URL_MAX) || cleanUrl(str(a.url), linkHost, LINK_URL_MAX),
      start: stamp(ts.start), end: stamp(ts.end),
      paused: /paus/i.test(str(assets.small_text)) || /paus/i.test(str(assets.small_image)),
    });
  }
  function track(t) {
    t.title = t.title.slice(0, 300);
    t.artist = t.artist.slice(0, 300);
    t.album = t.album.slice(0, 300);
    t.source = t.source.slice(0, 40);
    t.key = t.id || t.source + '\u0001' + t.title + '\u0001' + t.artist;
    if (t.album === t.title) t.album = '';
    // Timestamps are only trusted when they make sense against this device's clock right now
    // (a visitor's clock can be minutes off): otherwise the card has no bar, no clock and no expiry.
    const now = Date.now();
    t.timed = !t.paused && t.start > 0 && t.start <= now + 5000 && (!t.end || (t.end > t.start && t.end >= now - 5000));
    return t;
  }

  // ---- colour ---------------------------------------------------------------
  const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const enc = (c) => Math.round(255 * Math.min(1, Math.max(0, c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)));
  // OKLab (Björn Ottosson), sRGB 0-255 in and out
  function toLab(r, g, b) {
    r = lin(r); g = lin(g); b = lin(b);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
  }
  function fromLab(L, a, b) {
    const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
    const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
    const s = Math.pow(L - 0.0894841775 * a - 1.2914855480 * b, 3);
    return [enc(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), enc(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), enc(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s)];
  }

  // A palette from a loaded image: up to five colours, most prominent first.
  // 40x40 px -> OKLab -> k-means (8 clusters, seeded farthest-first so a small accent keeps its
  // own cluster) -> near-black / near-white / grey clusters are dropped unless the picture is
  // (almost) nothing else -> the rest ordered by area x colourfulness, skipping near-duplicates
  // and favouring a spread of hues. Throws if the canvas is tainted (no CORS).
  function extractPalette(img) {
    const N = 40, K = 8;
    const cv = document.createElement('canvas');
    cv.width = cv.height = N;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, N, N);
    const d = ctx.getImageData(0, 0, N, N).data;
    const px = [];
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 127) px.push(toLab(d[i], d[i + 1], d[i + 2]));
    const n = px.length;
    if (n < 16) return null;
    const dist = (p, q) => { const dl = p[0] - q[0], da = p[1] - q[1], db = p[2] - q[2]; return dl * dl + da * da + db * db; };
    // seeds: the pixel nearest the mean, then repeatedly the pixel farthest from every seed so far
    const mean = [0, 0, 0];
    for (let i = 0; i < n; i++) { mean[0] += px[i][0] / n; mean[1] += px[i][1] / n; mean[2] += px[i][2] / n; }
    const near = new Float64Array(n).fill(Infinity);
    const cents = [];
    let pick = 0, best = Infinity;
    for (let i = 0; i < n; i++) { const q = dist(px[i], mean); if (q < best) { best = q; pick = i; } }
    for (let k = 0; k < K; k++) {
      cents.push(px[pick].slice());
      let far = -1;
      for (let i = 0; i < n; i++) { const q = dist(px[i], cents[k]); if (q < near[i]) near[i] = q; if (near[i] > far) { far = near[i]; pick = i; } }
      if (far < 1e-5) break;             // fewer distinct colours than clusters
    }
    const own = new Uint8Array(n);
    let count = [];
    for (let it = 0; it < 10; it++) {
      const sum = cents.map(() => [0, 0, 0]);
      count = cents.map(() => 0);
      for (let i = 0; i < n; i++) {
        let b = 0, bd = Infinity;
        for (let k = 0; k < cents.length; k++) { const q = dist(px[i], cents[k]); if (q < bd) { bd = q; b = k; } }
        own[i] = b; count[b]++;
        sum[b][0] += px[i][0]; sum[b][1] += px[i][1]; sum[b][2] += px[i][2];
      }
      for (let k = 0; k < cents.length; k++) if (count[k]) cents[k] = [sum[k][0] / count[k], sum[k][1] / count[k], sum[k][2] / count[k]];
    }
    const all = cents.map((c, k) => ({ lab: c, L: c[0], C: Math.hypot(c[1], c[2]), share: count[k] / n })).filter((c) => c.share >= 0.004);
    const coloured = all.filter((c) => c.C >= 0.035 && c.L >= 0.12 && c.L <= 0.97);
    const plain = all.filter((c) => coloured.indexOf(c) === -1).sort((p, q) => q.share - p.share);
    let colourShare = 0;
    for (let i = 0; i < coloured.length; i++) colourShare += coloured[i].share;
    let pool;
    if (colourShare < 0.015) pool = plain;                       // a monochrome cover: its greys are its palette
    else {
      pool = coloured;
      // Mostly plain (a mark on white, type on black, a small picture on cream): the plain ground,
      // all of it taken as one, is the cover's main colour, and what colour there is will be its accent.
      if (colourShare < 0.25 && plain.length) {
        const ground = plain[0];
        for (let i = 1; i < plain.length; i++) ground.share += plain[i].share;
        pool = coloured.concat(ground);
      }
    }
    for (let i = 0; i < pool.length; i++) pool[i].score = Math.pow(pool[i].share, 0.6) * (0.3 + Math.min(pool[i].C, 0.2) / 0.2);
    // how different two colours look as veils: hue and chroma count in full, lightness for half
    // (the background gives every colour its own lightness anyway)
    const apart = (p, q) => { const dl = 0.5 * (p[0] - q[0]), da = p[1] - q[1], db = p[2] - q[2]; return Math.sqrt(dl * dl + da * da + db * db); };
    const out = [];
    while (out.length < 5 && pool.length) {
      let bi = -1, bs = -1;
      for (let i = 0; i < pool.length; i++) {
        let gap = Infinity;
        for (let j = 0; j < out.length; j++) gap = Math.min(gap, apart(pool[i].lab, out[j].lab));
        if (gap < 0.06) continue;                               // as good as a colour already taken
        const s = pool[i].score * (out.length ? 0.35 + Math.min(1, gap / 0.2) : 1);
        if (s > bs) { bs = s; bi = i; }
      }
      if (bi < 0) break;
      const c = pool.splice(bi, 1)[0];
      c.mass = c.share;
      out.push(c);
    }
    if (!out.length) return null;
    // what was passed over as a near-duplicate still counts toward the colour it resembles
    for (let i = 0; i < pool.length; i++) {
      let bj = -1, bd = 0.12;
      for (let j = 0; j < out.length; j++) { const q = apart(pool[i].lab, out[j].lab); if (q < bd) { bd = q; bj = j; } }
      if (bj >= 0) out[bj].mass += pool[i].share;
    }
    // Big colours and small ones. A colour that covers little of the cover next to the largest
    // (under a quarter of its area) is an accent: at most one accent is kept, it gets one place
    // of the five, and it carries a weight (0.25 … 0.5, by its area) that tells the background
    // to only lean toward it there — a red dot on a cream cover must not turn the silk red.
    // The big colours share the other places by area (square root, at least one each), and
    // like colours are kept apart.
    let top = out[0];
    for (let i = 1; i < out.length; i++) if (out[i].mass > top.mass) top = out[i];
    const big = out.filter((c) => c.mass >= 0.25 * top.mass);
    let accent = null;
    for (let i = 0; i < out.length; i++) if (big.indexOf(out[i]) === -1 && (!accent || out[i].score > accent.score)) accent = out[i];
    if (big.length >= 5) accent = null;
    let total = 0;
    for (let i = 0; i < big.length; i++) { big[i].w = Math.sqrt(big[i].mass); total += big[i].w; }
    const places = 5 - (accent ? 1 : 0);
    let left = places - big.length;
    for (let i = 0; i < big.length; i++) { big[i].want = places * big[i].w / total; big[i].n = 1; }
    while (left-- > 0) {
      let bi = 0;
      for (let i = 1; i < big.length; i++) if (big[i].want - big[i].n > big[bi].want - big[bi].n) bi = i;
      big[bi].n++;
    }
    const all5 = big.slice();
    if (accent) { accent.n = 1; accent.weight = Math.max(0.25, Math.min(1, accent.mass / (0.5 * top.mass))); all5.push(accent); }
    const seq = [];
    let prev = null;
    for (let k = 0; k < 5; k++) {
      let pickc = null;
      for (let i = 0; i < all5.length; i++) if (all5[i].n > 0 && all5[i] !== prev && (!pickc || all5[i].n > pickc.n)) pickc = all5[i];
      if (!pickc) pickc = prev;
      pickc.n--;
      seq.push(pickc);
      prev = pickc;
    }
    return seq.map((c) => { const rgb = fromLab(c.lab[0], c.lab[1], c.lab[2]); if (c.weight) rgb.push(+c.weight.toFixed(2)); return rgb; });
  }

  // No readable picture: a palette from the track itself. Same title + artist, same colours, always.
  function derivedPalette(seed) {
    let h = 2166136261;
    for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
    h >>>= 0;
    const base = h % 360, spread = 26 + ((h >>> 12) % 30), kind = (h >>> 9) % 3;
    const hues = kind === 0 ? [0, spread, -spread, 2 * spread] : kind === 1 ? [0, 180 - spread, spread, 180 + spread] : [0, 120, 240, spread];
    return hues.map((dh, i) => {
      const a = (base + dh + 360) % 360 * Math.PI / 180, C = 0.13;
      return fromLab(i % 2 ? 0.62 : 0.72, C * Math.cos(a), C * Math.sin(a));
    });
  }

  // ---- covers: one load per picture, remembered ------------------------------
  // url -> { src, cors, palette, derived, img, failed, at }   (src '' = nothing to show)
  const covers = new Map();
  function stored() {
    try { const o = JSON.parse(sessionStorage.getItem(CACHE_KEY) || '{}'); return o && typeof o === 'object' ? o : {}; } catch (_) { return {}; }
  }
  // Kept for the tab session: palettes that were really read from a picture, and — for a while
  // (FLAG_MS) — covers that could not be had at all, so that neither is asked for again.
  function keep(url, entry) {              // newest last; the oldest (and its <img>) goes when there are too many
    covers.delete(url);
    covers.set(url, entry);
    while (covers.size > CACHE_MAX) covers.delete(covers.keys().next().value);
  }
  function remember(url, entry) {
    entry.at = Date.now();
    keep(url, entry);
    if (entry.derived && !entry.failed) return;
    try {
      const o = stored(), keys = Object.keys(o);
      delete o[url];
      while (keys.length >= CACHE_MAX) delete o[keys.shift()];
      o[url] = entry.failed ? { f: entry.at } : { s: entry.src, p: entry.palette };
      sessionStorage.setItem(CACHE_KEY, JSON.stringify(o));
    } catch (_) { /* storage can be unavailable or full */ }
  }
  const noCover = (seed) => ({ src: '', cors: false, palette: derivedPalette(seed), derived: true, failed: true });
  function recall(url, seed) {
    const had = covers.get(url);
    if (had && !(had.failed && Date.now() - had.at > FLAG_MS)) { keep(url, had); return had; }
    covers.delete(url);
    const e = stored()[url];
    if (!e || typeof e !== 'object') return null;
    let entry = null;
    if (typeof e.f === 'number') {
      if (Date.now() - e.f > FLAG_MS || e.f > Date.now()) return null;
      entry = noCover(seed);
      entry.at = e.f;
    } else {
      if (!cleanUrl(e.s, okHost, COVER_URL_MAX) || !Array.isArray(e.p)) return null;
      const pal = e.p.filter((c) => Array.isArray(c) && (c.length === 3 || c.length === 4) && c.every((v, i) => typeof v === 'number' && v >= 0 && v <= (i < 3 ? 255 : 1))).slice(0, 5);
      if (!pal.length) return null;
      entry = { src: e.s, cors: true, palette: pal, derived: false, at: Date.now() };
    }
    keep(url, entry);
    return entry;
  }

  // What has been learnt about a cover host in this tab session — each for a limited time, longer
  // every time it is learnt again (10 min, 20, 40 …):
  //   p  asked plainly until then: it kept refusing CORS requests for pictures it serves plainly
  //   t  asked for the full-size picture until then: its thumbnail address did not work
  //   r  CORS refusals in a row (a readable load resets it)   c / n  how often p / t were set
  const hostOf = (u) => { try { return new URL(u).hostname; } catch (_) { return ''; } };
  let hostMem = null;
  function hostState(h) {
    if (!hostMem) {
      hostMem = {};
      try { const o = JSON.parse(sessionStorage.getItem(HOSTS_KEY) || '{}'); if (o && typeof o === 'object') hostMem = o; } catch (_) { /* none */ }
    }
    let s = hostMem[h];
    if (!s || typeof s !== 'object') s = hostMem[h] = {};
    ['p', 't', 'r', 'c', 'n'].forEach((k) => { if (typeof s[k] !== 'number' || !isFinite(s[k]) || s[k] < 0) s[k] = 0; });
    const latest = Date.now() + FLAG_MS * 64;
    if (s.p > latest) s.p = 0;
    if (s.t > latest) s.t = 0;
    return s;
  }
  function saveHosts() {
    try { sessionStorage.setItem(HOSTS_KEY, JSON.stringify(hostMem)); } catch (_) { /* storage can be unavailable */ }
  }
  const longer = (times) => Date.now() + FLAG_MS * Math.min(64, Math.pow(2, Math.max(0, times - 1)));

  // The colours of a loaded, readable picture. Reading them means decoding the picture at full
  // size, which browsers do on the main thread for an <img> (measured here: ~10-15ms per
  // megapixel, createImageBitmap included — 0.4s for a 6000x6000 cover). Covers come as
  // thumbnails of a few hundred pixels (a few ms); a picture over the budget is shown but not
  // read, and its track gets the derived palette.
  function readPalette(img) {
    if (img.naturalWidth * img.naturalHeight > PIXEL_BUDGET) return null;
    try { return extractPalette(img); } catch (_) { return null; }
  }

  const loading = new Map();             // url -> callbacks waiting for the same picture
  // At most two requests per cover:
  //   1. the thumbnail, with CORS (readable: the palette comes from the picture);
  //   2. if that fails, the same address plainly — if that works the first failure was a refused
  //      CORS request (or a passing glitch): the picture is shown, the palette comes from the
  //      track. A host that does this twice running is asked plainly from then on (see above).
  //      If it fails as well, the cover is given up (and remembered as such), and the next cover
  //      from that host is asked for at full size in case it was the thumbnail address.
  // An attempt that times out ends the matter at once: the host is not answering.
  function loadCover(url, seed, done) {
    const known = recall(url, seed);
    if (known) return done(known);
    if (loading.has(url)) { loading.get(url).push(done); return; }
    loading.set(url, [done]);
    const finish = (entry) => {
      remember(url, entry);
      const cbs = loading.get(url) || [];
      loading.delete(url);
      cbs.forEach((cb) => { try { cb(entry); } catch (_) { /* one listener failing must not stop the rest */ } });
    };
    const H = hostState(hostOf(url)), small = smaller(url);
    const first = small !== url && H.t <= Date.now() ? small : url;
    const load = (src, cors, ok, ko) => {
      const img = coverElement(cors);
      let settled = false;
      const end = (good, timedOut) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        img.onload = img.onerror = null;
        if (good) return ok(img);
        img.src = '';                      // stop a request that is still in flight
        ko(timedOut);
      };
      const timer = setTimeout(() => end(false, true), COVER_TIMEOUT_MS);
      img.onload = () => end(true);
      img.onerror = () => end(false, false);
      img.src = src;
    };
    const shown = (img, src) => finish({ src: src, cors: false, palette: derivedPalette(seed), derived: true, img: img });   // seen but not read
    const gone = (wasThumb) => {
      if (wasThumb) { H.n++; H.t = longer(H.n); saveHosts(); }
      finish(noCover(seed));
    };
    if (H.p > Date.now()) {
      // a host known to refuse CORS: plainly, thumbnail first
      load(first, false, (img) => shown(img, first), (timedOut) => {
        if (timedOut || first === url) return gone(false);
        load(url, false, (img) => { H.n++; H.t = longer(H.n); saveHosts(); shown(img, url); }, () => gone(false));
      });
      return;
    }
    load(first, true, (img) => {
      if (H.r || H.c || (first === small && H.n)) { H.r = 0; H.c = 0; if (first === small) H.n = 0; saveHosts(); }
      const palette = readPalette(img);
      finish({ src: first, cors: true, palette: palette || derivedPalette(seed), derived: !palette, img: img });   // (the element itself becomes the card's picture)
    }, (timedOut) => {
      if (timedOut) return gone(false);
      load(first, false, (img) => {
        H.r++;
        if (H.r >= (H.c ? 1 : 2)) { H.c++; H.p = longer(H.c); H.r = 0; }
        saveHosts();
        shown(img, first);
      }, () => gone(first !== url));
    });
  }

  // ---- the card ---------------------------------------------------------------
  // Built on the first track, never before. Two renderings of the same thing, one of which is
  // displayed (music.css decides): the docked card (child of .hero) and the one-line version
  // that takes the place of the status line in the identity block.
  let ui = null;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  function eq() {
    const e = el('span', 'np-eq');
    e.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 4; i++) e.appendChild(el('i'));
    return e;
  }
  function art(cls) {
    const box = el('span', cls);
    box.setAttribute('aria-hidden', 'true');
    return box;
  }
  // The cover is shown with the very <img> that loaded it (no second request, whatever the
  // cache does): it is moved into whichever rendering is displayed right now.
  let coverImg = null;
  function placeCover() {
    if (!ui) return;
    const img = coverImg && coverImg.complete && coverImg.naturalWidth > 0 ? coverImg : null;
    const target = visibleArt() || ui.arts[0];
    for (let i = 0; i < ui.arts.length; i++) {
      const box = ui.arts[i];
      const old = box.querySelectorAll('.np-img');
      for (let j = 0; j < old.length; j++) if (old[j] !== img || box !== target) old[j].remove();
      if (box === target && img && img.parentNode !== box) box.insertBefore(img, box.firstChild);
      box.classList.toggle('has-img', box === target && !!img);
    }
  }
  function build() {
    const eyebrow = hero.querySelector('.hero-eyebrow');
    const dock = el('aside', 'np');
    dock.id = 'now-playing';
    dock.setAttribute('aria-label', 'Now playing');
    const card = el('a', 'np-card');
    const a1 = art('np-art');
    a1.appendChild(el('span', 'np-note'));
    const meta = el('span', 'np-meta');
    const label = el('span', 'np-label');
    const state = el('span', 'np-state', 'now playing');
    const source = el('span', 'np-source');
    label.append(eq(), state, source);
    const title = el('span', 'np-title');
    const sub = el('span', 'np-sub');
    const artist = el('span', 'np-artist');
    const clock = el('span', 'np-clock');
    clock.setAttribute('aria-hidden', 'true');
    sub.append(artist, clock);
    meta.append(label, title, sub);
    const bar = el('span', 'np-bar');
    bar.setAttribute('aria-hidden', 'true');
    const fill = el('i');
    bar.appendChild(fill);
    card.append(a1, meta, bar);
    dock.appendChild(card);
    hero.appendChild(dock);

    let line = null, lineTitle = null, lineArtist = null, lineSep = null, a2 = null, lineFill = null;
    if (eyebrow) {
      line = el('a', 'np-line');
      line.id = 'now-playing-line';
      a2 = art('np-line-art');
      const text = el('span', 'np-line-text');
      lineTitle = el('span', 'np-line-title');
      lineSep = el('span', 'np-line-sep', ' · ');
      lineArtist = el('span', 'np-line-artist');
      text.append(lineTitle, lineSep, lineArtist);
      const lbar = el('span', 'np-bar');
      lbar.setAttribute('aria-hidden', 'true');
      lineFill = el('i');
      lbar.appendChild(lineFill);
      line.append(a2, eq(), text, lbar);
      eyebrow.appendChild(line);
    }
    // text of any script: direction from the text itself (an ellipsis must eat the end, not the start)
    // (the one-line version is one run of text: its container takes the direction of the title — the
    // parts inside carry no dir attribute, which would hide their text from it; music.css isolates them)
    [title, artist, lineTitle && lineTitle.parentNode].forEach((e) => { if (e) e.dir = 'auto'; });
    ui = { dock: dock, card: card, line: line, arts: [a1].concat(a2 ? [a2] : []), state: state, source: source, title: title, artist: artist, clock: clock,
      fills: [fill].concat(lineFill ? [lineFill] : []), bars: [bar].concat(lineFill ? [lineFill.parentNode] : []), lineTitle: lineTitle, lineArtist: lineArtist, lineSep: lineSep };
    // the clock only ticks while the hero is on screen
    if ('IntersectionObserver' in window) new IntersectionObserver((en) => { inView = en[0].isIntersecting; syncClock(); }).observe(hero);
    window.addEventListener('resize', () => { if (!fitRaf) fitRaf = requestAnimationFrame(() => { fitRaf = 0; fit(); }); }, { passive: true });
  }

  let cur = null;           // the track on the card
  let seq = 0;              // bumps on every change: late answers from an earlier track are dropped
  let shown = false, inView = true, clockTimer = 0, staleTimer = 0, showTimer = 0, slowTimer = 0, fitRaf = 0, cheered = false;

  function setLink(a, t) {
    if (!a) return;
    const what = t.title + (t.artist ? ' by ' + t.artist : '');
    if (t.link) {
      a.href = t.link;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.setAttribute('aria-label', (t.paused ? 'Paused: ' : 'Now playing: ') + what + ', on ' + t.source + ' (opens in a new tab)');
      a.removeAttribute('role');
    } else {
      a.removeAttribute('href');
      a.removeAttribute('target');
      a.removeAttribute('rel');
      a.setAttribute('role', 'group');
      a.setAttribute('aria-label', (t.paused ? 'Paused: ' : 'Now playing: ') + what + ', on ' + t.source);
    }
    a.removeAttribute('title');            // (the label above already says it: a title as well is read out twice)
  }
  function renderText(t) {
    ui.state.textContent = t.paused ? 'paused' : 'now playing';
    ui.source.textContent = t.source;
    ui.title.textContent = t.title;
    ui.title.title = t.title + (t.album ? ' — ' + t.album : '');        // full text for a clipped line, on the text itself
    ui.artist.textContent = t.artist || t.album || t.source;
    ui.artist.title = ui.artist.textContent;
    setLink(ui.card, t);
    if (ui.line) {
      ui.lineTitle.textContent = t.title;
      ui.lineArtist.textContent = t.artist;
      ui.lineSep.hidden = !t.artist;
      ui.lineTitle.parentNode.title = t.title + (t.artist ? ' · ' + t.artist : '') + ' (' + t.source + ')';
      setLink(ui.line, t);
    }
    root.classList.toggle('music-paused', !!t.paused);
  }
  const mmss = (ms) => {
    const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), r = s % 60;
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (r < 10 ? '0' : '') + r;
  };
  function tick() {
    if (!cur || !ui) return;
    const timed = cur.timed, span = cur.end - cur.start;
    const pos = timed ? Math.max(0, Date.now() - cur.start) : 0;
    const hasBar = timed && span > 0;
    const k = hasBar ? Math.min(1, pos / span) : 0;
    for (let i = 0; i < ui.fills.length; i++) {
      ui.bars[i].hidden = !hasBar;
      ui.fills[i].style.transform = 'scaleX(' + k.toFixed(4) + ')';
    }
    const text = !timed ? '' : hasBar ? mmss(Math.min(pos, span)) + ' / ' + mmss(span) : mmss(pos);
    if (ui.clock.textContent !== text) ui.clock.textContent = text;
    stepBars();
  }
  // Where the background has settled for a still picture (software rendering, or no WebGL) a
  // running CSS animation is dear: every frame is composited on the CPU (measured: a third of a
  // core for these four bars). There the bars take a new height with each tick of the clock instead.
  let barStep = 0;
  function stepBars() {
    const layer = document.querySelector('.background-animation');
    const frugal = !!layer && (layer.classList.contains('is-heavy') || layer.classList.contains('is-veiled'));
    if (frugal !== root.classList.contains('music-frugal')) root.classList.toggle('music-frugal', frugal);
    if (!frugal || !cur || cur.paused || reducedQuery.matches) return;
    barStep++;
    // (the terminal's own status bars are held still there by styles.css: they step along)
    const bars = hero.querySelectorAll('.np-eq i, .cli-equalizer .cli-bar');
    for (let i = 0; i < bars.length; i++) bars[i].style.transform = 'scaleY(' + (0.3 + 0.7 * Math.abs(Math.sin(barStep * (1.7 + 0.9 * (i % 4)) + i))).toFixed(2) + ')';
  }
  function syncClock() {
    const want = !!cur && shown && !cur.paused && inView && !document.hidden;   // (once a second; nothing runs while nothing plays)
    if (want && !clockTimer) { tick(); clockTimer = setInterval(tick, 1000); }
    else if (!want && clockTimer) { clearInterval(clockTimer); clockTimer = 0; }
  }
  document.addEventListener('visibilitychange', syncClock);

  // The docked card needs free room under the hero's buttons. music.css gives it that on tall
  // enough desktop screens; if a layout still leaves too little (zoomed text, a grown hero),
  // html.music-tight switches to the one-line version.
  function fit() {
    if (!ui) return;
    root.classList.remove('music-tight');
    if (getComputedStyle(ui.dock).display !== 'none') {
      const links = hero.querySelector('.hero-links'), cue = hero.querySelector('.scroll-cue');
      const r = ui.dock.getBoundingClientRect(), h = hero.getBoundingClientRect();
      const below = links ? links.getBoundingClientRect().bottom : 0;
      const c = cue && cue.offsetWidth ? cue.getBoundingClientRect() : null;
      // (the card's entrance moves it a few px; measure the resting place)
      const top = h.bottom - parseFloat(getComputedStyle(ui.dock).bottom || 0) - r.height;
      if (top < below + 24 || (c && r.right > c.left - 8 && top < c.bottom)) root.classList.add('music-tight');
    }
    placeCover();                           // whichever rendering is displayed now: the cover follows it
  }
  function visibleArt() {
    for (let i = 0; ui && i < ui.arts.length; i++) if (ui.arts[i].getClientRects().length) return ui.arts[i];
    return null;
  }
  const entranceDone = () => !root.classList.contains('motion') || root.classList.contains('m-hero-done');

  // ---- the background -----------------------------------------------------------
  const bg = () => (window.__livingBg && typeof window.__livingBg.setPalette === 'function' ? window.__livingBg : null);
  function paint(palette, fresh) {
    const b = bg();
    if (!b) return;
    try {
      const origin = visibleArt();
      b.setPalette(palette, { fade: FADE_IN_MS, origin: origin });
      // a new track whose colours are the ones already up (same album): still one soft bloom
      // (does nothing when setPalette has just sent a wave of its own)
      if (fresh && typeof b.pulse === 'function') b.pulse(origin);
    } catch (_) { /* the card works without the background */ }
  }
  function unpaint() {
    const b = bg();
    if (b) { try { b.setPalette(null, { fade: FADE_OUT_MS }); } catch (_) { /* fine */ } }
  }

  function applyCover(entry) {
    // the card's own colour: the first colourful entry (a grey ground may lead the palette)
    let lead = entry.palette[0], lab = toLab(lead[0], lead[1], lead[2]), C = Math.hypot(lab[1], lab[2]);
    for (let i = 1; i < entry.palette.length && C < 0.04; i++) {
      const p = entry.palette[i], l2 = toLab(p[0], p[1], p[2]), c2 = Math.hypot(l2[1], l2[2]);
      if (c2 >= 0.04) { lead = p; lab = l2; C = c2; }
    }
    let second = lead;
    for (let i = 0; i < entry.palette.length && second === lead; i++) if (entry.palette[i].join() !== lead.join()) second = entry.palette[i];
    // the card's accent: the lead colour's hue and chroma; music.css picks the lightness per flavour
    tint({ '--np-h': ((Math.atan2(lab[2], lab[1]) * 180 / Math.PI + 360) % 360).toFixed(1), '--np-ch': C.toFixed(3), '--np-raw': 'rgb(' + lead.slice(0, 3).join(' ') + ')', '--np-raw2': 'rgb(' + second.slice(0, 3).join(' ') + ')' });
    if (entry.src && !entry.img) {
      // a palette remembered from earlier in this tab session: the picture itself is fetched to be shown (the browser has it cached)
      const img = entry.img = coverElement(entry.cors);
      img.onload = () => { if (coverImg === img) placeCover(); };
      img.onerror = () => { if (entry.img === img) entry.img = null; if (coverImg === img) { coverImg = null; placeCover(); } };
      img.src = entry.src;
    }
    coverImg = entry.img || null;
    placeCover();
  }
  // no cover (yet): the placeholder tile and the flavour's accent
  function plainCover() {
    tint(null);
    coverImg = null;
    placeCover();
  }
  // the card's colours, on the two renderings themselves (set higher up, a custom property would have everything below restyled)
  function tint(props) {
    [ui.dock, ui.line].forEach((e) => {
      if (!e) return;
      ['--np-h', '--np-ch', '--np-raw', '--np-raw2'].forEach((p) => { if (props) e.style.setProperty(p, props[p]); else e.style.removeProperty(p); });
      e.classList.toggle('has-colour', !!props);
    });
  }
  function coverElement(cors) {
    const img = new Image();
    img.className = 'np-img';
    img.alt = '';
    img.decoding = 'async';
    img.draggable = false;
    img.referrerPolicy = 'no-referrer';
    if (cors) img.crossOrigin = 'anonymous';
    return img;
  }

  function show() {
    if (shown || !cur) return;
    clearTimeout(showTimer);
    // never in the middle of the hero's entrance: wait for it (3s at most)
    if (!showSince) showSince = performance.now();
    if (!entranceDone() && performance.now() - showSince < 3000) { showTimer = setTimeout(show, 120); return; }
    shown = true;
    stepBars();
    fit();
    void ui.dock.offsetWidth;             // the hidden state is committed before the transition starts
    root.classList.add('music-on');
    syncClock();
    if (pendingPaint) { const p = pendingPaint; pendingPaint = null; paint(p.palette, p.fresh); }
    if (!cheered) {
      // Clawd notices the first track of a visit (once per tab session), if he is around and free
      cheered = true;
      try {
        if (!sessionStorage.getItem('music-bg:hi')) {
          sessionStorage.setItem('music-bg:hi', '1');
          setTimeout(() => { try { if (cur && window.Pets && Pets.clawd && typeof Pets.clawd.do === 'function') Pets.clawd.do('celebrate'); } catch (_) { /* no pets */ } }, 1800);
        }
      } catch (_) { /* storage can be unavailable */ }
    }
  }
  let pendingPaint = null, showSince = 0, slowKey = '';

  function start(t, fresh) {
    const mine = ++seq;
    cur = t;
    if (!ui) build();
    renderText(t);
    tick();
    clearTimeout(staleTimer);
    // With believable timestamps, a track that ended well over a minute ago with no word from
    // Discord since is taken to be over (a connection that died quietly). Every presence update
    // that still lists the track starts this afresh — Discord's word counts for more than this
    // device's clock.
    expire();
    const seed = t.title + '\u0001' + t.artist;
    // A slow cover host must not hold the card back: after a moment it shows without the
    // picture, in the flavour's own accent, and takes its colours when (if) they arrive.
    // (Armed once per track + cover: presence updates that repeat the same track while its
    // cover is still on the way must not keep pushing that moment back.)
    const waitKey = t.key + '\u0001' + t.cover;
    if (slowKey !== waitKey) {
      slowKey = waitKey;
      clearTimeout(slowTimer);
      slowTimer = setTimeout(() => { if (cur && slowKey === waitKey) { plainCover(); show(); } }, COVER_PATIENCE_MS);
    }
    const ready = (entry) => {
      if (seq !== mine || !cur) return;
      clearTimeout(slowTimer);
      applyCover(entry);
      if (t.paused) { pendingPaint = null; unpaint(); show(); return; }   // paused: the card stays, the colours drift home
      if (shown) paint(entry.palette, fresh);
      else { pendingPaint = { palette: entry.palette, fresh: false }; show(); }
    };
    if (t.art) ready(t.art);                                  // (demo: a cover made on the spot)
    else if (t.cover) loadCover(t.cover, seed, ready);
    else ready({ src: '', cors: false, palette: derivedPalette(seed), derived: true });
    syncClock();
  }
  function expire() {
    clearTimeout(staleTimer);
    const t = cur, mine = seq;
    if (t && t.timed && t.end && t.end - Date.now() < 6 * 3600e3) staleTimer = setTimeout(() => { if (seq === mine) stop(); }, Math.max(0, t.end - Date.now()) + END_GRACE_MS);
  }
  function stop() {
    ++seq;
    clearTimeout(staleTimer);
    clearTimeout(showTimer);
    clearTimeout(slowTimer);
    pendingPaint = null;
    showSince = 0;
    slowKey = '';
    if (!cur) return;
    cur = null;
    shown = false;
    root.classList.remove('music-on', 'music-paused');
    syncClock();
    unpaint();
  }

  // Nothing is shown — no card, and so no colours either — unless music.css is really applied
  // (it announces itself with a custom property): the card unstyled would wreck the hero.
  let styled = false;
  const hasStyles = () => styled || (styled = getComputedStyle(root).getPropertyValue('--music-css').trim() === '1');

  function onPresence(data) {
    let t = null;
    try { t = hasStyles() ? readTrack(data) : null; } catch (_) { t = null; }
    try {
      if (!t) return stop();
      if (!cur || cur.key !== t.key) return start(t, !!cur);
      // the same track: a seek, a pause, a resume, or a cover that arrived late
      const changed = cur.cover !== t.cover || cur.paused !== t.paused;
      if (changed || cur.start !== t.start || cur.end !== t.end || cur.link !== t.link) start(t, false);
      else expire();                       // said again, unchanged: still playing as far as Discord knows
    } catch (err) {
      if (window.console) console.warn('music:', err);
    }
  }

  // ---- ?music-bg=demo -------------------------------------------------------------
  // A way to see all this without playing music: a few made-up tracks take turns, their
  // covers drawn right here (no network at all), then silence, and round again. The real
  // presence is ignored meanwhile.
  function runDemo() {
    const SETS = [
      ['Neon Harbour', 'The Night Ferries', ['#ff4d8d', '#3b1a6e', '#12b5cb', '#ffd166']],
      ['Moss & Ember', 'Quiet Cartographers', ['#2f6b3c', '#d9a441', '#1d3b2a', '#f2e2b0']],
      ['Blue Hour', 'Satellite Weather', ['#0b1f5c', '#3a6ff0', '#0a0f2e', '#8fb4ff']],
      ['Paper Moon', 'Low Tide Radio', ['#f2f0ea', '#d8d5cc', '#c9c6bd', '#e23d28']],
    ];
    const arts = [];
    const artOf = (i) => {
      if (arts[i]) return arts[i];
      const c = SETS[i][2], cv = document.createElement('canvas');
      cv.width = cv.height = 160;
      const x = cv.getContext('2d'), g = x.createLinearGradient(0, 0, 160, 160);
      g.addColorStop(0, c[0]); g.addColorStop(0.55, c[1]); g.addColorStop(1, c[2]);
      x.fillStyle = g; x.fillRect(0, 0, 160, 160);
      x.fillStyle = c[3]; x.beginPath(); x.arc(106, 60, 30, 0, 7); x.fill();
      let palette = null, src = '';
      try { palette = extractPalette(cv); src = cv.toDataURL('image/png'); } catch (_) { /* no canvas: the derived colours will do */ }
      return (arts[i] = { src: src, cors: false, palette: palette || derivedPalette(SETS[i][0]), derived: !palette });
    };
    let n = 0;
    const next = () => {
      if (!hasStyles()) return;
      if (document.hidden) { document.addEventListener('visibilitychange', next, { once: true }); return; }   // nobody is watching: wait
      const i = n++ % (SETS.length + 1);
      if (i === SETS.length) { stop(); setTimeout(next, 7000); return; }
      const now = Date.now();
      const t = track({ id: '', title: SETS[i][0], artist: SETS[i][1], album: '', source: 'demo', cover: '', link: '', start: now - 41000 - i * 9000, end: now + 158000, paused: false });
      t.art = artOf(i);
      start(t, !!cur);
      setTimeout(next, 13000);
    };
    next();
  }

  if (sw === 'demo') {
    if (document.readyState === 'complete') runDemo(); else window.addEventListener('load', runDemo, { once: true });
  } else {
    document.addEventListener('presence:update', (e) => onPresence(e && e.detail));
    // presence that arrived before this script did
    try { if (typeof lanyardState !== 'undefined' && lanyardState && lanyardState.data) onPresence(lanyardState.data); } catch (_) { /* not there */ }
  }

  window.__music = {
    /** What is on the card right now, and where its colours came from. */
    info() {
      const c = cur ? cur.art || (cur.cover ? covers.get(cur.cover) : null) : null;
      const t = cur ? Object.assign({}, cur) : null;
      if (t) delete t.art;
      return { track: t, shown: shown, cover: c ? { src: c.src.slice(0, 200), cors: c.cors, palette: c.palette, derived: c.derived } : null, tight: root.classList.contains('music-tight'), remembered: covers.size };
    },
    /** Feed a presence payload by hand (same shape as Lanyard's data); null stops the music. */
    demo(data) { onPresence(data || null); },
    readTrack: readTrack,
    extractPalette: extractPalette,
    derivedPalette: derivedPalette,
  };
})();
