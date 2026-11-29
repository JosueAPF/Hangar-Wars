// StatusGauges.js - combat HUD indicators (visual only; they just read values from the scene).
//   ArmorGauge   : HP as angled armor plates. Plates go dark and cracked as they are lost, flash when hit,
//                  change colour with the damage state and show warning stripes when critical.
//   ReactorGauge : Energy as a bank of capacitor cells fed by a conduit with animated power flow.
//   drawOverhead : compact versions of both, drawn above each unit on the battlefield.
// HP is angular and green/amber/red. Energy is rounded and electric cyan. They never look alike.

const clamp01 = (v) => Math.max(0, Math.min(1, v));

export function hpState(f) { return f > 0.6 ? 'nominal' : f > 0.3 ? 'damaged' : 'critical'; }
const HP_COL = {
  nominal:  { base: '#4fcf78', hi: '#a9f7c0', lo: '#2b8a4b' },
  damaged:  { base: '#eeb53a', hi: '#ffe39a', lo: '#a47818' },
  critical: { base: '#ff4d3d', hi: '#ff9d90', lo: '#a31f14' }
};

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
}

// ------------------------------------------------------------------ armor plates
export class ArmorGauge {
  constructor(canvas) {
    this.c = canvas; this.x = canvas.getContext('2d'); this.W = canvas.width; this.H = canvas.height;
    this.cells = 20; this.unit = null; this.target = 1; this.shown = 1; this.from = 1; this.flash = 0;
  }

  set(hp, max, unitId) {
    const f = clamp01(hp / Math.max(1, max));
    if (unitId !== this.unit) { this.unit = unitId; this.shown = this.target = this.from = f; this.flash = 0; return; }
    if (f < this.target - 0.001) { this.from = Math.max(this.from, this.target); this.flash = 1; }
    this.target = f;
  }

  draw(t, dt) {
    const { x, W, H, cells } = this;
    this.shown += (this.target - this.shown) * (1 - Math.exp(-dt * 7));
    this.flash = Math.max(0, this.flash - dt * 1.8);
    if (this.flash === 0) this.from = this.target;
    const f = this.target, state = hpState(f), col = HP_COL[state];
    const critical = state === 'critical';
    const blink = critical ? (Math.sin(t * 9) > 0 ? 1 : 0.45) : 1;

    x.clearRect(0, 0, W, H);
    const pad = 3, gap = 3, sk = 6, y0 = 3, y1 = 25, cw = (W - pad * 2 - (cells - 1) * gap) / cells;
    if (critical) { x.save(); x.shadowColor = '#ff2a1a'; x.shadowBlur = 10 * blink; x.strokeStyle = `rgba(255,70,50,${0.6 * blink})`; x.lineWidth = 1; x.strokeRect(0.5, 0.5, W - 1, y1 + 4); x.restore(); }

    for (let i = 0; i < cells; i++) {
      const px = pad + i * (cw + gap);
      const level = clamp01(this.shown * cells - i);
      const lostRecently = this.flash > 0 && i / cells >= this.target - 0.001 && i / cells < this.from;
      const path = () => { x.beginPath(); x.moveTo(px + sk, y0); x.lineTo(px + cw, y0); x.lineTo(px + cw - sk, y1); x.lineTo(px, y1); x.closePath(); };

      // plate socket (always visible)
      path(); x.fillStyle = '#10161e'; x.fill(); x.strokeStyle = '#26313f'; x.lineWidth = 1; x.stroke();

      if (lostRecently) {                        // plate just torn off: hot flash that cools down
        path(); x.fillStyle = `rgba(255,${Math.round(150 + 105 * (1 - this.flash))},${Math.round(80 * (1 - this.flash))},${0.4 + 0.6 * this.flash})`; x.fill();
      }
      if (level > 0.02) {
        x.save(); path(); x.clip();
        const fw = cw * level;
        const gr = x.createLinearGradient(0, y0, 0, y1); gr.addColorStop(0, col.hi); gr.addColorStop(0.3, col.base); gr.addColorStop(1, col.lo);
        x.globalAlpha = blink; x.fillStyle = gr; x.fillRect(px, y0, fw, y1 - y0);
        x.fillStyle = 'rgba(255,255,255,.22)'; x.fillRect(px, y0, fw, 3);             // top bevel
        x.fillStyle = 'rgba(0,0,0,.25)'; x.fillRect(px, y1 - 3, fw, 3);                // bottom shade
        x.restore();
        if (level >= 1) { x.fillStyle = 'rgba(0,0,0,.45)'; x.fillRect(px + cw / 2 - 0.5, y0 + 9, 3, 3); }   // rivet
        path(); x.strokeStyle = 'rgba(0,0,0,.55)'; x.stroke();
      } else if (!lostRecently) {                // lost plate: dark with a crack mark
        x.strokeStyle = '#3d2a2a'; x.beginPath(); x.moveTo(px + cw * 0.35, y0 + 3); x.lineTo(px + cw * 0.55, y0 + 10); x.lineTo(px + cw * 0.42, y0 + 14); x.lineTo(px + cw * 0.6, y1 - 3); x.stroke();
      }
    }

    // scale ticks at 25 / 50 / 75 %, and warning stripes when critical
    x.fillStyle = '#41576e';
    for (const q of [0.25, 0.5, 0.75]) x.fillRect(Math.round(pad + q * (W - pad * 2)), y1 + 3, 1, 4);
    if (critical) { for (let sx = 0; sx < W; sx += 16) { x.fillStyle = blink > 0.9 ? '#e0a92f' : '#6b4f14'; x.beginPath(); x.moveTo(sx, H); x.lineTo(sx + 8, H); x.lineTo(sx + 12, H - 4); x.lineTo(sx + 4, H - 4); x.closePath(); x.fill(); } }
  }
}

// ------------------------------------------------------------------ reactor / capacitor bank
export class ReactorGauge {
  constructor(canvas) {
    this.c = canvas; this.x = canvas.getContext('2d'); this.W = canvas.width; this.H = canvas.height;
    this.cells = 10; this.unit = null; this.target = 1; this.shown = 1; this.surge = 0;
  }

  set(energy, max, unitId) {
    const f = clamp01(energy / Math.max(1, max));
    if (unitId !== this.unit) { this.unit = unitId; this.shown = this.target = f; this.surge = 0; return; }
    if (f > this.target + 0.01) this.surge = 1;
    this.target = f;
  }

  draw(t, dt) {
    const { x, W, H, cells } = this;
    this.shown += (this.target - this.shown) * (1 - Math.exp(-dt * 6));
    this.surge = Math.max(0, this.surge - dt * 1.4);
    const f = this.target, low = f < 0.2 && f > 0, empty = f <= 0.001;
    x.clearRect(0, 0, W, H);

    const pad = 4, gap = 8, cw = (W - pad * 2 - (cells - 1) * gap) / cells, top = 4, ch = 24, cond = H - 7;
    const lit = low ? (Math.sin(t * 10) > 0 ? '#ffb64a' : '#a8741f') : '#37c6f5';
    const hi = low ? '#ffe0a0' : '#c4f5ff';

    // conduit that feeds the bank
    x.fillStyle = '#0d1620'; x.fillRect(pad, cond - 1, W - pad * 2, 5);
    x.fillStyle = empty ? '#2a1a1a' : '#16415a'; x.fillRect(pad, cond + 1, W - pad * 2, 1);

    for (let i = 0; i < cells; i++) {
      const px = pad + i * (cw + gap);
      const level = clamp01(this.shown * cells - i);
      // terminal and stub into the conduit
      x.fillStyle = '#2b3a4b'; x.fillRect(px + cw / 2 - 4, top - 3, 8, 3);
      x.fillStyle = level > 0 ? lit : '#1a2733'; x.fillRect(px + cw / 2 - 1, top + ch, 2, cond - top - ch);
      // capsule shell
      roundRect(x, px, top, cw, ch, 8); x.fillStyle = '#0b121a'; x.fill(); x.strokeStyle = level > 0.02 ? 'rgba(90,200,240,.55)' : '#26384a'; x.lineWidth = 1.5; x.stroke();
      if (level > 0.02) {
        x.save(); roundRect(x, px + 1.5, top + 1.5, cw - 3, ch - 3, 7); x.clip();
        const fh = (ch - 3) * level, fy = top + 1.5 + (ch - 3) - fh;
        const gr = x.createLinearGradient(0, fy, 0, top + ch); gr.addColorStop(0, hi); gr.addColorStop(0.25, lit); gr.addColorStop(1, low ? '#7a4d10' : '#1c6f96');
        x.shadowColor = lit; x.shadowBlur = 6 + 10 * this.surge; x.fillStyle = gr; x.fillRect(px, fy, cw, fh); x.shadowBlur = 0;
        const sh = ((t * 40 + i * 14) % (cw * 3)) - cw;                              // travelling shimmer
        x.fillStyle = `rgba(255,255,255,${0.12 + 0.3 * this.surge})`; x.beginPath(); x.moveTo(px + sh, fy); x.lineTo(px + sh + 6, fy); x.lineTo(px + sh - 4, top + ch); x.lineTo(px + sh - 10, top + ch); x.closePath(); x.fill();
        x.restore();
      }
    }

    // power flow: pulses travel along the conduit, faster when charged or surging
    if (!empty) {
      const speed = 70 + 170 * f + 260 * this.surge, span = W - pad * 2;
      for (let i = 0; i < 8; i++) {
        const px = pad + ((t * speed + (i * span) / 8) % span);
        const g = x.createLinearGradient(px - 14, 0, px, 0); g.addColorStop(0, 'rgba(120,230,255,0)'); g.addColorStop(1, low ? 'rgba(255,200,110,.95)' : 'rgba(190,245,255,.95)');
        x.fillStyle = g; x.fillRect(px - 14, cond, 14, 3);
      }
    }
  }
}

// ------------------------------------------------------------------ overhead status above a unit (battlefield canvas)
// x = unit centre, y = top of the block. u = engine unit, v = its visual state.
export function drawOverhead(ctx, x, y, u, v, now) {
  const f = clamp01(v.hp / Math.max(1, u.maxHp)), state = hpState(f), col = HP_COL[state];
  const robot = u.kind === 'robot' && u.maxEnergy > 0;
  const R = (a, b, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(Math.round(a), Math.round(b), w, h); };
  const left = x - 16, critical = state === 'critical' && v.hp > 0, blink = Math.floor(now / 220) % 2 === 0;

  R(left - 2, y - 2, 36, robot ? 11 : 7, '#04070b');                                         // backing plate
  R(left - 2, y - 2, 2, robot ? 11 : 7, u.team === 'enemy' ? '#ff5d5d' : u.team === 'player' ? '#4aa8ff' : '#e0a92f');   // team end-cap
  if (critical) R(left - 1, y - 3, 35, 1, blink ? '#ff4d3d' : '#5a1510');

  // HP: 8 armor plates
  const cells = 8, loss = now - (v.hpLossAt || 0), from = v.hpFrom == null ? f : clamp01(v.hpFrom / u.maxHp);
  for (let i = 0; i < cells; i++) {
    const cx = left + i * 4, filled = i < Math.ceil(f * cells - 0.001), lost = loss < 450 && !filled && i / cells < from;
    if (filled) { R(cx, y, 3, 4, col.lo); R(cx, y, 3, 2, col.base); R(cx, y, 3, 1, col.hi); }
    else if (lost) R(cx, y, 3, 4, Math.floor(loss / 60) % 2 ? '#ffffff' : '#ff9a3a');
    else R(cx, y, 3, 4, '#161c25');
  }
  // energy: 6 capacitor cells (round-ish, cyan)
  if (robot) {
    const e = clamp01(v.energy / u.maxEnergy), pulse = now - (v.pulseAt || -9999) < 500, lowE = e < 0.2;
    for (let i = 0; i < 6; i++) {
      const cx = left + i * 6, on = i < Math.ceil(e * 6 - 0.001);
      R(cx, y + 6, 5, 3, on ? (pulse ? '#ffffff' : lowE && blink ? '#ffb64a' : '#37c6f5') : '#0f1c26');
      if (on) { R(cx, y + 6, 5, 1, pulse ? '#ffffff' : '#a9efff'); R(cx, y + 8, 1, 1, '#0f1c26'); R(cx + 4, y + 8, 1, 1, '#0f1c26'); }
      else { R(cx, y + 8, 1, 1, '#04070b'); R(cx + 4, y + 8, 1, 1, '#04070b'); }
    }
  }
  // warning triangle beside the bar when critical
  if (critical && blink) { R(x + 21, y + 2, 7, 1, '#ff4d3d'); R(x + 22, y + 1, 5, 1, '#ff4d3d'); R(x + 23, y, 3, 1, '#ff4d3d'); R(x + 24, y - 1, 1, 1, '#ff4d3d'); R(x + 21, y + 3, 7, 1, '#ff4d3d'); R(x + 24, y + 1, 1, 2, '#04070b'); }
}
