// main.js - Hangar scene controller: loads data, wires the UI, runs the render loop.
import { PartCatalog, Robot, SLOTS, SLOT_BY_ID } from './Robot.js';
import { RobotRenderer } from './RobotRenderer.js';
import { GameState, SQUAD_SIZE } from './GameState.js';
import { MissionGenerator, loadMissionConfig } from './MissionGenerator.js';
import { CommandCenter } from './CommandCenter.js';
import { CombatScene } from './CombatScene.js';

const $ = (sel) => document.querySelector(sel);

const STAT_DEFS = [
  { key: 'hp',       label: 'HP',       max: 420 },
  { key: 'armor',    label: 'Armor',    max: 60 },
  { key: 'energy',   label: 'Energy',   max: 220 },
  { key: 'movement', label: 'Movement', max: 8 },
  { key: 'accuracy', label: 'Accuracy', max: 100 }
];
const EXTRA_DEFS = [
  { key: 'attack',     label: 'Attack' },
  { key: 'evasion',    label: 'Evasion' },
  { key: 'range',      label: 'Range' },
  { key: 'initiative', label: 'Initiative' },
  { key: 'crit',       label: 'Crit %' }
];
const STAT_SHORT = { hp: 'HP', armor: 'ARM', energy: 'EN', move: 'MOV', accuracy: 'ACC', evasion: 'EVA', range: 'RNG', initiative: 'INI', crit: 'CRT', attack: 'ATK' };

const state = {
  catalog: null,
  game: null,         // GameState: squad, credits, inventory, mission history
  slotIndex: 0,       // which squad robot the hangar is editing
  screen: 'hangar',
  command: null,
  robot: null,
  renderer: null,
  factionId: 'titan',
  slotId: 'head',
  preview: null,      // temporary robot used while hovering a part card
  previewPartId: undefined,
  flip: false
};

// ---------- tiny DOM helper ----------
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null) el.append(kid);
  return el;
}

// ---------- boot ----------
async function boot() {
  try {
    state.catalog = await PartCatalog.load('./sample-data.json');
    state.missionConfig = await loadMissionConfig('./mission-data.json');
    state.combatConfig = await loadMissionConfig('./combat-data.json');
  } catch (err) {
    const box = $('#fatal');
    box.hidden = false;
    box.replaceChildren(h('div', {},
      h('h2', { text: 'Could not load the part data' }),
      h('p', { text: `${err.message}. Browsers block fetch() and ES modules on file:// pages, so serve this folder over HTTP.` }),
      h('p', {}, 'From this folder run ', h('code', { text: 'python3 -m http.server 8000' }), ' and open ', h('code', { text: 'http://localhost:8000' }), '.')));
    return;
  }


  window.hangarWars = state;   // handy for debugging in the browser console
  state.renderer = new RobotRenderer($('#scene'), state.catalog);
  state.game = GameState.load(state.catalog) || GameState.createNew(state.catalog, state.factionId);
  state.command = new CommandCenter({
    root: $('#commandScreen'), catalog: state.catalog, renderer: state.renderer,
    generator: new MissionGenerator(state.catalog, state.missionConfig),
    getGame: () => state.game, onBack: () => showScreen('hangar'), notify: toast,
    onLaunch: (mission) => launchMission(mission)
  });
  state.combat = new CombatScene({
    root: $('#combatScreen'), catalog: state.catalog, renderer: state.renderer, cfg: state.combatConfig,
    getGame: () => state.game, notify: toast,
    onFinish: () => { state.command.mission = null; showScreen('command'); }
  });
  $('#btnDeploy').addEventListener('click', deploy);

  buildFactionBar();
  bindActions();
  bindKeys();
  setActive(Math.max(0, state.game.squad.findIndex(Boolean)));
  requestAnimationFrame(loop);
}

function loop(ms) {
  if (state.screen === 'combat') {
    state.combat.tick(ms / 1000);
    requestAnimationFrame(loop);
    return;
  }
  if (state.screen !== 'hangar') {
    state.command.tick(ms / 1000);
    requestAnimationFrame(loop);
    return;
  }
  const view = state.preview || state.robot;
  const analysis = view.computeStats();
  state.renderer.render(view, ms / 1000, {
    flip: state.flip,
    highlight: state.slotId,
    functional: analysis.meta.functional
  });
  requestAnimationFrame(loop);
}

// ---------- factions ----------
function buildFactionBar() {
  const bar = $('#factionBar');
  bar.replaceChildren();
  for (const [id, f] of Object.entries(state.catalog.factions)) {
    const btn = h('button', {
      type: 'button', class: 'faction-btn', 'data-faction': id, style: `--fc:${f.ui}`,
      onclick: () => {
        state.factionId = id;
        const name = $('#robotName').value;
        setRobot(Robot.fromPreset(state.catalog, id, name));
        clearPreview();
        refreshAll();
        toast(`Loaded the ${f.name} starter build`);
      }
    }, h('b', { text: f.name }), h('span', { text: f.tagline }));
    bar.append(btn);
  }
}

// ---------- options for a slot ----------
function optionsFor(slotId) {
  const slot = SLOT_BY_ID[slotId];
  const opts = state.catalog.list(slot.cat).map((part) => ({ part, ...state.robot.canEquip(slotId, part) }));
  if (!slot.required) opts.push({ part: null, ok: true });
  return opts;
}

function equip(slotId, partId) {
  const res = state.robot.equip(slotId, partId);
  if (!res.ok) { toast(res.reason); return; }
  const part = state.catalog.get(partId);
  let msg = part ? `Equipped ${part.name}` : `Removed ${SLOT_BY_ID[slotId].label.toLowerCase()}`;
  if (res.removed.length) msg += `. Unfitted: ${res.removed.join(', ')}`;
  toast(msg);
  clearPreview();
  refreshAll();
}

function cycle(slotId, dir) {
  const opts = optionsFor(slotId).filter((o) => o.ok);
  if (!opts.length) return;
  const cur = state.robot.slots[slotId];
  let i = opts.findIndex((o) => (o.part ? o.part.id : null) === cur);
  i = (i + dir + opts.length) % opts.length;
  equip(slotId, opts[i].part ? opts[i].part.id : null);
}

// ---------- preview on hover ----------
function setPreview(slotId, partId) {
  const trial = state.robot.clone();
  const res = trial.equip(slotId, partId);
  if (!res.ok) return;
  state.preview = trial;
  state.previewPartId = partId;
  renderStats();
}
function clearPreview() {
  if (!state.preview) return;
  state.preview = null;
  state.previewPartId = undefined;
  renderStats();
}

// ---------- rendering the panels ----------
function refreshAll() {
  const f = state.catalog.factions[state.factionId];
  document.documentElement.style.setProperty('--accent', f.ui);
  for (const b of document.querySelectorAll('.faction-btn')) b.classList.toggle('active', b.dataset.faction === state.factionId);
  renderSquadTabs();
  renderSlots();
  renderParts();
  renderStats();
  updateDeploy();
  persist();
}

function rarityColor(r) { return state.catalog.rarities[r].color; }
function factionColor(id) { return id ? state.catalog.factions[id].ui : '#9aa3ad'; }

function renderSlots() {
  const list = $('#slots');
  list.replaceChildren();
  for (const slot of SLOTS) {
    const part = state.robot.part(slot.id);
    const name = part
      ? h('span', { class: 'slot-name' }, h('i', { class: 'dot', style: `--c:${factionColor(part.faction || null)}` }), part.name)
      : h('span', { class: 'slot-name empty', text: slot.id === 'core' ? 'No core installed' : 'Empty' });
    const li = h('li', { class: 'slot' + (slot.id === state.slotId ? ' active' : '') },
      h('button', { type: 'button', class: 'step', 'aria-label': `Previous ${slot.label}`, text: '\u25C0', onclick: () => { state.slotId = slot.id; cycle(slot.id, -1); } }),
      h('button', { type: 'button', class: 'slot-main', onclick: () => { state.slotId = slot.id; renderSlots(); renderParts(); } },
        h('span', { class: 'slot-label', text: slot.label }), name),
      h('button', { type: 'button', class: 'step', 'aria-label': `Next ${slot.label}`, text: '\u25B6', onclick: () => { state.slotId = slot.id; cycle(slot.id, 1); } }));
    list.append(li);
  }
}

function fmtStats(part) {
  const st = { ...(part.stats || {}) };
  const out = [];
  for (const [k, v] of Object.entries(st)) if (v) out.push(`${STAT_SHORT[k] || k} ${v > 0 ? '+' : ''}${v}`);
  if (part.cat === 'core') out.push(`PWR ${part.powerOutput}`);
  return out.join('  ');
}

function thumb(part, mirror) {
  const sp = state.renderer.getSprite(part, mirror);
  const size = 52;
  const scale = Math.max(1, Math.floor(size / Math.max(sp.w, sp.h)));
  const c = h('canvas', { width: size, height: size });
  const x = c.getContext('2d');
  x.imageSmoothingEnabled = false;
  const dw = sp.w * scale, dh = sp.h * scale;
  x.drawImage(sp.canvas, 0, 0, sp.w, sp.h, Math.round((size - dw) / 2), Math.round((size - dh) / 2), dw, dh);
  return c;
}

function renderParts() {
  const slot = SLOT_BY_ID[state.slotId];
  $('#pickerTitle').textContent = `${slot.label} options`;
  const box = $('#parts');
  box.replaceChildren();
  const current = state.robot.slots[slot.id];

  for (const o of optionsFor(slot.id)) {
    if (!o.part) {
      box.append(h('button', {
        type: 'button', class: 'card none' + (!current ? ' selected' : ''), style: '--rc:#3a4656',
        onclick: () => equip(slot.id, null),
        onmouseenter: () => setPreview(slot.id, null), onmouseleave: clearPreview,
        onfocus: () => setPreview(slot.id, null), onblur: clearPreview
      }, slot.id === 'core' ? 'Remove core (robot goes offline)' : 'Leave empty'));
      continue;
    }
    const p = o.part;
    const fname = p.faction ? state.catalog.factions[p.faction].name : 'Neutral';
    const card = h('button', {
      type: 'button', class: 'card' + (current === p.id ? ' selected' : ''),
      style: `--rc:${rarityColor(p.rarity)}`,
      title: o.ok ? (p.note || '') : o.reason,
      onclick: () => equip(slot.id, p.id),
      onmouseenter: () => setPreview(slot.id, p.id), onmouseleave: clearPreview,
      onfocus: () => setPreview(slot.id, p.id), onblur: clearPreview
    },
      thumb(p, !!slot.mirror),
      h('div', {},
        h('div', { class: 'nm', text: p.name }),
        h('div', { class: 'fx', text: `${fname}, ${state.catalog.rarities[p.rarity].name}` }),
        h('div', { class: 'st', text: o.ok ? fmtStats(p) : o.reason })));
    if (!o.ok) card.disabled = true;
    box.append(card);
  }
}

function statRow(def, cur, prev) {
  const v = cur[def.key];
  const d = prev ? prev[def.key] - v : 0;
  const pct = (n) => Math.max(0, Math.min(100, (n / def.max) * 100));
  const bar = h('div', { class: 'bar' }, h('i', { style: `width:${pct(v)}%` }));
  if (d) {
    const lo = Math.min(v, prev[def.key]);
    bar.append(h('b', { class: d > 0 ? 'up' : 'down', style: `left:${pct(lo)}%;width:${Math.abs(pct(prev[def.key]) - pct(v))}%` }));
  }
  return h('div', { class: 'stat-row' },
    h('div', { class: 'top' },
      h('span', { class: 'lbl', text: def.label }),
      h('span', {}, h('span', { class: 'val', text: String(v) }),
        d ? h('span', { class: 'delta ' + (d > 0 ? 'up' : 'down'), text: `${d > 0 ? '+' : ''}${d}` }) : null)),
    bar);
}

function renderStats() {
  const now = state.robot.computeStats();
  const prev = state.preview ? state.preview.computeStats() : null;
  const view = prev || now;

  $('#statMain').replaceChildren(...STAT_DEFS.map((d) => statRow(d, now.stats, prev && prev.stats)));
  $('#statExtra').replaceChildren(...EXTRA_DEFS.map((d) => {
    const dv = prev ? prev.stats[d.key] - now.stats[d.key] : 0;
    return h('div', { class: 'mini' },
      h('span', { class: 'l', text: d.label }),
      h('span', { class: 'v', text: String(now.stats[d.key]) }),
      h('span', { class: 'delta ' + (dv > 0 ? 'up' : 'down'), text: dv ? `${dv > 0 ? '+' : ''}${dv}` : '' }));
  }));

  // weight and power meters (show the preview values while hovering)
  const m = view.meta;
  const meter = (label, used, cap, text) => {
    const over = used > cap;
    const pct = cap ? Math.min(100, (used / cap) * 100) : 100;
    return h('div', { class: 'meter' + (over ? ' over' : '') },
      h('div', { class: 'top' }, h('span', { text: label }), h('span', { text })),
      h('div', { class: 'bar', style: `--bc:${over ? 'var(--bad)' : 'var(--accent)'}` }, h('i', { style: `width:${pct}%` })));
  };
  $('#meters').replaceChildren(
    meter('Weight', m.weight, m.weightCap, `${m.weight} / ${m.weightCap}`),
    meter('Power draw', m.powerUsed, m.powerOutput, `${m.powerUsed} / ${m.powerOutput}`));

  // faction mix
  const mix = h('div', { class: 'mix' });
  const legend = h('div', { class: 'mix-legend' });
  for (const [fid, share] of Object.entries(now.meta.shares)) {
    mix.append(h('span', { style: `width:${share * 100}%;background:${factionColor(fid)}` }));
    legend.append(h('span', {}, h('i', { style: `background:${factionColor(fid)}` }), `${state.catalog.factions[fid].name.split(' ')[0]} ${Math.round(share * 100)}%`));
  }
  $('#synergy').replaceChildren(mix, legend);

  // status
  const issues = now.meta.issues;
  $('#issues').replaceChildren(...(issues.length
    ? issues.map((i) => h('li', { class: i.level, text: i.text }))
    : [h('li', { class: 'none', text: 'No issues. Ready to deploy.' })]));

  const badge = $('#statusBadge');
  badge.className = 'badge ' + (!now.meta.functional ? 'bad' : !now.meta.deployable ? 'bad' : now.meta.overweight ? 'warn' : 'ok');
  badge.textContent = !now.meta.functional ? 'Offline: no core' : !now.meta.deployable ? 'Power overload' : now.meta.overweight ? 'Overweight' : 'Ready to deploy';
}

// ---------- actions ----------
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2200);
}

function randomBuild() {
  const r = state.robot;
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  r.equip('chassis', pick(state.catalog.list('chassis')).id);
  for (const slot of SLOTS) {
    if (slot.id === 'chassis') continue;
    const opts = optionsFor(slot.id).filter((o) => o.ok && (o.part || (slot.id !== 'core' && Math.random() < 0.2)));
    const o = pick(opts);
    r.equip(slot.id, o.part ? o.part.id : null);
  }
  const ch = r.part('chassis');
  state.factionId = ch.faction;
  clearPreview();
  refreshAll();
  toast('Random build assembled');
}

function bindActions() {
  $('#btnRandom').addEventListener('click', randomBuild);
  $('#btnFlip').addEventListener('click', () => { state.flip = !state.flip; });
  $('#btnReset').addEventListener('click', () => {
    const chassis = state.robot.part('chassis');
    const fid = chassis ? chassis.faction : state.factionId;
    state.factionId = fid;
    setRobot(Robot.fromPreset(state.catalog, fid, $('#robotName').value));
    clearPreview(); refreshAll();
    toast(`Reset to the ${state.catalog.factions[fid].name} build`);
  });
  $('#btnSave').addEventListener('click', () => {
    toast(state.game.save() ? 'Game saved (squad, missions and inventory)' : 'Could not save: storage is unavailable');
  });
  $('#btnLoad').addEventListener('click', () => {
    const g = GameState.load(state.catalog);
    if (!g) { toast('No saved game yet. Use Save build first.'); return; }
    state.game = g;
    state.command.mission = null;
    setActive(Math.max(0, state.game.squad.findIndex(Boolean)));
    toast('Game loaded');
  });
  $('#robotName').addEventListener('input', (e) => { state.robot.name = e.target.value; renderSquadTabs(); persist(); });
}

function bindKeys() {
  window.addEventListener('keydown', (e) => {
    if (state.screen !== 'hangar' || e.target.tagName === 'INPUT') return;
    const idx = SLOTS.findIndex((s) => s.id === state.slotId);
    if (e.key === 'ArrowLeft') { cycle(state.slotId, -1); e.preventDefault(); }
    else if (e.key === 'ArrowRight') { cycle(state.slotId, 1); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { state.slotId = SLOTS[(idx - 1 + SLOTS.length) % SLOTS.length].id; renderSlots(); renderParts(); e.preventDefault(); }
    else if (e.key === 'ArrowDown') { state.slotId = SLOTS[(idx + 1) % SLOTS.length].id; renderSlots(); renderParts(); e.preventDefault(); }
  });
}

// ---------- squad (Phase 2): up to 3 active robots, the hangar edits one at a time ----------
function setRobot(robot) {
  state.robot = robot;
  state.game.squad[state.slotIndex] = robot;
}

function setActive(i) {
  state.slotIndex = i;
  state.robot = state.game.squad[i];
  const ch = state.robot.part('chassis');
  if (ch) state.factionId = ch.faction;
  $('#robotName').value = state.robot.name;
  clearPreview();
  refreshAll();
}

function renderSquadTabs() {
  const box = $('#squadTabs');
  box.replaceChildren();
  const count = state.game.squad.filter(Boolean).length;
  for (let i = 0; i < SQUAD_SIZE; i++) {
    const r = state.game.squad[i];
    const tab = h('button', {
      type: 'button', role: 'tab', class: 'squad-tab' + (i === state.slotIndex ? ' active' : '') + (r ? '' : ' empty'),
      'aria-selected': String(i === state.slotIndex),
      onclick: () => {
        if (r) { setActive(i); return; }
        state.slotIndex = i;                                    // empty slot: build a new robot from the current faction
        state.game.squad[i] = Robot.fromPreset(state.catalog, state.factionId, `Unit-0${i + 1}`);
        setActive(i);
        toast(`Added Unit-0${i + 1} to the squad`);
      }
    }, r ? (r.name || `Unit-0${i + 1}`) : '+ Add robot');
    box.append(tab);
    if (r && count > 1) {
      box.append(h('button', {
        type: 'button', class: 'squad-x', title: `Release ${r.name} from the squad`, 'aria-label': `Release ${r.name}`, text: '\u00D7',
        onclick: () => {
          state.game.squad[i] = null;
          const next = state.game.squad.findIndex(Boolean);
          toast(`${r.name} released`);
          setActive(i === state.slotIndex ? next : state.slotIndex);
        }
      }));
    }
  }
}

// ---------- screens + deploy ----------
function showScreen(name) {
  state.screen = name;
  $('#hangarScreen').hidden = name !== 'hangar';
  $('#commandScreen').hidden = name !== 'command';
  $('#combatScreen').hidden = name !== 'combat';
  $('#factionBar').hidden = name !== 'hangar';
  $('#btnDeploy').hidden = name !== 'hangar';
  document.querySelector('.brand h1').textContent = { hangar: 'Hangar 01', command: 'Command center', combat: 'Battlefield' }[name];
  document.querySelector('.brand p').textContent = { hangar: "Assemble a robot from any faction's parts", command: 'Mission terminal', combat: 'Turn-based tactical combat' }[name];
  if (name === 'command') { state.game.save(); state.command.show(); }
  else if (name === 'hangar') refreshAll();
  window.scrollTo(0, 0);
}

function launchMission(mission) {
  showScreen('combat');
  state.combat.start(mission);
}

function updateDeploy() {
  const btn = $('#btnDeploy');
  const blocker = state.game.deployBlocker();
  btn.disabled = !!blocker;
  btn.title = blocker ? `Cannot deploy: ${blocker}` : 'Go to the command center';
}

function deploy() {
  const blocker = state.game.deployBlocker();
  if (blocker) { toast(`Cannot deploy: ${blocker}`); return; }
  showScreen('command');
}

let persistTimer = null;
function persist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => state.game.save(), 400);
}

boot();
