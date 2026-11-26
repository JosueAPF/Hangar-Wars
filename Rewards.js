// Rewards.js - turns a won mission into loot (credits, materials, parts, cores) and applies it to the game state.
import { RNG } from './RNG.js';

const ORDER = ['common', 'uncommon', 'rare', 'epic', 'legendary'];
const BODY_CATS = ['chassis', 'head', 'arm', 'legs', 'shoulder', 'back'];

export function rollRewards(engine, catalog) {
  const m = engine.mission, loot = m.loot;
  const rng = new RNG((m.seed ^ 0x51ED) >>> 0);
  const out = { credits: m.reward.credits, materials: {}, parts: [], cores: [], boss: false };
  for (const mt of m.reward.materials) out.materials[mt.id] = (out.materials[mt.id] || 0) + mt.amount;

  const pickRarity = () => rng.weighted(loot.rarity, (r) => r.pct).id;
  for (const e of engine.kills) {
    if (rng.chance(loot.partChance / 100)) out.parts.push(pickPart(rng, catalog, pickRarity(), e.faction));
    if (rng.chance(loot.coreChance / 100)) out.cores.push(pickCore(rng, catalog, loot.rarity));
    if (rng.chance(loot.materialChance / 100)) {
      const id = rng.pick(['scrap', 'scrap', 'alloy', 'circuits']);
      out.materials[id] = (out.materials[id] || 0) + rng.int(1, 3);
    }
    if (e.boss) out.boss = true;
  }
  if (out.boss && loot.bossGuarantee) {
    const min = ORDER.indexOf(loot.bossGuarantee);
    if (!out.parts.some((p) => ORDER.indexOf(catalog.get(p.defId).rarity) >= min)) {
      let r = pickRarity(), tries = 0;
      while (ORDER.indexOf(r) < min && tries++ < 30) r = pickRarity();
      out.parts.push(pickPart(rng, catalog, ORDER.indexOf(r) < min ? loot.bossGuarantee : r, 'any'));
    }
  }
  return out;
}

function pickPart(rng, catalog, rarity, faction) {
  let idx = ORDER.indexOf(rarity);
  const all = BODY_CATS.flatMap((c) => catalog.list(c));
  let pool = [];
  while (!pool.length && idx >= 0) { pool = all.filter((p) => p.rarity === ORDER[idx]); idx--; }
  const own = pool.filter((p) => p.faction === faction);
  if (own.length && rng.chance(0.65)) pool = own;
  return { defId: rng.pick(pool).id };
}

function pickCore(rng, catalog, rarityTable) {
  const cores = catalog.list('core');
  const pct = (r) => (rarityTable.find((x) => x.id === r) || { pct: 1 }).pct;
  return { defId: rng.weighted(cores, (c) => pct(c.rarity)).id };
}

export function applyRewards(game, rewards, mission) {
  game.credits += rewards.credits;
  for (const [id, n] of Object.entries(rewards.materials)) game.inventory.materials[id] = (game.inventory.materials[id] || 0) + n;
  game.inventory.parts.push(...rewards.parts.map((p) => ({ ...p, from: mission.id })));
  game.inventory.cores.push(...rewards.cores.map((c) => ({ ...c, from: mission.id })));
  game.progress.completed++;
  game.activeMission = null;
}
