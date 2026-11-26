// CommandCenter.js - bridge between the Hangar and (future) tactical combat.
// Shows the squad and resources, generates / validates / accepts missions, keeps a log of the last 10.
import { h } from './dom.js';
import { Robot, SLOTS } from './Robot.js';
import { BriefingBanner, BANNER_W, BANNER_H } from './BriefingBanner.js';

const fmt = (n) => Number(n).toLocaleString('en-US');
const MATERIAL_NAMES = { scrap: 'Scrap', alloy: 'Alloy', circuits: 'Circuits', crystal: 'Crystal' };

export class CommandCenter {
  constructor({ root, catalog, renderer, generator, getGame, onBack, onLaunch, notify }) {
    Object.assign(this, { root, catalog, renderer, generator, getGame, onBack, onLaunch, notify });
    this.mission = null;       // mission currently shown in the briefing
    this.build();
  }

  get game() { return this.getGame(); }

  // ---------- static layout ----------
  build() {
    this.el = {
      squad: h('div', { class: 'cc-squad' }),
      resources: h('div', { class: 'cc-resources' }),
      cores: h('div', { class: 'cc-cores' }),
      canvas: h('canvas', { width: BANNER_W, height: BANNER_H, 'aria-label': 'Mission recon feed' }),
      tag: h('div', { class: 'toast show cc-tag' }),
      brief: h('div', { class: 'panel cc-brief' }),
      enemies: h('div', { class: 'panel cc-enemies' }),
      buttons: h('div', { class: 'cc-buttons' }),
      history: h('ul', { class: 'cc-history' }),
      active: h('div', { class: 'cc-active' }),
      steps: h('ol', { class: 'cc-steps' })
    };
    this.diffSel = h('select', { id: 'ccDifficulty', 'aria-label': 'Mission difficulty' },
      h('option', { value: 'any', text: 'Any difficulty (1-10)' }), h('option', { value: 'easy', text: 'Easy (1-3)' }),
      h('option', { value: 'normal', text: 'Normal (4-6)' }), h('option', { value: 'hard', text: 'Hard (7-10)' }));
    this.banner = new BriefingBanner(this.el.canvas);

    this.root.replaceChildren(
      h('div', { class: 'cc-top' },
        h('button', { type: 'button', class: 'back-btn', text: '\u25C0 Back to hangar', onclick: () => this.onBack() }),
        h('h2', { text: 'Command center' }),
        h('span', { class: 'cc-sub', text: 'Plan the next operation' })),
      this.el.steps,
      h('div', { class: 'cc-grid' },
        h('aside', { class: 'panel cc-left' },
          h('h2', { text: 'Active squad' }), this.el.squad,
          h('h3', { text: 'Resources' }), this.el.resources,
          h('h3', { text: 'Current cores' }), this.el.cores),
        h('section', { class: 'cc-main' },
          h('div', { class: 'viewport cc-banner' }, this.el.canvas, this.el.tag),
          this.el.brief, this.el.buttons, this.el.enemies),
        h('aside', { class: 'panel cc-right' },
          h('h2', { text: 'Mission log' }),
          h('p', { class: 'hint', text: 'Last 10 generated missions. Select one to review it.' }),
          this.el.history,
          h('h3', { text: 'Accepted mission' }), this.el.active)));
  }

  show() {
    const g = this.game;
    // Show the accepted mission if there is one, otherwise the newest in the log.
    if (!this.mission) this.mission = g.activeMission || g.missionHistory[0] || null;
    this.banner.setMission(this.mission);
    this.render();
  }

  tick(t) { this.banner.draw(t); }

  render() {
    this.renderSquad();
    this.renderResources();
    this.renderBriefing();
    this.renderEnemies();
    this.renderButtons();
    this.renderHistory();
    this.renderActive();
    this.renderSteps();
  }

  // ---------- helpers ----------
  portrait(robot, flip = false, size = 96) {
    const c = h('canvas', { width: 96, height: 96, class: 'portrait', style: `width:${size}px;height:${size}px` });
    const x = c.getContext('2d');
    x.imageSmoothingEnabled = false;
    x.drawImage(this.renderer.snapshot(robot, { flip }), 0, 0);
    return c;
  }
  factionColor(id) { return id && this.catalog.factions[id] ? this.catalog.factions[id].ui : '#9aa3ad'; }
  factionName(id) { return this.catalog.factions[id] ? this.catalog.factions[id].name : 'Unknown'; }

  robotFactionLabel(robot) {
    const d = robot.dominantFaction();
    if (!d) return { text: 'No parts', color: '#9aa3ad' };
    return { text: this.factionName(d.id) + (d.share < 0.6 ? ' (mixed)' : ''), color: this.factionColor(d.id) };
  }

  // ---------- left column ----------
  renderSquad() {
    const cards = [];
    this.game.squad.forEach((robot, i) => {
      if (!robot) {
        cards.push(h('div', { class: 'squad-card empty' }, h('span', { text: `Slot ${i + 1}: empty` }), h('small', { text: 'Add a robot in the hangar' })));
        return;
      }
      const meta = robot.computeStats().meta;
      const core = robot.part('core');
      const f = this.robotFactionLabel(robot);
      const status = !meta.functional ? ['Offline', 'bad'] : !meta.deployable ? ['Power overload', 'bad'] : ['Ready', 'ok'];
      cards.push(h('div', { class: 'squad-card' },
        this.portrait(robot, false, 72),
        h('div', { class: 'sc-info' },
          h('div', { class: 'sc-name', text: robot.name || `Unit-0${i + 1}` }),
          h('div', { class: 'sc-line' }, h('i', { class: 'dot', style: `--c:${f.color}` }), f.text),
          h('div', { class: 'sc-line', text: core ? core.name : 'No core' }),
          h('div', { class: 'sc-line' }, h('b', { text: `Power ${robot.getPowerRating()}` }), h('span', { class: `chip ${status[1]}`, text: status[0] })))));
    });
    this.el.squad.replaceChildren(...cards);
  }

  renderResources() {
    const g = this.game, inv = g.inventory;
    const row = (label, value) => h('div', { class: 'res-row' }, h('span', { text: label }), h('b', { text: String(value) }));
    this.el.resources.replaceChildren(
      row('Credits', fmt(g.credits)),
      ...Object.entries(inv.materials).map(([id, n]) => row(MATERIAL_NAMES[id] || id, n)),
      row('Spare parts', inv.parts.length),
      row('Spare cores', inv.cores.length),
      row('Consumables', inv.consumables.length));

    const list = g.squadRobots.map((r) => {
      const core = r.part('core');
      return h('div', { class: 'core-row' },
        h('i', { class: 'dot', style: `--c:${core ? core.color : '#555'}` }),
        h('span', { text: core ? core.name : 'None installed' }),
        h('small', { text: r.name }));
    });
    this.el.cores.replaceChildren(...list, h('div', { class: 'hint', text: `${inv.cores.length} spare in inventory` }));
  }

  // ---------- centre: briefing ----------
  renderBriefing() {
    const m = this.mission, box = this.el.brief;
    if (!m) {
      this.el.tag.textContent = 'No signal';
      box.replaceChildren(h('div', { class: 'empty-state' },
        h('h3', { text: 'No mission on the board' }),
        h('p', { text: 'Generate a mission to receive a briefing. Each one has its own type, biome, enemy faction and difficulty.' })));
      return;
    }
    this.el.tag.textContent = `${m.typeName} \u00B7 ${m.biomeName}`;
    const v = this.generator.validate(m);
    const l = m.loot;
    const color = this.factionColor(m.enemyFaction);
    const squadPower = this.game.deployableRobots().reduce((a, r) => a + r.getPowerRating(), 0);
    const threat = this.threat(m.enemyPower, squadPower);

    const fact = (label, ...kids) => h('div', { class: 'fact' }, h('span', { class: 'fl', text: label }), h('div', { class: 'fv' }, ...kids));
    const segs = h('span', { class: 'diff' }, ...Array.from({ length: 10 }, (_, i) => h('i', { class: i < m.difficulty ? 'on' : '' })));
    const rarityBar = h('div', { class: 'mix' }, ...l.rarity.map((r) => h('span', { style: `width:${r.pct}%;background:${this.catalog.rarities[r.id].color}`, title: `${r.id} ${r.pct}%` })));
    const rarityLegend = h('div', { class: 'mix-legend' }, ...l.rarity.filter((r) => r.pct >= 0.1)
      .map((r) => h('span', {}, h('i', { style: `background:${this.catalog.rarities[r.id].color}` }), `${this.catalog.rarities[r.id].name} ${r.pct}%`)));

    box.replaceChildren(
      h('div', { class: 'brief-head' },
        h('div', {}, h('h2', { class: 'mission-name', text: m.name }), h('p', { class: 'objective', text: m.objective })),
        h('div', { class: 'brief-ids' }, h('span', { class: 'chip', text: m.id }), h('span', { class: 'chip type', text: m.typeName }))),
      h('div', { class: 'facts' },
        fact('Biome', m.biomeName),
        fact('Enemy faction', h('i', { class: 'dot', style: `--c:${color}` }), this.factionName(m.enemyFaction)),
        fact('Difficulty', segs, h('b', { class: 'dnum', text: `${m.difficulty}/10` })),
        fact('Enemies', `${m.enemyCount} units, total power ${m.enemyPower}`),
        fact('Threat', h('span', { class: `chip ${threat.cls}`, text: threat.label }), h('small', { text: squadPower ? ` squad power ${squadPower}` : ' no deployable squad' }))),
      h('div', { class: 'reward' },
        h('h3', { text: 'Estimated reward' }),
        h('div', { class: 'reward-main' },
          h('b', { class: 'credits', text: `${fmt(m.reward.credits)} credits` }),
          h('small', { text: `estimate ${fmt(m.reward.estimate.min)} to ${fmt(m.reward.estimate.max)}` })),
        h('div', { class: 'chips' }, ...m.reward.materials.map((x) => h('span', { class: 'chip', text: `${x.amount} ${MATERIAL_NAMES[x.id] || x.id}` }))),
        h('h3', { text: 'Loot chances' }),
        h('div', { class: 'loot-grid' },
          h('div', {}, h('b', { text: `${l.partChance}%` }), h('span', { text: 'part per enemy' })),
          h('div', {}, h('b', { text: `${l.coreChance}%` }), h('span', { text: 'core per enemy' })),
          h('div', {}, h('b', { text: `${l.anyCoreChance}%` }), h('span', { text: 'at least one core' })),
          h('div', {}, h('b', { text: `${l.materialChance}%` }), h('span', { text: 'materials per enemy' }))),
        h('p', { class: 'hint', text: `Expected parts: about ${l.expectedParts}.${l.bossGuarantee ? ` The boss always drops a ${l.bossGuarantee} or better part.` : ''}` }),
        h('div', { class: 'hint', text: 'Part rarity when a part drops' }), rarityBar, rarityLegend),
      h('details', { class: 'validation' },
        h('summary', { class: v.ok ? 'ok' : 'bad', text: `Validation ${v.ok ? 'passed' : 'FAILED'}: ${v.passed} of ${v.total} checks` }),
        h('ul', {}, ...v.checks.map((c) => h('li', { class: c.ok ? 'ok' : 'bad' }, `${c.ok ? 'Pass' : 'Fail'}: ${c.label}`, c.detail ? h('small', { text: ` (${c.detail})` }) : null)))));
  }

  threat(enemyPower, squadPower) {
    if (!squadPower) return { label: 'Unknown', cls: 'warn' };
    const ratio = enemyPower / squadPower;
    if (ratio < 0.6) return { label: 'Favorable', cls: 'ok' };
    if (ratio < 0.9) return { label: 'Manageable', cls: 'ok' };
    if (ratio < 1.2) return { label: 'Even match', cls: 'warn' };
    if (ratio < 1.8) return { label: 'Dangerous', cls: 'bad' };
    return { label: 'Overwhelming', cls: 'bad' };
  }

  renderEnemies() {
    const m = this.mission, box = this.el.enemies;
    if (!m) { box.hidden = true; return; }
    box.hidden = false;
    const cards = m.enemies.map((e) => {
      const r = Robot.fromJSON(this.catalog, { name: e.name, slots: e.slots });
      const p = (slot) => { const part = r.part(slot); return part ? part.name : 'none'; };
      const core = r.part('core');
      const fc = this.factionColor(e.faction);
      return h('div', { class: 'enemy-card' + (e.boss ? ' boss' : ''), style: `--fc:${fc}` },
        this.portrait(r, true, 84),
        h('div', { class: 'ec-info' },
          h('div', { class: 'ec-name' }, e.name, e.boss ? h('span', { class: 'chip bad', text: 'Boss' }) : null),
          h('div', { class: 'sc-line' }, h('i', { class: 'dot', style: `--c:${fc}` }), this.factionName(e.faction)),
          h('div', { class: 'sc-line' }, h('b', { text: `Power ${e.power}` }), ` \u00B7 ${core ? core.name : 'No core'}`),
          h('div', { class: 'ec-parts', text: `${p('chassis')}, ${p('head')}, ${p('armL')} / ${p('armR')}, ${p('legs')}` })));
    });
    box.replaceChildren(h('h2', { text: 'Enemy preview' }), h('div', { class: 'enemy-grid' }, ...cards));
  }

  // ---------- buttons ----------
  renderButtons() {
    const g = this.game, b = this.el.buttons;
    const diff = h('label', { class: 'diff-pick' }, h('span', { text: 'Difficulty' }), this.diffSel);
    const kids = [];
    if (!this.mission) {
      kids.push(h('button', { type: 'button', class: 'primary', text: 'Generate mission', onclick: () => this.generate() }), diff);
    } else {
      const blocker = g.deployBlocker();
      const accepted = g.activeMission && g.activeMission.id === this.mission.id;
      const accept = h('button', { type: 'button', class: 'primary accept', text: accepted ? 'Mission accepted' : 'Accept mission', title: blocker || '', onclick: () => this.accept() });
      if (blocker || accepted) accept.disabled = true;
      kids.push(h('button', { type: 'button', text: 'Generate again', onclick: () => this.generate() }), accept, diff);
      if (blocker) kids.push(h('span', { class: 'blocker', text: `Cannot accept: ${blocker}` }));
    }
    if (g.activeMission) kids.push(h('button', { type: 'button', class: 'launch', text: `Launch: ${g.activeMission.name}`, onclick: () => this.launch() }));
    b.replaceChildren(...kids);
  }

  launch() {
    if (!this.game.activeMission) return;
    if (this.game.deployBlocker()) { this.notify(`Cannot launch: ${this.game.deployBlocker()}`); return; }
    this.onLaunch(this.game.activeMission);
  }

  renderSteps() {
    const g = this.game;
    const ready = !g.deployBlocker(), has = !!this.mission, acc = !!g.activeMission;
    const cur = !ready ? 0 : !has ? 1 : !acc ? 2 : 3;
    const defs = [['Build your squad', 'Done in the hangar'], ['Generate a mission', 'Pick a difficulty and press Generate'], ['Accept it', 'Check the briefing, then accept'], ['Launch', 'Start the turn-based battle']];
    this.el.steps.replaceChildren(...defs.map(([t, sub], i) => h('li', { class: i < cur ? 'done' : i === cur ? 'now' : '' }, h('b', { text: `${i + 1}. ${t}` }), h('small', { text: sub }))));
  }

  generate() {
    const range = { easy: [1, 3], normal: [4, 6], hard: [7, 10] }[this.diffSel.value];
    const m = this.generator.generate(range ? { difficultyRange: range } : {});
    this.mission = m;
    this.game.pushHistory(m);
    this.game.save();
    this.banner.setMission(m);
    this.render();
    this.notify(`New mission: ${m.name}`);
  }

  accept() {
    const blocker = this.game.deployBlocker();
    if (blocker) { this.notify(`Cannot accept: ${blocker}`); return; }
    const v = this.generator.validate(this.mission);
    if (!v.ok) { this.notify('This mission failed validation. Generate another.'); return; }
    this.game.acceptMission(this.mission);
    this.game.save();
    this.render();
    this.notify(`Accepted: ${this.mission.name}`);
  }

  // ---------- right column ----------
  renderHistory() {
    const hist = this.game.missionHistory;
    if (!hist.length) { this.el.history.replaceChildren(h('li', { class: 'none', text: 'No missions generated yet.' })); return; }
    this.el.history.replaceChildren(...hist.map((m) => h('li', {},
      h('button', {
        type: 'button', class: 'hist-row' + (this.mission && this.mission.id === m.id ? ' active' : ''),
        onclick: () => { this.mission = m; this.banner.setMission(m); this.render(); }
      },
        h('span', { class: 'hid', text: m.id }),
        h('span', { class: 'hbiome', text: m.biomeName }),
        h('span', { class: 'hdiff', text: `Diff ${m.difficulty}` })))));
  }

  renderActive() {
    const a = this.game.activeMission;
    if (!a) { this.el.active.replaceChildren(h('p', { class: 'hint', text: 'None yet. Accept a mission to unlock Launch.' })); return; }
    this.el.active.replaceChildren(
      h('div', { class: 'active-card' },
        h('b', { text: a.name }),
        h('div', { class: 'sc-line', text: `${a.id} \u00B7 ${a.typeName}` }),
        h('div', { class: 'sc-line', text: `${a.biomeName}, difficulty ${a.difficulty}` }),
        h('div', { class: 'sc-line', text: `vs ${this.factionName(a.enemyFaction)}, ${a.enemyCount} enemies` }),
        h('button', { type: 'button', class: 'launch small', text: 'Launch mission', onclick: () => this.launch() })));
  }
}
