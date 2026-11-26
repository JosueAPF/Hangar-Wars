// CombatEngine.js - turn-based tactical rules. No DOM, no Canvas: it only changes state and records events.
// The scene plays the recorded events back as animations (resolution is separate from playback).
import { Robot } from './Robot.js';
import { key, manh } from './Grid.js';
import { generateMap } from './MapGenerator.js';
import { RNG } from './RNG.js';
import { runAITurn } from './AI.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class CombatEngine {
  constructor({ catalog, robots, mission, cfg }) {
    this.catalog = catalog; this.cfg = cfg; this.mission = mission;
    this.rng = new RNG((mission.seed ^ 0xC0FFEE) >>> 0);
    this.events = []; this.units = []; this.byId = new Map(); this.occ = new Map();
    this.kills = []; this.queue = []; this.current = null; this.result = null; this.round = 0;
    this.obj = { progress: 0, carrier: null };
    this.map = generateMap(mission, cfg, robots.length);
    this.grid = this.map.grid;
    this.biome = cfg.biomes[mission.biome];

    robots.forEach((r, i) => this.addRobot(r, 'player', this.map.playerSpawns[i], `p${i}`, r.name));
    mission.enemies.forEach((e, i) => {
      const r = Robot.fromJSON(catalog, { name: e.name, slots: e.slots });
      const u = this.addRobot(r, 'enemy', this.map.enemySpawns[i], `e${i}`, e.name);
      u.boss = !!e.boss;
      if (u.boss) this.boss = u;
    });
    this.map.barrels.forEach((b, i) => this.addProp({ id: `b${i}`, kind: 'barrel', team: 'neutral', name: 'Explosive barrel', hp: cfg.barrel.hp }, b));
    if (this.map.asset) this.asset = this.addProp({ id: 'asset', kind: 'asset', team: 'player', name: this.biome.asset, hp: cfg.objectives.assetHp }, this.map.asset);
    if (this.map.vip) this.vip = this.addProp({ id: 'vip', kind: 'vip', team: 'player', name: this.biome.vip, hp: cfg.objectives.vipHp, move: cfg.objectives.vipMove, initiative: -1 }, this.map.vip);
    if (this.vip) { this.vip.armor = 12; this.vip.evasion = 10; }

    this.startRound();
  }

  // ---------- setup ----------
  baseUnit(o, pos) {
    const u = {
      id: o.id, kind: o.kind, team: o.team, name: o.name, x: pos.x, y: pos.y, alive: true,
      hp: o.hp, maxHp: o.hp, energy: 0, maxEnergy: 0, move: o.move || 0, armor: 0, accuracy: 0, evasion: 0, range: 0,
      initiative: o.initiative || 0, crit: 0, bonusAtk: 0, weapons: [], abilities: [], ap: 0, moveLeft: 0, boss: false, robot: null, faction: null,
      fx: { defend: false, overwatch: false, shield: 0, shieldTurns: 0, aim: 0, dmgMult: 1, armor: 0, armorTurns: 0, burn: null, slow: 0 }
    };
    this.units.push(u); this.byId.set(u.id, u); this.occ.set(key(u.x, u.y), u);
    return u;
  }
  addProp(o, pos) { return this.baseUnit(o, pos); }

  addRobot(robot, team, pos, id, name) {
    const st = robot.computeStats().stats;
    const u = this.baseUnit({ id, kind: 'robot', team, name, hp: st.hp, move: st.movement, initiative: st.initiative }, pos);
    u.robot = robot;
    const dom = robot.dominantFaction();
    u.faction = dom ? dom.id : null;
    u.maxEnergy = u.energy = st.energy;
    u.armor = st.armor; u.accuracy = st.accuracy; u.evasion = st.evasion; u.range = st.range; u.crit = st.crit;
    for (const slot of ['armL', 'armR']) {
      const part = robot.part(slot);
      if (!part) continue;
      const style = part.sprite.style + (part.sprite.glow ? '_glow' : '');
      const def = this.cfg.weapons[style] || this.cfg.weapons.rifle;
      u.weapons.push({ slot, part, key: style, def, name: part.name, attack: part.stats.attack || 0 });
    }
    for (const slot of ['shoulderL', 'shoulderR', 'back']) {
      const part = robot.part(slot);
      if (!part) continue;
      const def = this.cfg.abilities[`${slot === 'back' ? 'back' : 'shoulder'}.${part.sprite.style}`];
      if (def) u.abilities.push({ slot, part, def, cd: 0, name: def.name });
    }
    u.bonusAtk = ['head', 'shoulderL', 'shoulderR', 'back'].reduce((a, s) => a + ((robot.part(s) && robot.part(s).stats.attack) || 0), 0) * 0.5;
    return u;
  }

  // ---------- helpers ----------
  emit(ev) { this.events.push(ev); }
  takeEvents() { const e = this.events; this.events = []; return e; }
  unitAt(x, y) { return this.occ.get(key(x, y)) || null; }
  alive(team) { return this.units.filter((u) => u.alive && u.kind === 'robot' && (!team || u.team === team)); }
  armorOf(u) { return (u.armor + u.fx.armor) * (u.fx.defend ? this.cfg.defend.armorMult : 1); }
  evasionOf(u) { return u.evasion + (u.fx.defend ? this.cfg.defend.evasion : 0); }
  weaponRange(u, w) {
    if (w.def.melee) return 1;
    return Math.min(this.cfg.maxRange, w.def.range != null ? w.def.range : u.range + (w.def.rangeBonus || 0));
  }
  isBlocked(x, y, self) {
    const t = this.grid.at(x, y);
    if (!t || t.wall || t.cover) return true;
    const o = this.occ.get(key(x, y));
    return !!o && o !== self;
  }
  reachable(u) { return this.grid.reachable({ x: u.x, y: u.y }, u.moveLeft, (x, y) => this.isBlocked(x, y, u)); }
  turnOrder() { return [this.current, ...this.queue].filter((u) => u && u.alive); }
  isPlayerControlled(u) { return !!u && u.team === 'player' && u.kind === 'robot'; }

  // What would happen if `a` fired weapon `w` at `t` from position `from`?
  preview(a, w, t, from = a) {
    const hc = this.cfg.hit, dc = this.cfg.damage;
    const dist = manh(from, t);
    const range = this.weaponRange(a, w);
    const inRange = dist >= 1 && dist <= range;
    const los = this.grid.los(from, t);
    const cover = t.kind === 'barrel' ? { bonus: 0, kind: null } : this.grid.coverBonus(from, t, hc);
    let hit = t.kind === 'barrel' ? 95
      : a.accuracy + a.fx.aim - this.evasionOf(t) - cover.bonus - (w.def.melee ? 0 : (dist - 1) * hc.distancePenalty);
    hit = clamp(Math.round(hit), hc.min, hc.max);
    const raw = (w.attack + a.bonusAtk) * w.def.dmgMult * a.fx.dmgMult;
    const armor = this.armorOf(t) * (1 - (w.def.pierce || 0));
    const dmg = Math.max(dc.min, Math.round((raw * dc.scale) / (1 + (armor * dc.armorFactor) / 100)));
    const crit = clamp(a.crit + (w.def.critBonus || 0), 0, 60);
    const canFire = inRange && los && a.energy >= w.def.energy;
    return { dist, range, inRange, los, cover, hit, dmg, crit, shots: w.def.shots, canFire };
  }

  damage(t, amount) {
    amount = Math.max(0, Math.round(amount));
    let absorbed = 0;
    if (t.fx.shield > 0) { absorbed = Math.min(t.fx.shield, amount); t.fx.shield -= absorbed; amount -= absorbed; }
    t.hp = Math.max(0, t.hp - amount);
    return { dealt: amount, absorbed, hpAfter: t.hp, killed: t.hp <= 0 };
  }

  kill(u) {
    if (!u.alive) return;
    u.alive = false;
    this.occ.delete(key(u.x, u.y));
    if (u.team === 'enemy' && u.kind === 'robot') this.kills.push(u);
    this.emit({ t: 'death', unit: u.id, x: u.x, y: u.y });
    if (this.obj.carrier === u.id) {
      this.obj.carrier = null; this.grid.at(u.x, u.y).item = true;
      this.emit({ t: 'objective', text: 'The carrier was destroyed. The item dropped.' });
    }
    if (u.kind === 'barrel') this.explode(u);
    this.checkObjective();
  }

  explode(b) {
    const r = this.cfg.barrel.radius;
    this.emit({ t: 'explosion', x: b.x, y: b.y });
    const victims = this.units.filter((v) => v.alive && v !== b && manh(v, b) <= r);
    const dead = [];
    for (const v of victims) {
      const res = this.damage(v, this.cfg.barrel.damage);
      this.emit({ t: 'blast', unit: v.id, dmg: res.dealt, hpAfter: res.hpAfter });
      if (res.killed) dead.push(v);
    }
    dead.forEach((v) => this.kill(v));
  }

  // ---------- turn manager ----------
  startRound() {
    this.round++;
    this.emit({ t: 'round', round: this.round });
    this.queue = this.units.filter((u) => u.alive && (u.kind === 'robot' || u.kind === 'vip'))
      .sort((a, b) => b.initiative - a.initiative || (a.team === 'player' ? -1 : 1) - (b.team === 'player' ? -1 : 1) || (a.id < b.id ? -1 : 1));
    this.nextTurn();
  }

  nextTurn() {
    while (this.queue.length) {
      const u = this.queue.shift();
      if (!u.alive) continue;
      this.beginTurn(u);
      if (this.result) return;
      if (!u.alive) continue;
      this.current = u;
      return;
    }
    this.endRound();
  }

  beginTurn(u) {
    const f = u.fx;
    u.ap = this.cfg.ap;
    u.moveLeft = Math.max(0, u.move + (f.slow > 0 ? -2 : 0) - (this.obj.carrier === u.id ? this.cfg.objectives.carrierMovePenalty : 0));
    f.slow = 0; f.defend = false; f.overwatch = false;
    if (f.shieldTurns > 0 && --f.shieldTurns === 0) f.shield = 0;
    if (f.armorTurns > 0 && --f.armorTurns === 0) f.armor = 0;
    for (const a of u.abilities) if (a.cd > 0) a.cd--;
    if (u.kind === 'robot') u.energy = Math.min(u.maxEnergy, u.energy + Math.round(u.maxEnergy * this.cfg.energyRegen));
    this.emit({ t: 'turn', unit: u.id, round: this.round, ap: u.ap, moveLeft: u.moveLeft, energyAfter: u.energy });
    if (f.burn) {
      const res = this.damage(u, f.burn.dmg);
      this.emit({ t: 'dot', unit: u.id, dmg: res.dealt, hpAfter: res.hpAfter, label: 'Burning' });
      if (--f.burn.turns <= 0) f.burn = null;
      if (res.killed) this.kill(u);
    }
  }

  endTurn() {
    if (this.result) return;
    const u = this.current;
    if (u && u.alive) {
      this.applyHazard(u);
      if (u.alive) this.emit({ t: 'turnEnd', unit: u.id });
    }
    this.current = null;
    this.checkObjective();
    if (this.result) return;
    this.nextTurn();
  }

  endRound() {
    const type = this.mission.type, o = this.cfg.objectives;
    if (type === 'capture') {
      const onZone = (u) => this.grid.at(u.x, u.y).zone === 'capture';
      const mine = this.alive('player').some(onZone), theirs = this.alive('enemy').some(onZone);
      if (mine && !theirs) {
        this.obj.progress++;
        this.emit({ t: 'objective', text: `Zone held ${this.obj.progress} of ${o.captureTurns} rounds.` });
      } else this.emit({ t: 'objective', text: theirs ? 'The zone is contested. No progress.' : 'Move a robot onto the zone to capture it.' });
      if (this.obj.progress >= o.captureTurns) return this.finish(true, 'The zone is captured.');
    }
    if (type === 'defense' && this.round >= o.defenseRounds) return this.finish(true, 'The defense held.');
    if (this.round >= this.cfg.roundLimit) return this.finish(false, 'Time ran out.');
    this.startRound();
  }

  finish(win, reason) {
    if (this.result) return;
    this.result = { win, reason };
    this.emit({ t: 'end', win, reason });
  }

  applyHazard(u) {
    if (u.kind !== 'robot') return;
    const hz = this.biome.hazards.find((h) => h.id === this.grid.at(u.x, u.y).hazard);
    if (!hz) return;
    let dmg = 0, hpAfter = u.hp, killed = false;
    if (hz.damage) { const r = this.damage(u, hz.damage); dmg = r.dealt; hpAfter = r.hpAfter; killed = r.killed; }
    const energyLoss = hz.energy ? Math.min(u.energy, hz.energy) : 0;
    u.energy -= energyLoss;
    if (hz.burn) u.fx.burn = { ...hz.burn };
    this.emit({ t: 'hazard', unit: u.id, label: hz.label, dmg, energyLoss, hpAfter, energyAfter: u.energy });
    if (killed) this.kill(u);
  }

  checkObjective() {
    if (this.result) return;
    const t = this.mission.type;
    const players = this.alive('player'), enemies = this.alive('enemy');
    if (!players.length) return this.finish(false, 'Your squad was destroyed.');
    if (t === 'boss' && this.boss && !this.boss.alive) return this.finish(true, 'The boss is destroyed.');
    if (t === 'defense' && !this.asset.alive) return this.finish(false, `The ${this.asset.name.toLowerCase()} was destroyed.`);
    if (t === 'escort') {
      if (!this.vip.alive) return this.finish(false, `The ${this.vip.name.toLowerCase()} was destroyed.`);
      if (this.grid.at(this.vip.x, this.vip.y).zone === 'extract') return this.finish(true, 'The escort target reached extraction.');
    }
    if (t === 'recovery' && this.obj.carrier) {
      const c = this.byId.get(this.obj.carrier);
      if (c && c.alive && this.grid.at(c.x, c.y).zone === 'extract') return this.finish(true, 'The item was extracted.');
    }
    if (!enemies.length) return this.finish(true, 'All hostile units are destroyed.');
  }

  // ---------- actions ----------
  move(u, path) {
    for (const step of path) {
      if (!u.alive || this.result || u.moveLeft <= 0 || this.isBlocked(step.x, step.y, u)) break;
      const from = { x: u.x, y: u.y };
      this.occ.delete(key(u.x, u.y));
      u.x = step.x; u.y = step.y; u.moveLeft--;
      this.occ.set(key(u.x, u.y), u);
      this.emit({ t: 'move', unit: u.id, from, to: { x: u.x, y: u.y } });

      const tile = this.grid.at(u.x, u.y);
      if (tile.item && u.kind === 'robot' && u.team === 'player' && this.mission.type === 'recovery' && !this.obj.carrier) {
        tile.item = false; this.obj.carrier = u.id;
        u.moveLeft = Math.max(0, u.moveLeft - this.cfg.objectives.carrierMovePenalty);
        this.emit({ t: 'objective', text: `${u.name} picked up the item. Carry it to the extraction zone.`, unit: u.id });
      }
      // overwatch reactions
      for (const o of this.units) {
        if (!u.alive || !o.alive || o.kind !== 'robot' || !o.fx.overwatch || o.team === u.team) continue;
        const wi = o.weapons.findIndex((w) => this.preview(o, w, u).canFire);
        if (wi < 0) continue;
        o.fx.overwatch = false;
        this.attack(o, wi, u, { free: true, penalty: this.cfg.hit.overwatchPenalty });
      }
      this.checkObjective();
    }
    return true;
  }

  attack(u, wi, target, opts = {}) {
    const w = u.weapons[wi];
    if (!w || !u.alive || !target.alive || this.result) return false;
    if (!opts.free && u.ap < 1) return false;
    const pv = this.preview(u, w, target);
    if (!pv.canFire) return false;
    if (!opts.free) u.ap--;
    u.energy -= w.def.energy;

    const aimed = u.fx.aim, mult = u.fx.dmgMult;
    const hitChance = clamp(pv.hit - (opts.penalty || 0), this.cfg.hit.min, this.cfg.hit.max);
    const shots = [];
    let anyHit = false, killedTarget = false;
    for (let i = 0; i < pv.shots && target.alive && !killedTarget; i++) {
      const hit = this.rng.float(0, 100) < hitChance;
      if (!hit) { shots.push({ hit: false }); continue; }
      const crit = this.rng.float(0, 100) < pv.crit;
      const res = this.damage(target, pv.dmg * (crit ? this.cfg.damage.critMult : 1));
      anyHit = true; killedTarget = res.killed;
      shots.push({ hit: true, crit, dmg: res.dealt, absorbed: res.absorbed, hpAfter: res.hpAfter, killed: res.killed });
    }
    u.fx.aim = 0; u.fx.dmgMult = 1;
    this.emit({ t: 'attack', attacker: u.id, target: target.id, weapon: wi, fx: w.def.fx, wname: w.name, shots, hit: hitChance,
                energyAfter: u.energy, overwatch: !!opts.free, from: { x: u.x, y: u.y }, to: { x: target.x, y: target.y } });
    if (anyHit && target.alive && !killedTarget) {
      if (w.def.slow) { target.fx.slow = 1; this.emit({ t: 'status', unit: target.id, text: 'Slowed' }); }
      if (w.def.burn) { target.fx.burn = { ...w.def.burn }; this.emit({ t: 'status', unit: target.id, text: 'Burning' }); }
    }
    if (killedTarget) this.kill(target);
    this.checkObjective();
    return true;
  }

  useAbility(u, idx, tile) {
    const a = u.abilities[idx];
    if (!a || !u.alive || this.result) return false;
    const d = a.def;
    if (u.ap < 1 || a.cd > 0 || u.energy < d.energy) return false;
    const ev = { t: 'ability', unit: u.id, name: d.name, kind: d.kind, hits: [] };

    if (d.kind === 'missile') {
      if (!tile || manh(u, tile) > d.range || manh(u, tile) < 1) return false;
      u.ap--; u.energy -= d.energy; a.cd = d.cooldown;
      ev.tile = { x: tile.x, y: tile.y };
      const dead = [];
      const dc = this.cfg.damage;
      for (const v of this.units.filter((z) => z.alive && manh(z, tile) <= d.radius)) {
        const raw = (d.damage + u.bonusAtk) * dc.scale / (1 + (this.armorOf(v) * dc.armorFactor) / 100);
        const res = this.damage(v, Math.max(dc.min, raw));
        ev.hits.push({ unit: v.id, dmg: res.dealt, hpAfter: res.hpAfter, killed: res.killed });
        if (res.killed) dead.push(v);
      }
      ev.energyAfter = u.energy;
      this.emit(ev);
      dead.forEach((v) => this.kill(v));
    } else {
      u.ap--; u.energy -= d.energy; a.cd = d.cooldown;
      const e = d.effect, f = u.fx;
      if (e.heal) { const n = Math.round(u.maxHp * e.heal); const before = u.hp; u.hp = Math.min(u.maxHp, u.hp + n); ev.heal = u.hp - before; ev.hpAfter = u.hp; }
      if (e.gainEnergy) { u.energy = Math.min(u.maxEnergy, u.energy + e.gainEnergy); ev.gainEnergy = e.gainEnergy; }
      if (e.shield) { f.shield = e.shield; f.shieldTurns = e.turns; }
      if (e.armor) { f.armor = e.armor; f.armorTurns = e.turns; }
      if (e.aim) f.aim = e.aim;
      if (e.dmgMult) f.dmgMult = e.dmgMult;
      if (e.bonusMove) { u.moveLeft += e.bonusMove; ev.bonusMove = e.bonusMove; }
      ev.energyAfter = u.energy;
      this.emit(ev);
    }
    this.checkObjective();
    return true;
  }

  defend(u) {
    if (u.ap < 1 || !u.alive) return false;
    u.ap--; u.fx.defend = true;
    u.energy = Math.min(u.maxEnergy, u.energy + this.cfg.defend.energy);
    this.emit({ t: 'defend', unit: u.id, energyAfter: u.energy });
    return true;
  }

  overwatch(u) {
    if (u.ap < 1 || !u.alive) return false;
    u.ap = 0; u.fx.overwatch = true;
    this.emit({ t: 'overwatch', unit: u.id });
    this.endTurn();
    return true;
  }

  runAI(u) { runAITurn(this, u); }
}
