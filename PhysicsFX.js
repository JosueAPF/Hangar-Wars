// PhysicsFX.js - visual effects driven by Matter.js (rigid-body physics).
// Gameplay never depends on this file: it only makes combat look and feel physical.
//   sparks and embers   : tiny bodies with gravity and bounce
//   smoke and fire      : bodies with an upward force
//   debris              : rigid bodies that collide with each other and with a floor
//   robot part scatter  : the dead robot's real part sprites become rigid bodies
//   ambient             : sparks (spaceship), leaves (maya), rain (city)

const CAT_FLOOR = 0x0001, CAT_DEBRIS = 0x0002, CAT_FX = 0x0004;
const MAX_BODIES = 260;
const rnd = (a, b) => a + Math.random() * (b - a);

export class PhysicsFX {
  constructor(width, height) {
    this.W = width; this.H = height;
    this.M = window.Matter || null;
    this.enabled = !!this.M;
    this.bodies = [];
    this.flashes = [];
    this.floors = new Map();
    this.acc = 0;
    if (this.enabled) {
      this.engine = this.M.Engine.create();
      this.engine.gravity.y = 1;
      this.world = this.engine.world;
    }
  }

  clear() {
    this.bodies = []; this.flashes = []; this.floors.clear();
    if (this.enabled) this.M.Composite.clear(this.world, false);
  }

  get count() { return this.bodies.length; }

  // ---------- internals ----------
  add(body, fx) {
    fx.age = 0;
    body.fx = fx;
    this.M.Composite.add(this.world, body);
    this.bodies.push(body);
    if (this.bodies.length > MAX_BODIES) this.M.Composite.remove(this.world, this.bodies.shift());
    return body;
  }

  floor(y) {
    const k = Math.round(y / 6) * 6;
    if (!this.floors.has(k)) {
      const f = this.M.Bodies.rectangle(this.W / 2, k + 20, this.W * 4, 40, { isStatic: true, collisionFilter: { category: CAT_FLOOR, mask: CAT_DEBRIS } });
      this.M.Composite.add(this.world, f);
      this.floors.set(k, f);
    }
  }

  // ---------- emitters ----------
  spark(x, y, vx, vy, { color = '#ffd36b', life = 0.6, size = 1, floorY = null, bounce = 0.45, lift = 0 } = {}) {
    if (!this.enabled) return;
    const b = this.M.Bodies.circle(x, y, 1, { restitution: bounce, frictionAir: 0.012, collisionFilter: { category: CAT_FX, mask: 0 } });
    this.M.Body.setVelocity(b, { x: vx, y: vy });
    this.add(b, { kind: 'spark', color, life, size, floorY, lift });
  }

  hit(x, y, { color = '#ffd36b', n = 8, dir = 0, floorY = null } = {}) {
    for (let i = 0; i < n; i++) this.spark(x, y, rnd(-2.5, 2.5) + dir * 1.5, rnd(-4, -0.5), { color: Math.random() < 0.3 ? '#ffffff' : color, life: rnd(0.3, 0.7), floorY });
  }

  muzzle(x, y, dx, dy, color = '#ffe08a') {
    if (!this.enabled) return;
    this.flashes.push({ x, y, age: 0, life: 0.09, r: 5, color, kind: 'disc' });
    for (let i = 0; i < 4; i++) this.spark(x, y, dx * rnd(2, 5) + rnd(-1, 1), dy * rnd(2, 5) + rnd(-1, 1), { color, life: 0.25 });
  }

  casing(x, y, floorY, dir = 1) {
    if (!this.enabled) return;
    this.floor(floorY);
    const b = this.M.Bodies.rectangle(x, y, 3, 2, { restitution: 0.5, friction: 0.3, collisionFilter: { category: CAT_DEBRIS, mask: CAT_FLOOR } });
    this.M.Body.setVelocity(b, { x: dir * rnd(0.8, 2), y: rnd(-3, -1.5) });
    this.M.Body.setAngularVelocity(b, rnd(-0.4, 0.4));
    this.add(b, { kind: 'debris', color: '#d8b04a', life: 1.6, w: 3, h: 2 });
  }

  smoke(x, y, { n = 3, size = 3, color = '160,160,170' } = {}) {
    if (!this.enabled) return;
    for (let i = 0; i < n; i++) {
      const b = this.M.Bodies.circle(x + rnd(-3, 3), y, size, { frictionAir: 0.04, collisionFilter: { category: CAT_FX, mask: 0 } });
      this.M.Body.setVelocity(b, { x: rnd(-0.6, 0.6), y: rnd(-1.4, -0.4) });
      this.add(b, { kind: 'smoke', color, life: rnd(0.8, 1.4), size });
    }
  }

  puff(x, y) { this.smoke(x, y, { n: 2, size: 2, color: '120,130,140' }); }

  heal(x, y) {
    for (let i = 0; i < 10; i++) this.spark(x + rnd(-8, 8), y + rnd(-4, 8), rnd(-0.3, 0.3), rnd(-1.8, -0.6), { color: i % 2 ? '#7dffa0' : '#d6ffe0', life: rnd(0.6, 1.0), lift: 1.04 });
  }

  explosion(x, y, floorY, scale = 1) {
    if (!this.enabled) return;
    this.flashes.push({ x, y, age: 0, life: 0.35, r: 30 * scale, color: '#ffb347', kind: 'ring' });
    this.flashes.push({ x, y, age: 0, life: 0.14, r: 16 * scale, color: '#ffffff', kind: 'disc' });
    for (let i = 0; i < 22 * scale; i++) this.spark(x, y, rnd(-5, 5), rnd(-7, -1), { color: ['#ffd36b', '#ff9a3a', '#ff5a2a'][i % 3], life: rnd(0.4, 0.9), floorY, size: i % 4 === 0 ? 2 : 1 });
    for (let i = 0; i < 7; i++) {
      const b = this.M.Bodies.circle(x, y, rnd(3, 6) * scale, { frictionAir: 0.06, collisionFilter: { category: CAT_FX, mask: 0 } });
      this.M.Body.setVelocity(b, { x: rnd(-2, 2), y: rnd(-3, -0.5) });
      this.add(b, { kind: 'fire', life: rnd(0.35, 0.6), size: b.circleRadius });
    }
    this.smoke(x, y - 4, { n: 6, size: 4 * scale });
    this.floor(floorY);
    for (let i = 0; i < 6 * scale; i++) this.debris(x, y, rnd(2, 4), rnd(2, 4), floorY, ['#3a3f4a', '#59606e', '#2a2d35'][i % 3], rnd(-4, 4), rnd(-6, -2));
  }

  debris(x, y, w, h, floorY, color, vx, vy, sprite = null, life = 3.2) {
    if (!this.enabled) return;
    this.floor(floorY);
    const b = this.M.Bodies.rectangle(x, y, w, h, { restitution: 0.4, friction: 0.5, density: 0.002, collisionFilter: { category: CAT_DEBRIS, mask: CAT_FLOOR | CAT_DEBRIS } });
    this.M.Body.setVelocity(b, { x: vx, y: vy });
    this.M.Body.setAngularVelocity(b, rnd(-0.3, 0.3));
    this.add(b, { kind: 'debris', color, sprite, life, w, h });
  }

  // The dead robot's own part sprites burst apart as rigid bodies.
  scatter(x, y, floorY, sprites) {
    if (!this.enabled) return;
    sprites.forEach((sp, i) => {
      const w = Math.max(3, Math.round(sp.w * 0.5 * 0.7)), h = Math.max(3, Math.round(sp.h * 0.5 * 0.7));
      this.debris(x, y, w, h, floorY, '#666', rnd(-3.5, 3.5), rnd(-8, -4), sp, 4.5);
    });
  }

  // ---------- HUD feedback (visual only, never affects gameplay) ----------
  // Metal shards and a small shock ring where a shot lands.
  impact(x, y, dir, color, floorY, heavy = false) {
    if (!this.enabled) return;
    this.flashes.push({ x, y, age: 0, life: 0.18, r: heavy ? 18 : 11, color, kind: 'ring' });
    const n = heavy ? 7 : 4;
    for (let i = 0; i < n; i++) this.debris(x, y, rnd(1.5, 3), rnd(1, 2.5), floorY, i % 2 ? '#8a93a3' : color, dir * rnd(0.5, 3) + rnd(-1, 1), rnd(-4, -1), null, 1.4);
  }

  // Critical hit: double shock ring, white flash disc and a fast golden spark burst.
  crit(x, y, floorY) {
    if (!this.enabled) return;
    this.flashes.push({ x, y, age: 0, life: 0.38, r: 36, color: '#ffd34d', kind: 'ring' });
    this.flashes.push({ x, y, age: 0, life: 0.26, r: 22, color: '#ffffff', kind: 'ring' });
    this.flashes.push({ x, y, age: 0, life: 0.12, r: 12, color: '#fff6c8', kind: 'disc' });
    for (let i = 0; i < 22; i++) this.spark(x, y, rnd(-6.5, 6.5), rnd(-7.5, -1), { color: i % 2 ? '#ffd34d' : '#ffffff', life: rnd(0.4, 0.95), floorY, size: 2 });
  }

  // Low HP: a damaged robot trickles dark smoke and the odd electrical spark.
  lowHp(x, y) {
    if (!this.enabled) return;
    this.smoke(x, y, { n: 1, size: 2, color: '55,50,50' });
    if (Math.random() < 0.6) this.spark(x + rnd(-6, 6), y, rnd(-0.6, 0.6), rnd(-3, -1.2), { color: Math.random() < 0.5 ? '#ff6a2a' : '#ffd36b', life: rnd(0.3, 0.6) });
  }

  // Energy gain: a cyan ripple and sparks that rise away from the reactor.
  energyPulse(x, y) {
    if (!this.enabled) return;
    this.flashes.push({ x, y, age: 0, life: 0.45, r: 22, color: '#5fd9ff', kind: 'ring' });
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      this.spark(x, y, Math.cos(a) * 2.2, Math.sin(a) * 2.2 - 1, { color: i % 2 ? '#7fe3ff' : '#d6f7ff', life: 0.55, lift: 1.0 });
    }
  }

  ambient(biome, dt) {
    if (!this.enabled || this.bodies.length > MAX_BODIES - 60) return;
    const W = this.W;
    if (biome === 'rain') {
      if (Math.random() < dt * 40) {
        const b = this.M.Bodies.circle(rnd(0, W), -4, 1, { frictionAir: 0, collisionFilter: { category: CAT_FX, mask: 0 } });
        this.M.Body.setVelocity(b, { x: -1, y: rnd(6, 9) });
        this.add(b, { kind: 'rain', life: 0.7, color: '#8fb8ff' });
      }
    } else if (biome === 'leaves') {
      if (Math.random() < dt * 2.5) {
        const b = this.M.Bodies.circle(rnd(0, W), -4, 1.5, { frictionAir: 0.06, collisionFilter: { category: CAT_FX, mask: 0 } });
        this.M.Body.setVelocity(b, { x: rnd(0.4, 1.4), y: rnd(0.2, 0.8) });
        this.add(b, { kind: 'leaf', life: 4, color: Math.random() < 0.5 ? '#6f8f3a' : '#a3702f', lift: 0.9 });
      }
    } else if (Math.random() < dt * 1.5) {
      const x = rnd(40, W - 40);
      for (let i = 0; i < 6; i++) this.spark(x, 6, rnd(-1.5, 1.5), rnd(0, 2), { color: '#9bd8ff', life: 0.9 });
    }
  }

  // ---------- simulation ----------
  update(dt) {
    if (!this.enabled) return;
    for (const f of this.flashes) f.age += dt;
    this.flashes = this.flashes.filter((f) => f.age < f.life);
    this.acc = Math.min(this.acc + dt * 1000, 80);
    const { Engine, Body, Composite } = this.M;
    const STEP = 1000 / 60;
    while (this.acc >= STEP) {
      for (const b of this.bodies) {
        const fx = b.fx;
        if (fx.kind === 'smoke') Body.applyForce(b, b.position, { x: 0, y: -b.mass * 0.0016 });
        else if (fx.kind === 'fire') Body.applyForce(b, b.position, { x: 0, y: -b.mass * 0.0013 });
        else if (fx.lift) Body.applyForce(b, b.position, { x: 0, y: -b.mass * 0.001 * fx.lift });
        if (fx.floorY != null && fx.kind === 'spark' && b.position.y > fx.floorY && b.velocity.y > 0) {
          Body.setPosition(b, { x: b.position.x, y: fx.floorY });
          Body.setVelocity(b, { x: b.velocity.x * 0.7, y: -b.velocity.y * 0.4 });
        }
        fx.age += 1 / 60;
      }
      Engine.update(this.engine, STEP);
      this.acc -= STEP;
    }
    const alive = [];
    for (const b of this.bodies) {
      if (b.fx.age < b.fx.life && b.position.y < this.H + 80) alive.push(b);
      else Composite.remove(this.world, b);
    }
    this.bodies = alive;
  }

  draw(ctx) {
    if (!this.enabled) return;
    for (const f of this.flashes) {
      const k = f.age / f.life;
      ctx.globalAlpha = 1 - k;
      ctx.fillStyle = f.color; ctx.strokeStyle = f.color;
      if (f.kind === 'ring') { ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(f.x, f.y, f.r * (0.3 + k), 0, 7); ctx.stroke(); }
      else { ctx.beginPath(); ctx.arc(f.x, f.y, f.r * (1 - k * 0.5), 0, 7); ctx.fill(); }
    }
    for (const b of this.bodies) {
      const fx = b.fx, k = fx.age / fx.life, p = b.position;
      ctx.globalAlpha = Math.max(0, 1 - k * k);
      switch (fx.kind) {
        case 'spark': ctx.fillStyle = fx.color; ctx.fillRect(Math.round(p.x), Math.round(p.y), fx.size, fx.size); break;
        case 'rain': ctx.fillStyle = fx.color; ctx.fillRect(Math.round(p.x), Math.round(p.y), 1, 4); break;
        case 'leaf': ctx.fillStyle = fx.color; ctx.fillRect(Math.round(p.x), Math.round(p.y), 2, 2); break;
        case 'smoke': ctx.fillStyle = `rgba(${fx.color},${0.35 * (1 - k)})`; ctx.beginPath(); ctx.arc(p.x, p.y, fx.size * (1 + k * 1.4), 0, 7); ctx.fill(); break;
        case 'fire': ctx.fillStyle = k < 0.5 ? '#ffd36b' : '#ff6a2a'; ctx.beginPath(); ctx.arc(p.x, p.y, fx.size * (1 - k * 0.6), 0, 7); ctx.fill(); break;
        case 'debris':
          ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(b.angle);
          if (fx.sprite) ctx.drawImage(fx.sprite.canvas, -fx.sprite.ax * 0.5, -fx.sprite.ay * 0.5, fx.sprite.w * 0.5, fx.sprite.h * 0.5);
          else { ctx.fillStyle = fx.color; ctx.fillRect(-fx.w / 2, -fx.h / 2, fx.w, fx.h); }
          ctx.restore(); break;
      }
    }
    ctx.globalAlpha = 1;
  }
}
