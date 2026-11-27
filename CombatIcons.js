// CombatIcons.js - icon helpers for the combat HUD (UI only).
//  - icon(name): crisp vector glyphs for commands (move, attack, skills, ...), colored with CSS currentColor
//  - partIcon(renderer, part, kind): the robot's own pixel-art part sprite, cropped for use as a weapon / module icon

const PATHS = {
  move: '<path d="M4 12h13M12 6l6 6-6 6"/>',
  attack: '<circle cx="12" cy="12" r="7"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/>',
  skills: '<path d="M13 2 5 13h6l-1 9 9-12h-6z"/>',
  defend: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
  overwatch: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  end: '<path d="M6 3v18M6 4h11l-2.5 4L17 12H6"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.6 2.6 0 1 1 3.6 2.4c-.8.4-1.1.9-1.1 1.8M12 17h.01"/>',
  log: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  retreat: '<path d="M10 4H5v16h5M15 8l5 4-5 4M20 12H9"/>',
  objective: '<path d="M12 2l3 7h7l-5.5 4.5L18 21l-6-4-6 4 1.5-7.5L2 9h7z"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7h.01"/>'
};

export function icon(name, cls = '') {
  const s = document.createElement('span');
  s.className = `ico ${cls}`.trim();
  s.innerHTML = `<svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name] || ''}</svg>`;
  return s;
}

// kind: 'weapon' crops the lower part of an arm sprite (where the weapon is drawn); anything else shows the whole part.
export function partIcon(renderer, part, kind = 'part', box = 40) {
  const sp = renderer.getSprite(part, false);
  let sy = 0, sh = sp.h;
  if (kind === 'weapon') { sy = 24; sh = sp.h - 24; }
  const scale = Math.max(1, Math.floor(box / Math.max(sp.w, sh)));
  const c = document.createElement('canvas');
  c.width = box; c.height = box; c.className = 'part-ico';
  const x = c.getContext('2d');
  x.imageSmoothingEnabled = false;
  x.drawImage(sp.canvas, 0, sy, sp.w, sh, Math.round((box - sp.w * scale) / 2), Math.round((box - sh * scale) / 2), sp.w * scale, sh * scale);
  return c;
}
