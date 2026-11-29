// RadarChart.js - animated six-axis radar (spider) chart on Canvas. Rendered live every frame: nothing is a static image.
// Animations: polygon morphs smoothly when values change, a radar sweep rotates, the outline glow breathes,
// and an optional dashed "ghost" polygon (hovered part preview or pinned reference) fades in and out.

const TAU = Math.PI * 2;

export class RadarChart {
  constructor(canvas, axes) {
    this.canvas = canvas; this.ctx = canvas.getContext('2d');
    this.W = canvas.width; this.H = canvas.height;
    this.axes = axes;
    this.vals = axes.map(() => 0);          // animated values
    this.target = axes.map(() => 0);
    this.ghost = axes.map(() => 0);         // animated ghost values
    this.ghostTarget = null;
    this.ghostAlpha = 0;
    this.deltas = axes.map(() => 0);
    this.accent = '#38c6ff';
    this.ghostColor = '#ffb64a';
    this.last = 0;
  }

  // values: array (0-100) in axis order. ghost: array or null. deltas: array of numbers (ghost - current), shown beside each axis.
  set(values, ghost = null, deltas = null, accent = null) {
    this.target = values.slice();
    if (ghost) { if (!this.ghostTarget) this.ghost = this.vals.slice(); this.ghostTarget = ghost.slice(); }
    else this.ghostTarget = null;
    this.deltas = deltas || this.axes.map(() => 0);
    if (accent) this.accent = accent;
  }

  draw(t) {
    const dt = Math.min(0.05, Math.max(0, t - this.last)); this.last = t;
    const k = 1 - Math.exp(-dt * 9);
    for (let i = 0; i < this.vals.length; i++) {
      this.vals[i] += (this.target[i] - this.vals[i]) * k;
      if (this.ghostTarget) this.ghost[i] += (this.ghostTarget[i] - this.ghost[i]) * k;
    }
    this.ghostAlpha += ((this.ghostTarget ? 1 : 0) - this.ghostAlpha) * (1 - Math.exp(-dt * 8));

    const { ctx, W, H } = this;
    const cx = W / 2, cy = H / 2 + 6, R = Math.min(W, H) * 0.34;
    const n = this.axes.length;
    const ang = (i) => -Math.PI / 2 + (i * TAU) / n;
    const pt = (i, v) => [cx + Math.cos(ang(i)) * R * (v / 100), cy + Math.sin(ang(i)) * R * (v / 100)];

    ctx.clearRect(0, 0, W, H);

    // blueprint background: soft vignette + registration crosses
    const bg = ctx.createRadialGradient(cx, cy, 10, cx, cy, R * 1.9);
    bg.addColorStop(0, 'rgba(24,52,74,.55)'); bg.addColorStop(1, 'rgba(8,13,19,0)');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(90,140,180,.16)'; ctx.lineWidth = 1;
    for (let gx = 20; gx < W; gx += 40) for (let gy = 20; gy < H; gy += 40) { ctx.beginPath(); ctx.moveTo(gx - 3, gy); ctx.lineTo(gx + 3, gy); ctx.moveTo(gx, gy - 3); ctx.lineTo(gx, gy + 3); ctx.stroke(); }

    // concentric hex rings and spokes
    for (let ring = 1; ring <= 5; ring++) {
      ctx.beginPath();
      for (let i = 0; i < n; i++) { const [x, y] = pt(i, ring * 20); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
      ctx.closePath();
      ctx.strokeStyle = ring === 5 ? 'rgba(120,190,230,.55)' : 'rgba(70,120,160,.32)';
      ctx.setLineDash(ring === 5 ? [] : [3, 4]); ctx.lineWidth = ring === 5 ? 1.5 : 1; ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.strokeStyle = 'rgba(70,120,160,.4)'; ctx.lineWidth = 1;
    for (let i = 0; i < n; i++) { const [x, y] = pt(i, 100); ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(x, y); ctx.stroke(); }
    ctx.fillStyle = 'rgba(120,170,205,.6)'; ctx.font = '10px Bahnschrift, "Segoe UI", sans-serif'; ctx.textAlign = 'left';
    for (let ring = 1; ring <= 5; ring++) ctx.fillText(String(ring * 20), cx + 4, cy - (R * ring) / 5 + 10);

    // radar sweep (rotating beam with a fading trail), clipped to the outer hexagon
    ctx.save();
    ctx.beginPath(); for (let i = 0; i < n; i++) { const [x, y] = pt(i, 100); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } ctx.closePath(); ctx.clip();
    const sweep = t * 0.9;
    for (let s = 0; s < 26; s++) {
      const a = sweep - s * 0.035;
      ctx.strokeStyle = `rgba(80,200,255,${0.16 * (1 - s / 26)})`; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(a) * R * 1.15, cy + Math.sin(a) * R * 1.15); ctx.stroke();
    }
    ctx.restore();

    // ghost polygon (preview / reference)
    if (this.ghostAlpha > 0.01) {
      ctx.save(); ctx.globalAlpha = this.ghostAlpha;
      ctx.beginPath(); for (let i = 0; i < n; i++) { const [x, y] = pt(i, this.ghost[i]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } ctx.closePath();
      ctx.fillStyle = 'rgba(255,182,74,.10)'; ctx.fill();
      ctx.strokeStyle = this.ghostColor; ctx.lineWidth = 2; ctx.setLineDash([7, 5]); ctx.lineDashOffset = -t * 18; ctx.stroke(); ctx.setLineDash([]);
      ctx.restore();
    }

    // current polygon: gradient fill, glowing edge (glow breathes), vertex nodes
    const breathe = 0.6 + 0.4 * Math.sin(t * 2.2);
    ctx.beginPath(); for (let i = 0; i < n; i++) { const [x, y] = pt(i, this.vals[i]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } ctx.closePath();
    const g = ctx.createRadialGradient(cx, cy, 5, cx, cy, R);
    g.addColorStop(0, this.hex(this.accent, 0.38)); g.addColorStop(1, this.hex(this.accent, 0.12));
    ctx.fillStyle = g; ctx.fill();
    ctx.save(); ctx.shadowColor = this.accent; ctx.shadowBlur = 10 + 10 * breathe;
    ctx.strokeStyle = this.accent; ctx.lineWidth = 2.5; ctx.lineJoin = 'round'; ctx.stroke(); ctx.restore();
    for (let i = 0; i < n; i++) { const [x, y] = pt(i, this.vals[i]); ctx.fillStyle = '#0a1118'; ctx.fillRect(x - 5, y - 5, 10, 10); ctx.fillStyle = this.accent; ctx.fillRect(x - 3, y - 3, 6, 6); }

    // axis labels: code, name, value, and the change against the ghost
    ctx.textBaseline = 'alphabetic';
    for (let i = 0; i < n; i++) {
      const a = ang(i), lx = cx + Math.cos(a) * (R + 38), ly = cy + Math.sin(a) * (R + 30);
      ctx.textAlign = Math.abs(Math.cos(a)) < 0.2 ? 'center' : Math.cos(a) > 0 ? 'left' : 'right';
      const off = ctx.textAlign === 'left' ? -14 : ctx.textAlign === 'right' ? 14 : 0;
      const x = lx + off * 0.0 + (ctx.textAlign === 'left' ? -4 : ctx.textAlign === 'right' ? 4 : 0);
      ctx.fillStyle = '#e8f1fa'; ctx.font = 'bold 15px Bahnschrift, "Segoe UI", sans-serif'; ctx.fillText(this.axes[i].code, x, ly - 8);
      ctx.fillStyle = '#7f95ad'; ctx.font = '10px Bahnschrift, "Segoe UI", sans-serif'; ctx.fillText(this.axes[i].name, x, ly + 4);
      ctx.fillStyle = this.accent; ctx.font = 'bold 15px Bahnschrift, "Segoe UI", sans-serif';
      const val = String(Math.round(this.vals[i]));
      ctx.fillText(val, x, ly + 20);
      const d = Math.round(this.deltas[i] * this.ghostAlpha);
      if (d !== 0) {
        const w = ctx.measureText(val).width;
        ctx.fillStyle = d > 0 ? '#5fd07a' : '#ff6a5c'; ctx.font = 'bold 11px Bahnschrift, "Segoe UI", sans-serif';
        const dx = ctx.textAlign === 'left' ? x + w + 6 : ctx.textAlign === 'right' ? x - w - 6 : x + w / 2 + 6;
        ctx.textAlign = ctx.textAlign === 'right' ? 'right' : 'left';
        ctx.fillText(`${d > 0 ? '+' : ''}${d}`, dx, ly + 20);
      }
    }
  }

  hex(hex, a) { const n = parseInt(hex.slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; }
}
