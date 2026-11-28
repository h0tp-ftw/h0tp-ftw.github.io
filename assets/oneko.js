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
  let holdFrames = 0;           // stay put for a moment after being petted
  let petCount = 0;
  let lastPet = 0;
  let enabled = true;
  try { enabled = window.localStorage.getItem("pets") !== "off"; } catch (e) {}
  const noHover = window.matchMedia("(hover: none)").matches;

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
       storedNeko = JSON.parse(window.localStorage.getItem("oneko"));
    }

    if (usernameEl) {
        // ALWAYS start intro on main page (if username element exists)
        startAtUsername = true;
        const spot = perch();
        nekoPosX = spot.x;
        nekoPosY = spot.y;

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
    };

    if (startAtUsername) {
        // Enforce sleep animation
        idleAnimation = "sleeping";
        idleAnimationFrame = 0;
        // Until the pointer first moves, the cat belongs to the page (it scrolls with the hero)
        anchor();

        // Delay mouse tracking for 3 seconds
        setTimeout(() => {
            idleAnimation = null; // Wake up
            idleAnimationFrame = 0;
            document.addEventListener("mousemove", mouseHandler);
        }, 3000);
        window.addEventListener("resize", () => { if (anchored) reperch(); });
        // The hero animates in (and fonts may still be loading): stay out of sight until the
        // perch has stopped moving, then fade in on it.
        nekoEl.style.opacity = "0";
        const born = performance.now();
        let lastSpot = "";
        let steady = 0;
        const settle = setInterval(() => {
          let ready = !anchored || performance.now() - born > 4500;
          if (!ready) {
            reperch();
            const term = document.getElementById("terminal-window");
            const shown = !term || Number(getComputedStyle(term).opacity) > 0.95;
            const spot = Math.round(nekoPosX) + "," + Math.round(nekoPosY + window.scrollY);
            steady = shown && spot === lastSpot ? steady + 1 : 0;
            lastSpot = spot;
            ready = steady >= 2;
          }
          if (ready) {
            clearInterval(settle);
            nekoEl.style.transition = "opacity 0.35s ease";
            nekoEl.style.opacity = "1";
          }
        }, 120);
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
      get x() { return nekoEl.getBoundingClientRect().left + 16; },
      get y() { return nekoEl.getBoundingClientRect().top + 16; },
      get anchored() { return anchored; },
      setEnabled: setEnabled,
      startle: function () {
        if (idleAnimation === "sleeping" || idleAnimation === null) { idleAnimation = "startled"; idleAnimationFrame = 0; }
      },
    };
    
    if (persistPosition) {
      window.addEventListener("beforeunload", function (event) {
        window.localStorage.setItem("oneko", JSON.stringify({
          nekoPosX: nekoPosX,
          nekoPosY: nekoPosY,
          mousePosX: mousePosX,
          mousePosY: mousePosY,
          frameCount: frameCount,
          idleTime: idleTime,
          idleAnimation: idleAnimation,
          idleAnimationFrame: idleAnimationFrame,
          bgPos: nekoEl.style.backgroundPosition
        }));
      });
    }
    
    if (enabled) {
      running = true;
      window.requestAnimationFrame(onAnimationFrame);
    }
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

  function anchor() {
    anchored = true;
    nekoEl.style.position = "absolute";
    reperch();
  }

  function reperch() {
    const spot = perch();
    nekoPosX = spot.x;
    nekoPosY = spot.y;
    mousePosX = nekoPosX;
    mousePosY = nekoPosY;
    const left = `${Math.round(nekoPosX + window.scrollX) - 16}px`;
    const top = `${Math.round(nekoPosY + window.scrollY) - 16}px`;
    if (nekoEl.style.left !== left) nekoEl.style.left = left;
    if (nekoEl.style.top !== top) nekoEl.style.top = top;
  }

  function unanchor() {
    const r = nekoEl.getBoundingClientRect();
    anchored = false;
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
    holdFrames = 14;
    if (idleAnimation !== "sleeping") {
      // a few pets in a row and the cat curls up, content
      idleAnimation = petCount >= 3 ? "sleeping" : null;
      idleAnimationFrame = 0;
    }
    document.dispatchEvent(new CustomEvent("oneko:pet", { detail: { x: x, y: y, count: petCount } }));
  }

  function setEnabled(on) {
    enabled = on;
    nekoEl.style.display = on ? "" : "none";
    if (on && !running && nekoEl.isConnected) {
      running = true;
      lastFrameTimestamp = undefined;
      window.requestAnimationFrame(onAnimationFrame);
    }
  }

  let lastFrameTimestamp;

  function onAnimationFrame(timestamp) {
    // Stops execution if the neko element is removed from DOM
    if (!nekoEl.isConnected || !enabled) {
      running = false;
      return;
    }
    if (!lastFrameTimestamp) {
      lastFrameTimestamp = timestamp;
    }
    if (timestamp - lastFrameTimestamp > 100) {
      lastFrameTimestamp = timestamp;
      frame();
    }
    window.requestAnimationFrame(onAnimationFrame);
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
    if (
      idleTime > 10 &&
      Math.floor(Math.random() * 40) == 0 &&
      idleAnimation == null
    ) {
      let avalibleIdleAnimations = ["sleeping", "scratchSelf"];
      if (nekoPosX < 32) {
        avalibleIdleAnimations.push("scratchWallW");
      }
      if (nekoPosY < 32) {
        avalibleIdleAnimations.push("scratchWallN");
      }
      if (nekoPosX > window.innerWidth - 32) {
        avalibleIdleAnimations.push("scratchWallE");
      }
      if (nekoPosY > window.innerHeight - 32) {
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
      // on its perch: follow it (the page scrolls, the terminal can move or resize) and just idle
      if (document.visibilityState === "hidden") return;
      reperch();
      if (nekoPosY < -64 || nekoPosY > window.innerHeight + 64) return;
      idle();
      return;
    }
    if (holdFrames > 0) {
      holdFrames -= 1;
      idle();
      return;
    }
    const diffX = nekoPosX - mousePosX;
    const diffY = nekoPosY - mousePosY;
    const distance = Math.sqrt(diffX ** 2 + diffY ** 2);

    if (distance < nekoSpeed || distance < 48) {
      idle();
      return;
    }

    idleAnimation = null;
    idleAnimationFrame = 0;

    if (idleTime > 1) {
      setSprite("alert", 0);
      // count down after being alerted before moving
      idleTime = Math.min(idleTime, 7);
      idleTime -= 1;
      return;
    }

    let direction;
    direction = diffY / distance > 0.5 ? "N" : "";
    direction += diffY / distance < -0.5 ? "S" : "";
    direction += diffX / distance > 0.5 ? "W" : "";
    direction += diffX / distance < -0.5 ? "E" : "";
    setSprite(direction, frameCount);

    nekoPosX -= (diffX / distance) * nekoSpeed;
    nekoPosY -= (diffY / distance) * nekoSpeed;

    nekoPosX = Math.min(Math.max(16, nekoPosX), window.innerWidth - 16);
    nekoPosY = Math.min(Math.max(16, nekoPosY), window.innerHeight - 16);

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
  }

  init();
})();

