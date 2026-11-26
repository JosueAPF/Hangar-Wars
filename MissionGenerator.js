// MissionGenerator.js - creates and validates missions. Pure data: no combat, no map, no DOM.
import { RNG } from './RNG.js';
import { Robot } from './Robot.js';
import { EnemyGenerator } from './EnemyGenerator.js';

const RARITIES = ['common', 'uncommon', 'rare', 'epic', 'legendary'];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const round1 = (v) => Math.round(v * 10) / 10;

export async function loadMissionConfig(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load ${url} (HTTP ${res.status})`);
  return res.json();
}

export class MissionGenerator {
  constructor(catalog, config) {
    this.catalog = catalog;
    this.cfg = config;
    this.enemies = new EnemyGenerator(catalog, config.enemy);
  }

  // Generates a brand-new mission. Retries (with a derived seed) if validation ever fails.
  generate(overrides = {}) {
    const baseSeed = overrides.seed != null ? overrides.seed >>> 0 : RNG.randomSeed();
    let last = null;
    for (let attempt = 0; attempt < 8; attempt++) {
      const mission = this.build((baseSeed + attempt * 7919) >>> 0, overrides);
      last = mission;
      if (this.validate(mission).ok) return mission;
    }
    return last;
  }

  build(seed, o) {
    const cfg = this.cfg, rng = new RNG(seed);
    const typeId = o.type || rng.pick(Object.keys(cfg.types));
    const biomeId = o.biome || rng.pick(Object.keys(cfg.biomes));
    const faction = o.enemyFaction || rng.pick(Object.keys(this.catalog.factions));
    const range = o.difficultyRange || [cfg.difficulty.min, cfg.difficulty.max];
    const difficulty = o.difficulty || rng.int(range[0], range[1]);
    const type = cfg.types[typeId], biome = cfg.biomes[biomeId];
    const isBoss = typeId === 'boss';

    // --- enemy count (scales with difficulty) ---
    const ec = cfg.enemyCount;
    let count = clamp(Math.round(ec.base + ec.perDifficulty * difficulty + type.enemyMod + rng.float(-ec.jitter, ec.jitter)), ec.min, ec.max);
    let adds = 0;
    if (isBoss) { adds = clamp(Math.round(count * ec.bossAddsRatio), 1, ec.bossAddsMax); count = 1 + adds; }

    const bossTitle = cfg.bossTitles[faction];
    const place = rng.pick(biome.places);
    const name = `Operation ${rng.pick(biome.adjectives)} ${rng.pick(type.nouns)}`;
    const objective = type.objective
      .replace('{n}', count).replace('{place}', place)
      .replace('{item}', rng.pick(biome.items)).replace('{asset}', rng.pick(biome.assets))
      .replace('{vip}', rng.pick(biome.vips)).replace('{boss}', bossTitle).replace('{adds}', adds);

    const enemies = this.enemies.generateSquad({ difficulty, enemyFaction: faction, count, hasBoss: isBoss, bossTitle }, rng);
    const reward = this.makeReward(difficulty, type, rng);
    const loot = this.makeLoot(difficulty, count, isBoss);

    return {
      id: 'HW-' + seed.toString(36).toUpperCase().padStart(7, '0').slice(-7),
      seed, name,
      type: typeId, typeName: type.name,
      biome: biomeId, biomeName: biome.name,
      difficulty,
      enemyFaction: faction,
      enemyCount: count,
      objective,
      reward, loot, enemies,
      enemyPower: enemies.reduce((a, e) => a + e.power, 0),
      createdAt: Date.now()
    };
  }

  makeReward(difficulty, type, rng) {
    const c = this.cfg.rewards;
    const credits = Math.round((c.credits.base + c.credits.perDifficulty * difficulty) * type.rewardMult
      * rng.float(1 - c.credits.jitter, 1 + c.credits.jitter));
    const spread = c.credits.estimateSpread;
    const materials = [];
    for (const m of c.materials) {
      if (difficulty < m.minDifficulty) continue;
      const lo = Math.round(m.base[0] + m.perDifficulty[0] * difficulty);
      const hi = Math.round(m.base[1] + m.perDifficulty[1] * difficulty);
      const amount = rng.int(Math.min(lo, hi), Math.max(lo, hi));
      if (amount > 0) materials.push({ id: m.id, amount });
    }
    return { credits, estimate: { min: Math.round(credits * (1 - spread)), max: Math.round(credits * (1 + spread)) }, materials };
  }

  makeLoot(difficulty, enemyCount, isBoss) {
    const l = this.cfg.loot;
    const partChance = Math.min(l.partChance.max, l.partChance.base + l.partChance.perDifficulty * difficulty);
    const coreChance = Math.min(l.coreChance.max, l.coreChance.base + l.coreChance.perDifficulty * difficulty + (isBoss ? l.coreChance.bossBonus : 0));
    const materialChance = Math.min(l.materialChance.max, l.materialChance.base + l.materialChance.perDifficulty * difficulty);

    const weights = RARITIES.map((r, i) => l.rarityBaseWeight[r] * (1 + l.rarityDifficultyBoost * (difficulty - 1) * i));
    const total = weights.reduce((a, b) => a + b, 0);
    const rarity = RARITIES.map((id, i) => ({ id, pct: round1((weights[i] / total) * 100) }));

    return {
      partChance: round1(partChance), coreChance: round1(coreChance), materialChance: round1(materialChance),
      rarity,
      expectedParts: round1((enemyCount * partChance) / 100),
      anyCoreChance: round1((1 - Math.pow(1 - coreChance / 100, enemyCount)) * 100),
      bossGuarantee: isBoss ? l.bossGuaranteedMinRarity : null
    };
  }

  // Mission validation: returns { ok, passed, total, checks: [{ label, ok, detail }] }.
  validate(m) {
    const cfg = this.cfg, cat = this.catalog;
    const checks = [];
    const add = (label, ok, detail = '') => checks.push({ label, ok: !!ok, detail });

    add('Mission ID format', /^HW-[0-9A-Z]{7}$/.test(m.id), m.id);
    add('Mission type is valid', !!cfg.types[m.type], m.type);
    add('Biome is valid', !!cfg.biomes[m.biome], m.biome);
    add('Enemy faction is valid', !!cat.factions[m.enemyFaction], m.enemyFaction);
    add('Difficulty is between 1 and 10', Number.isInteger(m.difficulty) && m.difficulty >= cfg.difficulty.min && m.difficulty <= cfg.difficulty.max, m.difficulty);
    add('Enemy count matches the enemy list', m.enemyCount === m.enemies.length && m.enemies.length >= cfg.enemyCount.min && m.enemies.length <= cfg.enemyCount.max + 1,
      `${m.enemies.length} enemies`);

    const bosses = m.enemies.filter((e) => e.boss).length;
    add('Boss count is correct for the mission type', m.type === 'boss' ? bosses === 1 : bosses === 0, `${bosses} boss`);

    const bad = [];
    for (const e of m.enemies) {
      const r = Robot.fromJSON(cat, { name: e.name, slots: e.slots });
      const meta = r.computeStats().meta;
      if (!meta.deployable || SLOT_REQUIRED.some((s) => !e.slots[s])) bad.push(e.name);
    }
    add('Every enemy has all required parts and a working core', bad.length === 0, bad.length ? `Invalid: ${bad.join(', ')}` : `${m.enemies.length} checked`);

    const target = this.enemies.targetPower(m.difficulty, false);
    const regular = m.enemies.filter((e) => !e.boss);
    const off = regular.filter((e) => e.power < target * 0.5 || e.power > target * 1.6);
    add('Enemy power is in range for the difficulty', off.length === 0, `target about ${Math.round(target)}`);

    const r = m.reward, l = m.loot;
    add('Rewards are valid numbers', r.credits > 0 && r.materials.every((x) => x.amount > 0), `${r.credits} credits`);
    add('Drop chances are between 0 and 100%', [l.partChance, l.coreChance, l.materialChance, l.anyCoreChance].every((v) => v >= 0 && v <= 100));
    const sum = l.rarity.reduce((a, b) => a + b.pct, 0);
    add('Rarity chances add up to 100%', Math.abs(sum - 100) < 0.6, `${round1(sum)}%`);

    const passed = checks.filter((c) => c.ok).length;
    return { ok: passed === checks.length, passed, total: checks.length, checks };
  }
}

const SLOT_REQUIRED = ['chassis', 'head', 'armL', 'armR', 'legs', 'core'];
