// CombatScene.js - the tactical battle screen: isometric Canvas rendering, mouse/keyboard input, HUD,
// playback of engine events as animations, Matter.js effects, and the end-of-mission result.
import { h } from './dom.js';
import { CombatEngine } from './CombatEngine.js';
import { PhysicsFX } from './PhysicsFX.js';
import { rollRewards, applyRewards } from './Rewards.js';
import { key, manh } from './Grid.js';

const CW = 640, CH = 400, TW = 48, TH = 24, OX = 320, OY = 70;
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
    this.el = {
      canvas: h('canvas', { width: CW, height: CH, 'aria-label': 'Tactical battlefield' }),
      tip: h('div', { class: 'cb-tip', hidden: '' }),
      hint: h('div', { class: 'cb-hint' }),
      order: h('ol', { class: 'cb-order' }),
      unit: h('div', { class: 'cb-unit' }),
      actions: h('div', { class: 'cb-actions' }),
      log: h('ul', { class: 'cb-log' }),
      mission: h('div', { class: 'cb-mission' }),
      objective: h('div', { class: 'cb-objective' }),
      overlay: h('div', { class: 'cb-overlay', hidden: '' })
    };
    this.ctx = this.el.canvas.getContext('2d');
    this.ctx.imageSmoothingEnabled = false;
    this.el.canvas.addEventListener('mousemove', (e) => this.onMove(e));
    this.el.canvas.addEventListener('mouseleave', () => { this.hover = null; this.el.tip.hidden = true; });
    this.el.canvas.addEventListener('click', (e) => this.onClick(e));
    window.addEventListener('keydown', (e) => this.onKey(e));

    this.root.replaceChildren(
      h('div', { class: 'cb-top' },
        this.el.mission, this.el.objective,
        h('div', { class: 'cb-top-btns' },
          h('button', { type: 'button', text: 'How to play', onclick: () => this.showHelp(true) }),
          h('button', { type: 'button', class: 'danger', text: 'Retreat', onclick: () => this.retreat() }))),
      h('div', { class: 'cb-grid' },
        h('aside', { class: 'panel cb-left' }, h('h2', { text: 'Turn order' }), h('p', { class: 'hint', text: 'Top of the list acts now.' }), this.el.order),
        h('section', { class: 'cb-center' },
          h('div', { class: 'cb-stage' }, this.el.canvas, this.el.tip),
          this.el.hint),
        h('aside', { class: 'panel cb-right' }, this.el.unit, this.el.actions, h('h3', { text: 'Battle log' }), this.el.log)),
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
    this.log(`Mission start: ${mission.name}.`);
    this.refreshUI();
    this.resolve(true);
    let seen = false;
    try { seen = localStorage.getItem('hw_seen_help') === '1'; } catch (e) { /* ignore */ }
    if (!seen) this.showHelp(false);
  }

  stop() { this.running = false; }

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
    this.mode = 'move';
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
        step(1, 'Turns', 'Robots act one at a time. The list on the left shows the order. When your robot is highlighted, it is your turn.'),
        step(2, 'Move', 'Blue tiles show where you can walk. Click one. Moving is free but limited by the Movement stat.'),
        step(3, 'Attack', 'Press a weapon button, then click a red-ringed enemy. The hit chance and damage are shown first. Cover next to the target lowers your chance.'),
        step(4, 'Actions', 'Each turn you get 2 actions. Attack, Ability, Defend and Overwatch cost 1 each. Overwatch fires at the first enemy that moves into view.'),
        step(5, 'Energy', 'Weapons and abilities use energy. You regain some every turn, and Defend restores more.'),
        step(6, 'Win', 'Complete the objective shown at the top. Explosive barrels hurt everything next to them, so shoot them when enemies are close.')),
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

  refreshUI() {
    const e = this.engine;
    if (!e) return;
    this.el.mission.replaceChildren(h('b', { text: this.mission.name }), h('span', { text: `${this.mission.typeName} \u00B7 ${this.mission.biomeName} \u00B7 Difficulty ${this.mission.difficulty}` }));
    this.el.objective.textContent = `Objective: ${this.objectiveText()}`;

    // turn order
    this.el.order.replaceChildren(...e.turnOrder().slice(0, 10).map((u, i) => {
      const c = h('canvas', { width: 96, height: 96, class: 'mini-portrait' });
      if (u.robot) c.getContext('2d').drawImage(this.unitSnap(u), 0, 0);
      return h('li', { class: `ord ${u.team}${i === 0 ? ' now' : ''}` }, c,
        h('div', {}, h('div', { class: 'on', text: u.name }), this.bar(u.vis.hp, u.maxHp, u.team === 'player' ? '#4aa8ff' : '#ff5d5d')));
    }));

    const cur = this.cur;
    this.renderUnitPanel(cur);
    this.renderActions(cur);

    // hint
    let hint = '';
    if (e.result) hint = e.result.win ? 'Mission complete.' : 'Mission failed.';
    else if (this.busy) hint = cur && !e.isPlayerControlled(cur) ? `Enemy turn: ${cur.name}...` : 'Resolving...';
    else if (this.mode === 'weapon') hint = 'Click an enemy with a red ring to fire. Click anywhere else to cancel.';
    else if (this.mode === 'ability') hint = 'Click a target tile inside the orange area. Click elsewhere to cancel.';
    else hint = `Your turn: ${cur.name}. Click a blue tile to move, or choose a weapon on the right to attack. ${cur.ap === 0 ? 'No actions left: press End turn.' : ''}`;
    this.el.hint.textContent = hint;
    this.el.hint.className = 'cb-hint' + (this.myTurn ? ' mine' : '');
  }

  renderUnitPanel(u) {
    if (!u) { this.el.unit.replaceChildren(); return; }
    const chips = [];
    const f = u.fx;
    if (f.defend) chips.push('Defending'); if (f.overwatch) chips.push('Overwatch');
    if (f.shield > 0) chips.push(`Shield ${f.shield}`); if (f.aim > 0) chips.push(`Aim +${f.aim}`);
    if (f.dmgMult > 1) chips.push('Damage up'); if (f.armor > 0) chips.push(`Armor +${f.armor}`);
    if (f.burn) chips.push('Burning'); if (u.moveLeft > 0 && this.engine.obj.carrier === u.id) chips.push('Carrying item');
    const fc = this.factionColor(u.faction);
    this.el.unit.replaceChildren(
      h('div', { class: 'cu-name' }, h('i', { class: 'dot', style: `--c:${fc}` }), u.name, u.boss ? h('span', { class: 'chip bad', text: 'Boss' }) : null),
      h('div', { class: 'cu-line' }, h('span', { text: 'HP' }), h('b', { text: `${u.vis.hp} / ${u.maxHp}` })), this.bar(u.vis.hp, u.maxHp, '#5fd07a'),
      u.maxEnergy ? h('div', { class: 'cu-line' }, h('span', { text: 'Energy' }), h('b', { text: `${u.vis.energy} / ${u.maxEnergy}` })) : null,
      u.maxEnergy ? this.bar(u.vis.energy, u.maxEnergy, '#38c6ff') : null,
      u.kind === 'robot' ? h('div', { class: 'cu-line' }, h('span', { text: `Actions ${'\u25CF'.repeat(u.ap)}${'\u25CB'.repeat(Math.max(0, this.cfg.ap - u.ap))}` }), h('b', { text: `Move ${u.moveLeft}` })) : null,
      chips.length ? h('div', { class: 'chips' }, ...chips.map((c) => h('span', { class: 'chip warn', text: c }))) : null);
  }

  renderActions(u) {
    const box = this.el.actions;
    if (!u || !this.engine.isPlayerControlled(u)) { box.replaceChildren(h('p', { class: 'hint', text: u ? 'Waiting for the enemy...' : '' })); return; }
    const e = this.engine, can = this.myTurn;
    const btns = [];
    u.weapons.forEach((w, i) => {
      const range = e.weaponRange(u, w), dmg = Math.round(((w.attack + u.bonusAtk) * w.def.dmgMult * u.fx.dmgMult * e.cfg.damage.scale) / 1.5);
      const b = h('button', { type: 'button', class: 'act' + (this.mode === 'weapon' && this.modeIndex === i ? ' on' : ''), onclick: () => this.setMode(this.mode === 'weapon' && this.modeIndex === i ? 'move' : 'weapon', i) },
        h('b', { text: `${i + 1}. ${w.name}` }), h('small', { text: `${w.def.shots > 1 ? w.def.shots + ' shots, ' : ''}range ${range}, ${w.def.energy} energy` }));
      if (!can || u.ap < 1 || u.energy < w.def.energy) { b.disabled = true; b.title = u.energy < w.def.energy ? 'Not enough energy' : ''; }
      btns.push(b);
    });
    u.abilities.forEach((a, i) => {
      const b = h('button', { type: 'button', class: 'act ab' + (this.mode === 'ability' && this.modeIndex === i ? ' on' : ''), title: a.def.desc,
        onclick: () => (a.def.kind === 'missile' ? this.setMode(this.mode === 'ability' && this.modeIndex === i ? 'move' : 'ability', i) : this.doAbility(i)) },
        h('b', { text: `${u.weapons.length + i + 1}. ${a.name}` }), h('small', { text: a.cd > 0 ? `ready in ${a.cd} turn${a.cd > 1 ? 's' : ''}` : `${a.def.energy} energy. ${a.def.desc}` }));
      if (!can || u.ap < 1 || a.cd > 0 || u.energy < a.def.energy) b.disabled = true;
      btns.push(b);
    });
    const mk = (label, sub, fn, dis) => { const b = h('button', { type: 'button', class: 'act', onclick: fn }, h('b', { text: label }), h('small', { text: sub })); if (dis) b.disabled = true; return b; };
    btns.push(mk('D. Defend', '+50% armor, +20 evasion, +10 energy', () => this.doDefend(), !can || u.ap < 1));
    btns.push(mk('O. Overwatch', 'Ends turn. Shoots the first enemy that moves in range', () => this.doOverwatch(), !can || u.ap < 1));
    const end = mk('E. End turn', 'Pass to the next robot', () => this.doEnd(), !can);
    end.classList.add('end'); if (can && u.ap === 0) end.classList.add('pulse');
    btns.push(end);
    box.replaceChildren(h('h3', { text: 'Actions' }), ...btns);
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

  onMove(ev) {
    if (!this.engine) return;
    this.hover = this.tileAt(ev);
    const tip = this.el.tip;
    const e = this.engine, t = this.hover, u = this.cur;
    let text = null;
    if (t) {
      const target = e.unitAt(t.x, t.y), tile = e.grid.at(t.x, t.y);
      if (this.mode === 'weapon' && this.myTurn && target && target.alive && target.team !== u.team && target.team !== 'player') {
        const pv = e.preview(u, u.weapons[this.modeIndex], target);
        text = !pv.inRange ? `${target.name}: out of range` : !pv.los ? `${target.name}: no line of sight`
          : `${target.name}\nHit ${pv.hit}%${pv.cover.bonus ? ` (cover -${pv.cover.bonus})` : ''}\nDamage ${pv.dmg}${pv.shots > 1 ? ` x${pv.shots}` : ''}  Crit ${pv.crit}%`;
      } else if (target && target.alive) text = `${target.name}\nHP ${target.vis.hp} / ${target.maxHp}${target.kind === 'robot' ? `\nArmor ${Math.round(e.armorOf(target))}  Evasion ${e.evasionOf(target)}` : ''}`;
      else if (tile.hazard) text = e.biome.hazards.find((hz) => hz.id === tile.hazard).label + ' (hurts at end of turn)';
      else if (tile.cover) text = tile.cover === 'full' ? 'Heavy cover (+40 defence)' : 'Light cover (+20 defence)';
      else if (tile.wall) text = 'Wall';
    }
    if (text) {
      tip.hidden = false; tip.textContent = text;
      const r = this.el.canvas.getBoundingClientRect(), sr = this.el.canvas.parentElement.getBoundingClientRect();
      tip.style.left = `${Math.min(ev.clientX - sr.left + 14, sr.width - 190)}px`; tip.style.top = `${ev.clientY - sr.top + 14}px`;
    } else tip.hidden = true;
  }

  onClick(ev) {
    if (!this.myTurn) return;
    const t = this.tileAt(ev); if (!t) return;
    const e = this.engine, u = this.cur, target = e.unitAt(t.x, t.y);
    if (this.mode === 'move') {
      const node = this.overlay.reach.get(key(t.x, t.y));
      if (node && node.cost > 0) this.doMove(e.grid.path(this.overlay.reach, t.x, t.y));
    } else if (this.mode === 'weapon') {
      const w = u.weapons[this.modeIndex];
      if (target && target.alive && target.team !== u.team && target.team !== 'player' && e.preview(u, w, target).canFire) this.doAttack(this.modeIndex, target);
      else this.setMode('move');
    } else if (this.mode === 'ability') {
      if (this.overlay.range.some((r) => r.x === t.x && r.y === t.y)) this.doAbility(this.modeIndex, t);
      else this.setMode('move');
    }
  }

  onKey(ev) {
    if (!this.running || this.root.hidden || !this.engine) return;
    if (!this.el.overlay.hidden) return;
    const k = ev.key.toLowerCase();
    if (k === 'escape') { this.setMode('move'); return; }
    if (!this.myTurn) return;
    const u = this.cur;
    if (/^[1-9]$/.test(k)) {
      const i = +k - 1;
      if (i < u.weapons.length) { if (u.ap > 0 && u.energy >= u.weapons[i].def.energy) this.setMode('weapon', i); }
      else { const a = u.abilities[i - u.weapons.length]; if (a && u.ap > 0 && a.cd === 0 && u.energy >= a.def.energy) { if (a.def.kind === 'missile') this.setMode('ability', i - u.weapons.length); else this.doAbility(i - u.weapons.length); } }
    } else if (k === 'd' && u.ap > 0) this.doDefend();
    else if (k === 'o' && u.ap > 0) this.doOverwatch();
    else if (k === 'e' || k === 'enter') this.doEnd();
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
    this.fx.update(dt);
    this.fx.ambient(this.engine.biome.ambient, dt);
    this.shake *= 0.88; if (this.shake < 0.2) this.shake = 0;
    this.draw(t, now);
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
    if (this.mode === 'weapon') for (const tg of ov.targets) { const p = proj(tg.vis.x, tg.vis.y); ctx.globalAlpha = 0.6 + pulse * 0.4; diamondOutline(ctx, p.x, p.y, '#ff3b3b', 1.05); ctx.globalAlpha = 1; }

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
        ctx.globalAlpha = k < 0.2 ? k / 0.2 : 1 - (k - 0.2) / 0.8; ctx.fillStyle = 'rgba(8,12,18,.7)'; ctx.fillRect(0, 150, CW, 44);
        ctx.font = 'bold 22px Bahnschrift, "Segoe UI", sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#fff'; ctx.fillText(this.banner.text, CW / 2, 180); ctx.globalAlpha = 1;
      } else this.banner = null;
    }
    ctx.restore();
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
    // HP bar and status markers
    const w = 26, hx = x - 13, hy = y - (u.kind === 'robot' ? 54 : 36);
    R(ctx, hx - 1, hy - 1, w + 2, 5, '#000'); R(ctx, hx, hy, w, 3, '#2a1010');
    R(ctx, hx, hy, Math.max(0, Math.round((w * v.hp) / u.maxHp)), 3, u.team === 'enemy' ? '#ff5d5d' : u.team === 'player' ? '#5fd07a' : '#e0a92f');
    let mx = hx;
    for (const [on, col] of [[u.fx.defend, '#4aa8ff'], [u.fx.overwatch, '#ffb64a'], [u.fx.burn, '#ff6a2a'], [u.fx.shield > 0, '#9fe3ff'], [u.fx.aim > 0, '#ffd34d']]) if (on) { R(ctx, mx, hy - 5, 4, 3, col); mx += 5; }
    if (u.boss) R(ctx, hx + w - 4, hy - 5, 4, 3, '#ff3b3b');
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
