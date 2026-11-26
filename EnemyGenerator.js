// EnemyGenerator.js - builds enemy robots from the same parts database the player uses.
// Method: assemble many random candidates under the slot rules, keep only deployable ones,
// then choose the candidate whose power rating is closest to the mission's target.
import { Robot } from './Robot.js';

const RARITY_ORDER = ['common', 'uncommon', 'rare', 'epic', 'legendary'];

export class EnemyGenerator {
  constructor(catalog, cfg) {
    this.catalog = catalog;
    this.cfg = cfg;
  }

  targetPower(difficulty, boss) {
    const t = this.cfg.targetPower;
    return (t.base + t.perDifficulty * difficulty) * (boss ? t.bossMultiplier : 1);
  }

  // Returns plain, serialisable enemy descriptions: { name, faction, boss, power, slots }.
  generateSquad({ difficulty, enemyFaction, count, hasBoss, bossTitle }, rng) {
    const used = new Set();
    const squad = [];
    for (let i = 0; i < count; i++) {
      const boss = hasBoss && i === 0;
      const robot = this.buildBest(enemyFaction, difficulty, rng, boss);
      const dom = robot.dominantFaction();
      const callsign = this.callsign(enemyFaction, rng, used);
      robot.name = boss ? `${bossTitle} ${callsign}` : callsign;
      squad.push({
        name: robot.name,
        faction: dom ? dom.id : enemyFaction,
        boss,
        power: robot.getPowerRating(),
        slots: { ...robot.slots }
      });
    }
    return squad;
  }

  callsign(faction, rng, used) {
    const list = this.cfg.callsigns[faction];
    for (let tries = 0; tries < 30; tries++) {
      const name = `${rng.pick(list)}-${String(rng.int(1, 99)).padStart(2, '0')}`;
      if (!used.has(name)) { used.add(name); return name; }
    }
    const fallback = `${rng.pick(list)}-${used.size + 100}`;
    used.add(fallback);
    return fallback;
  }

  buildBest(faction, difficulty, rng, boss) {
    const jitter = this.cfg.targetPower.jitter;
    const target = this.targetPower(difficulty, boss) * rng.float(1 - jitter, 1 + jitter);
    const n = boss ? this.cfg.bossCandidates : this.cfg.candidates;
    let best = null, bestGap = Infinity;
    for (let i = 0; i < n; i++) {
      const robot = this.buildCandidate(faction, difficulty, rng, boss);
      if (!robot.computeStats().meta.deployable) continue;
      const gap = Math.abs(robot.getPowerRating() - target);
      if (gap < bestGap) { best = robot; bestGap = gap; }
    }
    // Safety net: the faction starter build is always valid.
    return best || Robot.fromPreset(this.catalog, faction, 'Enemy');
  }

  buildCandidate(faction, difficulty, rng, boss) {
    const c = this.cfg;
    const robot = new Robot(this.catalog, { name: 'Enemy' });
    const foreign = c.foreignPartChance.base + c.foreignPartChance.perDifficulty * difficulty;
    const ctx = { faction, difficulty, rng, boss, robot };

    // Chassis is almost always from the enemy faction, which keeps the silhouette recognisable.
    const chassisFaction = rng.chance(c.sameFactionChassis) ? faction : null;
    this.equip(robot, 'chassis', this.pickPart('chassis', chassisFaction, ctx));

    for (const slot of ['legs', 'head', 'armL']) {
      this.equip(robot, slot, this.pickPart(slot === 'armL' ? 'arm' : slot, rng.chance(foreign) ? null : faction, ctx));
    }
    // Right arm: often a matching weapon, otherwise a different one.
    if (rng.chance(c.dualWeaponChance)) robot.equip('armR', robot.slots.armL);
    else this.equip(robot, 'armR', this.pickPart('arm', rng.chance(foreign) ? null : faction, ctx));

    const sh = Math.min(c.shoulderChance.max, c.shoulderChance.base + c.shoulderChance.perDifficulty * difficulty);
    const bk = Math.min(c.backChance.max, c.backChance.base + c.backChance.perDifficulty * difficulty);
    for (const slot of ['shoulderL', 'shoulderR']) {
      if (rng.chance(sh)) this.equip(robot, slot, this.pickPart('shoulder', rng.chance(foreign) ? null : faction, ctx, slot));
    }
    if (rng.chance(bk)) this.equip(robot, 'back', this.pickPart('back', rng.chance(foreign) ? null : faction, ctx, 'back'));

    this.equip(robot, 'core', this.pickCore(ctx));
    return robot;
  }

  equip(robot, slot, part) { if (part) robot.equip(slot, part.id); }

  rarityWeight(rarity, ctx) {
    const c = this.cfg;
    const idx = RARITY_ORDER.indexOf(rarity);
    const minDiff = c.rarityMinDifficulty[rarity] - (ctx.boss ? c.bossRarityBonus : 0);
    if (ctx.difficulty < minDiff) return 0;
    return c.rarityBaseWeight[rarity] * (1 + c.rarityDifficultyBoost * (ctx.difficulty - 1) * idx);
  }

  // faction === null means "any faction" (a foreign or mixed part).
  pickPart(cat, faction, ctx, slotId) {
    let list = this.catalog.list(cat);
    if (faction) {
      const own = list.filter((p) => p.faction === faction);
      if (own.length) list = own;
    }
    if (slotId) list = list.filter((p) => ctx.robot.canEquip(slotId, p).ok);   // size rules
    if (!list.length) return null;
    return ctx.rng.weighted(list, (p) => this.rarityWeight(p.rarity, ctx));
  }

  pickCore(ctx) {
    const rules = this.cfg.cores.filter((r) =>
      ctx.difficulty >= r.minDifficulty && ctx.difficulty <= r.maxDifficulty && (!r.bossOnly || ctx.boss));
    const pool = rules.length ? rules : this.cfg.cores.slice(0, 1);
    const rule = ctx.rng.weighted(pool, (r) => r.weight);
    return this.catalog.get(rule.id);
  }
}
