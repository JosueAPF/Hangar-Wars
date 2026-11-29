// AnalysisPanel.js - the Hangar's Robot Analysis panel: animated radar, role affinity, engineering instruments.
// It replaces combat-style stat bars. Hovering a part previews its effect; "Pin reference" keeps a build to compare against.
import { h } from './dom.js';
import { AXES, ROLES, analyze } from './Analysis.js';
import { RadarChart } from './RadarChart.js';

const sign = (n) => (n > 0 ? `+${n}` : `${n}`);

// A technical tick-scale instrument (not a bar): dim ticks underneath, lit ticks revealed up to the value.
function instrument(markerAt = null) {
  const lit = h('i');
  const el = h('div', { class: 'tick' }, h('div', { class: 'tick-lit' }, lit), markerAt != null ? h('span', { class: 'tick-mark', style: `left:${markerAt}%` }) : null);
  return { el, set: (p) => { lit.style.width = `${Math.max(0, Math.min(100, p))}%`; } };
}

export class AnalysisPanel {
  constructor(root, catalog) {
    this.root = root; this.catalog = catalog; this.ref = null; this.build();
  }

  build() {
    const cv = h('canvas', { width: 520, height: 440, 'aria-label': 'Radar chart of the build: firepower, defense, mobility, accuracy, energy efficiency, range' });
    this.radar = new RadarChart(cv, AXES);

    this.el = {
      id: h('span', { class: 'an-id' }),
      legend: h('span', { class: 'an-legend-txt' }),
      pin: h('button', { type: 'button', class: 'an-pin', onclick: () => this.togglePin() }),
      primary: h('div', { class: 'an-primary' }),
      roles: h('ul', { class: 'an-roles' }),
      eng: h('ul', { class: 'an-eng' }),
      checks: h('ul', { class: 'an-checks' })
    };

    // role rows
    this.roleRows = {};
    for (const r of ROLES) {
      const g = instrument();
      const row = { g, name: h('b', { text: r.name }), blurb: h('small', { text: r.blurb }), pct: h('span', { class: 'rp' }), delta: h('span', { class: 'rd' }), tag: h('em', { class: 'rtag', text: 'PRIMARY' }) };
      row.el = h('li', { class: 'role' }, h('div', { class: 'rn' }, row.name, row.tag, row.blurb), g.el, h('div', { class: 'rv' }, row.pct, row.delta));
      this.roleRows[r.id] = row; this.el.roles.append(row.el);
    }

    // engineering rows
    const defs = [
      ['weight', 'Weight capacity', 'How much the chassis can carry', 80],
      ['power', 'Power usage', 'Draw against the core output', 80],
      ['stability', 'Core stability', 'Core quality plus power headroom', null],
      ['synergy', 'Faction synergy', 'Matching parts. Set bonus at 6 of 8', 75],
      ['efficiency', 'Equipment efficiency', 'Combat value per ton and megawatt', null]
    ];
    this.engRows = {};
    for (const [id, label, hint, mark] of defs) {
      const g = instrument(mark);
      const row = { g, val: h('b', { class: 'ev' }), delta: h('span', { class: 'ed' }), sub: h('small', { class: 'es' }) };
      row.el = h('li', { class: 'eng-row', title: hint }, h('div', { class: 'et' }, h('span', { class: 'el', text: label }), h('span', { class: 'evw' }, row.val, row.delta)), g.el, row.sub);
      this.engRows[id] = row; this.el.eng.append(row.el);
    }

    this.root.className = 'panel analysis';
    this.root.replaceChildren(
      h('div', { class: 'an-head' }, h('div', {}, h('h2', { text: 'Robot analysis' }), h('span', { class: 'an-sub', text: 'Engineering workshop' })), this.el.id),
      h('div', { class: 'an-radar' }, cv),
      h('div', { class: 'an-legend' }, this.el.legend, this.el.pin),
      h('h3', { text: 'Role classification' }), this.el.primary, this.el.roles,
      h('h3', { text: 'Engineering' }), this.el.eng,
      h('h3', { text: 'Build checks' }), this.el.checks);
  }

  togglePin() {
    if (this.ref) this.ref = null;
    else if (this.last) this.ref = { name: this.last.name, a: this.last.a };
    this.refresh();
  }

  // robot: the current build. preview: a temporary robot with a hovered part equipped (or null).
  update({ robot, preview }) {
    this.last = { name: robot.name, a: analyze(robot), preview: preview ? analyze(preview) : null };
    this.refresh();
  }

  refresh() {
    if (!this.last) return;
    const a = this.last.a, pv = this.last.preview, ref = this.ref ? this.ref.a : null;
    const cmp = pv || ref;                         // what the dashed polygon shows
    // delta shown beside each value: preview => (preview - current); reference => (current - reference)
    const d = (get) => (cmp ? (pv ? get(pv) - get(a) : get(a) - get(ref)) : 0);

    const fid = a.engineering.synergy.factionId;
    const accent = fid ? this.catalog.factions[fid].ui : '#38c6ff';
    this.radar.set(AXES.map((x) => a.axes[x.id]), cmp ? AXES.map((x) => cmp.axes[x.id]) : null, AXES.map((x) => d((z) => z.axes[x.id])), accent);

    this.el.id.textContent = a.buildId;
    this.el.legend.replaceChildren(
      h('span', { class: 'lg cur', text: 'Current build' }),
      cmp ? h('span', { class: 'lg gho', text: pv ? 'Preview of hovered part' : `Reference: ${this.ref.name}` }) : h('span', { class: 'lg hint', text: 'Hover a part to preview it' }));
    this.el.pin.textContent = this.ref ? 'Clear reference' : 'Pin as reference';
    this.el.pin.title = this.ref ? 'Stop comparing against the pinned build' : 'Keep this build as a dashed outline to compare against';

    // roles
    this.el.primary.replaceChildren(h('span', { class: 'pl', text: 'Primary role' }), h('b', { text: a.primary.name }), h('span', { class: 'pp', text: `${a.primary.pct}% affinity` }));
    for (const r of a.roles) {
      const row = this.roleRows[r.id];
      row.g.set(r.pct); row.pct.textContent = `${r.pct}%`;
      row.el.classList.toggle('primary', r.id === a.primary.id);
      const dv = cmp ? (pv ? pv.roles.find((z) => z.id === r.id).pct - r.pct : r.pct - ref.roles.find((z) => z.id === r.id).pct) : 0;
      this.setDelta(row.delta, dv);
    }

    // engineering
    const e = a.engineering, ev = pv ? pv.engineering : null, er = ref ? ref.engineering : null;
    const ed = (get) => (pv ? get(ev) - get(e) : er ? get(e) - get(er) : 0);
    const w = e.weight, p = e.power, st = e.stability, sy = e.synergy, ef = e.efficiency;

    const W = this.engRows.weight; W.g.set((w.used / (w.cap * 1.25 || 1)) * 100); W.val.textContent = `${w.used} / ${w.cap} t`;
    this.setDelta(W.delta, ed((z) => z.weight.used), true);
    W.el.className = `eng-row ${w.over > 0 ? 'bad' : w.used / (w.cap || 1) > 0.9 ? 'warn' : 'ok'}`;
    W.sub.textContent = w.over > 0 ? `Overweight by ${w.over} t. Movement -${w.penalty}` : `${w.cap - w.used} t of capacity free`;

    const P = this.engRows.power; P.g.set(p.out ? (p.used / (p.out * 1.25)) * 100 : 100); P.val.textContent = p.out ? `${p.used} / ${p.out} MW` : 'No core';
    this.setDelta(P.delta, ed((z) => z.power.used), true);
    P.el.className = `eng-row ${!p.out || p.over ? 'bad' : p.used / p.out > 0.85 ? 'warn' : 'ok'}`;
    P.sub.textContent = !p.out ? 'Install a core to supply power' : p.over ? `Overload by ${p.used - p.out} MW. Cannot deploy` : `${p.out - p.used} MW of headroom`;

    const S = this.engRows.stability; S.g.set(st.value); S.val.textContent = st.value ? `${st.value}%` : '0%';
    this.setDelta(S.delta, ed((z) => z.stability.value));
    S.el.className = `eng-row ${st.value >= 75 ? 'ok' : st.value >= 50 ? 'warn' : 'bad'}`;
    S.sub.textContent = `${st.label}. ${st.note}`;

    const Y = this.engRows.synergy; Y.g.set(sy.value); Y.val.textContent = `${sy.value}%`;
    this.setDelta(Y.delta, ed((z) => z.synergy.value));
    Y.el.className = `eng-row ${sy.bonus ? 'ok' : 'warn'}`;
    Y.sub.textContent = sy.faction ? (sy.bonus ? `${sy.faction}: ${sy.count}/8 parts. ${sy.passive} active` : `${sy.faction}: ${sy.count}/8 parts. ${sy.need} more for the set bonus`) : 'No parts fitted';

    const F = this.engRows.efficiency; F.g.set(ef.value); F.val.textContent = String(ef.value);
    this.setDelta(F.delta, ed((z) => z.efficiency.value));
    F.el.className = `eng-row ${ef.value >= 75 ? 'ok' : ef.value >= 55 ? 'warn' : 'bad'}`;
    F.sub.textContent = ef.value >= 75 ? 'Lean build. Strong output for its mass' : ef.value >= 55 ? 'Balanced mass and output' : 'Heavy for what it delivers';

    // build checks
    const checks = a.issues.length ? a.issues : [{ level: 'ok', text: 'All systems nominal. Cleared for deployment.' }];
    this.el.checks.replaceChildren(...checks.map((i) => h('li', { class: i.level, text: i.text })));
  }

  // inverse = true: for weight and power, more is not "better" (so the colours flip)
  setDelta(el, v, inverse = false) {
    if (!v) { el.textContent = ''; el.className = el.className.split(' ')[0]; return; }
    const good = inverse ? v < 0 : v > 0;
    el.textContent = sign(v); el.className = `${el.className.split(' ')[0]} ${good ? 'up' : 'down'}`;
  }

  tick(t) { this.radar.draw(t); }
}

