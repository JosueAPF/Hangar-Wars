// GameState.js - persistent player state shared by the Hangar and the Command Center.
// No DOM access. Saved to LocalStorage under one key (with migration from the Phase 1 single-robot save).
import { Robot } from './Robot.js';

export const SQUAD_SIZE = 3;
export const STORAGE_SIZE = 3;
export const HISTORY_LIMIT = 10;
const SAVE_KEY = 'hw_game_v2';
const LEGACY_KEY = 'hw_hangar_robot_v1';

const clone = (o) => JSON.parse(JSON.stringify(o));

export class GameState {
  constructor(catalog) {
    this.catalog = catalog;
    this.factionId = 'titan';
    this.credits = 1500;
    this.squad = new Array(SQUAD_SIZE).fill(null);       // active robots (max 3)
    this.storage = new Array(STORAGE_SIZE).fill(null);   // stored robots (max 3, used in a later phase)
    this.inventory = {
      materials: { scrap: 20, alloy: 0, circuits: 3, crystal: 0 },
      parts: [], cores: [], consumables: [], paints: []
    };
    this.missionHistory = [];   // newest first, max 10 (full mission objects)
    this.activeMission = null;  // the accepted mission
    this.progress = { completed: 0, failed: 0 };
  }

  static createNew(catalog, factionId = 'titan') {
    const g = new GameState(catalog);
    g.factionId = factionId;
    g.squad[0] = Robot.fromPreset(catalog, factionId, 'Unit-01');
    return g;
  }

  get squadRobots() { return this.squad.filter(Boolean); }
  deployableRobots() { return this.squadRobots.filter((r) => r.computeStats().meta.deployable); }

  // Why the squad cannot deploy, or null if it can.
  deployBlocker() {
    if (!this.squadRobots.length) return 'The squad is empty.';
    if (this.deployableRobots().length) return null;
    const first = this.squadRobots[0].computeStats().meta.issues.find((i) => i.level === 'error');
    return first ? first.text : 'No robot in the squad is ready to deploy.';
  }

  pushHistory(mission) {
    this.missionHistory = [clone(mission), ...this.missionHistory.filter((m) => m.id !== mission.id)].slice(0, HISTORY_LIMIT);
  }

  acceptMission(mission) { this.activeMission = clone(mission); }

  toJSON() {
    return {
      version: 2, savedAt: Date.now(),
      factionId: this.factionId, credits: this.credits, inventory: clone(this.inventory),
      squad: this.squad.map((r) => (r ? r.toJSON() : null)),
      storage: this.storage.map((r) => (r ? r.toJSON() : null)),
      missionHistory: this.missionHistory, activeMission: this.activeMission, progress: this.progress
    };
  }

  static fromJSON(catalog, j) {
    const g = new GameState(catalog);
    g.factionId = j.factionId || 'titan';
    g.credits = Number.isFinite(j.credits) ? j.credits : g.credits;
    g.inventory = { ...g.inventory, ...(j.inventory || {}) };
    g.inventory.materials = { ...g.inventory.materials, ...((j.inventory || {}).materials || {}) };
    const load = (arr, size) => Array.from({ length: size }, (_, i) => (arr && arr[i] ? Robot.fromJSON(catalog, arr[i]) : null));
    g.squad = load(j.squad, SQUAD_SIZE);
    g.storage = load(j.storage, STORAGE_SIZE);
    g.missionHistory = Array.isArray(j.missionHistory) ? j.missionHistory.slice(0, HISTORY_LIMIT) : [];
    g.activeMission = j.activeMission || null;
    g.progress = { completed: 0, failed: 0, ...(j.progress || {}) };
    if (!g.squadRobots.length) g.squad[0] = Robot.fromPreset(catalog, g.factionId, 'Unit-01');
    return g;
  }

  save() {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(this.toJSON())); return true; }
    catch (e) { return false; }
  }

  // Returns a GameState, or null if there is nothing (readable) saved.
  static load(catalog) {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (raw) return GameState.fromJSON(catalog, JSON.parse(raw));
      const legacy = localStorage.getItem(LEGACY_KEY);   // Phase 1 save: one robot
      if (legacy) {
        const g = new GameState(catalog);
        g.squad[0] = Robot.fromJSON(catalog, JSON.parse(legacy));
        const ch = g.squad[0].part('chassis');
        if (ch) g.factionId = ch.faction;
        return g;
      }
    } catch (e) { /* corrupted save: fall through */ }
    return null;
  }
}
