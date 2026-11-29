// Analysis.js - build evaluation for the Hangar (pure functions, no DOM).
// Turns a Robot into: six radar axes (0-100), role affinities, and engineering readings.
// It only READS robot.computeStats(); combat rules and stat calculation are untouched.

export const AXES = [
  { id: 'atk', code: 'ATK', name: 'Firepower' },
  { id: 'def', code: 'DEF', name: 'Defense' },
  { id: 'mob', code: 'MOB', name: 'Mobility' },
  { id: 'acc', code: 'ACC', name: 'Accuracy' },
  { id: 'eng', code: 'ENG', name: 'Energy efficiency' },
  { id: 'rng', code: 'RNG', name: 'Range' }
];

// Ideal axis profile of each role. Affinity = how close the build is to that profile.
export const ROLES = [
  { id: 'tank',    name: 'Tank',    blurb: 'Soaks damage at the front line',        t: { atk: 45, def: 90, mob: 15, acc: 35, eng: 40, rng: 25 }, w: { def: 2 } },
  { id: 'assault', name: 'Assault', blurb: 'Heavy firepower at mid range',           t: { atk: 85, def: 55, mob: 40, acc: 50, eng: 40, rng: 40 }, w: { atk: 2 } },
  { id: 'scout',   name: 'Scout',   blurb: 'Fast flanker, strikes and repositions',  t: { atk: 35, def: 25, mob: 90, acc: 55, eng: 50, rng: 45 }, w: { mob: 2 } },
  { id: 'sniper',  name: 'Sniper',  blurb: 'Precise, long-range elimination',        t: { atk: 65, def: 20, mob: 30, acc: 85, eng: 45, rng: 90 }, w: { acc: 1.5, rng: 2 } },
  { id: 'support', name: 'Support', blurb: 'Energy-rich, sustains the squad',        t: { atk: 20, def: 30, mob: 45, acc: 45, eng: 100, rng: 55 }, w: { eng: 1.6 } }
];

const CORE_STABILITY = { core_civilian: 62, core_military: 74, core_advanced: 86, core_experimental: 48 };
const SET_BONUS_PARTS = 6;
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const pct = (v) => Math.round(clamp01(v) * 100);

export function analyze(robot) {
  const { stats: s, meta } = robot.computeStats();
  const cat = robot.catalog;
  const core = robot.part('core');

  // ----- engineering -----
  const out = meta.powerOutput, used = meta.powerUsed;
  const headroom = out > 0 ? clamp01((out - used) / out) : 0;

  // ----- radar axes (0-100) -----
  const axes = {
    atk: pct(s.attack / 70),
    def: pct(0.55 * (s.armor / 60) + 0.45 * (s.hp / 420)),
    mob: pct(0.65 * (s.movement / 8) + 0.35 * (s.evasion / 30)),
    acc: pct(0.85 * clamp01((s.accuracy - 50) / 40) + 0.15 * clamp01(s.crit / 20)),
    eng: core ? pct(0.5 * (s.energy / 220) + 0.5 * headroom) : 0,
    rng: pct((s.range - 1) / 6)
  };

  // ----- role affinity -----
  const roles = ROLES.map((r) => {
    // weighted RMS distance: each role cares most about its defining axis
    let sum = 0, wsum = 0;
    for (const ax of AXES) { const w = (r.w && r.w[ax.id]) || 1; sum += w * Math.pow(axes[ax.id] - r.t[ax.id], 2); wsum += w; }
    const rms = Math.sqrt(sum / wsum);
    return { id: r.id, name: r.name, blurb: r.blurb, pct: Math.round(100 * Math.exp(-Math.pow(rms / 34, 2))) };
  });
  const ranked = roles.slice().sort((a, b) => b.pct - a.pct);

  // ----- engineering readings -----
  const weight = { used: meta.weight, cap: meta.weightCap, over: meta.overweight, penalty: meta.weightPenalty };
  const power = { used, out, over: !!core && used > out };
  const stabValue = core ? Math.round(Math.max(0, Math.min(100, (CORE_STABILITY[core.id] || 60) + headroom * 30 - 12))) : 0;
  const stability = { value: stabValue, label: !core ? 'No core' : stabValue >= 75 ? 'Stable' : stabValue >= 50 ? 'Marginal' : 'Unstable', note: core ? (core.id === 'core_experimental' ? 'Runs hot: overheats in combat' : core.name) : 'Install a core' };

  let dom = null, domCount = 0;
  for (const [fid, share] of Object.entries(meta.shares)) { const n = Math.round(share * 8); if (n > domCount) { dom = fid; domCount = n; } }
  const synergy = {
    value: Math.round((domCount / 8) * 100), faction: dom ? cat.factions[dom].name : null, factionId: dom, count: domCount,
    bonus: domCount >= SET_BONUS_PARTS, need: Math.max(0, SET_BONUS_PARTS - domCount), passive: dom ? cat.factions[dom].passive.split(':')[0] : ''
  };
  const efficiency = { value: Math.max(0, Math.min(100, Math.round((robot.getPowerRating() / Math.max(1, meta.weight + used)) * 100))) };

  return {
    axes, roles, ranked, primary: ranked[0],
    engineering: { weight, power, stability, synergy, efficiency },
    issues: meta.issues, functional: meta.functional, deployable: meta.deployable,
    buildId: buildId(robot.buildKey())
  };
}

function buildId(key) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); }
  return 'BLD-' + (h >>> 0).toString(16).toUpperCase().padStart(8, '0').slice(0, 5);
}
