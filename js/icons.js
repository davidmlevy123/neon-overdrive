// Line icon set for NEON OVERDRIVE (24x24, stroke-only, inherits currentColor)

window.NeonIcons = (() => {
  const P = {
    // Upgrades
    multishot: 'M3 12h6 M9 12l12-7 M9 12h12 M9 12l12 7',
    overclock: 'M13 2L5 14h6l-1 8 8-12h-6l1-8z',
    ricochet: 'M21 3v18 M3 5l18 7-18 7',
    pierce: 'M2 12h19 M17 8l4 4-4 4 M12 7a5 5 0 1 0 0 10',
    chain_arc: 'M4 19l5-8 4 4 7-11 M4 19h0 M20 4h0',
    orbit_blades: 'M12 9.5a2.5 2.5 0 1 0 0.01 0 M12 3a9 9 0 1 1-0.01 0 M12 1l2 2-2 2-2-2z M12 19l2 2-2 2-2-2z',
    missiles: 'M4 20l5-5 M7 13l4 4 M10 14l7-7 1-4-4 1-7 7',
    dash_nova: 'M12 10a2 2 0 1 0 0.01 0 M12 6a6 6 0 1 1-0.01 0 M3.5 8a10 10 0 0 0 0 8 M20.5 8a10 10 0 0 1 0 8',
    crit: 'M12 5a7 7 0 1 0 0.01 0 M12 1v6 M12 17v6 M1 12h6 M17 12h6',
    shatter: 'M12 2v6 M12 16v6 M2 12h6 M16 12h6 M5 5l4 4 M15 15l4 4 M5 19l4-4 M15 9l4-4',
    thrusters: 'M3 6l6 6-6 6 M10 6l6 6-6 6 M18 6v12',
    hull: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z M12 9v6 M9 12h6',
    // Meta (Armory)
    might: 'M5 19L19 5 M13 5h6v6 M5 13v6h6',
    vitality: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
    haste: 'M13 2L5 14h6l-1 8 8-12h-6l1-8z',
    greed: 'M7 4h10l4 5-9 11L3 9z M3 9h18 M10 4l2 16 2-16',
    speed: 'M3 6l6 6-6 6 M10 6l6 6-6 6 M18 6v12',
    revive: 'M20 12a8 8 0 1 1-2.6-5.9 M20 3v5h-5',
    // Weapons
    twin_pulse: 'M3 9h12 M3 15h12 M15 7l5 2-5 2 M15 13l5 2-5 2',
    rail_slug: 'M2 12h15 M17 9l5 3-5 3z M5 9v6 M8 9v6',
    scatter: 'M3 12l18-7 M3 12l18-3.5 M3 12h18 M3 12l18 3.5 M3 12l18 7',
    // UI
    credits: 'M7 4h10l4 5-9 11L3 9z M3 9h18',
    kills: 'M12 5a7 7 0 1 0 0.01 0 M12 1v6 M12 17v6 M1 12h6 M17 12h6',
    time: 'M12 3a9 9 0 1 0 0.01 0 M12 7v5l3 2',
    sound: 'M3 9h4l5-4v14l-5-4H3z M16 9c1.3 1.6 1.3 4.4 0 6 M19 6c2.7 3.3 2.7 8.7 0 12',
    mute: 'M3 9h4l5-4v14l-5-4H3z M16 9l5 6 M21 9l-5 6',
    pause: 'M8 5v14 M16 5v14',
    gear: 'M12 9a3 3 0 1 0 0.01 0 M12 2v3 M12 19v3 M2 12h3 M19 12h3 M4.9 4.9l2.1 2.1 M17 17l2.1 2.1 M4.9 19.1L7 17 M17 7l2.1-2.1',
    pod: 'M4 7l8-4 8 4v10l-8 4-8-4z M4 7l8 4 8-4 M12 11v10',
    heal: 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6z',
    reroll: 'M4 12a8 8 0 0 1 14-5.3 M18 3v4h-4 M20 12a8 8 0 0 1-14 5.3 M6 21v-4h4',
  };

  function svg(id, size = 20, extraClass = '') {
    const d = P[id];
    if (!d) throw new Error(`NeonIcons: no icon named "${id}"`);
    return `<svg class="ico ${extraClass}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  }

  return { svg, has: (id) => id in P };
})();
