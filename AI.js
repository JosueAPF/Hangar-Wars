// AI.js - enemy (and escort NPC) decision making.
// Each step scores every reachable tile + weapon + target and picks the best; with no shot available it advances.
import { key, manh } from './Grid.js';

export function runAITurn(e, u) {
  if (u.kind === 'vip') { vipTurn(e, u); return; }
  let guard = 0;
  while (u.alive && !e.result && u.ap > 0 && guard++ < 8) {
    if (!step(e, u)) break;
  }
  if (!e.result) e.endTurn();
}

function step(e, u) {
  const targets = e.units.filter((t) => t.alive && t.team !== u.team && t.team !== 'neutral');
  if (!targets.length) return false;

  const util = pickUtility(e, u, targets);
  if (util >= 0) return e.useAbility(u, util);

  const reach = e.reachable(u);
  let best = null;
  for (const c of reach.values()) {
    const pos = { x: c.x, y: c.y };
    for (let wi = 0; wi < u.weapons.length; wi++) {
      const w = u.weapons[wi];
      if (u.energy < w.def.energy) continue;
      for (const t of targets) {
        const pv = e.preview(u, w, t, pos);
        if (!pv.inRange || !pv.los) continue;
        const total = pv.dmg * pv.shots;
        let score = (total * pv.hit) / 100;
        if (total >= t.hp) score += 40;
        if (t.kind !== 'robot') score += 15;
        score += (1 - t.hp / t.maxHp) * 15;
        score += tileScore(e, u, pos, t, c.cost, w);
        if (!best || score > best.score) best = { score, wi, t, pos };
      }
    }
  }

  if (best) {
    if (best.pos.x !== u.x || best.pos.y !== u.y) {
      e.move(u, e.grid.path(reach, best.pos.x, best.pos.y));
      if (!u.alive || e.result) return true;
    }
    return e.attack(u, best.wi, best.t);
  }
  if (u.moveLeft > 0 && approach(e, u, targets, reach)) return true;
  if (u.ap > 0) return e.defend(u);
  return false;
}

function tileScore(e, u, pos, t, cost, w) {
  let s = -cost * 0.6;
  if (e.grid.at(pos.x, pos.y).hazard) s -= 35;
  s += w.def.melee ? 2 : Math.min(manh(pos, t), e.weaponRange(u, w)) * 0.8;
  s += e.grid.coverBonus(t, pos, e.cfg.hit).bonus * 0.25;
  return s;
}

function approach(e, u, targets, reach) {
  const wallsOnly = (x, y) => { const t = e.grid.at(x, y); return !t || t.wall || !!t.cover; };
  const field = e.grid.distanceField(targets.map((t) => ({ x: t.x, y: t.y })), wallsOnly);
  const here = field.get(key(u.x, u.y));
  let best = null;
  for (const c of reach.values()) {
    if (c.cost === 0) continue;
    const d = field.get(key(c.x, c.y));
    if (d == null) continue;
    const hz = e.grid.at(c.x, c.y).hazard ? 5 : 0;
    const score = d + hz;
    if (!best || score < best.score) best = { score, c };
  }
  if (!best || (here != null && best.score >= here)) return false;
  e.move(u, e.grid.path(reach, best.c.x, best.c.y));
  return true;
}

function pickUtility(e, u, targets) {
  for (let i = 0; i < u.abilities.length; i++) {
    const a = u.abilities[i], d = a.def;
    if (d.kind !== 'self' || a.cd > 0 || u.ap < 1 || u.energy < d.energy) continue;
    const ef = d.effect;
    if (ef.heal && u.hp / u.maxHp < 0.5) return i;
    if (ef.gainEnergy && u.energy / u.maxEnergy < 0.35) return i;
    const buff = (ef.shield && u.fx.shield <= 0) || (ef.armor && u.fx.armor <= 0) || (ef.aim && u.fx.aim <= 0) || (ef.dmgMult && u.fx.dmgMult <= 1);
    if (buff && u.ap === 2 && u.energy >= d.energy + 12 && e.rng.chance(0.5) && targets.some((t) => manh(u, t) <= u.move + 6)) return i;
  }
  return -1;
}

function vipTurn(e, u) {
  const wallsOnly = (x, y) => { const t = e.grid.at(x, y); return !t || t.wall || !!t.cover; };
  const field = e.grid.distanceField(e.map.extraction, wallsOnly);
  const reach = e.reachable(u);
  let best = null;
  for (const c of reach.values()) {
    const d = field.get(key(c.x, c.y));
    if (d == null) continue;
    const near = e.alive('enemy').filter((z) => manh(z, c) <= 3).length;     // stay out of enemy reach
    const score = d + (e.grid.at(c.x, c.y).hazard ? 4 : 0) + near * 6;
    if (!best || score < best.score) best = { score, c };
  }
  if (best && (best.c.x !== u.x || best.c.y !== u.y)) e.move(u, e.grid.path(reach, best.c.x, best.c.y));
  if (!e.result) e.endTurn();
}
