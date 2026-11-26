// RobotRenderer.js - socket-based robot composition and hangar scene drawing (Canvas 2D).
//
// Pipeline:
//   1. SpriteFactory builds one small pixel-art canvas per part (procedurally, from the JSON 'sprite' spec).
//      If a part has an atlas sprite spec and that atlas image is loaded, it is cropped from the atlas instead.
//   2. compose() places every part sprite on a 96x96 canvas using the chassis' sockets, sorted by socket z.
//      The result is cached until the build changes.
//   3. render() draws the hangar scene (background, platform, lights) and the composed robot on top.

import { SLOTS } from './Robot.js';

export const ROBOT_W = 96;
export const ROBOT_H = 96;
export const SCENE_W = 160;
export const SCENE_H = 140;
const GROUND_Y = 90;           // y of the feet inside the robot canvas
const ROBOT_OX = 32;           // robot canvas offset in the scene
const ROBOT_OY = 28;
const PLATFORM = { cx: 80, cy: 118 };

// ---------- small pixel helpers ----------
function mk(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d');
  x.imageSmoothingEnabled = false;
  return [c, x];
}
const R = (x, a, b, w, h, c) => { x.fillStyle = c; x.fillRect(a, b, w, h); };

function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

// Beveled plate: dark outline, fill, light top/left edge, shadow bottom/right edge.
function plate(x, a, b, w, h, p, fill) {
  R(x, a, b, w, h, p.dark);
  if (w < 3 || h < 3) return;
  R(x, a + 1, b + 1, w - 2, h - 2, fill || p.primary);
  R(x, a + 1, b + 1, w - 2, 1, p.light);
  R(x, a + 1, b + 1, 1, h - 2, p.light);
  R(x, a + 1, b + h - 2, w - 2, 1, p.secondary);
  R(x, a + w - 2, b + 1, 1, h - 2, p.secondary);
}

// Row-by-row shape (for tapered torsos, domes, wings). widthFn(j) gives the width of row j.
function rows(x, cx, top, h, widthFn, p, fill) {
  for (let j = 0; j < h; j++) {
    const w = Math.max(2, Math.round(widthFn(j)));
    const l = Math.round(cx - w / 2);
    R(x, l, top + j, w, 1, p.dark);
    if (j === 0 || j === h - 1 || w < 3) continue;
    R(x, l + 1, top + j, w - 2, 1, fill || p.primary);
    R(x, l + 1, top + j, 1, 1, p.light);
    if (w > 4) R(x, l + w - 2, top + j, 1, 1, p.secondary);
  }
}

function circle(x, cx, cy, r, c) {
  x.fillStyle = c;
  for (let dy = -r; dy <= r; dy++)
    for (let dx = -r; dx <= r; dx++)
      if (dx * dx + dy * dy <= r * r + r * 0.6) x.fillRect(cx + dx, cy + dy, 1, 1);
}

function line(x, x0, y0, x1, y1, t, c) {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
  x.fillStyle = c;
  for (let i = 0; i <= steps; i++)
    x.fillRect(Math.round(x0 + ((x1 - x0) * i) / steps) - (t >> 1), Math.round(y0 + ((y1 - y0) * i) / steps), t, t);
}

function stripe(x, a, b, w, h, c1, c2, period = 6) {
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) R(x, a + i, b + j, 1, 1, (i + j) % period < period / 2 ? c1 : c2);
}

// ---------- procedural part generators ----------
const GEN = {
  chassis(s, p) {
    const { w, h } = s, [c, x] = mk(w, h), cx = w >> 1;
    if (s.style === 'heavy') {
      plate(x, 0, 0, w, h - 5, p);
      plate(x, 4, h - 10, w - 8, 10, p, p.secondary);
      stripe(x, 6, h - 8, w - 12, 4, p.accent, p.dark);
      plate(x, cx - 8, 5, 16, 10, p, p.secondary);
      for (let i = 0; i < 3; i++) R(x, cx - 6, 7 + i * 3, 12, 1, p.dark);
      R(x, 3, 3, 1, 1, p.dark); R(x, w - 4, 3, 1, 1, p.dark);
    } else if (s.style === 'sleek') {
      rows(x, cx, 0, h, j => w - w * 0.38 * (j / h), p);
      R(x, cx, 6, 1, h - 12, p.accent);
      R(x, cx - 4, 9, 3, 1, p.accent); R(x, cx + 2, 9, 3, 1, p.accent);
      R(x, 4, 5, 1, 7, p.accent); R(x, w - 5, 5, 1, 7, p.accent);
    } else {
      plate(x, 0, 0, w, h, p);
      plate(x, 2, 3, (w >> 1) - 2, h - 8, p, p.secondary);
      plate(x, cx + 2, 3, w - cx - 5, 9, p, p.light);
      stripe(x, 2, h - 6, w - 4, 3, p.accent, p.dark);
      R(x, 3, 4, 1, 1, p.dark); R(x, w - 4, 4, 1, 1, p.dark); R(x, cx + 4, 6, 3, 1, p.dark);
    }
    // sensor dot at the top, a trademark of every chassis on the art sheet
    circle(x, cx, 2, 1, '#d83a3a');
    return c;
  },

  head(s, p) {
    const { w, h } = s, [c, x] = mk(w, h), cx = w >> 1;
    const top = s.antenna ? 4 : 0, bh = h - top, mid = top + (bh >> 1);
    if (s.antenna) { R(x, cx + 2, 0, 1, top, p.dark); R(x, cx + 2, 0, 1, 1, p.glow); }
    switch (s.style) {
      case 'helmet':
        plate(x, 0, top, w, bh, p);
        R(x, 2, mid - 1, w - 4, 3, p.dark); R(x, 3, mid, w - 6, 1, p.accent);
        R(x, cx - 1, top + 1, 2, 2, p.secondary);
        break;
      case 'dome':
        rows(x, cx, top, bh, j => w * (0.6 + 0.4 * Math.sin(((j + 1) / bh) * Math.PI / 2)), p);
        R(x, 2, mid - 1, w - 4, 3, p.dark); R(x, 3, mid, w - 6, 1, p.glow);
        break;
      case 'visor':
        plate(x, 0, top, w, bh, p);
        R(x, 1, top + 3, w - 2, 4, p.dark); R(x, 2, top + 4, w - 4, 2, p.accent);
        break;
      case 'cyclops':
        plate(x, 0, top, w, bh, p);
        R(x, cx - 3, top + 3, 6, 5, p.dark); R(x, cx - 2, top + 4, 4, 3, p.glow); R(x, cx - 1, top + 5, 2, 1, '#ffffff');
        break;
      default: // box (monitor head)
        plate(x, 0, top, w, bh, p);
        R(x, 2, top + 2, w - 4, bh - 5, '#0a1410');
        R(x, 4, top + 4, 2, 2, '#7dff9a'); R(x, w - 6, top + 4, 2, 2, '#7dff9a'); R(x, 4, top + 8, w - 8, 1, '#3ea85a');
    }
    return c;
  },

  arm(s, p) {
    const [c, x] = mk(16, 42);
    plate(x, 4, 0, 8, 13, p);
    circle(x, 8, 13, 4, p.dark); circle(x, 8, 13, 3, p.secondary); R(x, 7, 12, 2, 2, p.light);
    plate(x, 4, 15, 8, 12, p, p.secondary);
    switch (s.style) {
      case 'gatling':
        R(x, 3, 26, 10, 3, p.dark);
        R(x, 3, 28, 10, 10, p.dark);
        for (const bx of [4, 7, 10]) { R(x, bx, 29, 2, 10, p.secondary); R(x, bx, 29, 1, 10, p.light); }
        R(x, 3, 37, 10, 2, p.dark);
        break;
      case 'cannon': {
        plate(x, 3, 26, 10, 13, p, s.glow ? p.dark : p.accent);
        R(x, 3, 30, 10, 1, p.dark); R(x, 3, 34, 10, 1, p.dark);
        R(x, 4, 39, 8, 3, p.dark);
        if (s.glow) { R(x, 7, 27, 2, 11, p.glow); R(x, 6, 39, 4, 2, p.glow); }
        else R(x, 5, 28, 1, 9, p.light);
        break;
      }
      case 'rifle':
        plate(x, 5, 26, 6, 10, p, p.dark);
        R(x, 7, 36, 2, 5, p.secondary); R(x, 7, 40, 2, 2, p.dark); R(x, 10, 28, 2, 3, p.light);
        break;
      case 'laser':
        R(x, 6, 26, 4, 14, p.dark); R(x, 7, 27, 2, 12, p.accent); R(x, 6, 38, 4, 3, p.dark); R(x, 7, 40, 2, 2, '#ffffff');
        break;
      case 'blade':
        R(x, 5, 26, 6, 3, p.dark); R(x, 6, 27, 4, 1, p.light);
        for (let j = 0; j < 13; j++) {
          const w = Math.max(1, 4 - Math.max(0, j - 8));
          R(x, 8 - Math.ceil(w / 2), 29 + j, w, 1, p.accent);
          R(x, 8, 29 + j, 1, 1, '#ffffff');
        }
        break;
      case 'saw':
        circle(x, 8, 34, 7, p.dark); circle(x, 8, 34, 6, p.light); circle(x, 8, 34, 4, p.secondary); circle(x, 8, 34, 1, p.dark);
        for (let i = 0; i < 12; i++) {
          const a = (i * Math.PI) / 6;
          R(x, Math.round(8 + Math.cos(a) * 7), Math.round(34 + Math.sin(a) * 7), 1, 1, i % 2 ? p.light : p.dark);
        }
        break;
      case 'claw':
        plate(x, 4, 26, 8, 5, p, p.dark);
        line(x, 5, 31, 4, 38, 2, p.light); line(x, 4, 38, 7, 41, 2, p.light);
        line(x, 11, 31, 12, 38, 2, p.light); line(x, 12, 38, 9, 41, 2, p.light);
        break;
      case 'flamer':
        plate(x, 2, 26, 6, 9, p, p.accent);
        plate(x, 8, 28, 5, 10, p, p.dark);
        R(x, 9, 38, 3, 2, p.dark); R(x, 9, 40, 3, 1, '#ffb347'); R(x, 10, 41, 1, 1, '#ffe08a');
        break;
    }
    return c;
  },

  legs(s, p) {
    const [c, x] = mk(48, 32);
    switch (s.style) {
      case 'tracked': {
        plate(x, 16, 0, 16, 8, p, p.secondary);
        for (const x0 of [3, 28]) {
          plate(x, x0, 5, 17, 26, p, p.dark);
          for (let j = 8; j < 29; j += 3) R(x, x0 + 2, j, 13, 1, p.secondary);
          circle(x, x0 + 8, 10, 3, p.light); circle(x, x0 + 8, 10, 1, p.dark);
          circle(x, x0 + 8, 26, 3, p.light); circle(x, x0 + 8, 26, 1, p.dark);
          circle(x, x0 + 8, 18, 2, p.secondary);
        }
        break;
      }
      case 'quad': {
        plate(x, 14, 0, 20, 9, p);
        R(x, 21, 3, 6, 3, p.dark); R(x, 22, 4, 4, 1, p.glow);
        const legs = [[15, 6, 4, 15, 5, 29], [33, 6, 44, 15, 43, 29], [19, 8, 13, 20, 15, 29], [29, 8, 35, 20, 33, 29]];
        for (const [a, b, m, n, e, f] of legs) {
          line(x, a, b, m, n, 4, p.dark); line(x, m, n, e, f, 4, p.dark);
          line(x, a, b, m, n, 2, p.secondary); line(x, m, n, e, f, 2, p.primary);
          R(x, e - 2, 29, 5, 2, p.dark);
        }
        break;
      }
      case 'hover': {
        plate(x, 6, 2, 36, 8, p);
        R(x, 10, 5, 28, 2, p.accent);
        for (const fx of [9, 39]) {
          plate(x, fx - 5, 8, 10, 6, p, p.dark);
          for (let j = 0; j < 16; j++) {
            const w = Math.max(1, Math.round(8 - j * 0.45));
            R(x, fx - (w >> 1), 14 + j, w, 1, hexA(p.accent, Math.max(0.12, 1 - j / 18)));
            R(x, fx, 14 + j, 1, 1, hexA('#ffffff', Math.max(0.1, 0.9 - j / 14)));
          }
        }
        plate(x, 19, 8, 10, 5, p, p.dark); R(x, 22, 10, 4, 1, p.glow);
        break;
      }
      default: { // biped
        plate(x, 12, 0, 24, 5, p, p.secondary);
        for (const x0 of [6, 29]) {
          plate(x, x0 + 1, 0, 11, 12, p);
          R(x, x0 + 2, 12, 9, 3, p.dark);
          plate(x, x0 + 2, 14, 9, 12, p, p.secondary);
          R(x, x0 + 4, 17, 1, 6, p.accent);
          plate(x, x0, 25, 13, 6, p);
        }
      }
    }
    return c;
  },

  shoulder(s, p) {
    const [c, x] = mk(14, 14);
    switch (s.style) {
      case 'missile':
        plate(x, 1, 2, 12, 10, p);
        for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) { R(x, 3 + i * 5, 4 + j * 4, 3, 3, p.dark); R(x, 4 + i * 5, 5 + j * 4, 1, 1, p.accent); }
        break;
      case 'shield':
        rows(x, 7, 0, 14, j => 13 - j * 0.5, p);
        R(x, 4, 5, 6, 2, p.accent);
        break;
      case 'sensor':
        plate(x, 3, 8, 8, 5, p, p.secondary);
        rows(x, 7, 1, 6, j => 4 + j * 1.6, p, p.light);
        R(x, 6, 4, 2, 2, p.glow);
        break;
      case 'vent':
        plate(x, 1, 3, 12, 8, p);
        for (let i = 0; i < 3; i++) R(x, 3, 5 + i * 2, 8, 1, p.dark);
        break;
      case 'energy':
        plate(x, 2, 2, 10, 10, p, p.dark);
        circle(x, 7, 7, 3, p.accent); circle(x, 7, 7, 1, '#ffffff');
        break;
      default: // crate
        plate(x, 1, 3, 12, 9, p, p.secondary);
        R(x, 6, 3, 2, 9, p.dark); R(x, 1, 6, 12, 1, p.dark);
    }
    return c;
  },

  back(s, p) {
    const [c, x] = mk(36, 30);
    switch (s.style) {
      case 'radiator':
        plate(x, 6, 3, 24, 22, p, p.secondary);
        for (let i = 0; i < 7; i++) R(x, 9 + i * 3, 6, 1, 16, p.dark);
        plate(x, 2, 8, 5, 12, p); plate(x, 29, 8, 5, 12, p);
        break;
      case 'pack':
        plate(x, 3, 2, 30, 26, p, p.secondary);
        R(x, 10, 2, 3, 26, p.dark); R(x, 23, 2, 3, 26, p.dark);
        R(x, 15, 8, 6, 1, p.accent); R(x, 15, 11, 6, 1, p.accent);
        stripe(x, 5, 22, 12, 4, p.accent, p.dark);
        break;
      case 'wings':
        plate(x, 13, 6, 10, 18, p, p.secondary);
        for (const side of [-1, 1]) {
          for (let dx = 0; dx < 16; dx++) {
            const yt = Math.round(14 - dx * 0.8), yb = Math.round(20 - dx * 0.3);
            const px = side < 0 ? 16 - dx : 19 + dx;
            if (yb > yt) {
              R(x, px, yt, 1, yb - yt, dx % 4 === 3 ? p.accent : p.primary);
              R(x, px, yt, 1, 1, p.light);
            }
          }
        }
        break;
      case 'dish':
        plate(x, 14, 17, 8, 10, p);
        R(x, 17, 10, 2, 8, p.dark);
        rows(x, 18, 2, 9, j => 8 + j * 2.4, p, p.light);
        R(x, 17, 10, 2, 2, p.glow);
        break;
      case 'pipes':
        for (const px of [8, 22]) {
          plate(x, px, 3, 7, 24, p, p.secondary);
          R(x, px, 9, 7, 2, p.dark); R(x, px, 17, 7, 2, p.dark);
          R(x, px + 1, 1, 5, 2, p.dark);
          R(x, px + 2, 0, 2, 1, 'rgba(160,160,160,.6)');
        }
        break;
    }
    return c;
  },

  core(s, p, part) {
    const [c, x] = mk(8, 8);
    circle(x, 4, 4, 3, '#0a0d12');
    circle(x, 4, 4, 2, part.color);
    R(x, 3, 3, 1, 1, '#ffffff');
    return c;
  }
};

const ANCHORS = {
  chassis: s => [s.w >> 1, s.h],
  head: s => [s.w >> 1, s.h],
  arm: () => [8, 4],
  legs: () => [24, 0],
  shoulder: () => [7, 7],
  back: () => [18, 15],
  core: () => [4, 4]
};

export class RobotRenderer {
  constructor(canvas, catalog) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.ctx.imageSmoothingEnabled = false;
    this.catalog = catalog;
    this.spriteCache = new Map();
    this.atlasImages = {};
    [this.robotCanvas, this.robotCtx] = mk(ROBOT_W, ROBOT_H);
    this.composedKey = null;
    this.bg = null;
    this.bgAccent = null;
    this.motes = Array.from({ length: 18 }, (_, i) => ({ x: (i * 53) % SCENE_W, y: (i * 37) % 110, s: 0.15 + (i % 5) * 0.06, p: i }));
    this.loadAtlases();
  }

  // Optional: real sprite sheets declared in the JSON 'atlases' map. Falls back to procedural art if missing.
  loadAtlases() {
    for (const [name, url] of Object.entries(this.catalog.data.atlases || {})) {
      const img = new Image();
      img.onload = () => { this.atlasImages[name] = img; this.spriteCache.clear(); this.composedKey = null; };
      img.src = url;
    }
  }

  // Returns { canvas, ax, ay, w, h } for a part. mirror=true flips it horizontally (left-side parts).
  getSprite(part, mirror = false) {
    const key = part.id + (mirror ? ':m' : '');
    if (this.spriteCache.has(key)) return this.spriteCache.get(key);

    const spec = part.sprite;
    let canvas, ax, ay;
    const atlas = spec.atlas && this.atlasImages[spec.atlas];
    if (atlas) {
      [canvas] = mk(spec.w, spec.h);
      canvas.getContext('2d').drawImage(atlas, spec.x, spec.y, spec.w, spec.h, 0, 0, spec.w, spec.h);
      ax = spec.anchor ? spec.anchor.x : spec.w >> 1;
      ay = spec.anchor ? spec.anchor.y : spec.h >> 1;
    } else {
      const gen = GEN[spec.gen];
      canvas = gen(spec, this.catalog.palette(part), part);
      [ax, ay] = ANCHORS[spec.gen](spec);
    }
    const w = canvas.width, h = canvas.height;
    if (mirror) {
      const [mc, mx] = mk(w, h);
      mx.translate(w, 0); mx.scale(-1, 1); mx.drawImage(canvas, 0, 0);
      canvas = mc; ax = w - ax;
    }
    const sprite = { canvas, ax, ay, w, h };
    this.spriteCache.set(key, sprite);
    return sprite;
  }

  socket(robot, slotId) {
    const chassis = robot.part('chassis');
    return chassis ? chassis.sockets[slotId] : null;
  }

  // Socket-based assembly: each part is drawn at (socket - anchor), layers sorted by socket z.
  compose(robot) {
    const key = robot.buildKey();
    if (key === this.composedKey) return this.robotCanvas;
    this.composedKey = key;
    this.robotCtx.clearRect(0, 0, ROBOT_W, ROBOT_H);
    this.paintRobot(robot, this.robotCtx);
    return this.robotCanvas;
  }

  paintRobot(robot, x) {
    const chassis = robot.part('chassis');
    if (!chassis) return;
    const layers = [];
    for (const slot of SLOTS) {
      const part = robot.part(slot.id);
      const sock = chassis.sockets[slot.id];
      if (!part || !sock) continue;
      layers.push({ part, sock, mirror: !!slot.mirror });
    }
    layers.sort((a, b) => a.sock.z - b.sock.z);
    for (const L of layers) {
      const sp = this.getSprite(L.part, L.mirror);
      x.drawImage(sp.canvas, L.sock.x - sp.ax, L.sock.y - sp.ay);
    }
  }

  // Standalone 96x96 canvas of a robot (for squad cards and enemy previews). Independent of the hangar cache.
  snapshot(robot, { flip = false } = {}) {
    const [c, x] = mk(ROBOT_W, ROBOT_H);
    if (flip) { x.translate(ROBOT_W, 0); x.scale(-1, 1); }
    this.paintRobot(robot, x);
    return c;
  }

  // ---------- scene ----------
  buildBackground(accent) {
    const [c, x] = mk(SCENE_W, SCENE_H);
    R(x, 0, 0, SCENE_W, SCENE_H, '#0b1016');
    for (let i = 0; i < SCENE_W; i += 32) R(x, i, 0, 1, 104, '#121a24');            // wall panel seams
    for (let j = 28; j < 104; j += 24) R(x, 0, j, SCENE_W, 1, '#0f161f');
    R(x, 0, 12, SCENE_W, 5, '#18222e'); R(x, 0, 17, SCENE_W, 1, '#080b10');        // overhead beam
    for (const lx of [40, 120]) { R(x, lx - 6, 17, 12, 3, '#222e3c'); R(x, lx - 3, 20, 6, 1, '#cfe6ff'); }
    for (const px of [6, 148]) {                                                    // gantry pillars
      R(x, px, 17, 6, 90, '#161e29'); R(x, px, 17, 1, 90, '#232f3e');
      stripe(x, px, 60, 6, 18, '#c9962c', '#11151b', 6);
    }
    R(x, 12, 36, 22, 14, '#05080c'); R(x, 13, 37, 20, 12, '#0a1c24');               // wall monitor
    for (let i = 0; i < 5; i++) R(x, 15, 39 + i * 2, 4 + ((i * 7) % 12), 1, hexA(accent, 0.55));
    R(x, 0, 104, SCENE_W, SCENE_H - 104, '#0e141b');                                // floor
    for (let i = -80; i <= 240; i += 20) line(x, PLATFORM.cx + (i - PLATFORM.cx) * 0.2, 104, i, SCENE_H, 1, '#121b25');
    for (let j = 108; j < SCENE_H; j += 8) R(x, 0, j, SCENE_W, 1, '#101821');
    R(x, 0, 104, SCENE_W, 1, '#1b2735');
    // platform (side thickness, rim, top, accent ring, pad)
    ellipse(x, PLATFORM.cx, PLATFORM.cy + 4, 56, 15, '#070a0e');
    ellipse(x, PLATFORM.cx, PLATFORM.cy + 2, 56, 15, '#26313f');
    ellipse(x, PLATFORM.cx, PLATFORM.cy, 55, 14, '#364456');
    ellipse(x, PLATFORM.cx, PLATFORM.cy, 52, 12, hexA(accent, 0.5));
    ellipse(x, PLATFORM.cx, PLATFORM.cy, 51, 11, '#18212b');
    ellipse(x, PLATFORM.cx, PLATFORM.cy, 32, 7, '#202c39');
    ellipse(x, PLATFORM.cx, PLATFORM.cy, 31, 6, '#1a2430');
    return c;
  }

  render(robot, t, opts = {}) {
    const ctx = this.ctx;
    const chassis = robot.part('chassis');
    const accent = (chassis && this.catalog.palette(chassis).accent) || '#38c6ff';
    if (this.bgAccent !== accent) { this.bg = this.buildBackground(accent); this.bgAccent = accent; }

    ctx.clearRect(0, 0, SCENE_W, SCENE_H);
    ctx.drawImage(this.bg, 0, 0);

    // spotlights
    for (const lx of [40, 120]) {
      for (let y = 20; y < 118; y++) {
        const k = (y - 20) / 98, hw = 2 + k * 26, cx = lx + (PLATFORM.cx - lx) * k;
        R(ctx, Math.round(cx - hw), y, Math.round(hw * 2), 1, 'rgba(170,215,255,0.035)');
      }
    }

    // pulsing platform ring
    const pulse = (t * 0.5) % 1;
    ellipseOutline(ctx, PLATFORM.cx, PLATFORM.cy, 14 + pulse * 38, 3 + pulse * 9, hexA(accent, 0.6 * (1 - pulse)));

    if (!chassis) return;
    const legs = robot.part('legs');
    const hovering = legs && legs.sprite.style === 'hover';
    const bob = Math.round(Math.sin(t * 1.6) * 0.9);
    const lift = hovering ? 3 : 0;
    const dy = bob - lift;
    const flip = !!opts.flip;
    const functional = opts.functional !== false;

    // contact shadow
    const shrink = hovering ? 4 : 0;
    ellipse(ctx, PLATFORM.cx, PLATFORM.cy, 22 - shrink, 5 - (shrink >> 2), 'rgba(0,0,0,0.5)');

    const body = this.compose(robot);
    ctx.save();
    if (!functional) ctx.globalAlpha = (Math.floor(t * 6) % 9 === 0) ? 0.75 : 0.5;
    if (flip) { ctx.translate(ROBOT_OX + ROBOT_W, 0); ctx.scale(-1, 1); ctx.drawImage(body, 0, ROBOT_OY + dy); }
    else ctx.drawImage(body, ROBOT_OX, ROBOT_OY + dy);
    ctx.restore();

    // core glow
    const core = robot.part('core');
    const sCore = chassis.sockets.core;
    const sx = (s) => (flip ? ROBOT_OX + ROBOT_W - s.x : ROBOT_OX + s.x);
    if (core && functional) {
      const g = 0.12 + 0.1 * Math.sin(t * 3);
      circle(ctx, sx(sCore), ROBOT_OY + sCore.y + dy, 6, hexA(core.color, g));
    } else if (!core) {
      const blink = Math.floor(t * 2) % 2 === 0;
      circle(ctx, sx(sCore), ROBOT_OY + sCore.y + dy, 2, blink ? '#ff3b3b' : '#4a1212');
    }

    // slot highlight (brackets around the selected socket)
    if (opts.highlight) {
      const sk = chassis.sockets[opts.highlight];
      if (sk) {
        const cx = sx(sk), cy = ROBOT_OY + sk.y + dy + (['armL', 'armR'].includes(opts.highlight) ? 14 : opts.highlight === 'legs' ? 14 : opts.highlight === 'chassis' ? -14 : opts.highlight === 'head' ? -8 : 0);
        const r = opts.highlight === 'chassis' ? 20 : opts.highlight === 'legs' ? 18 : opts.highlight.startsWith('arm') ? 16 : 10;
        const a = 0.55 + 0.35 * Math.sin(t * 5);
        const col = hexA(accent, a);
        for (const [ox, oy, dx, dyy] of [[-1, -1, 1, 1], [1, -1, -1, 1], [-1, 1, 1, -1], [1, 1, -1, -1]]) {
          const px = Math.round(cx + ox * r), py = Math.round(cy + oy * r);
          R(ctx, dx > 0 ? px : px - 4, py, 5, 1, col);
          R(ctx, px, dyy > 0 ? py : py - 4, 1, 5, col);
        }
      }
    }

    // drifting dust motes
    for (const m of this.motes) {
      const y = (m.y - t * m.s * 6 + 400) % 110;
      const x = (m.x + Math.sin(t * 0.4 + m.p) * 3 + SCENE_W) % SCENE_W;
      R(ctx, Math.round(x), Math.round(y), 1, 1, 'rgba(200,230,255,0.25)');
    }

    // scanline sweep over the robot
    const sy = ROBOT_OY + 10 + ((t * 22) % 90);
    R(ctx, ROBOT_OX + 8, Math.round(sy), ROBOT_W - 16, 1, hexA(accent, 0.07));
  }
}

function ellipse(x, cx, cy, rx, ry, color) {
  x.fillStyle = color;
  for (let dy = -ry; dy <= ry; dy++) {
    const half = Math.round(rx * Math.sqrt(1 - (dy * dy) / (ry * ry + 0.0001)));
    x.fillRect(cx - half, cy + dy, half * 2, 1);
  }
}

function ellipseOutline(x, cx, cy, rx, ry, color) {
  x.fillStyle = color;
  rx = Math.round(rx); ry = Math.max(1, Math.round(ry));
  for (let dy = -ry; dy <= ry; dy++) {
    const half = Math.round(rx * Math.sqrt(1 - (dy * dy) / (ry * ry + 0.0001)));
    if (Math.abs(dy) >= ry - 1) x.fillRect(cx - half, cy + dy, half * 2, 1);
    else { x.fillRect(cx - half, cy + dy, 2, 1); x.fillRect(cx + half - 2, cy + dy, 2, 1); }
  }
}
