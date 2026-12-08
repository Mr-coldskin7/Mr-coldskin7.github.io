/*
 * ASCII butterfly for the home page hero.
 *
 * Loosely inspired by 定仙游 (the 宇道 movement Gu in 蛊真人): the butterfly
 * wanders with a soft green glow, leaves a faint glimmering trail, and every few
 * seconds dissolves into scattered glyphs and re-forms somewhere else with a
 * ripple. Clicking/tapping inside its flight zone sends it to that spot.
 *
 * Everything is drawn as characters on a <canvas> grid; colors come from CSS
 * variables so it follows the light/dark theme. With prefers-reduced-motion it
 * renders a single still frame.
 */
(function () {
  "use strict";

  var root = document.querySelector(".g-ascii");
  if (!root) return;
  var canvas = root.querySelector("canvas");
  var ctx = canvas.getContext("2d");
  if (!ctx) return;

  var EDGE = "#@";
  var FILL = ":.:·";
  var MARGIN = "%*%";
  var SCATTER = ".·:'`";
  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  var s = {
    w: 0,
    h: 0,
    cell: 8,
    lineH: 12,
    cols: 0,
    rows: 0,
    seeds: null,
    colors: {},
    visible: true,
    raf: 0,
    last: 0,
  };

  // Butterfly state, in CSS pixels inside the band.
  var fly = {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    size: 60, // px per local unit (wing span ≈ 2.7 units)
    nextJumpAt: 0,
    // teleport: phase 0 = flying, 1 = dissolving, 2 = re-forming
    phase: 0,
    phaseStart: 0,
    dest: null,
    ripple: null, // {x, y, start}
    trail: [], // recent positions [{x, y, t}]
  };

  var DISSOLVE_MS = 650;
  var REFORM_MS = 700;
  var TRAIL_MS = 1400;

  function readColors() {
    var cs = getComputedStyle(document.documentElement);
    s.colors = {
      dim: cs.getPropertyValue("--g-ascii-dim").trim() || "rgba(255,255,255,.12)",
      mid: cs.getPropertyValue("--g-ascii-mid").trim() || "rgba(255,255,255,.34)",
      hi: cs.getPropertyValue("--g-ascii-hi").trim() || "#f2f2f2",
    };
    var g = cs.getPropertyValue("--g-glow").trim() || "92, 255, 160";
    s.colors.glow = "rgb(" + g + ")";
    s.colors.glowSoft = "rgba(" + g + ", 0.55)";
    s.colors.glowRgb = g;
    s.colors.wing = cs.getPropertyValue("--g-wing").trim() || "#1f8f4e";
    s.colors.wingEdge = cs.getPropertyValue("--g-wing-edge").trim() || "#157040";
  }

  function rand(a, b) {
    return a + Math.random() * (b - a);
  }

  function pickDestination() {
    var m = fly.size * 1.4;
    var x;
    // Prefer a spot noticeably away from the current one.
    for (var k = 0; k < 5; k++) {
      x = rand(m, Math.max(m + 1, s.w - m));
      if (Math.abs(x - fly.x) > s.w * 0.25) break;
    }
    return { x: x, y: rand(s.h * 0.38, s.h * 0.5) };
  }

  /* ------------------------------------------------------------------
   * Shape: a slender swallowtail (the way fan art draws 定仙游) with a
   * soft halo. Local units: u lateral (wings ±), v along the body
   * (head < 0). Returns a glyph class:
   *   0 empty, 1 wing outline, 2 wing margin, 3 vein, 4 membrane,
   *   5 body, 6 left antenna, 7 right antenna, 9 halo
   * ---------------------------------------------------------------- */

  // Right-hand wings; the left side is mirrored.
  var FORE = [
    [0.07, -0.3],
    [0.45, -0.6],
    [0.9, -0.82],
    [1.3, -0.92],
    [1.42, -0.86],
    [1.3, -0.56],
    [1.08, -0.26],
    [0.78, -0.05],
    [0.4, 0.02],
    [0.07, 0.0],
  ];
  var HIND = [
    [0.07, 0.04],
    [0.45, 0.03],
    [0.82, 0.14],
    [0.92, 0.38],
    [0.78, 0.62],
    [0.62, 0.82],
    [0.68, 1.3],
    [0.55, 1.34],
    [0.46, 0.98],
    [0.3, 0.76],
    [0.1, 0.46],
  ];
  var ROOT = [0.07, -0.1];
  var VEINS = [
    [1.36, -0.88],
    [1.3, -0.62],
    [1.1, -0.3],
    [0.75, -0.06],
    [0.85, 0.3],
    [0.68, 0.7],
    [0.6, 1.2],
    [0.32, 0.7],
  ];

  // Normalised elliptical distance (< 1 inside).
  function ell(u, v, cx, cy, rx, ry) {
    var a = (u - cx) / rx;
    var b = (v - cy) / ry;
    return a * a + b * b;
  }

  function segDist(px, py, ax, ay, bx, by) {
    var dx = bx - ax;
    var dy = by - ay;
    var t = ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy);
    t = Math.max(0, Math.min(1, t));
    var ex = ax + t * dx - px;
    var ey = ay + t * dy - py;
    return Math.sqrt(ex * ex + ey * ey);
  }

  // Signed-ish: returns {inside, dist} to the polygon outline.
  var polyOut = { inside: false, dist: 0 };
  function poly(pts, x, y) {
    var inside = false;
    var best = 1e9;
    for (var i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      var xi = pts[i][0],
        yi = pts[i][1],
        xj = pts[j][0],
        yj = pts[j][1];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
      var d = segDist(x, y, xi, yi, xj, yj);
      if (d < best) best = d;
    }
    polyOut.inside = inside;
    polyOut.dist = best;
    return polyOut;
  }

  // line: outline thickness in local units (≈ one character).
  function shape(u, v, fold, line) {
    // Head, thorax, abdomen
    if (ell(u, v, 0, -0.46, 0.09, 0.09) < 1) return 5;
    if (ell(u, v, 0, -0.16, 0.085, 0.24) < 1) return 5;
    if (ell(u, v, 0, 0.42, 0.06, 0.44) < 1) return 5;
    // Antennae with clubbed tips (they do not fold)
    if (segDist(u, v, -0.04, -0.52, -0.42, -1.12) < line * 0.55) return 6;
    if (segDist(u, v, 0.04, -0.52, 0.42, -1.12) < line * 0.55) return 7;
    if (ell(u, v, -0.44, -1.15, 0.06, 0.06) < 1 || ell(u, v, 0.44, -1.15, 0.06, 0.06) < 1) return 1;

    // Wings fold toward the body as they beat.
    var wu = Math.abs(u) / fold;
    if (wu > 1.65) return 0;

    var f = poly(FORE, wu, v);
    var fIn = f.inside,
      fD = f.dist;
    var h = poly(HIND, wu, v);
    var hIn = h.inside,
      hD = h.dist;
    var inside = fIn || hIn;
    var d = Math.min(fIn ? fD : 1e9, hIn ? hD : 1e9);
    var outD = Math.min(fD, hD);
    // Scale distances back to screen space so folded wings keep a crisp edge.
    var dScreen = (inside ? d : outD) * fold;

    if (!inside) return dScreen < 0.2 ? 9 : 0;
    if (dScreen < line * 0.75) return 1;

    for (var k = 0; k < VEINS.length; k++) {
      if (segDist(wu, v, ROOT[0], ROOT[1], VEINS[k][0], VEINS[k][1]) * fold < line * 0.45) return 3;
    }
    // Darker margin along the outer edge, translucent membrane inside.
    if (dScreen < 0.15) return 2;
    return 4;
  }

  /* ------------------------------------------------------------------
   * Simulation
   * ---------------------------------------------------------------- */

  function scheduleJump(t) {
    fly.nextJumpAt = t + rand(7000, 11000);
  }

  function startTeleport(t, dest) {
    if (fly.phase !== 0) return;
    fly.phase = 1;
    fly.phaseStart = t;
    fly.dest = dest || pickDestination();
  }

  function step(t, dt) {
    if (fly.phase === 0) {
      // Wander: steer with layered sines, keep inside the band.
      var k = t * 0.001;
      var ax = Math.sin(k * 0.7 + 1.3) * 0.9 + Math.sin(k * 1.9) * 0.5;
      var ay = Math.sin(k * 1.1 + 0.4) * 0.6 + Math.cos(k * 2.6) * 0.35;
      var m = fly.size * 1.3;
      if (fly.x < m) ax += 1.6;
      if (fly.x > s.w - m) ax -= 1.6;
      if (fly.y < s.h * 0.36) ay += 1.4;
      if (fly.y > s.h * 0.5) ay -= 1.4;
      var accel = (s.w < 576 ? 0.06 : 0.11) * dt * 0.06;
      fly.vx += ax * accel;
      fly.vy += ay * accel;
      var damp = Math.pow(0.985, dt / 16);
      fly.vx *= damp;
      fly.vy *= damp;
      var maxV = (s.w < 576 ? 0.9 : 1.6) * (dt / 16);
      var vlen = Math.sqrt(fly.vx * fly.vx + fly.vy * fly.vy);
      if (vlen > maxV) {
        fly.vx *= maxV / vlen;
        fly.vy *= maxV / vlen;
      }
      fly.x += fly.vx;
      fly.y += fly.vy;

      fly.trail.push({ x: fly.x, y: fly.y + fly.size * 0.2, t: t });
      if (t > fly.nextJumpAt) startTeleport(t);
    } else if (fly.phase === 1 && t - fly.phaseStart > DISSOLVE_MS) {
      fly.x = fly.dest.x;
      fly.y = fly.dest.y;
      fly.vx = rand(-0.5, 0.5);
      fly.vy = rand(-0.3, 0.3);
      fly.trail.length = 0;
      fly.phase = 2;
      fly.phaseStart = t;
      fly.ripple = { x: fly.x, y: fly.y, start: t };
    } else if (fly.phase === 2 && t - fly.phaseStart > REFORM_MS) {
      fly.phase = 0;
      scheduleJump(t);
    }
    while (fly.trail.length && t - fly.trail[0].t > TRAIL_MS) fly.trail.shift();
    if (fly.ripple && t - fly.ripple.start > TRAIL_MS) fly.ripple = null;
  }

  /* ------------------------------------------------------------------
   * Rendering
   * ---------------------------------------------------------------- */

  function put(ch, cx, cy, color) {
    ctx.fillStyle = color;
    ctx.fillText(ch, cx - s.cell * 0.5, cy - s.lineH * 0.5);
  }

  function draw(t) {
    var c = s.colors;
    var time = t * 0.00035;
    ctx.clearRect(0, 0, s.w, s.h);
    ctx.font = "500 " + (s.cell * 1.55).toFixed(1) + 'px "Geist Mono", ui-monospace, Menlo, monospace';
    ctx.textBaseline = "top";

    var size = fly.size;
    var line = s.cell / size;
    // Wing beat with an occasional slow glide.
    var beat = 0.55 + 0.45 * Math.abs(Math.cos(t * 0.009 + Math.sin(t * 0.0013) * 2));
    var fold = reduceMotion ? 1 : Math.max(0.2, beat);
    // Gentle bank in the direction of travel.
    var tilt = Math.max(-0.16, Math.min(0.16, fly.vx * 0.12));
    var cosT = Math.cos(-tilt);
    var sinT = Math.sin(-tilt);

    var dissolve = fly.phase === 1 ? (t - fly.phaseStart) / DISSOLVE_MS : 0;
    var reform = fly.phase === 2 ? 1 - (t - fly.phaseStart) / REFORM_MS : 0;
    var spread = fly.phase === 1 ? 1 + dissolve * 0.45 : 1;

    var halfSpan = size * 1.75 * spread;
    var bx0 = fly.x - halfSpan;
    var bx1 = fly.x + halfSpan;
    var by0 = fly.y - size * 1.5 * spread;
    var by1 = fly.y + size * 1.65 * spread;

    var ripple = fly.ripple;
    var rippleR = ripple ? ((t - ripple.start) / TRAIL_MS) * size * 3.2 : 0;
    var rippleA = ripple ? 1 - (t - ripple.start) / TRAIL_MS : 0;

    var trail = fly.trail;

    // Soft green light behind the butterfly (fades out while it dissolves).
    var glowA = (fly.phase === 1 ? 1 - dissolve : fly.phase === 2 ? 1 - reform : 1) * (0.2 + 0.05 * Math.sin(t * 0.004));
    if (glowA > 0.01) {
      var gr = ctx.createRadialGradient(fly.x, fly.y, 0, fly.x, fly.y, size * 1.9);
      gr.addColorStop(0, "rgba(" + c.glowRgb + "," + glowA.toFixed(3) + ")");
      gr.addColorStop(0.45, "rgba(" + c.glowRgb + "," + (glowA * 0.35).toFixed(3) + ")");
      gr.addColorStop(1, "rgba(" + c.glowRgb + ",0)");
      ctx.fillStyle = gr;
      ctx.fillRect(fly.x - size * 2, fly.y - size * 2, size * 4, size * 4);
    }

    // Only visit cells near the butterfly, its trail and the ripple.
    var minX = bx0,
      maxX = bx1,
      minY = by0,
      maxY = by1;
    for (var q = 0; q < trail.length; q += 4) {
      minX = Math.min(minX, trail[q].x - size * 0.3);
      maxX = Math.max(maxX, trail[q].x + size * 0.3);
      minY = Math.min(minY, trail[q].y - size * 0.3);
      maxY = Math.max(maxY, trail[q].y + size * 0.3);
    }
    if (ripple) {
      minX = Math.min(minX, ripple.x - rippleR - s.cell);
      maxX = Math.max(maxX, ripple.x + rippleR + s.cell);
      minY = Math.min(minY, ripple.y - rippleR - s.lineH);
      maxY = Math.max(maxY, ripple.y + rippleR + s.lineH);
    }
    var x0 = Math.max(0, Math.floor(minX / s.cell));
    var x1 = Math.min(s.cols, Math.ceil(maxX / s.cell));
    var y0 = Math.max(0, Math.floor(minY / s.lineH));
    var y1 = Math.min(s.rows, Math.ceil(maxY / s.lineH));

    for (var y = y0; y < y1; y++) {
      var cy = y * s.lineH + s.lineH * 0.5;
      for (var x = x0; x < x1; x++) {
        var i = y * s.cols + x;
        var cx = x * s.cell + s.cell * 0.5;
        var seed = s.seeds[i];

        // 1. Butterfly
        if (cx > bx0 && cx < bx1 && cy > by0 && cy < by1) {
          var dx = (cx - fly.x) / (size * spread);
          var dy = (cy - fly.y) / (size * spread);
          var u = dx * cosT - dy * sinT;
          var v = dx * sinT + dy * cosT;
          var kind = shape(u, v, fold, line);
          if (kind === 9) {
            // Halo: sparse, shimmering motes of light around the wings.
            var glow = 0.28 + 0.18 * Math.sin(time * 14 + seed * 40);
            if (fly.phase === 0 && seed < glow) {
              put(seed < 0.05 ? "+" : "·", cx, cy, seed < 0.14 ? c.glow : c.glowSoft);
              continue;
            }
          } else if (kind) {
            if (fly.phase === 1 && seed < dissolve) {
              if (seed > dissolve - 0.25) put(SCATTER.charAt(Math.floor(seed * 50) % SCATTER.length), cx, cy, c.glowSoft);
              continue;
            }
            if (fly.phase === 2 && seed < reform) continue;
            // Mostly steady glyphs; a few cells twinkle so the wings feel alive.
            var twinkle = seed > 0.93 ? Math.floor(time * 20 + seed * 9) : 0;
            if (kind === 1) put(EDGE.charAt(twinkle % EDGE.length), cx, cy, c.wing);
            else if (kind === 2) put(MARGIN.charAt((seed < 0.5 ? 0 : 1) + (twinkle % 2)), cx, cy, c.wingEdge);
            else if (kind === 3) put(u < 0 ? "\\" : "/", cx, cy, c.glow);
            else if (kind === 4) {
              if (seed < 0.6) put(FILL.charAt(Math.floor(seed * 10 + twinkle) % FILL.length), cx, cy, c.mid);
            } else if (kind === 5) put(v < -0.36 ? "O" : v < 0.05 ? "8" : "|", cx, cy, c.hi);
            else put(kind === 6 ? "\\" : "/", cx, cy, c.hi);
            continue;
          }
        }

        // 2. Ripple where it lands
        if (ripple) {
          var rdx = cx - ripple.x;
          var rdy = (cy - ripple.y) * 1.25;
          var rd = Math.sqrt(rdx * rdx + rdy * rdy);
          if (Math.abs(rd - rippleR) < s.cell * 0.9 && seed < rippleA + 0.15) {
            put(seed > 0.5 ? "*" : "+", cx, cy, rippleA > 0.5 ? c.glow : c.glowSoft);
            continue;
          }
        }

        // 3. Glimmering trail
        var trailHit = 0;
        for (var j = trail.length - 1; j >= 0; j -= 3) {
          var p = trail[j];
          var age = (t - p.t) / TRAIL_MS;
          var tdx = cx - p.x;
          var tdy = cy - p.y;
          var rr = size * 0.18 * (1 - age);
          if (tdx * tdx + tdy * tdy < rr * rr) {
            trailHit = 1 - age;
            break;
          }
        }
        if (trailHit > 0 && seed < trailHit * 0.55) {
          put(seed < 0.12 ? "*" : "·", cx, cy, trailHit > 0.6 ? c.glowSoft : c.dim);
          continue;
        }

        // No background field: the butterfly flies over the page itself.
      }
    }
  }

  /* ------------------------------------------------------------------
   * Setup / loop
   * ---------------------------------------------------------------- */

  function resize() {
    var rect = root.getBoundingClientRect();
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    s.w = rect.width;
    s.h = rect.height;
    s.cell = rect.width < 576 ? 6 : 8;
    s.lineH = Math.round(s.cell * 1.5);
    s.cols = Math.ceil(s.w / s.cell);
    s.rows = Math.ceil(s.h / s.lineH);
    canvas.width = Math.round(s.w * dpr);
    canvas.height = Math.round(s.h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    s.seeds = new Float32Array(s.cols * s.rows);
    for (var j = 0; j < s.seeds.length; j++) s.seeds[j] = Math.random();

    // Fit the full wing span + antennae inside the band height.
    fly.size = Math.max(30, Math.min(s.h * 0.27, s.w * 0.14, 120));
    if (!fly.x || fly.x > s.w) {
      fly.x = s.w * 0.62;
      fly.y = s.h * 0.48;
    }
    draw(s.last || 0);
  }

  function loop(t) {
    s.raf = 0;
    if (!s.visible || document.hidden) return;
    // ~30fps is plenty for a character grid.
    if (t - s.last > 33) {
      var dt = Math.min(64, s.last ? t - s.last : 16);
      s.last = t;
      step(t, dt);
      draw(t);
    }
    s.raf = requestAnimationFrame(loop);
  }

  function start() {
    if (reduceMotion || s.raf) return;
    s.raf = requestAnimationFrame(loop);
  }

  function localPoint(e) {
    var rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  // Click / tap: pick a destination and the butterfly travels there.
  (root.closest(".post") || root).addEventListener("click", function (e) {
    if (e.target.closest("a, button")) return;
    if (reduceMotion) return;
    var p = localPoint(e);
    if (p.x < 0 || p.y < 0 || p.x > s.w || p.y > s.h) return;
    var m = fly.size * 0.9;
    startTeleport(s.last || performance.now(), {
      x: Math.max(m, Math.min(s.w - m, p.x)),
      y: Math.max(fly.size * 1.3, Math.min(s.h - fly.size * 1.55, p.y)),
    });
  });

  if ("IntersectionObserver" in window) {
    new IntersectionObserver(function (entries) {
      s.visible = entries[0].isIntersecting;
      if (s.visible) start();
    }).observe(root);
  }
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) start();
  });

  // Re-read palette when the theme toggles (al-folio sets data-theme on <html>).
  new MutationObserver(function () {
    readColors();
    draw(s.last);
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

  var resizeTimer;
  window.addEventListener("resize", function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      // Mobile browsers fire resize when the URL bar hides; skip if width is unchanged.
      if (Math.abs(root.getBoundingClientRect().width - s.w) < 1) return;
      resize();
    }, 120);
  });

  function init() {
    readColors();
    resize();
    scheduleJump(performance.now());
    start();
  }

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(init);
  } else {
    init();
  }
})();
