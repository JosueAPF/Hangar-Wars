// BriefingBanner.js - Canvas "recon feed" shown above the mission briefing.
// A static pixel-art layer is pre-rendered per mission (from its seed); small animated details are drawn on top.
import { RNG } from './RNG.js';

export const BANNER_W = 160;
export const BANNER_H = 56;

const R = (x, a, b, w, h, c) => { x.fillStyle = c; x.fillRect(a, b, w, h); };
function hex(c) { const n = parseInt(c.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function lerp(c1, c2, t) { const a = hex(c1), b = hex(c2); return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(',')})`; }
function gradient(x, y0, y1, c1, c2) { for (let y = y0; y < y1; y++) R(x, 0, y, BANNER_W, 1, lerp(c1, c2, (y - y0) / Math.max(1, y1 - y0 - 1))); }
function disc(x, cx, cy, r, c) {
  x.fillStyle = c;
  for (let dy = -r; dy <= r; dy++) { const half = Math.round(Math.sqrt(r * r - dy * dy)); x.fillRect(cx - half, cy + dy, half * 2 + 1, 1); }
}
function mk() { const c = document.createElement('canvas'); c.width = BANNER_W; c.height = BANNER_H; return [c, c.getContext('2d')]; }

const SCENES = {
  spaceship(x, rng) {
    gradient(x, 0, BANNER_H, '#04060c', '#0d1626');
    for (let i = 0; i < 70; i++) R(x, rng.int(0, BANNER_W - 1), rng.int(0, 38), 1, 1, rng.chance(0.2) ? '#cfe6ff' : '#4a5d78');
    disc(x, 128, 17, 13, '#27406b'); disc(x, 125, 15, 11, '#3a62a3'); disc(x, 122, 13, 6, '#5b8fd6');
    R(x, 0, 38, 120, 18, '#1b2431'); R(x, 0, 38, 120, 1, '#34445a');
    for (let i = 0; i < 120; i += 15) R(x, i, 39, 1, 17, '#10161f');
    for (let i = 3; i < 118; i += 6) R(x, i, 43, 3, 2, rng.chance(0.65) ? '#ffd36b' : '#232c3a');
    for (let i = 3; i < 118; i += 6) R(x, i, 49, 3, 2, rng.chance(0.4) ? '#6bd6ff' : '#232c3a');
    R(x, 20, 28, 2, 10, '#232c3a'); R(x, 19, 27, 4, 2, '#34445a');
    R(x, 84, 31, 18, 7, '#232c3a'); R(x, 86, 32, 14, 1, '#34445a');
    for (let i = 0; i < 120; i++) R(x, i, 54, 1, 2, (i >> 2) % 2 ? '#c9962c' : '#11151b');
  },
  maya(x, rng) {
    gradient(x, 0, 38, '#1a1030', '#c9602f');
    disc(x, 112, 31, 10, '#ffb35c'); disc(x, 112, 31, 7, '#ffd68a');
    for (let i = 0; i < 24; i++) R(x, rng.int(0, BANNER_W - 1), rng.int(0, 14), 1, 1, '#9a86c9');
    R(x, 0, 36, BANNER_W, 20, '#0e1a14');
    for (let i = 0; i < 6; i++) {                                            // stepped pyramid
      const w = 70 - i * 11, y = 48 - i * 6;
      R(x, 60 - (w >> 1), y, w, 6, i % 2 ? '#3b4234' : '#454d3c');
      R(x, 60 - (w >> 1), y, w, 1, '#5c6650');
    }
    R(x, 58, 12, 4, 30, '#566049');                                           // stairs
    for (let i = 14; i < 44; i += 3) R(x, 58, i, 4, 1, '#2f3629');
    R(x, 52, 8, 16, 7, '#3b4234'); R(x, 57, 10, 6, 5, '#06231f'); R(x, 58, 11, 4, 3, '#35e0c0');
    for (let px = 0; px < BANNER_W; px++) {                                   // jungle silhouette
      const hgt = 8 + Math.round(Math.sin(px * 0.31) * 3 + Math.sin(px * 0.11) * 4 + rng.float(0, 2));
      R(x, px, BANNER_H - hgt, 1, hgt, '#0a150f');
    }
  },
  city(x, rng) {
    gradient(x, 0, BANNER_H, '#0a0820', '#2a1248');
    disc(x, 30, 12, 7, '#d8c9ff'); disc(x, 28, 11, 6, '#f1eaff');
    for (let i = 0; i < 40; i++) R(x, rng.int(0, BANNER_W - 1), rng.int(0, 22), 1, 1, '#8c7bc4');
    const layer = (color, minH, maxH, windows) => {
      for (let px = 0; px < BANNER_W; ) {
        const w = rng.int(7, 14), hgt = rng.int(minH, maxH);
        R(x, px, BANNER_H - 6 - hgt, w, hgt + 6, color);
        if (windows) for (let wy = BANNER_H - 8 - hgt; wy < BANNER_H - 8; wy += 4)
          for (let wx = px + 2; wx < px + w - 2; wx += 3) if (rng.chance(0.4)) R(x, wx, wy, 1, 2, rng.pick(['#6bf0ff', '#ff5ccb', '#ffd36b']));
        px += w + rng.int(0, 2);
      }
    };
    layer('#171335', 14, 30, false);
    layer('#0b0a1c', 18, 38, true);
    R(x, 96, 14, 20, 3, '#ff3fb4'); R(x, 98, 15, 16, 1, '#ffd0ee'); R(x, 20, 26, 12, 2, '#35e0ff');
    R(x, 0, 50, BANNER_W, 6, '#08070f');
    for (let i = 0; i < BANNER_W; i += 10) R(x, i, 53, 5, 1, '#3a3858');
  }
};

export class BriefingBanner {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.ctx.imageSmoothingEnabled = false;
    this.layer = null;
    this.biome = null;
    this.seed = 0;
    this.reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  setMission(mission) {
    if (!mission) { this.layer = null; this.biome = null; return; }
    const [c, x] = mk();
    SCENES[mission.biome](x, new RNG(mission.seed));
    this.layer = c;
    this.biome = mission.biome;
    this.seed = mission.seed;
  }

  draw(t) {
    const x = this.ctx;
    if (!this.layer) {                       // idle: no mission, show static noise
      if (!this._noiseT || t - this._noiseT > 0.12) {
        this._noiseT = t;
        R(x, 0, 0, BANNER_W, BANNER_H, '#090d13');
        const r = new RNG(Math.floor(t * 8));
        for (let i = 0; i < 140; i++) R(x, r.int(0, BANNER_W - 1), r.int(0, BANNER_H - 1), r.int(1, 3), 1, r.chance(0.5) ? '#16202c' : '#223041');
        R(x, 0, Math.floor((t * 30) % BANNER_H), BANNER_W, 1, '#2b4057');
      }
      return;
    }
    x.drawImage(this.layer, 0, 0);
    const m = this.reduceMotion ? 0 : t;
    if (this.biome === 'spaceship') {
      if (Math.floor(m * 2) % 2 === 0) R(x, 21, 26, 1, 1, '#ff3b3b');
      const r = new RNG(this.seed + Math.floor(m * 3));
      for (let i = 0; i < 4; i++) R(x, r.int(0, 159), r.int(0, 36), 1, 1, '#ffffff');
    } else if (this.biome === 'maya') {
      const g = 0.5 + 0.5 * Math.sin(m * 2.4);
      R(x, 58, 11, 4, 3, `rgba(180,255,240,${0.25 + g * 0.5})`);
      for (let i = 0; i < 3; i++) R(x, Math.round((m * 4 + i * 55) % 160), 40 + i * 3, 30, 1, 'rgba(210,230,220,0.10)');
    } else if (this.biome === 'city') {
      const cx = Math.round((m * 26) % 200) - 20;
      R(x, cx, 20, 5, 2, '#ffffff'); R(x, cx - 14, 21, 14, 1, 'rgba(107,240,255,0.5)');
      if (Math.floor(m * 3) % 2) R(x, 96, 14, 20, 3, '#ff8bd6');
    }
    R(x, 0, Math.floor(((m * 18) % (BANNER_H + 20)) - 10), BANNER_W, 1, 'rgba(255,255,255,0.06)');   // scanline
  }
}
