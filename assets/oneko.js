// oneko.js: https://github.com/adryd325/oneko.js

(function oneko() {
  const isReducedMotion =
    window.matchMedia(`(prefers-reduced-motion: reduce)`) === true ||
    window.matchMedia(`(prefers-reduced-motion: reduce)`).matches === true;

  if (isReducedMotion) return;

  const nekoEl = document.createElement("div");
  let persistPosition = true;

  let nekoPosX = 32;
  let nekoPosY = 32;
  
  let mousePosX = 0;
  let mousePosY = 0;

  let frameCount = 0;
  let idleTime = 0;
  let idleAnimation = null;
  let idleAnimationFrame = 0;

  // --- pets.js integration (all optional: the cat works the same without it) ---
  let currentSprite = "idle";   // which sprite set is showing, exposed as window.oneko.state
  let anchored = false;         // perched on the page (scrolls with it) instead of chasing the pointer
  let running = false;
  let holdUntil = 0;            // stay put for a moment after being petted
  let petCount = 0;
  let lastPet = 0;
  let enabled = true;
  try { enabled = window.localStorage.getItem("pets") !== "off"; } catch (e) {}
  const noHover = window.matchMedia("(hover: none)").matches;
  let docX = 0, docY = 0;           // the perch, in page coordinates
  let scrollX0 = 0, scrollY0 = 0;   // last known scroll position (kept by a passive listener)
  let onScreen = true;
  let perchWatch = null, viewWatch = null;
  let viewW = window.innerWidth, viewH = window.innerHeight;
  window.addEventListener("resize", () => { viewW = window.innerWidth; viewH = window.innerHeight; });

  const nekoSpeed = 10;
  const spriteSets = {
    idle: [[-3, -3]],
    alert: [[-7, -3]],
    scratchSelf: [
      [-5, 0],
      [-6, 0],
      [-7, 0],
    ],
    scratchWallN: [
      [0, 0],
      [0, -1],
    ],
    scratchWallS: [
      [-7, -1],
      [-6, -2],
    ],
    scratchWallE: [
      [-2, -2],
      [-2, -3],
    ],
    scratchWallW: [
      [-4, 0],
      [-4, -1],
    ],
    tired: [[-3, -2]],
    sleeping: [
      [-2, 0],
      [-2, -1],
    ],
    N: [
      [-1, -2],
      [-1, -3],
    ],
    NE: [
      [0, -2],
      [0, -3],
    ],
    E: [
      [-3, 0],
      [-3, -1],
    ],
    SE: [
      [-5, -1],
      [-5, -2],
    ],
    S: [
      [-6, -3],
      [-7, -2],
    ],
    SW: [
      [-5, -3],
      [-6, -1],
    ],
    W: [
      [-4, -2],
      [-4, -3],
    ],
    NW: [
      [-1, 0],
      [-1, -1],
    ],
  };

  function init() {
    let nekoFile = "assets/oneko.gif"
    const curScript = document.currentScript
    if (curScript && curScript.dataset.cat) {
      nekoFile = curScript.dataset.cat
    }
    if (curScript && curScript.dataset.persistPosition) {
      if (curScript.dataset.persistPosition === "") {
        persistPosition = true;
      } else {
        persistPosition = JSON.parse(curScript.dataset.persistPosition.toLowerCase());
      }
    }
  
    // Logic to decide start position
    let startAtUsername = false;
    const usernameEl = document.querySelector('.username'); // Checks if we are on the main page/hero exists
    
    // Check local storage
    let storedNeko = null;
    if (persistPosition) {
       // storage can be blocked (privacy settings) or hold junk: the cat simply starts fresh
       try { storedNeko = JSON.parse(window.localStorage.getItem("oneko")); } catch (e) { storedNeko = null; }
    }

    if (usernameEl) {
        // ALWAYS start intro on main page (if username element exists)
        startAtUsername = true;
        // placed (and measured) later, once the hero has settled: see reveal()
        nekoPosX = -64;
        nekoPosY = -64;

        mousePosX = nekoPosX;
        mousePosY = nekoPosY;
    } else if (storedNeko) {
        // Restore from storage if NOT on main page (e.g. niche pages)
        nekoPosX = storedNeko.nekoPosX;
        nekoPosY = storedNeko.nekoPosY;
        mousePosX = storedNeko.mousePosX;
        mousePosY = storedNeko.mousePosY;
        frameCount = storedNeko.frameCount;
        idleTime = storedNeko.idleTime;
        idleAnimation = storedNeko.idleAnimation;
        idleAnimationFrame = storedNeko.idleAnimationFrame;
        nekoEl.style.backgroundPosition = storedNeko.bgPos;
    }

    nekoEl.id = "oneko";
    nekoEl.ariaHidden = true;
    nekoEl.style.width = "32px";
    nekoEl.style.height = "32px";
    nekoEl.style.position = "fixed";
    nekoEl.style.pointerEvents = "none";
    nekoEl.style.imageRendering = "pixelated";
    nekoEl.style.left = `${nekoPosX - 16}px`;
    nekoEl.style.top = `${nekoPosY - 16}px`;
    // above the page and its floating chrome, below modal overlays (the command palette is 10000)
    nekoEl.style.zIndex = 9990;
    if (!enabled) nekoEl.style.display = "none";

    nekoEl.style.backgroundImage = `url(${nekoFile})`;
    
    document.body.appendChild(nekoEl);

    // Mouse Listener
    const mouseHandler = function (event) {
      if (anchored) {
        if (noHover) return; // touch: the cat stays on its perch
        unanchor();
      }
      mousePosX = event.clientX;
      mousePosY = event.clientY;
      // resting with nothing scheduled soon: only a pointer that got away needs a look
      if (Math.hypot(nekoPosX - mousePosX, nekoPosY - mousePosY) >= 48) poke();
    };

    if (startAtUsername) {
        // Enforce sleep animation
        idleAnimation = "sleeping";
        idleAnimationFrame = 0;
        // Until the pointer first moves, the cat belongs to the page (it scrolls with the hero)
        anchored = true;
        nekoEl.style.position = "absolute";
        // The hero animates in (and fonts may still be loading): stay out of sight until that is
        // over, then measure the perch once and fade in on it.
        nekoEl.style.opacity = "0";
        const root = document.documentElement;
        let shown = false;
        const reveal = () => {
          if (shown) return;
          shown = true;
          if (anchored) reperch();
          nekoEl.style.transition = "opacity 0.35s ease";
          nekoEl.style.opacity = "1";
          // Delay mouse tracking for 3 seconds
          setTimeout(() => {
              idleAnimation = null; // Wake up
              idleAnimationFrame = 0;
              document.addEventListener("mousemove", mouseHandler);
              poke();
          }, 3000);
        };
        const heroDone = () => !root.classList.contains("motion") || root.classList.contains("m-hero-done");
        const afterLoad = () => {
          if (heroDone() || !window.MutationObserver) { setTimeout(reveal, 250); return; }
          const mo = new MutationObserver(() => { if (heroDone()) { mo.disconnect(); setTimeout(reveal, 60); } });
          mo.observe(root, { attributes: true, attributeFilter: ["class"] });
          setTimeout(() => { mo.disconnect(); reveal(); }, 4500);
        };
        if (document.readyState === "complete") afterLoad();
        else window.addEventListener("load", afterLoad, { once: true });
        watchPerch();
        window.addEventListener("load", () => { if (anchored) reperch(); });
    } else {
        document.addEventListener("mousemove", mouseHandler);
    }

    // Petting: the cat never takes pointer events (it must not block the page), so hit-test here
    document.addEventListener("pointerdown", function (event) {
      if (!enabled || !nekoEl.isConnected) return;
      const r = nekoEl.getBoundingClientRect();
      if (Math.hypot(event.clientX - (r.left + 16), event.clientY - (r.top + 16)) > 20) return;
      pet(r.left + 16, r.top + 16);
    }, { passive: true, capture: true });

    document.addEventListener("pets:change", function (event) {
      setEnabled(!!(event.detail && event.detail.enabled));
    });

    window.oneko = {
      el: nekoEl,
      get state() { return currentSprite; },
      get visible() { return enabled && nekoEl.isConnected; },
      // viewport coordinates of the cat's centre, from bookkeeping (no layout read)
      get x() { return anchored ? docX - scrollX0 : nekoPosX; },
      get y() { return anchored ? docY - scrollY0 : nekoPosY; },
      get anchored() { return anchored; },
      setEnabled: setEnabled,
      startle: function () {
        if (idleAnimation === "sleeping" || idleAnimation === null) { idleAnimation = "startled"; idleAnimationFrame = 0; poke(); }
      },
    };
    
    if (persistPosition) {
      window.addEventListener("beforeunload", function (event) {
        try { window.localStorage.setItem("oneko", JSON.stringify({
          nekoPosX: nekoPosX,
          nekoPosY: nekoPosY,
          mousePosX: mousePosX,
          mousePosY: mousePosY,
          frameCount: frameCount,
          idleTime: idleTime,
          idleAnimation: idleAnimation,
          idleAnimationFrame: idleAnimationFrame,
          bgPos: nekoEl.style.backgroundPosition
        })); } catch (e) { /* storage blocked: nothing to remember */ }
      });
    }
    
    document.addEventListener("visibilitychange", () => { if (!document.hidden) resume(); });
    resume();
  }

  // Where the cat naps on the main page: curled up on the top edge of the hero terminal
  // (right end with a mouse, left end on touch where the floating nav owns the right),
  // or beside the title when there is no terminal.
  function perch() {
    const term = document.getElementById("terminal-window");
    if (term) {
      const r = term.getBoundingClientRect();
      if (r.width > 160) {
        return { x: noHover ? r.left + 46 : r.right - 46, y: r.top - 13 };
      }
    }
    const rect = document.querySelector(".username").getBoundingClientRect();
    return { x: rect.right - 40, y: rect.bottom - 65 };
  }

  // The one place the perch is measured. It is only called when something says the layout may
  // have changed (see watchPerch), never from the animation tick.
  function reperch() {
    const spot = perch();
    scrollX0 = window.scrollX;
    scrollY0 = window.scrollY;
    docX = spot.x + scrollX0;
    docY = spot.y + scrollY0;
    nekoPosX = spot.x;
    nekoPosY = spot.y;
    mousePosX = nekoPosX;
    mousePosY = nekoPosY;
    const left = `${Math.round(docX) - 16}px`;
    const top = `${Math.round(docY) - 16}px`;
    if (nekoEl.style.left !== left) nekoEl.style.left = left;
    if (nekoEl.style.top !== top) nekoEl.style.top = top;
  }

  // While perched the cat is positioned in page coordinates, so scrolling costs nothing. Its
  // spot is re-measured only when the terminal or the page changes size (after layout, inside
  // the observer, so nothing is forced), and the tick stops altogether while it is off-screen.
  function watchPerch() {
    let queued = false;
    const later = () => {
      if (queued || !anchored) return;
      queued = true;
      window.requestAnimationFrame(() => { queued = false; if (anchored) reperch(); });
    };
    if (window.ResizeObserver) {
      perchWatch = new ResizeObserver(later);
      const term = document.getElementById("terminal-window");
      if (term) perchWatch.observe(term);
      perchWatch.observe(document.body);
    }
    window.addEventListener("resize", later);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(later);
    window.addEventListener("scroll", () => { scrollX0 = window.scrollX; scrollY0 = window.scrollY; }, { passive: true });
    if (window.IntersectionObserver) {
      viewWatch = new IntersectionObserver((entries) => {
        onScreen = entries[entries.length - 1].isIntersecting;
        if (onScreen) resume();
      }, { rootMargin: "64px" });
      viewWatch.observe(nekoEl);
    }
  }

  function resume() {
    if (enabled && !running && nekoEl.isConnected) {
      running = true;
      schedule(0);
    }
  }

  function unanchor() {
    const r = nekoEl.getBoundingClientRect();
    anchored = false;
    if (perchWatch) { perchWatch.disconnect(); perchWatch = null; }
    if (viewWatch) { viewWatch.disconnect(); viewWatch = null; }
    onScreen = true;
    nekoPosX = r.left + 16;
    nekoPosY = r.top + 16;
    nekoEl.style.position = "fixed";
    nekoEl.style.left = `${nekoPosX - 16}px`;
    nekoEl.style.top = `${nekoPosY - 16}px`;
  }

  function pet(x, y) {
    const t = Date.now();
    petCount = t - lastPet < 4000 ? petCount + 1 : 1;
    lastPet = t;
    holdUntil = t + 1400;
    if (idleAnimation !== "sleeping") {
      // a few pets in a row and the cat curls up, content
      idleAnimation = petCount >= 3 ? "sleeping" : null;
      idleAnimationFrame = 0;
    }
    poke();
    document.dispatchEvent(new CustomEvent("oneko:pet", { detail: { x: x, y: y, count: petCount } }));
  }

  function setEnabled(on) {
    enabled = on;
    nekoEl.style.display = on ? "" : "none";
    if (on) resume();
  }

  // The cat is driven by one timer, not by a per-frame loop. frame() says when it next has
  // something to do: 100 ms while it runs or fidgets, 400 ms while it sleeps (its sprite only
  // changes that often), and only at its next fidget while it just sits. Nothing runs while the
  // tab is hidden or a perched cat is off-screen; poke() wakes it early (pointer moved, petted).
  let tickTimer = 0;
  let nextTickAt = 0;
  let fidgetDue = false;

  function schedule(ms) {
    clearTimeout(tickTimer);
    nextTickAt = performance.now() + ms;
    tickTimer = setTimeout(tick, ms);
  }

  function tick() {
    tickTimer = 0;
    // Stops execution if the neko element is removed from DOM
    if (!nekoEl.isConnected || !enabled || document.hidden || (anchored && !onScreen)) {
      running = false;   // resume() starts it again
      return;
    }
    schedule(frame());
  }

  function poke() {
    fidgetDue = false;
    if (!running) resume();
    else if (nextTickAt - performance.now() > 100) schedule(30);
  }

  // One step of sitting still; returns how long until the next one is needed.
  function rest() {
    const was = idleAnimation;
    idle();
    if (was !== null && idleAnimation === null) return 100;   // a fidget just ended: sit back down next tick
    if (idleAnimation === "sleeping" && idleAnimationFrame > 8) {
      idleAnimationFrame += 3;   // together with idle()'s own step: 4 frames per 400 ms
      return 400;
    }
    if (idleAnimation !== null || idleTime <= 10) return 100;
    // Plain sitting: upstream rolls a 1-in-40 chance every 100 ms; draw that waiting time once.
    const ticks = Math.ceil(Math.log(1 - Math.random()) / Math.log(39 / 40));
    fidgetDue = true;
    return Math.max(100, ticks * 100);
  }

  function setSprite(name, frame) {
    currentSprite = name;
    const sprite = spriteSets[name][frame % spriteSets[name].length];
    nekoEl.style.backgroundPosition = `${sprite[0] * 32}px ${sprite[1] * 32}px`;
  }

  function resetIdleAnimation() {
    idleAnimation = null;
    idleAnimationFrame = 0;
  }

  function idle() {
    idleTime += 1;

    // every ~ 4 seconds
    const due = fidgetDue;
    fidgetDue = false;
    if (
      idleTime > 10 &&
      (due || Math.floor(Math.random() * 40) == 0) &&
      idleAnimation == null
    ) {
      let avalibleIdleAnimations = ["sleeping", "scratchSelf"];
      if (nekoPosX < 32) {
        avalibleIdleAnimations.push("scratchWallW");
      }
      if (nekoPosY < 32) {
        avalibleIdleAnimations.push("scratchWallN");
      }
      if (nekoPosX > viewW - 32) {
        avalibleIdleAnimations.push("scratchWallE");
      }
      if (nekoPosY > viewH - 32) {
        avalibleIdleAnimations.push("scratchWallS");
      }
      idleAnimation =
        avalibleIdleAnimations[
          Math.floor(Math.random() * avalibleIdleAnimations.length)
        ];
    }

    switch (idleAnimation) {
      case "sleeping":
        if (idleAnimationFrame < 8) {
          setSprite("tired", 0);
          break;
        }
        setSprite("sleeping", Math.floor(idleAnimationFrame / 4));
        if (idleAnimationFrame > 192) {
          resetIdleAnimation();
        }
        break;
      case "startled":
        setSprite("alert", 0);
        if (idleAnimationFrame > 7) {
          resetIdleAnimation();
        }
        break;
      case "scratchWallN":
      case "scratchWallS":
      case "scratchWallE":
      case "scratchWallW":
      case "scratchSelf":
        setSprite(idleAnimation, idleAnimationFrame);
        if (idleAnimationFrame > 9) {
          resetIdleAnimation();
        }
        break;
      default:
        setSprite("idle", 0);
        return;
    }
    idleAnimationFrame += 1;
  }

  function frame() {
    frameCount += 1;
    if (anchored) {
      // on its perch: no measuring here, just the idle animations
      nekoPosX = docX - scrollX0;
      nekoPosY = docY - scrollY0;
      return rest();
    }
    if (Date.now() < holdUntil) {
      return Math.min(rest(), Math.max(100, holdUntil - Date.now()));
    }
    const diffX = nekoPosX - mousePosX;
    const diffY = nekoPosY - mousePosY;
    const distance = Math.sqrt(diffX ** 2 + diffY ** 2);

    if (distance < nekoSpeed || distance < 48) {
      return rest();
    }
    fidgetDue = false;

    idleAnimation = null;
    idleAnimationFrame = 0;

    if (idleTime > 1) {
      setSprite("alert", 0);
      // count down after being alerted before moving
      idleTime = Math.min(idleTime, 7);
      idleTime -= 1;
      return 100;
    }

    let direction;
    direction = diffY / distance > 0.5 ? "N" : "";
    direction += diffY / distance < -0.5 ? "S" : "";
    direction += diffX / distance > 0.5 ? "W" : "";
    direction += diffX / distance < -0.5 ? "E" : "";
    setSprite(direction, frameCount);

    nekoPosX -= (diffX / distance) * nekoSpeed;
    nekoPosY -= (diffY / distance) * nekoSpeed;

    nekoPosX = Math.min(Math.max(16, nekoPosX), viewW - 16);
    nekoPosY = Math.min(Math.max(16, nekoPosY), viewH - 16);

    nekoEl.style.left = `${nekoPosX - 16}px`;
    nekoEl.style.top = `${nekoPosY - 16}px`;

    // Check proximity/overlap with Clawd mascot to trigger startled jump
    const clawd = document.getElementById('clawd-mascot');
    if (clawd && typeof window.triggerClawdJump === 'function') {
      const rect = clawd.getBoundingClientRect();
      const clawdCenterX = rect.left + rect.width / 2;
      const clawdCenterY = rect.top + rect.height / 2;
      const dist = Math.hypot(nekoPosX - clawdCenterX, nekoPosY - clawdCenterY);
      if (dist < 70) {
        window.triggerClawdJump();
      }
    }
    return 100;
  }

  init();
})();

