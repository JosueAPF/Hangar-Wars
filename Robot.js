// Robot.js - data layer: part catalog, robot model, slot rules and stat pipeline.
// No DOM or Canvas access here, so this file can run headless (e.g. in Node tests).

export const SLOTS = [
  { id: 'chassis',   label: 'Chassis',        cat: 'chassis',  required: true },
  { id: 'head',      label: 'Head',           cat: 'head',     required: true },
  { id: 'armL',      label: 'Left arm',       cat: 'arm',      required: true, mirror: true },
  { id: 'armR',      label: 'Right arm',      cat: 'arm',      required: true },
  { id: 'legs',      label: 'Legs',           cat: 'legs',     required: true },
  { id: 'shoulderL', label: 'Left shoulder',  cat: 'shoulder', required: false, mirror: true },
  { id: 'shoulderR', label: 'Right shoulder', cat: 'shoulder', required: false },
  { id: 'back',      label: 'Back module',    cat: 'back',     required: false },
  { id: 'core',      label: 'Core',           cat: 'core',     required: false }
];
export const SLOT_BY_ID = Object.fromEntries(SLOTS.map(s => [s.id, s]));

// Slots whose faction counts toward faction synergy (everything except the Core).
const BODY_SLOTS = SLOTS.filter(s => s.id !== 'core').map(s => s.id);
const SIZE_RANK = { S: 1, M: 2, L: 3 };
const SET_BONUS_THRESHOLD = 6; // parts of one faction needed for the passive

export class PartCatalog {
  constructor(data) {
    this.data = data;
    this.factions = data.factions;
    this.rarities = data.rarities;
    this.parts = new Map();
    this.byCat = {};
    for (const [cat, list] of Object.entries(data.parts)) {
      this.byCat[cat] = list;
      for (const p of list) {
        p.cat = cat;
        this.parts.set(p.id, p);
      }
    }
  }

  static async load(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Could not load ${url} (HTTP ${res.status})`);
    return new PartCatalog(await res.json());
  }

  get(id) { return id ? this.parts.get(id) || null : null; }
  list(cat) { return this.byCat[cat] || []; }
  palette(part) {
    const f = part && part.faction && this.factions[part.faction];
    return f ? f.palette : this.data.neutralPalette;
  }
}

export class Robot {
  constructor(catalog, { name = 'Unit-01', slots = {} } = {}) {
    this.catalog = catalog;
    this.name = name;
    this.slots = {};
    for (const s of SLOTS) this.slots[s.id] = slots[s.id] || null;
  }

  static fromPreset(catalog, factionId, name) {
    const preset = catalog.data.presets[factionId];
    return new Robot(catalog, { name: name || 'Unit-01', slots: preset });
  }

  static fromJSON(catalog, json) {
    const slots = {};
    for (const s of SLOTS) {
      const id = json.slots && json.slots[s.id];
      slots[s.id] = catalog.get(id) ? id : null; // ignore ids that no longer exist
    }
    return new Robot(catalog, { name: json.name, slots });
  }

  toJSON() { return { name: this.name, slots: { ...this.slots } }; }
  clone() { return new Robot(this.catalog, { name: this.name, slots: this.slots }); }
  part(slotId) { return this.catalog.get(this.slots[slotId]); }
  buildKey() { return SLOTS.map(s => this.slots[s.id] || '-').join('|'); }

  // One number summarising combat value. Used for squad cards, enemy previews and mission balancing.
  getPowerRating() {
    const { stats: s } = this.computeStats();
    const raw = s.hp / 10 + s.armor * 1.2 + s.attack * 2.5 + s.energy / 10 + s.movement * 3
              + s.accuracy * 0.3 + s.evasion * 0.5 + s.crit;
    return Math.round(raw / 2.4);
  }

  // Faction with the most body parts (chassis wins ties). Returns { id, share } or null.
  dominantFaction() {
    const { meta } = this.computeStats();
    let best = null;
    for (const [id, share] of Object.entries(meta.shares)) if (!best || share > best.share) best = { id, share };
    return best;
  }

  // Slot compatibility rules. Returns { ok, reason }.
  canEquip(slotId, part) {
    const slot = SLOT_BY_ID[slotId];
    if (!slot) return { ok: false, reason: 'Unknown slot' };
    if (!part) return slot.required ? { ok: false, reason: 'This slot is required' } : { ok: true };
    if (part.cat !== slot.cat) return { ok: false, reason: `Does not fit the ${slot.label.toLowerCase()} slot` };
    if (slot.cat === 'shoulder' || slot.cat === 'back') {
      const chassis = this.part('chassis');
      if (chassis && SIZE_RANK[part.size] > SIZE_RANK[chassis.maxModule]) {
        return { ok: false, reason: `Too large for ${chassis.name} (max size ${chassis.maxModule})` };
      }
    }
    return { ok: true };
  }

  // Equip a part (or null to clear). Swapping the chassis removes modules that no longer fit.
  equip(slotId, partId) {
    const part = partId ? this.catalog.get(partId) : null;
    const check = this.canEquip(slotId, part);
    if (!check.ok) return { ok: false, reason: check.reason, removed: [] };
    this.slots[slotId] = part ? part.id : null;
    const removed = [];
    if (slotId === 'chassis') {
      for (const id of ['shoulderL', 'shoulderR', 'back']) {
        const p = this.part(id);
        if (p && !this.canEquip(id, p).ok) { removed.push(p.name); this.slots[id] = null; }
      }
    }
    return { ok: true, removed };
  }

  // Compute final stats plus diagnostics for the UI.
  computeStats() {
    const cat = this.catalog;
    const base = cat.data.base;
    const s = { hp: 0, armor: 0, energy: 0, movement: 0, accuracy: base.accuracy, evasion: base.evasion,
                range: base.range, initiative: 0, crit: 0, attack: 0 };
    let weight = 0, draw = 0, filled = 0;
    const counts = {};

    for (const id of BODY_SLOTS) {
      const p = this.part(id);
      if (!p) continue;
      filled++;
      counts[p.faction] = (counts[p.faction] || 0) + 1;
      const st = p.stats || {};
      s.hp += st.hp || 0;          s.armor += st.armor || 0;     s.energy += st.energy || 0;
      s.movement += st.move || 0;  s.accuracy += st.accuracy || 0; s.evasion += st.evasion || 0;
      s.range += st.range || 0;    s.initiative += st.initiative || 0; s.crit += st.crit || 0;
      s.attack += st.attack || 0;
      weight += p.weight || 0;
      draw += p.power || 0;
    }

    const core = this.part('core');
    if (core) {
      s.energy += core.stats.energy || 0;
      s.initiative += core.stats.initiative || 0;
      s.crit += core.stats.crit || 0;
    }

    // Faction synergy: every body part adds (1/8) of its faction's modifiers.
    const shares = {};
    let hpM = 1, armM = 1, enM = 1, mvAdd = 0;
    for (const [fid, n] of Object.entries(counts)) {
      const share = n / BODY_SLOTS.length;
      shares[fid] = share;
      const m = cat.factions[fid].mods;
      hpM += share * m.hp; armM += share * m.armor; enM += share * m.energy; mvAdd += share * m.move;
    }
    s.hp = Math.round(s.hp * hpM);
    s.armor = Math.round(s.armor * armM);
    s.energy = core ? Math.round(s.energy * enM) : 0;

    const chassis = this.part('chassis');
    const legs = this.part('legs');
    const weightCap = chassis ? chassis.weightCap : 0;
    const overweight = Math.max(0, weight - weightCap);
    const weightPenalty = Math.ceil(overweight / 10);
    s.movement = legs ? Math.max(1, Math.round(s.movement + mvAdd) - weightPenalty) : 0;
    s.range = Math.max(1, s.range);
    s.accuracy = Math.max(0, Math.min(100, s.accuracy));

    const powerOutput = core ? core.powerOutput : 0;
    const powerUsed = Math.round(draw * (core ? core.powerFactor : 1));

    let setBonus = null;
    for (const [fid, n] of Object.entries(counts)) if (n >= SET_BONUS_THRESHOLD) setBonus = fid;

    // Diagnostics
    const issues = [];
    if (!core) issues.push({ level: 'error', text: 'No core installed. This robot is offline and cannot deploy.' });
    for (const slot of SLOTS) if (slot.required && !this.slots[slot.id]) issues.push({ level: 'error', text: `Missing ${slot.label.toLowerCase()}.` });
    if (core && powerUsed > powerOutput) issues.push({ level: 'error', text: `Power overload (${powerUsed}/${powerOutput}). Fit a stronger core or lighter parts.` });
    if (overweight > 0) issues.push({ level: 'warn', text: `Overweight by ${overweight}. Movement reduced by ${weightPenalty}.` });
    if (setBonus) issues.push({ level: 'ok', text: `${cat.factions[setBonus].name} set bonus active. ${cat.factions[setBonus].passive}.` });
    if (core && core.id === 'core_experimental') issues.push({ level: 'warn', text: cat.get('core_experimental').note });

    const functional = !!core && !issues.some(i => i.level === 'error' && i.text.startsWith('Missing'));
    const deployable = functional && powerUsed <= powerOutput;

    return {
      stats: s,
      meta: { weight, weightCap, overweight, weightPenalty, powerUsed, powerOutput, shares, setBonus,
              issues, functional, deployable, filled }
    };
  }
}
