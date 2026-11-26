// Grid.js - tactical grid: tiles, pathfinding, line of sight and cover. No rendering.
export const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
export const key = (x, y) => y * 100 + x;
export const manh = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

export class Grid {
  constructor(w, h) {
    this.w = w; this.h = h;
    this.tiles = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) this.tiles.push({ x, y, wall: false, cover: null, hazard: null, zone: null, item: false });
  }
  inBounds(x, y) { return x >= 0 && y >= 0 && x < this.w && y < this.h; }
  at(x, y) { return this.inBounds(x, y) ? this.tiles[y * this.w + x] : null; }

  // Flood fill with uniform cost. Returns Map(key -> { x, y, cost, prev }). The start tile is always included.
  reachable(from, maxCost, isBlocked) {
    const out = new Map();
    out.set(key(from.x, from.y), { x: from.x, y: from.y, cost: 0, prev: null });
    let frontier = [from];
    for (let c = 1; c <= maxCost; c++) {
      const next = [];
      for (const p of frontier) {
        for (const [dx, dy] of DIRS) {
          const x = p.x + dx, y = p.y + dy;
          if (!this.inBounds(x, y) || out.has(key(x, y)) || isBlocked(x, y)) continue;
          out.set(key(x, y), { x, y, cost: c, prev: key(p.x, p.y) });
          next.push({ x, y });
        }
      }
      frontier = next;
    }
    return out;
  }

  path(map, x, y) {
    const res = [];
    let node = map.get(key(x, y));
    while (node && node.prev !== null) { res.unshift({ x: node.x, y: node.y }); node = map.get(node.prev); }
    return res;
  }

  // Multi-source BFS distance (used by AI to walk toward targets). Map(key -> distance)
  distanceField(sources, isBlocked) {
    const dist = new Map();
    let frontier = [];
    for (const s of sources) { dist.set(key(s.x, s.y), 0); frontier.push(s); }
    let d = 0;
    while (frontier.length) {
      d++;
      const next = [];
      for (const p of frontier) for (const [dx, dy] of DIRS) {
        const x = p.x + dx, y = p.y + dy;
        if (!this.inBounds(x, y) || dist.has(key(x, y)) || isBlocked(x, y)) continue;
        dist.set(key(x, y), d); next.push({ x, y });
      }
      frontier = next;
    }
    return dist;
  }

  // Bresenham line. Only walls block sight; cover pieces never do (they give a defence bonus instead).
  los(a, b) {
    let x0 = a.x, y0 = a.y; const x1 = b.x, y1 = b.y;
    const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;
    while (!(x0 === x1 && y0 === y1)) {
      const e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x0 += sx; }
      if (e2 < dx) { err += dx; y0 += sy; }
      if (x0 === x1 && y0 === y1) break;
      const t = this.at(x0, y0);
      if (t && t.wall) return false;
    }
    return true;
  }

  // Defence bonus for `tgt` against an attacker at `att`: cover next to the target, on the attacker's side.
  coverBonus(att, tgt, hitCfg) {
    let bonus = 0, kind = null;
    for (const [dx, dy] of DIRS) {
      const t = this.at(tgt.x + dx, tgt.y + dy);
      if (!t || !t.cover) continue;
      if (dx * (att.x - tgt.x) + dy * (att.y - tgt.y) <= 0) continue;
      const b = t.cover === 'full' ? hitCfg.coverFull : hitCfg.coverHalf;
      if (b > bonus) { bonus = b; kind = t.cover; }
    }
    return { bonus, kind };
  }
}
