// CombatScene.js - the tactical battle screen: isometric Canvas rendering, mouse/keyboard input, HUD,
// playback of engine events as animations, Matter.js effects, and the end-of-mission result.
import { h } from './dom.js';
import { CombatEngine } from './CombatEngine.js';
import { PhysicsFX } from './PhysicsFX.js';
import { rollRewards, applyRewards } from './Rewards.js';
import { key, manh } from './Grid.js';
import { icon, partIcon } from './CombatIcons.js';
import { ArmorGauge, ReactorGauge, drawOverhead, hpState } from './StatusGauges.js';

const CW = 640, CH = 430, TW = 48, TH = 24, OX = 320, OY = 70;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const proj = (x, y) => ({ x: OX + ((x - y) * TW) / 2, y: OY + ((x + y) * TH) / 2 + TH / 2 });   // tile centre on screen
const ease = (t) => t * t * (3 - 2 * t);

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${[(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.max(0, Math.min(255, Math.round(v * f)))).join(',')})`;
}
function diamond(ctx, cx, cy, color, s = 1) {
  ctx.fillStyle = color;
  const hh = (TH / 2) * s;
  for (let j = 0; j < TH * s; j++) {
    const half = Math.round((j < hh ? j + 1 : TH * s - j) * 2);
    ctx.fillRect(cx - half, Math.round(cy - hh + j), half * 2, 1);
  }
}
function diamondOutline(ctx, cx, cy, color, s = 1) {
  ctx.fillStyle = color;
  const hh = (TH / 2) * s;
  for (let j = 0; j < TH * s; j++) {
    const half = Math.round((j < hh ? j + 1 : TH * s - j) * 2);
    ctx.fillRect(cx - half, Math.round(cy - hh + j), 2, 1);
    ctx.fillRect(cx + half - 2, Math.round(cy - hh + j), 2, 1);
  }
}
// Raised block on a tile. cy is the ground centre; s scales the footprint.
function cuboid(ctx, cx, cy, height, top, s = 1) {
  const hw = Math.round((TW / 2) * s), hh = Math.round((TH / 2) * s);
  const L = shade(top, 0.72), Rr = shade(top, 0.5);
  for (let i = 0; i < hw; i++) {
    const yl = cy + Math.round((i * hh) / hw), yr = cy + hh - Math.round((i * hh) / hw);
    ctx.fillStyle = L; ctx.fillRect(cx - hw + i, yl - height, 1, height + 1);
    ctx.fillStyle = Rr; ctx.fillRect(cx + i, yr - height, 1, height + 1);
  }
  const d = (TH * s) / 2;
  ctx.fillStyle = top;
  for (let j = 0; j < TH * s; j++) {
    const half = Math.round((j < d ? j + 1 : TH * s - j) * 2);
    ctx.fillRect(cx - half, Math.round(cy - height - d + j), half * 2, 1);
  }
}
const fill = (el, ...kids) => el.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));
const R = (ctx, x, y, w, h2, c) => { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), w, h2); };

export class CombatScene {
  constructor({ root, catalog, renderer, cfg, getGame, onFinish, notify }) {
    Object.assign(this, { root, catalog, renderer, cfg, getGame, onFinish, notify });
    this.fx = new PhysicsFX(CW, CH);
    this.engine = null; this.busy = false; this.mode = 'move'; this.modeIndex = 0;
    this.floats = []; this.shake = 0; this.banner = null; this.proj = null; this.beams = [];
    this.hover = null; this.overlay = { reach: new Map(), range: [], targets: [] };
    this.snaps = new Map(); this.lastT = 0; this.running = false;
    this.build();
  }

  // ---------- DOM ----------
  build() {
    this.flyout = null; this.inspect = null; this.confirmEnd = false; this.logOpen = true;
    this.el = {
      canvas: h('canvas', { width: CW, height: CH, 'aria-label': 'Tactical battlefield' }),
      tip: h('div', { class: 'cb-tip', hidden: '' }),
      hint: h('div', { class: 'cb-hint' }),
      mission: h('div', { class: 'cb-mission' }),
      objective: h('div', { class: 'cb-objective' }),
      round: h('span', { class: 'cb-round' }),
      timeline: h('ol', { class: 'cb-timeline', 'aria-label': 'Turn order' }),
      card: h('div', { class: 'deck-panel cb-card' }),
      cmds: h('div', { class: 'cmds' }),
      loadout: h('div', { class: 'deck-panel cb-loadout' }),
      log: h('ul', { class: 'cb-log' }),
      overlay: h('div', { class: 'cb-overlay', hidden: '' })
    };
    this.flash = 0;
    this.hpCanvas = h('canvas', { width: 480, height: 34, class: 'g-hp', 'aria-hidden': 'true' });
    this.enCanvas = h('canvas', { width: 480, height: 40, class: 'g-en', 'aria-hidden': 'true' });
    this.hpGauge = new ArmorGauge(this.hpCanvas); this.enGauge = new ReactorGauge(this.enCanvas);
    this.el.hpTxt = h('b'); this.el.hpState = h('span', { class: 'gs' }); this.el.enTxt = h('b'); this.el.enState = h('span', { class: 'gs' });
    this.el.enBlock = h('div', { class: 'gblock en' }, h('div', { class: 'gl' }, h('span', { class: 'gn', text: 'Reactor' }), this.el.enState, this.el.enTxt), this.enCanvas);
    this.el.gauges = h('div', { class: 'cu-gauges' },
      h('div', { class: 'gblock hp' }, h('div', { class: 'gl' }, h('span', { class: 'gn', text: 'Armor integrity' }), this.el.hpState, this.el.hpTxt), this.hpCanvas), this.el.enBlock);
    this.el.logwrap = h('div', { class: 'cb-logwrap' }, h('div', { class: 'cb-log-title', text: 'Battle log' }), this.el.log);
    this.ctx = this.el.canvas.getContext('2d');
    this.ctx.imageSmoothingEnabled = false;
    this.el.canvas.addEventListener('mousemove', (e) => this.onMove(e));
    this.el.canvas.addEventListener('mouseleave', () => { this.hover = null; this.el.tip.hidden = true; });
    this.el.canvas.addEventListener('click', (e) => this.onClick(e));
    this.el.canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); if (this.myTurn && this.mode !== 'move') { this.flyout = null; this.setMode('move'); } });
    window.addEventListener('keydown', (e) => this.onKey(e));

    const tbtn = (ic, label, title, fn, cls = '') => h('button', { type: 'button', class: `tbtn ${cls}`, title, 'aria-label': title, onclick: fn }, icon(ic), label ? h('span', { text: label }) : null);
    this.el.logBtn = tbtn('log', '', 'Show or hide the battle log', () => { this.logOpen = !this.logOpen; this.el.logwrap.classList.toggle('closed', !this.logOpen); });

    this.root.replaceChildren(
      h('div', { class: 'cb' },
        h('div', { class: 'cb-top' },
          h('div', { class: 'cb-info' }, this.el.mission, this.el.objective),
          this.el.timeline,
          h('div', { class: 'cb-top-right' }, this.el.round,
            tbtn('help', '', 'How to play', () => this.showHelp(true)), this.el.logBtn,
            tbtn('retreat', 'Retreat', 'Abandon the mission', () => this.retreat(), 'danger'))),
        h('div', { class: 'cb-stage' }, this.el.canvas, this.el.tip, this.el.logwrap),
        this.el.hint,
        h('div', { class: 'cb-deck' }, this.el.card, h('div', { class: 'deck-panel cb-cmdpanel' }, this.el.cmds), this.el.loadout)),
      this.el.overlay);
  }

  // ---------- lifecycle ----------
  start(mission) {
    const game = this.getGame();
    const robots = game.deployableRobots();
    this.mission = mission;
    this.engine = new CombatEngine({ catalog: this.catalog, robots, mission, cfg: this.cfg });
    this.snaps.clear(); this.floats = []; this.beams = []; this.proj = null; this.shake = 0; this.banner = null;
    this.fx.clear();
    this.mode = 'move'; this.busy = true; this.result = null;
    for (const u of this.engine.units) {
      u.vis = { x: u.x, y: u.y, hp: u.hp, energy: u.energy, flip: u.team === 'enemy', gone: false, flash: 0, ox: 0, oy: 0, tween: null, badge: '' };
    }
    this.buildFloor();
    this.el.log.replaceChildren();
    this.el.overlay.hidden = true;
    this.running = true;
    document.body.classList.add('in-combat');
    this.flyout = null; this.inspect = null; this.confirmEnd = false;
    this.log(`Mission start: ${mission.name}.`);
    this.refreshUI();
    this.resolve(true);
    let seen = false;
    try { seen = localStorage.getItem('hw_seen_help') === '1'; } catch (e) { /* ignore */ }
    if (!seen) this.showHelp(false);
  }

  stop() { this.running = false; document.body.classList.remove('in-combat'); }

  // ---------- turn flow ----------
  async resolve(first = false) {
    this.busy = true;
    const e = this.engine;
    await this.drain();
    while (!e.result) {
      const cur = e.current;
      if (!cur) break;
      if (e.isPlayerControlled(cur)) {
        if (cur.ap === 0 && cur.moveLeft === 0) { e.endTurn(); await this.drain(); continue; }
        break;
      }
      this.refreshUI();
      e.runAI(cur);
      await this.drain();
    }
    this.busy = false;
    if (e.result) { await this.finish(); return; }
    this.mode = 'move'; this.flyout = null; this.inspect = null; this.confirmEnd = false;
    this.refreshOverlay();
    this.refreshUI();
  }

  async drain() {
    while (this.engine.events.length) {
      const batch = this.engine.takeEvents();
      for (const ev of batch) await this.play(ev);
    }
  }

  get cur() { return this.engine && this.engine.current; }
  get myTurn() { return !!this.cur && this.engine.isPlayerControlled(this.cur) && !this.busy && !this.engine.result; }

  // ---------- player commands ----------
  async doMove(path) { this.busy = true; this.engine.move(this.cur, path); await this.resolve(); }
  async doAttack(wi, target) { this.busy = true; this.engine.attack(this.cur, wi, target); await this.resolve(); }
  async doAbility(ai, tile) { this.busy = true; this.engine.useAbility(this.cur, ai, tile); await this.resolve(); }
  async doDefend() { this.busy = true; this.engine.defend(this.cur); await this.resolve(); }
  async doOverwatch() { this.busy = true; this.engine.overwatch(this.cur); await this.resolve(); }
  async doEnd() { this.busy = true; this.engine.endTurn(); await this.resolve(); }

  setMode(mode, index = 0) {
    this.mode = mode; this.modeIndex = index;
    this.refreshOverlay(); this.refreshUI();
  }

  retreat() {
    if (!this.engine || this.engine.result) return;
    this.engine.finish(false, 'You retreated from the mission.');
    this.resolve();
  }

  async finish() {
    const e = this.engine, game = this.getGame();
    const win = e.result.win;
    let rewards = null;
    await sleep(600);
    if (win) { rewards = rollRewards(e, this.catalog); applyRewards(game, rewards, this.mission); }
    else game.progress.failed++;
    game.save();
    this.showResult(win, e.result.reason, rewards);
  }

  // ---------- overlays (help / result) ----------
  showHelp(manual) {
    const close = () => { this.el.overlay.hidden = true; try { localStorage.setItem('hw_seen_help', '1'); } catch (e) { /* ignore */ } };
    const step = (n, title, text) => h('li', {}, h('b', { text: `${n}. ${title}` }), h('span', { text }));
    this.el.overlay.hidden = false;
    this.el.overlay.replaceChildren(h('div', { class: 'cb-modal' },
      h('h2', { text: 'How to play' }),
      h('ol', { class: 'help-steps' },
        step(1, 'Turn order', 'The bar at the top shows who acts next. The first portrait is acting now. Blue frames are yours, red frames are enemies.'),
        step(2, 'Move', 'On your turn click a blue tile to walk there. Moving is free but limited by the Movement stat. The step cost shows on the tile.'),
        step(3, 'Attack', 'Press Attack (A), pick a weapon, then click a red-ringed enemy. The hit chance is shown above every target. Cover lowers it.'),
        step(4, 'Skills, Defend, Overwatch', 'Skills come from your shoulder and back modules. You have 2 actions per turn and each of these costs 1. Overwatch shoots the first enemy that moves into view.'),
        step(5, 'Inspect', 'Click any unit to see its stats and equipped loadout. Press Esc to go back to your robot.'),
        step(6, 'Win', 'Complete the objective at the top left. Explosive barrels hurt everything next to them, so shoot them when enemies are close.')),
      h('div', { class: 'cb-modal-btns' }, h('button', { type: 'button', class: 'primary', text: manual ? 'Close' : 'Start the battle', onclick: close }))));
  }

  showResult(win, reason, rewards) {
    const parts = rewards ? rewards.parts.map((p) => this.catalog.get(p.defId)) : [];
    const cores = rewards ? rewards.cores.map((c) => this.catalog.get(c.defId)) : [];
    const chips = rewards ? [
      h('span', { class: 'chip', text: `${rewards.credits.toLocaleString('en-US')} credits` }),
      ...Object.entries(rewards.materials).filter(([, n]) => n > 0).map(([id, n]) => h('span', { class: 'chip', text: `${n} ${id}` })),
      ...parts.map((p) => h('span', { class: 'chip', style: `border-color:${this.catalog.rarities[p.rarity].color}`, text: `${p.name} (${p.rarity})` })),
      ...cores.map((c) => h('span', { class: 'chip', style: `border-color:${this.catalog.rarities[c.rarity].color}`, text: c.name }))
    ] : [];
    const buttons = [h('button', { type: 'button', class: 'primary', text: 'Return to command center', onclick: () => { this.el.overlay.hidden = true; this.stop(); this.onFinish(win); } })];
    if (!win) buttons.push(h('button', { type: 'button', text: 'Retry mission', onclick: () => this.start(this.mission) }));
    this.el.overlay.hidden = false;
    this.el.overlay.replaceChildren(h('div', { class: 'cb-modal ' + (win ? 'win' : 'lose') },
      h('h2', { text: win ? 'Mission complete' : 'Mission failed' }),
      h('p', { text: reason }),
      win ? h('div', { class: 'result-rewards' }, h('h3', { text: 'Rewards' }), h('div', { class: 'chips' }, ...chips),
        h('p', { class: 'hint', text: 'Parts and cores were added to your inventory. Your robots were repaired.' })) : h('p', { class: 'hint', text: 'Your robots were repaired. You can retry or choose another mission.' }),
      h('div', { class: 'cb-modal-btns' }, ...buttons)));
  }

  // ---------- HUD ----------
  log(text, cls = '') {
    const li = h('li', { class: cls, text });
    this.el.log.append(li);
    while (this.el.log.children.length > 60) this.el.log.firstChild.remove();
    this.el.log.scrollTop = this.el.log.scrollHeight;
  }

  unitSnap(u) {
    if (!this.snaps.has(u.id)) this.snaps.set(u.id, this.renderer.snapshot(u.robot));
    return this.snaps.get(u.id);
  }

  factionColor(id) { return id && this.catalog.factions[id] ? this.catalog.factions[id].ui : '#9aa3ad'; }

  bar(value, max, color) {
    return h('div', { class: 'bar', style: `--bc:${color}` }, h('i', { style: `width:${Math.max(0, Math.min(100, (value / Math.max(1, max)) * 100))}%` }));
  }

  objectiveText() {
    const e = this.engine, m = this.mission, o = this.cfg.objectives;
    switch (m.type) {
      case 'capture': return `Hold the cyan zone: ${e.obj.progress} of ${o.captureTurns} rounds`;
      case 'defense': return `Survive: round ${Math.min(e.round, o.defenseRounds)} of ${o.defenseRounds}. ${e.asset.name} HP ${e.asset.vis.hp}`;
      case 'recovery': return e.obj.carrier ? `Carry the item to the green zone (${e.byId.get(e.obj.carrier).name})` : 'Pick up the glowing item, then reach the green zone';
      case 'escort': return `Get the ${e.vip.name.toLowerCase()} to the green zone. HP ${e.vip.vis.hp}`;
      case 'boss': return e.boss ? `Destroy ${e.boss.name}. Boss HP ${e.boss.vis.hp} of ${e.boss.maxHp}` : 'Destroy the boss';
      default: return `Destroy all enemies: ${e.alive('enemy').length} left`;
    }
  }

  get shown() { return this.inspect && this.inspect.alive ? this.inspect : this.cur; }

  refreshUI() {
    if (!this.engine) return;
    this.renderTop(); this.renderCard(); this.renderLoadout(); this.renderCommands(); this.renderHint();
  }

  portrait(u, size = 40) {
    const c = h('canvas', { width: size, height: size, class: 'tl-p' });
    const x = c.getContext('2d'); x.imageSmoothingEnabled = false;
    if (u.robot) x.drawImage(this.unitSnap(u), 8, 10, 80, 80, 0, 0, size, size);
    else {
      x.fillStyle = '#0c1219'; x.fillRect(0, 0, size, size);
      x.fillStyle = u.kind === 'asset' ? '#6bd6ff' : u.kind === 'vip' ? '#d9d4c0' : '#e0a92f';
      x.fillRect(size * 0.3, size * 0.25, size * 0.4, size * 0.5);
    }
    return c;
  }

  meter(label, value, max, kind) {
    return h('div', { class: `meter ${kind}` }, h('span', { class: 'ml', text: label }),
      h('div', { class: 'mb' }, h('i', { style: `width:${Math.max(0, Math.min(100, (value / Math.max(1, max)) * 100))}%` })),
      h('b', { text: `${value}/${max}` }));
  }

  renderTop() {
    const e = this.engine, m = this.mission;
    this.el.mission.replaceChildren(h('b', { text: m.name }), h('span', { text: `${m.typeName} \u00B7 ${m.biomeName} \u00B7 Difficulty ${m.difficulty}` }));
    this.el.objective.replaceChildren(icon('objective'), h('span', { text: this.objectiveText() }));
    this.el.round.textContent = `Round ${e.round}`;
    const order = e.turnOrder().slice(0, 9);
    const items = [];
    order.forEach((u, i) => {
      items.push(h('li', { class: `tl ${u.team}${i === 0 ? ' now' : ''}`, title: `${u.name}  HP ${u.vis.hp}/${u.maxHp}` },
        this.portrait(u, i === 0 ? 52 : 38),
        h('div', { class: `tl-hp s-${hpState(u.vis.hp / u.maxHp)}` }, h('i', { style: `width:${Math.max(0, (u.vis.hp / u.maxHp) * 100)}%` })),
        i === 0 ? h('span', { class: 'tl-name', text: u.name }) : null));
      if (i === 0 && order.length > 1) items.push(h('li', { class: 'tl-sep', 'aria-hidden': 'true' }));
    });
    this.el.timeline.replaceChildren(...items);
  }

  renderCard() {
    const u = this.shown, e = this.engine;
    if (!u) { this.el.card.replaceChildren(); return; }
    const acting = u === this.cur, inspecting = !acting;
    const f = u.fx, fname = u.faction ? this.catalog.factions[u.faction].name : (u.kind === 'barrel' ? 'Hazard' : 'Allied unit');
    const core = u.robot && u.robot.part('core');
    const chips = [];
    if (f.defend) chips.push('Defending'); if (f.overwatch) chips.push('Overwatch');
    if (f.shield > 0) chips.push(`Shield ${f.shield}`); if (f.aim > 0) chips.push(`Aim +${f.aim}`);
    if (f.dmgMult > 1) chips.push('Damage up'); if (f.armor > 0) chips.push(`Armor +${f.armor}`);
    if (f.burn) chips.push('Burning'); if (e.obj.carrier === u.id) chips.push('Carrying item');
    const stat = (l, v) => h('span', { class: 'sp' }, h('small', { text: l }), String(v));
    const robot = u.kind === 'robot';
    this.el.enBlock.hidden = !u.maxEnergy;
    this.el.card.className = `deck-panel cb-card ${u.team}`;
    fill(this.el.card,
      h('div', { class: 'cu-head' },
        h('div', { class: 'cu-portrait' }, this.portrait(u, 64)),
        h('div', { class: 'cu-id' },
          h('div', { class: 'cu-name' }, h('i', { class: 'dot', style: `--c:${this.factionColor(u.faction)}` }), u.name,
            u.boss ? h('span', { class: 'chip bad', text: 'Boss' }) : null, inspecting ? h('span', { class: 'chip', text: 'Inspecting' }) : null),
          h('div', { class: 'cu-sub', text: robot ? `${fname} \u00B7 ${core ? core.name : 'No core'}` : fname }))),
      this.el.gauges,
      robot ? h('div', { class: 'cu-stats' },
        acting ? h('span', { class: 'ap', title: 'Actions left this turn' }, ...Array.from({ length: this.cfg.ap }, (_, i) => h('i', { class: i < u.ap ? 'on' : '' }))) : null,
        stat('MOV', acting ? u.moveLeft : u.move), stat('ARM', Math.round(e.armorOf(u))), stat('EVA', e.evasionOf(u)), stat('ACC', u.accuracy), stat('CRIT', `${u.crit}%`)) : null,
      chips.length ? h('div', { class: 'chips' }, ...chips.map((c) => h('span', { class: 'chip warn', text: c }))) : null);
  }

  // The Loadout panel doubles as the weapon / skill picker. It lives in the deck, so it never covers the battlefield.
  renderLoadout() {
    const u = this.shown, box = this.el.loadout;
    if (!u || !u.robot) { box.replaceChildren(h('h3', { text: 'Loadout' }), h('p', { class: 'hint', text: u ? 'No equipment.' : '' })); return; }
    const e = this.engine, r = u.robot;
    const live = u === this.cur && this.myTurn;                       // only the acting player robot can pick actions
    const pickW = live && (this.flyout === 'attack' || this.mode === 'weapon');
    const pickS = live && (this.flyout === 'skills' || this.mode === 'ability');
    const rows = [['armL', 'Left arm', 'weapon'], ['armR', 'Right arm', 'weapon'], ['shoulderL', 'Left shoulder', 'part'], ['shoulderR', 'Right shoulder', 'part'], ['back', 'Back module', 'part'], ['core', 'Core', 'part']];
    const cells = rows.map(([slot, label, kind]) => {
      const part = r.part(slot);
      if (!part) return { type: 'other', el: h('div', { class: 'lo empty' }, h('div', { class: 'lo-ico' }), h('div', { class: 'lo-t' }, h('small', { text: label }), h('b', { text: 'Empty' }))) };
      const wi = u.weapons.findIndex((z) => z.slot === slot), ai = u.abilities.findIndex((z) => z.slot === slot);
      let sub = '', act = null, dis = false, sel = false, key = null, title = part.name, ab = false, pick = false, nameText = part.name;
      const type = wi >= 0 ? 'weapon' : ai >= 0 ? 'skill' : 'other';
      if (wi >= 0) {
        const w = u.weapons[wi];
        const power = Math.round((w.attack + u.bonusAtk) * w.def.dmgMult * u.fx.dmgMult * e.cfg.damage.scale);
        sub = `PWR ${power}${w.def.shots > 1 ? `\u00D7${w.def.shots}` : ''} \u00B7 RNG ${e.weaponRange(u, w)} \u00B7 EN ${w.def.energy}`;
        key = String(wi + 1); sel = this.mode === 'weapon' && this.modeIndex === wi; pick = pickW;
        dis = u.ap < 1 || u.energy < w.def.energy; title = dis ? (u.ap < 1 ? 'No actions left' : `Needs ${w.def.energy} energy`) : `${w.name}: click to aim`;
        act = () => { if (sel) { this.flyout = null; this.setMode('move'); } else { this.flyout = 'attack'; this.setMode('weapon', wi); } };
      } else if (ai >= 0) {
        const a = u.abilities[ai]; ab = true;
        sub = a.cd > 0 ? `Ready in ${a.cd} turn${a.cd > 1 ? 's' : ''}` : `${a.name} \u00B7 EN ${a.def.energy}`;
        if (pickS) { nameText = a.name; sub = a.cd > 0 ? `Ready in ${a.cd} turn${a.cd > 1 ? 's' : ''}` : `EN ${a.def.energy} \u00B7 CD ${a.def.cooldown} \u00B7 ${a.def.desc}`; }
        key = String(u.weapons.length + ai + 1); sel = this.mode === 'ability' && this.modeIndex === ai; pick = pickS;
        dis = u.ap < 1 || a.cd > 0 || u.energy < a.def.energy; title = dis ? (a.cd > 0 ? `Ready in ${a.cd} turns` : u.ap < 1 ? 'No actions left' : `Needs ${a.def.energy} energy`) : a.def.desc;
        act = () => { if (a.def.kind === 'missile') { if (sel) { this.flyout = null; this.setMode('move'); } else { this.flyout = 'skills'; this.setMode('ability', ai); } } else this.doAbility(ai); };
      } else if (slot === 'core') sub = `Energy ${part.stats.energy} \u00B7 Power ${part.powerOutput}`;
      else sub = 'Passive bonus';
      const inner = [h('div', { class: 'lo-ico' }, partIcon(this.renderer, part, slot === 'core' ? 'part' : kind, 36)),
        h('div', { class: 'lo-t' }, h('small', { text: label }), h('b', { text: nameText }), h('em', { text: sub })), key && live ? h('kbd', { text: key }) : null];
      const cls = `lo${act && live ? ' act' : ''}${ab ? ' ab' : ''}${sel ? ' sel' : ''}${pick && !dis ? ' pick' : ''}`;
      if (!(act && live)) return { type, el: h('div', { class: cls, title }, ...inner) };
      const b = h('button', { type: 'button', class: cls, title, onclick: act }, ...inner);
      if (dis) b.disabled = true;
      return { type, el: b };
    });
    const nm = (z) => (r.part(z) ? r.part(z).name : '-');
    const picking = pickW || pickS;
    const heading = pickW ? 'Choose a weapon' : pickS ? 'Choose a skill' : 'Equipped loadout';
    // Attack -> only the weapons. Skills -> only the skills. Otherwise the full equipped loadout.
    const shown = cells.filter((c) => (pickW ? c.type === 'weapon' : pickS ? c.type === 'skill' : true)).map((c) => c.el);
    box.className = 'deck-panel cb-loadout' + (picking ? ' picking' : '');
    fill(box, h('h3', { text: heading }),
      live && !picking ? h('p', { class: 'lo-hint', text: 'Click a weapon or skill to use it' }) : null,
      h('div', { class: 'lo-grid' + (picking ? ' pickmode' : '') }, ...shown),
      picking ? null : h('div', { class: 'lo-foot', text: `${nm('chassis')} \u00B7 ${nm('head')} \u00B7 ${nm('legs')}` }));
  }

  renderCommands() {
    const u = this.cur, e = this.engine, mine = this.myTurn;
    const robot = !!u && e.isPlayerControlled(u);
    const ap = robot ? u.ap : 0;
    const canWeapon = mine && ap > 0 && u.weapons.some((w) => u.energy >= w.def.energy);
    const canSkill = mine && ap > 0 && u.abilities.some((a) => a.cd === 0 && u.energy >= a.def.energy);
    const armed = this.confirmEnd && mine;
    const defs = [
      ['move', 'Move', 'M', '#38c6ff', robot ? `${u.moveLeft}` : '', this.mode === 'move' && this.flyout !== 'skills', !mine || u.moveLeft < 1, 'Walk to a blue tile (free)', () => { this.flyout = null; this.setMode('move'); }],
      ['attack', 'Attack', 'A', '#ff6a5c', robot ? `${u.weapons.length}` : '', this.mode === 'weapon', !canWeapon, ap < 1 ? 'No actions left' : 'Fire a weapon at an enemy', () => this.openAttack()],
      ['skills', 'Skills', 'S', '#ffb64a', robot && u.abilities.length ? `${u.abilities.length}` : '', this.flyout === 'skills' || this.mode === 'ability', !(mine && u.abilities.length && ap > 0), u && !u.abilities.length ? 'No skill modules equipped' : 'Use a shoulder or back module skill', () => this.toggleSkills()],
      ['defend', 'Defend', 'D', '#4aa8ff', '', false, !mine || ap < 1, '+50% armor, +20 evasion, +10 energy', () => this.doDefend()],
      ['overwatch', 'Overwatch', 'O', '#ff9a3a', '', false, !mine || ap < 1, 'Ends your turn. Shoots the first enemy that moves into range', () => this.doOverwatch()],
      ['end', armed ? 'Confirm?' : 'End turn', 'E', '#5fd07a', '', armed, !mine, armed ? 'Press again to end your turn' : 'Pass to the next robot', () => this.endPress()]
    ];
    this.el.cmds.className = 'cmds' + (mine ? '' : ' locked');
    this.el.cmds.replaceChildren(...defs.map(([ic, label, k, color, badge, active, dis, title, fn]) => {
      const b = h('button', { type: 'button', class: `cmd${active ? ' on' : ''}${ic === 'end' && mine && u.ap === 0 ? ' pulse' : ''}${armed && ic === 'end' ? ' armed' : ''}`, style: `--c:${color}`, title, onclick: fn },
        icon(ic), h('span', { class: 'cl', text: label }), h('kbd', { text: k }), badge ? h('i', { class: 'bdg', text: badge }) : null);
      if (dis) b.disabled = true;
      return b;
    }));
    if (!mine) this.el.cmds.append(h('div', { class: 'lock-note', text: this.engine.result ? 'Battle over' : this.busy && u && !e.isPlayerControlled(u) ? 'Enemy turn' : 'Resolving...' }));
  }

  openAttack() {
    const u = this.cur; if (!this.myTurn) return;
    if (this.mode === 'weapon') { this.flyout = null; this.setMode('move'); return; }
    this.flyout = 'attack';
    const i = u.weapons.findIndex((w) => u.energy >= w.def.energy);
    this.setMode('weapon', i < 0 ? 0 : i);
  }

  toggleSkills() {
    if (!this.myTurn) return;
    this.flyout = this.flyout === 'skills' ? null : 'skills';
    if (this.mode !== 'move') this.setMode('move'); else this.refreshUI();   // also cancels weapon / missile targeting
  }

  endPress() {
    const u = this.cur; if (!this.myTurn) return;
    if ((u.ap > 0 || u.moveLeft > 0) && !this.confirmEnd) {
      this.confirmEnd = true; clearTimeout(this.endTimer);
      this.endTimer = setTimeout(() => { this.confirmEnd = false; this.refreshUI(); }, 2500);
      this.refreshUI(); return;
    }
    this.confirmEnd = false; clearTimeout(this.endTimer);
    this.doEnd();
  }

  renderHint() {
    const e = this.engine, cur = this.cur;
    let text = '', ic = 'info';
    if (e.result) text = e.result.win ? 'Mission complete.' : 'Mission failed.';
    else if (this.busy) text = cur && !e.isPlayerControlled(cur) ? `Enemy turn: ${cur.name}...` : 'Resolving...';
    else if (this.confirmEnd) text = 'You still have actions or movement left. Press End turn again to confirm.';
    else if (this.mode === 'weapon') text = 'Click an enemy with a red ring to fire. The number above each target is your hit chance. Change weapon in the Loadout panel or with 1 and 2. Right-click or Esc cancels.';
    else if (this.mode === 'ability') text = 'Click a target tile inside the orange area. Right-click or Esc cancels.';
    else if (this.flyout === 'skills') text = 'Pick a skill in the Loadout panel below (or press its number). Esc cancels.';
    else text = `${cur.name}'s turn. Click a blue tile to move, or use Attack, Skills, Defend and Overwatch below.${cur.ap === 0 ? ' No actions left: End turn.' : ''}`;
    this.el.hint.replaceChildren(icon(ic), h('span', { text }));
    this.el.hint.className = 'cb-hint' + (this.myTurn ? ' mine' : '');
  }

  // ---------- overlays on the map ----------
  refreshOverlay() {
    const e = this.engine, u = this.cur;
    this.overlay = { reach: new Map(), range: [], targets: [] };
    if (this.busy) return;
    if (!u || !e.isPlayerControlled(u) || e.result) return;
    if (this.mode === 'move') this.overlay.reach = e.reachable(u);
    else if (this.mode === 'weapon') {
      const w = u.weapons[this.modeIndex], r = e.weaponRange(u, w);
      for (const t of e.grid.tiles) {
        const d = manh(u, t);
        if (d >= 1 && d <= r && e.grid.los(u, t)) this.overlay.range.push(t);
      }
      this.overlay.targets = e.units.filter((t) => t.alive && t.team !== u.team && (t.kind === 'barrel' || t.team === 'enemy') && e.preview(u, w, t).inRange && e.preview(u, w, t).los);
    } else if (this.mode === 'ability') {
      const a = u.abilities[this.modeIndex];
      for (const t of e.grid.tiles) { const d = manh(u, t); if (d >= 1 && d <= a.def.range && !t.wall) this.overlay.range.push(t); }
    }
  }

  // ---------- input ----------
  tileAt(ev) {
    const r = this.el.canvas.getBoundingClientRect();
    const sx = ((ev.clientX - r.left) * CW) / r.width, sy = ((ev.clientY - r.top) * CH) / r.height;
    const u = (sx - OX) / (TW / 2), v = (sy - OY - TH / 2) / (TH / 2);
    const x = Math.round((u + v) / 2), y = Math.round((v - u) / 2);
    return this.engine && this.engine.grid.inBounds(x, y) ? { x, y } : null;
  }

  tileAt(ev) {
    const r = this.el.canvas.getBoundingClientRect();
    const sx = ((ev.clientX - r.left) * CW) / r.width, sy = ((ev.clientY - r.top) * CH) / r.height;
    const u = (sx - OX) / (TW / 2), v = (sy - OY - TH / 2) / (TH / 2);
    const x = Math.round((u + v) / 2), y = Math.round((v - u) / 2);
    return this.engine && this.engine.grid.inBounds(x, y) ? { x, y } : null;
  }

  onMove(ev) {
    if (!this.engine) return;
    this.hover = this.tileAt(ev);
    const tip = this.el.tip, e = this.engine, t = this.hover, u = this.cur;
    let view = null;
    if (t) {
      const target = e.unitAt(t.x, t.y), tile = e.grid.at(t.x, t.y);
      if (this.mode === 'weapon' && this.myTurn && target && target.alive && target.team !== u.team && target.team !== 'player') {
        const pv = e.preview(u, u.weapons[this.modeIndex], target);
        if (!pv.inRange) view = { title: target.name, note: 'Out of range' };
        else if (!pv.los) view = { title: target.name, note: 'No line of sight' };
        else view = { title: target.name, big: `${pv.hit}%`, bigClass: pv.hit >= 70 ? 'hi' : pv.hit >= 40 ? 'mid' : 'lo',
          rows: [['Damage', `${pv.dmg}${pv.shots > 1 ? ` \u00D7${pv.shots}` : ''}`], ['Crit', `${pv.crit}%`], ['Cover', pv.cover.bonus ? `-${pv.cover.bonus}` : 'none']] };
      } else if (target && target.alive) {
        view = { title: target.name, rows: [['HP', `${target.vis.hp}/${target.maxHp}`], ...(target.kind === 'robot' ? [['Armor', Math.round(e.armorOf(target))], ['Evasion', e.evasionOf(target)]] : [])], note: 'Click to inspect' };
      } else if (tile.hazard) view = { title: e.biome.hazards.find((hz) => hz.id === tile.hazard).label, note: 'Hurts units that end their turn here' };
      else if (tile.cover) view = { title: tile.cover === 'full' ? 'Heavy cover' : 'Light cover', note: tile.cover === 'full' ? '+40 defence for adjacent units' : '+20 defence for adjacent units' };
      else if (tile.wall) view = { title: 'Wall', note: 'Blocks movement and line of sight' };
    }
    if (view) {
      tip.hidden = false;
      fill(tip, h('div', { class: 'tt-name', text: view.title }), view.big ? h('div', { class: `tt-big ${view.bigClass}`, text: view.big }) : null,
        ...(view.rows || []).map(([l, v]) => h('div', { class: 'tt-row' }, h('span', { text: l }), h('b', { text: String(v) }))), view.note ? h('div', { class: 'tt-note', text: view.note }) : null);
      const sr = this.el.canvas.parentElement.getBoundingClientRect();
      tip.style.left = `${Math.max(4, Math.min(ev.clientX - sr.left + 16, sr.width - 170))}px`;
      tip.style.top = `${Math.max(4, Math.min(ev.clientY - sr.top + 16, sr.height - 120))}px`;
    } else tip.hidden = true;
  }

  onClick(ev) {
    if (!this.engine) return;
    const t = this.tileAt(ev); if (!t) return;
    const e = this.engine, u = this.cur, target = e.unitAt(t.x, t.y);
    if (!this.myTurn) { this.inspect = target && target.alive && target !== u ? target : null; this.refreshUI(); return; }
    if (this.mode === 'move') {
      const node = this.overlay.reach.get(key(t.x, t.y));
      if (node && node.cost > 0) this.doMove(e.grid.path(this.overlay.reach, t.x, t.y));
      else if (target && target.alive) { this.inspect = this.inspect === target || target === u ? null : target; this.refreshUI(); }
    } else if (this.mode === 'weapon') {
      const w = u.weapons[this.modeIndex];
      if (target && target.alive && target.team !== u.team && target.team !== 'player' && e.preview(u, w, target).canFire) this.doAttack(this.modeIndex, target);
      else { this.flyout = null; this.setMode('move'); }
    } else if (this.mode === 'ability') {
      if (this.overlay.range.some((r) => r.x === t.x && r.y === t.y)) this.doAbility(this.modeIndex, t);
      else { this.flyout = null; this.setMode('move'); }
    }
  }

  onKey(ev) {
    if (!this.running || this.root.hidden || !this.engine) return;
    if (!this.el.overlay.hidden) return;
    const k = ev.key.toLowerCase();
    if (k === 'escape') { this.flyout = null; this.inspect = null; this.confirmEnd = false; this.setMode('move'); return; }
    if (!this.myTurn) return;
    const u = this.cur;
    if (/^[1-9]$/.test(k)) {
      const i = +k - 1;
      if (i < u.weapons.length) { if (u.ap > 0 && u.energy >= u.weapons[i].def.energy) { this.flyout = 'attack'; this.setMode('weapon', i); } }
      else {
        const a = u.abilities[i - u.weapons.length];
        if (a && u.ap > 0 && a.cd === 0 && u.energy >= a.def.energy) { if (a.def.kind === 'missile') { this.flyout = 'skills'; this.setMode('ability', i - u.weapons.length); } else this.doAbility(i - u.weapons.length); }
      }
    } else if (k === 'm') { this.flyout = null; this.setMode('move'); }
    else if (k === 'a' && u.ap > 0) this.openAttack();
    else if (k === 's' && u.ap > 0) this.toggleSkills();
    else if (k === 'd' && u.ap > 0) this.doDefend();
    else if (k === 'o' && u.ap > 0) this.doOverwatch();
    else if (k === 'e' || k === 'enter') this.endPress();
  }

  // ---------- rendering ----------
  buildFloor() {
    const e = this.engine, b = e.biome;
    const c = document.createElement('canvas'); c.width = CW; c.height = CH;
    const x = c.getContext('2d');
    for (let y = 0; y < CH; y++) {
      const k = y / CH, a = parseInt(b.sky[0].slice(1), 16), z = parseInt(b.sky[1].slice(1), 16);
      const mix = (s) => Math.round(((a >> s) & 255) * (1 - k) + ((z >> s) & 255) * k);
      R(x, 0, y, CW, 1, `rgb(${mix(16)},${mix(8)},${mix(0)})`);
    }
    for (const t of e.grid.tiles) {
      const p = proj(t.x, t.y);
      diamond(x, p.x, p.y, (t.x + t.y) % 2 ? b.floorA : b.floorB);
      if (t.y === e.grid.h - 1 || t.x === e.grid.w - 1) {            // slab edge so the map looks solid
        const hw = TW / 2, hh = TH / 2;
        for (let i = 0; i < hw; i++) {
          if (t.y === e.grid.h - 1) R(x, p.x - hw + i, p.y + Math.round((i * hh) / hw), 1, 12, shade(b.floorA, 0.45));
          if (t.x === e.grid.w - 1) R(x, p.x + i, p.y + hh - Math.round((i * hh) / hw), 1, 12, shade(b.floorA, 0.3));
        }
      }
    }
    this.floorCanvas = c;
  }

  chest(u) { const p = proj(u.vis.x, u.vis.y); return { x: p.x + u.vis.ox, y: p.y - (u.kind === 'robot' ? 22 : 12) + u.vis.oy }; }
  feet(u) { const p = proj(u.vis.x, u.vis.y); return { x: p.x, y: p.y + 6 }; }
  float(x, y, text, color = '#fff', size = 10) { this.floats.push({ x, y, text, color, size, t0: performance.now(), life: 1000 }); }
  showBanner(text) { this.banner = { text, t0: performance.now(), life: 1100 }; }

  tick(t) {
    if (!this.engine || !this.running) return;
    const dt = Math.min(0.05, Math.max(0, t - this.lastT)); this.lastT = t;
    const now = performance.now();
    for (const u of this.engine.units) {
      const v = u.vis; if (!v) continue;
      if (v.tween) {
        const k = Math.min(1, (now - v.tween.t0) / v.tween.dur), e2 = ease(k);
        v.x = v.tween.fx + (v.tween.tx - v.tween.fx) * e2; v.y = v.tween.fy + (v.tween.ty - v.tween.fy) * e2;
        if (k >= 1) v.tween = null;
      }
      if (v.flash > 0) v.flash = Math.max(0, v.flash - dt * 4);
    }
    this.trackVisuals(now);
    this.updateGauges(t, dt);
    this.flash = Math.max(0, this.flash - dt * 3.5);
    this.fx.update(dt);
    this.fx.ambient(this.engine.biome.ambient, dt);
    this.shake *= 0.88; if (this.shake < 0.2) this.shake = 0;
    this.draw(t, now);
  }

  // Reads visual state only. Drives the HUD gauges for whichever unit the card is showing.
  updateGauges(t, dt) {
    const u = this.shown;
    if (!u || !u.vis) return;
    const v = u.vis, f = v.hp / Math.max(1, u.maxHp), st = hpState(f);
    this.hpGauge.set(v.hp, u.maxHp, u.id); this.hpGauge.draw(t, dt);
    const hpTxt = `${v.hp} / ${u.maxHp}`;
    if (this._hpTxt !== hpTxt) { this._hpTxt = hpTxt; this.el.hpTxt.textContent = hpTxt; }
    if (this._hpSt !== st) { this._hpSt = st; this.el.hpState.textContent = st === 'nominal' ? 'Nominal' : st === 'damaged' ? 'Damaged' : 'Critical'; this.el.hpState.className = `gs ${st}`; }
    if (u.maxEnergy) {
      this.enGauge.set(v.energy, u.maxEnergy, u.id); this.enGauge.draw(t, dt);
      const enTxt = `${v.energy} / ${u.maxEnergy}`;
      if (this._enTxt !== enTxt) { this._enTxt = enTxt; this.el.enTxt.textContent = enTxt; }
      const es = v.energy / u.maxEnergy < 0.2 ? 'low' : 'ok';
      if (this._enSt !== es) { this._enSt = es; this.el.enState.textContent = es === 'low' ? 'Low power' : 'Online'; this.el.enState.className = `gs en-${es}`; }
    }
  }

  // Watches visual HP / energy for changes and asks Matter.js for effects. Gameplay is never touched.
  trackVisuals(now) {
    for (const u of this.engine.units) {
      const v = u.vis; if (!v || v.gone) continue;
      if (v._hp === undefined) { v._hp = v.hp; v._en = v.energy; }
      if (v.hp < v._hp) { v.hpFrom = v._hp; v.hpLossAt = now; }
      if (u.maxEnergy && v.energy - v._en >= 5) { v.pulseAt = now; const c = this.chest(u); this.fx.energyPulse(c.x, c.y); }
      v._hp = v.hp; v._en = v.energy;
      if (u.kind === 'robot' && u.alive && v.hp > 0 && v.hp / u.maxHp < 0.3 && now > (v.nextWarn || 0)) {
        v.nextWarn = now + 420 + Math.random() * 520;
        const c = this.chest(u); this.fx.lowHp(c.x, c.y - 4);
      }
    }
  }

  draw(t, now) {
    const ctx = this.ctx, e = this.engine, b = e.biome;
    ctx.save();
    if (this.shake) ctx.translate((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake);
    ctx.drawImage(this.floorCanvas, 0, 0);

    const pulse = 0.5 + 0.5 * Math.sin(t * 3);
    // zones, hazards
    for (const tile of e.grid.tiles) {
      const p = proj(tile.x, tile.y);
      if (tile.zone === 'capture') { ctx.globalAlpha = 0.18 + pulse * 0.1; diamond(ctx, p.x, p.y, '#38c6ff'); ctx.globalAlpha = 0.9; diamondOutline(ctx, p.x, p.y, '#38c6ff'); ctx.globalAlpha = 1; }
      if (tile.zone === 'extract') { ctx.globalAlpha = 0.16 + pulse * 0.08; diamond(ctx, p.x, p.y, '#5fd07a'); ctx.globalAlpha = 0.9; diamondOutline(ctx, p.x, p.y, '#5fd07a'); ctx.globalAlpha = 1; }
      if (tile.hazard) {
        const hz = b.hazards.find((z) => z.id === tile.hazard);
        ctx.globalAlpha = 0.28 + pulse * 0.2; diamond(ctx, p.x, p.y, hz.color, 0.85); ctx.globalAlpha = 1;
        for (let i = 0; i < 3; i++) R(ctx, p.x - 6 + i * 6, p.y - 1 + (i % 2) * 3, 2, 2, hz.color);
      }
    }
    // movement / range overlays
    const ov = this.overlay;
    ctx.globalAlpha = 0.3;
    for (const n of ov.reach.values()) if (n.cost > 0) { const p = proj(n.x, n.y); diamond(ctx, p.x, p.y, '#3b9bff', 0.92); }
    for (const tt of ov.range) { const p = proj(tt.x, tt.y); diamond(ctx, p.x, p.y, this.mode === 'ability' ? '#ff9a3a' : '#ff4a4a', 0.92); }
    ctx.globalAlpha = 1;
    for (const n of ov.reach.values()) if (n.cost > 0) { const p = proj(n.x, n.y); diamondOutline(ctx, p.x, p.y, 'rgba(120,190,255,.8)', 0.92); }
    if (this.hover && this.mode === 'move' && ov.reach.has(key(this.hover.x, this.hover.y)) && ov.reach.get(key(this.hover.x, this.hover.y)).cost > 0) {
      for (const s of e.grid.path(ov.reach, this.hover.x, this.hover.y)) { const p = proj(s.x, s.y); R(ctx, p.x - 2, p.y - 2, 4, 4, '#ffffff'); }
    }
    if (this.hover && this.myTurn) { const p = proj(this.hover.x, this.hover.y); diamondOutline(ctx, p.x, p.y, 'rgba(255,255,255,.8)'); }
    const cur = this.cur;
    if (cur && cur.vis && !this.engine.result) { const p = proj(cur.vis.x, cur.vis.y); ctx.globalAlpha = 0.6 + pulse * 0.4; diamondOutline(ctx, p.x, p.y, cur.team === 'player' ? '#ffd34d' : '#ff8a5c', 1.02); ctx.globalAlpha = 1; }

    // depth-sorted objects
    const objs = [];
    for (const tile of e.grid.tiles) {
      if (tile.wall) objs.push({ d: tile.x + tile.y, f: () => this.drawBlock(tile, 'wall') });
      else if (tile.cover) objs.push({ d: tile.x + tile.y, f: () => this.drawBlock(tile, tile.cover) });
      if (tile.item) objs.push({ d: tile.x + tile.y, f: () => this.drawItem(tile, t) });
    }
    for (const u of e.units) if (u.vis && !u.vis.gone) objs.push({ d: u.vis.x + u.vis.y + 0.01, f: () => this.drawUnit(u, t) });
    objs.sort((a, c) => a.d - c.d);
    for (const o of objs) o.f();

    // target rings in attack mode
    if (this.mode === 'weapon') for (const tg of ov.targets) {
      const p = proj(tg.vis.x, tg.vis.y); ctx.globalAlpha = 0.6 + pulse * 0.4; diamondOutline(ctx, p.x, p.y, '#ff3b3b', 1.05); ctx.globalAlpha = 1;
      if (cur && cur.weapons[this.modeIndex]) {
        const pv = e.preview(cur, cur.weapons[this.modeIndex], tg);
        this.drawTag(ctx, p.x, p.y - (tg.kind === 'robot' ? 66 : 44), `${pv.hit}%${pv.cover.bonus ? ' \u25A3' : ''}`, pv.hit >= 70 ? '#5fd07a' : pv.hit >= 40 ? '#ffd34d' : '#ff6a5c');
      }
    }
    if (this.hover && this.mode === 'move' && this.myTurn) {
      const hn = ov.reach.get(key(this.hover.x, this.hover.y));
      if (hn && hn.cost > 0) { const p = proj(this.hover.x, this.hover.y); this.drawTag(ctx, p.x, p.y - 4, `${hn.cost}`, '#7fb8ff'); }
    }

    this.drawProjectiles(ctx, now);
    this.fx.draw(ctx);
    for (const f of this.floats) {
      const k = (now - f.t0) / f.life; if (k >= 1) continue;
      ctx.globalAlpha = 1 - k * k; ctx.font = `bold ${f.size}px Bahnschrift, "Segoe UI", sans-serif`; ctx.textAlign = 'center';
      ctx.lineWidth = 3; ctx.strokeStyle = '#000'; ctx.strokeText(f.text, f.x, f.y - k * 22); ctx.fillStyle = f.color; ctx.fillText(f.text, f.x, f.y - k * 22);
    }
    this.floats = this.floats.filter((f) => now - f.t0 < f.life);
    ctx.globalAlpha = 1;
    if (this.banner) {
      const k = (now - this.banner.t0) / this.banner.life;
      if (k < 1) {
        ctx.globalAlpha = k < 0.2 ? k / 0.2 : 1 - (k - 0.2) / 0.8; ctx.fillStyle = 'rgba(8,12,18,.7)'; ctx.fillRect(0, CH / 2 - 60, CW, 44);
        ctx.font = 'bold 22px Bahnschrift, "Segoe UI", sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#fff'; ctx.fillText(this.banner.text, CW / 2, CH / 2 - 30); ctx.globalAlpha = 1;
      } else this.banner = null;
    }
    if (this.flash > 0) { ctx.globalAlpha = this.flash * 0.28; ctx.fillStyle = '#fff3c0'; ctx.fillRect(0, 0, CW, CH); ctx.globalAlpha = 1; }
    ctx.restore();
  }

  drawTag(ctx, x, y, text, color) {
    ctx.font = 'bold 10px Bahnschrift, "Segoe UI", sans-serif'; ctx.textAlign = 'center';
    const w = Math.ceil(ctx.measureText(text).width) + 10;
    R(ctx, x - w / 2 - 1, y - 8, w + 2, 15, color); R(ctx, x - w / 2, y - 7, w, 13, 'rgba(8,12,18,.92)');
    ctx.fillStyle = color; ctx.fillText(text, x, y + 3);
  }

  drawBlock(tile, kind) {
    const ctx = this.ctx, b = this.engine.biome, p = proj(tile.x, tile.y);
    if (kind === 'wall') { cuboid(ctx, p.x, p.y, 30, b.wall); R(ctx, p.x - 12, p.y - 28, 24, 1, shade(b.wall, 1.25)); for (let i = 0; i < 3; i++) R(ctx, p.x - 18 + i * 12, p.y - 10 + i * 2, 4, 2, shade(b.wall, 0.6)); }
    else if (kind === 'full') { cuboid(ctx, p.x, p.y, 18, b.coverFull, 0.82); R(ctx, p.x - 8, p.y - 12, 16, 2, shade(b.coverFull, 1.4)); R(ctx, p.x - 8, p.y - 7, 16, 1, shade(b.coverFull, 0.5)); }
    else cuboid(ctx, p.x, p.y, 9, b.coverHalf, 0.7);
  }

  drawItem(tile, t) {
    const ctx = this.ctx, p = proj(tile.x, tile.y), bob = Math.round(Math.sin(t * 3) * 2);
    ctx.globalAlpha = 0.25 + 0.15 * Math.sin(t * 4); ctx.fillStyle = '#ffd34d'; ctx.beginPath(); ctx.arc(p.x, p.y - 12 + bob, 12, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
    for (let j = 0; j < 9; j++) { const w = (j < 5 ? j + 1 : 9 - j) * 2; R(ctx, p.x - w / 2, p.y - 20 + bob + j, w, 1, j < 4 ? '#fff1b0' : '#e0a92f'); }
  }

  drawUnit(u, t) {
    const ctx = this.ctx, v = u.vis, p = proj(v.x, v.y), x = Math.round(p.x + v.ox), y = Math.round(p.y + v.oy);
    ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.beginPath(); ctx.ellipse(x, y + 4, 15, 5, 0, 0, 7); ctx.fill();
    if (u.kind === 'robot') {
      diamondOutline(ctx, p.x, p.y, u.team === 'player' ? 'rgba(80,170,255,.9)' : 'rgba(255,90,90,.9)', 0.75);
      const snap = this.unitSnap(u), bob = Math.round(Math.sin(t * 1.6 + u.x) * 0.8);
      const draw = () => { if (v.flip) { ctx.save(); ctx.translate(x, 0); ctx.scale(-1, 1); ctx.drawImage(snap, 0, 0, 96, 96, -24, y - 42 + bob, 48, 48); ctx.restore(); } else ctx.drawImage(snap, 0, 0, 96, 96, x - 24, y - 42 + bob, 48, 48); };
      draw();
      if (v.flash > 0) { ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = v.flash * 0.7; draw(); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; }
    } else this.drawProp(u, x, y, t);
    // armor plates + capacitor cells (see StatusGauges.js), then status markers
    const w = 31, hx = x - 15, hy = y - (u.kind === 'robot' ? 56 : 38);
    if (u.kind !== 'barrel') drawOverhead(ctx, x, hy, u, v, performance.now());
    let mx = hx;
    for (const [on, col] of [[u.fx.defend, '#4aa8ff'], [u.fx.overwatch, '#ffb64a'], [u.fx.burn, '#ff6a2a'], [u.fx.shield > 0, '#9fe3ff'], [u.fx.aim > 0, '#ffd34d']]) if (on) { R(ctx, mx, hy - 6, 4, 3, col); mx += 5; }
    if (u.boss) R(ctx, hx + w - 4, hy - 6, 4, 3, '#ff3b3b');
    if (this.engine.obj.carrier === u.id) R(ctx, x - 3, y - 62, 6, 6, '#ffd34d');
  }

  drawProp(u, x, y, t) {
    const ctx = this.ctx, b = this.engine.biome;
    if (u.kind === 'barrel') {
      R(ctx, x - 7, y - 16, 14, 18, shade(b.barrel, 0.55)); R(ctx, x - 6, y - 16, 12, 17, b.barrel); R(ctx, x - 6, y - 16, 3, 17, shade(b.barrel, 1.25));
      R(ctx, x - 7, y - 11, 14, 2, shade(b.barrel, 0.5)); R(ctx, x - 7, y - 4, 14, 2, shade(b.barrel, 0.5)); R(ctx, x - 7, y - 17, 14, 2, shade(b.barrel, 1.3));
      if (Math.floor(t * 2) % 2) R(ctx, x - 1, y - 9, 3, 3, '#ffe35c'); else R(ctx, x - 1, y - 9, 3, 3, '#7a2a10');
    } else if (u.kind === 'asset') {
      R(ctx, x - 11, y - 6, 22, 9, '#1a222c'); R(ctx, x - 11, y - 6, 22, 2, '#34445a');
      R(ctx, x - 7, y - 30, 14, 26, '#16303c'); R(ctx, x - 7, y - 30, 3, 26, '#2a5568');
      ctx.globalAlpha = 0.5 + 0.3 * Math.sin(t * 3); R(ctx, x - 3, y - 26, 6, 18, '#6bd6ff'); ctx.globalAlpha = 1;
    } else if (u.kind === 'vip') {
      R(ctx, x - 5, y - 8, 3, 9, '#6a7686'); R(ctx, x + 2, y - 8, 3, 9, '#6a7686');
      R(ctx, x - 6, y - 20, 12, 13, '#d9d4c0'); R(ctx, x - 6, y - 20, 12, 2, '#fff'); R(ctx, x - 5, y - 28, 10, 8, '#9fb4cc'); R(ctx, x - 3, y - 25, 6, 2, '#0a1018');
      R(ctx, x + 4, y - 31, 1, 4, '#6bd6ff'); if (Math.floor(t * 3) % 2) R(ctx, x + 3, y - 33, 3, 3, '#6bd6ff');
    }
  }

  drawProjectiles(ctx, now) {
    const p = this.proj;
    if (p) {
      const k = Math.min(1, (now - p.t0) / p.dur);
      const x = p.from.x + (p.to.x - p.from.x) * k, y = p.from.y + (p.to.y - p.from.y) * k - (p.arc ? Math.sin(k * Math.PI) * p.arc : 0);
      const col = { bullet: '#ffe08a', shell: '#ff9a3a', plasma: '#7fe3ff', missile: '#ffffff', flame: '#ff7a3a' }[p.kind] || '#fff';
      const size = { bullet: 2, shell: 4, plasma: 5, missile: 3, flame: 3 }[p.kind] || 2;
      if (p.kind === 'plasma') { ctx.globalAlpha = 0.4; ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, 7, 0, 7); ctx.fill(); ctx.globalAlpha = 1; }
      R(ctx, x - size / 2, y - size / 2, size, size, col);
      if (p.kind === 'missile') this.fx.spark(x, y, 0, 0.3, { color: '#ffb347', life: 0.4 });
      if (p.kind === 'flame') this.fx.spark(x, y, Math.random() - 0.5, -0.6, { color: '#ff9a3a', life: 0.4, size: 2 });
    }
    for (const bm of this.beams) {
      const k = (now - bm.t0) / bm.life; if (k >= 1) continue;
      ctx.globalAlpha = 1 - k; ctx.strokeStyle = bm.color; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(bm.a.x, bm.a.y); ctx.lineTo(bm.b.x, bm.b.y); ctx.stroke();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.stroke(); ctx.globalAlpha = 1;
    }
    this.beams = this.beams.filter((b) => now - b.t0 < b.life);
  }

  // ---------- event playback ----------
  async shoot(kind, from, to, floorY, dir) {
    const dur = { bullet: 80, shell: 170, plasma: 150, beam: 70, flame: 160, missile: 400 }[kind] || 100;
    if (kind === 'beam') this.beams.push({ a: from, b: to, t0: performance.now(), life: 160, color: '#7fe3ff' });
    else this.proj = { from, to, kind, t0: performance.now(), dur, arc: kind === 'missile' ? 46 : 0 };
    if (kind === 'bullet' || kind === 'shell') this.fx.casing(from.x, from.y, floorY, -dir);
    await sleep(dur);
    this.proj = null;
  }

  impact(t, shot, pt, dir) {
    if (shot.hit) {
      t.vis.hp = shot.hpAfter; t.vis.flash = 1;
      this.fx.hit(pt.x, pt.y, { color: shot.crit ? '#fff1a0' : '#ffd36b', n: shot.crit ? 14 : 8, dir, floorY: pt.y + 18 });
      if (shot.absorbed) this.float(pt.x, pt.y - 18, 'Shield', '#9fe3ff', 9);
      this.float(pt.x + 4, pt.y - 10, shot.dmg > 0 ? `${shot.dmg}${shot.crit ? '!' : ''}` : '0', shot.crit ? '#ffd34d' : '#ffffff', shot.crit ? 14 : 11);
      this.shake = Math.max(this.shake, shot.crit ? 5 : 2.5);
      this.fx.impact(pt.x, pt.y, dir, shot.crit ? '#ffd34d' : '#ffb347', pt.y + 18, !!shot.crit);
      if (shot.crit) { this.fx.crit(pt.x, pt.y, pt.y + 18); this.flash = 1; this.float(pt.x, pt.y - 30, 'CRITICAL', '#ffd34d', 10); }
    } else {
      this.float(pt.x, pt.y - 10, 'Miss', '#aab4c0', 9);
      this.fx.spark(pt.x + 10 * dir, pt.y + 8, dir, -1.5, { color: '#aab4c0', life: 0.3 });
    }
  }

  async play(ev) {
    const e = this.engine, U = (id) => e.byId.get(id), now = () => performance.now();
    switch (ev.t) {
      case 'round': this.log(`Round ${ev.round}`, 'round'); this.showBanner(`Round ${ev.round}`); await sleep(420); break;
      case 'turn': { const u = U(ev.unit); u.vis.energy = ev.energyAfter; await sleep(u.team === 'player' ? 60 : 160); break; }
      case 'move': {
        const u = U(ev.unit), dxs = ev.to.x - ev.from.x - (ev.to.y - ev.from.y);
        u.vis.flip = dxs < 0;
        u.vis.tween = { fx: ev.from.x, fy: ev.from.y, tx: ev.to.x, ty: ev.to.y, t0: now(), dur: 120 };
        const f = this.feet(u); if (Math.random() < 0.6) this.fx.puff(f.x, f.y);
        await sleep(125); break;
      }
      case 'attack': {
        const a = U(ev.attacker), t = U(ev.target);
        const pa = this.chest(a), pt = this.chest(t), dir = pt.x >= pa.x ? 1 : -1;
        a.vis.flip = dir < 0;
        let name = ev.overwatch ? `${a.name} (overwatch)` : a.name;
        if (ev.fx === 'melee') {
          a.vis.ox = dir * 12; await sleep(90);
          for (const s of ev.shots) { this.impact(t, s, pt, dir); }
          a.vis.ox = 0; await sleep(120);
        } else {
          for (const s of ev.shots) {
            this.fx.muzzle(pa.x + dir * 12, pa.y - 2, dir, -0.2, ev.fx === 'plasma' || ev.fx === 'beam' ? '#7fe3ff' : '#ffe08a');
            await this.shoot(ev.fx, { x: pa.x + dir * 12, y: pa.y - 2 }, pt, pa.y + 22, dir);
            this.impact(t, s, pt, dir);
            await sleep(ev.shots.length > 1 ? 70 : 150);
          }
        }
        a.vis.energy = ev.energyAfter;
        const hits = ev.shots.filter((s) => s.hit), total = hits.reduce((n, s) => n + s.dmg, 0);
        this.log(hits.length ? `${name} hits ${t.name} with ${ev.wname}: ${total} damage${hits.some((s) => s.crit) ? ' (critical)' : ''}.` : `${name} misses ${t.name} (${ev.hit}% chance).`, a.team === 'player' ? 'good' : 'bad');
        await sleep(120); break;
      }
      case 'ability': {
        const u = U(ev.unit), pu = this.chest(u);
        this.float(pu.x, pu.y - 26, ev.name, '#ffd34d', 10);
        if (ev.kind === 'missile') {
          const tp = proj(ev.tile.x, ev.tile.y), to = { x: tp.x, y: tp.y - 6 };
          this.fx.muzzle(pu.x, pu.y - 6, 0, -1, '#ffffff');
          await this.shoot('missile', pu, to, pu.y + 20, 1);
          this.fx.explosion(to.x, to.y, tp.y + 8, 1.1); this.shake = 6;
          for (const hit of ev.hits) { const t = U(hit.unit); t.vis.hp = hit.hpAfter; t.vis.flash = 1; const ct = this.chest(t); this.float(ct.x, ct.y - 10, `${hit.dmg}`, '#fff', 11); }
          await sleep(250);
        } else {
          if (ev.heal) { this.fx.heal(pu.x, pu.y); u.vis.hp = ev.hpAfter; this.float(pu.x, pu.y - 12, `+${ev.heal} HP`, '#7dffa0', 10); }
          if (ev.gainEnergy) { this.fx.heal(pu.x, pu.y); this.float(pu.x, pu.y - 12, `+${ev.gainEnergy} energy`, '#6bd6ff', 10); }
          if (ev.bonusMove) this.float(pu.x, pu.y - 12, `+${ev.bonusMove} move`, '#ffffff', 10);
          await sleep(320);
        }
        u.vis.energy = ev.energyAfter;
        this.log(`${u.name} uses ${ev.name}.`, u.team === 'player' ? 'good' : 'bad'); break;
      }
      case 'defend': { const u = U(ev.unit), p = this.chest(u); u.vis.energy = ev.energyAfter; this.float(p.x, p.y - 22, 'Defend', '#4aa8ff', 10); this.log(`${u.name} defends.`); await sleep(260); break; }
      case 'overwatch': { const u = U(ev.unit), p = this.chest(u); this.float(p.x, p.y - 22, 'Overwatch', '#ffb64a', 10); this.log(`${u.name} goes on overwatch.`); await sleep(260); break; }
      case 'explosion': { const p = proj(ev.x, ev.y); this.fx.explosion(p.x, p.y - 8, p.y + 8, 1.2); this.shake = 8; this.log('An explosive barrel detonates.', 'bad'); await sleep(280); break; }
      case 'blast': { const t = U(ev.unit); t.vis.hp = ev.hpAfter; t.vis.flash = 1; const p = this.chest(t); this.float(p.x, p.y - 10, `${ev.dmg}`, '#ff9a3a', 12); await sleep(80); break; }
      case 'hazard': {
        const t = U(ev.unit), p = this.chest(t); t.vis.hp = ev.hpAfter; t.vis.energy = ev.energyAfter; t.vis.flash = 0.6;
        this.float(p.x, p.y - 10, ev.dmg ? `${ev.label} -${ev.dmg}` : `${ev.label} -${ev.energyLoss} energy`, '#ff9a3a', 9);
        this.log(`${t.name} is hurt by ${ev.label.toLowerCase()}.`, t.team === 'player' ? 'bad' : 'good'); await sleep(260); break;
      }
      case 'dot': { const t = U(ev.unit), p = this.chest(t); t.vis.hp = ev.hpAfter; t.vis.flash = 0.6; this.float(p.x, p.y - 10, `${ev.label} -${ev.dmg}`, '#ff6a2a', 9); this.fx.smoke(p.x, p.y - 10, { n: 2, size: 2, color: '90,60,40' }); await sleep(220); break; }
      case 'status': { const t = U(ev.unit), p = this.chest(t); this.float(p.x, p.y - 26, ev.text, '#ffb64a', 9); await sleep(120); break; }
      case 'death': {
        const u = U(ev.unit), p = proj(u.vis.x, u.vis.y);
        u.vis.hp = 0; u.vis.gone = true;
        if (u.kind === 'robot') {
          this.fx.explosion(p.x, p.y - 20, p.y + 6, 0.9);
          const sprites = [];
          for (const s of ['head', 'armL', 'armR', 'shoulderL', 'shoulderR', 'back', 'legs']) { const part = u.robot.part(s); if (part) sprites.push(this.renderer.getSprite(part, s.endsWith('L'))); }
          this.fx.scatter(p.x, p.y - 24, p.y + 6, sprites.sort(() => Math.random() - 0.5).slice(0, 5));
          this.shake = 7; this.log(`${u.name} is destroyed.`, u.team === 'player' ? 'bad' : 'kill'); await sleep(380);
        } else if (u.kind !== 'barrel') { this.fx.explosion(p.x, p.y - 14, p.y + 6, 1); this.shake = 6; this.log(`${u.name} is destroyed.`, 'bad'); await sleep(300); }
        break;
      }
      case 'objective': this.log(ev.text, 'obj'); this.showBanner(ev.text.length > 46 ? ev.text.slice(0, 44) + '...' : ev.text); await sleep(450); break;
      case 'end': this.log(ev.win ? `Victory: ${ev.reason}` : `Defeat: ${ev.reason}`, ev.win ? 'good' : 'bad'); await sleep(250); break;
      default: break;
    }
  }
}
