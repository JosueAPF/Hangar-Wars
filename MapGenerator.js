// MapGenerator.js - builds a seeded battlefield for a mission (walls, cover, hazards, barrels, objective tiles).
import { Grid, key, DIRS } from './Grid.js';
import { RNG } from './RNG.js';

export function generateMap(mission, cfg, playerCount) {
  const rng = new RNG((mission.seed ^ 0x9E3779B9) >>> 0);
  const W = cfg.grid.w, H = cfg.grid.h;
  const biome = cfg.biomes[mission.biome];
  const type = mission.type;
  let map = null;
  for (let attempt = 0; attempt < 30 && !map; attempt++) map = tryBuild(attempt >= 25);
  return map;

  function tryBuild(noWalls) {
    const grid = new Grid(W, H);
    const reserved = new Set();
    const reserve = (x, y) => reserved.add(key(x, y));
    const free = (x, y) => grid.inBounds(x, y) && !reserved.has(key(x, y)) && !grid.at(x, y).wall && !grid.at(x, y).cover;

    // --- zones ---
    const playerZone = [];
    for (let y = H - 2; y < H; y++) for (let x = 3; x <= 8; x++) { playerZone.push({ x, y }); reserve(x, y); }
    const extraction = [], capture = [];
    if (type === 'recovery') for (const p of playerZone) { grid.at(p.x, p.y).zone = 'extract'; extraction.push({ ...p }); }
    if (type === 'escort') for (let y = 0; y < 2; y++) for (let x = 4; x <= 7; x++) { grid.at(x, y).zone = 'extract'; extraction.push({ x, y }); reserve(x, y); }
    if (type === 'capture') for (let y = 5; y <= 6; y++) for (let x = 4; x <= 7; x++) { grid.at(x, y).zone = 'capture'; capture.push({ x, y }); reserve(x, y); }

    const enemyRows = type === 'escort' ? [2, 4] : [0, 2];
    const enemyZone = [];
    for (let y = enemyRows[0]; y <= enemyRows[1]; y++) for (let x = 2; x <= 9; x++) if (!reserved.has(key(x, y))) enemyZone.push({ x, y });
    enemyZone.forEach((p) => reserve(p.x, p.y));

    let item = null, asset = null, vip = null;
    if (type === 'recovery') { item = { x: rng.int(3, 8), y: rng.int(1, 3) }; grid.at(item.x, item.y).item = true; reserve(item.x, item.y); }
    if (type === 'defense') { asset = { x: 5, y: H - 3 }; reserve(asset.x, asset.y); }
    if (type === 'escort') { vip = { x: 6, y: H - 3 }; reserve(vip.x, vip.y); }

    // --- terrain ---
    const wallCount = noWalls ? 0 : rng.int(3, 5);
    for (let i = 0; i < wallCount; i++) {
      const w = rng.int(1, 2), h = rng.int(2, 3), x0 = rng.int(1, W - 3), y0 = rng.int(3, H - 6);
      const flip = rng.chance(0.5);
      for (let dx = 0; dx < (flip ? h : w); dx++) for (let dy = 0; dy < (flip ? w : h); dy++)
        if (free(x0 + dx, y0 + dy)) grid.at(x0 + dx, y0 + dy).wall = true;
    }
    const coverCount = 12 + Math.min(6, mission.difficulty);
    for (let i = 0; i < coverCount; i++) {
      const x = rng.int(0, W - 1), y = rng.int(2, H - 3);
      if (free(x, y)) grid.at(x, y).cover = rng.chance(0.6) ? 'half' : 'full';
    }
    for (let p = 0; p < 2; p++) {
      const hz = rng.pick(biome.hazards).id, cx = rng.int(1, W - 2), cy = rng.int(3, H - 5);
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const x = cx + dx, y = cy + dy;
        if (free(x, y) && rng.chance(0.75)) grid.at(x, y).hazard = hz;
      }
    }
    const barrels = [];
    for (let tries = 0; tries < 40 && barrels.length < 3; tries++) {
      const x = rng.int(1, W - 2), y = rng.int(3, H - 4);
      if (free(x, y) && !grid.at(x, y).hazard) { barrels.push({ x, y }); reserve(x, y); }
    }

    // --- spawns ---
    const playerSpawns = [];
    const order = [5, 6, 4, 7, 3, 8];
    for (const y of [H - 1, H - 2]) for (const x of order) if (playerSpawns.length < Math.max(playerCount, 3) && !(asset && asset.x === x && asset.y === y) && !(vip && vip.x === x && vip.y === y)) playerSpawns.push({ x, y });
    const shuffled = rng.shuffle(enemyZone);
    const bossSpot = enemyZone.find((p) => p.x === 5 && p.y === enemyRows[0] + 1) || shuffled[0];
    const enemySpawns = [];
    for (let i = 0; i < mission.enemies.length; i++) {
      if (mission.enemies[i].boss) { enemySpawns.push({ ...bossSpot }); continue; }
      const spot = shuffled.find((p) => !enemySpawns.some((s) => s.x === p.x && s.y === p.y) && !(p.x === bossSpot.x && p.y === bossSpot.y));
      enemySpawns.push({ ...(spot || shuffled[i]) });
    }

    // --- connectivity: every important tile must be reachable from the player spawn ---
    const blocked = new Set(barrels.map((b) => key(b.x, b.y)));
    const start = playerSpawns[0];
    const seen = new Set([key(start.x, start.y)]);
    const stack = [start];
    while (stack.length) {
      const p = stack.pop();
      for (const [dx, dy] of DIRS) {
        const x = p.x + dx, y = p.y + dy, t = grid.at(x, y);
        if (!t || t.wall || t.cover || seen.has(key(x, y)) || blocked.has(key(x, y))) continue;
        seen.add(key(x, y)); stack.push({ x, y });
      }
    }
    const must = [...enemySpawns, ...extraction, ...capture, ...playerSpawns];
    if (item) must.push(item);
    if (!must.every((p) => seen.has(key(p.x, p.y)))) return null;

    return { grid, playerSpawns, enemySpawns, barrels, item, asset, vip, extraction, capture };
  }
}
