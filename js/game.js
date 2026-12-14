// Core game loop, weapons, upgrades, enemy director, boss AI and canvas renderer.
// The whole arena is always on screen.

window.NeonGame = (() => {
  const { SHIPS, WEAPONS, UPGRADES, ENEMY_TYPES, BOSS_TYPES, DIFFICULTIES } = window.NeonData;
  const { SpatialGrid, drawEnemyShape, drawPlayerShip } = window.NeonEntities;

  // --- Tuning constants ---
  const ARENA_W = 1280;
  const ARENA_H = 760;
  const BOSS_TIMES = [100, 220]; // seconds; beating the 2nd boss wins the run
  const WAVE_LENGTH = 30;
  const OVERDRIVE_DURATION = 5.8;
  const HURT_INVULN = 0.7;
  const PLAYER_BODY_R = 12; // contact with enemy bodies
  const PLAYER_CORE_R = 6; // bullets only hit the glowing core
  const GRAZE_R = 26;
  const ENEMY_CAP = 55;
  const SPAWN_WARN_TIME = 0.8;
  const SAFE_SPAWN_DIST = 260;

  let canvas, ctx;
  let width = 1280;
  let height = 720;
  let dpr = 1;
  const view = { scale: 1, ox: 0, oy: 0 };

  let state = 'menu'; // 'menu' | 'playing' | 'paused' | 'levelup' | 'chest' | 'gameover' | 'victory'
  let lastFrameTime = 0;
  let animStarted = false;

  // Input
  const keys = {};
  const mouse = { x: 0, y: 0, worldX: 0, worldY: 0, down: false };
  let manualAim = false;

  const shake = { amt: 0, x: 0, y: 0 };
  const grid = new SpatialGrid(96);

  // Run entities
  let player = null;
  let enemies = [];
  let spawnQueue = [];
  let projectiles = [];
  let enemyBullets = [];
  let pickups = [];
  let particles = [];
  let shockwaves = [];
  let lightningBolts = [];
  let floatTexts = [];
  let afterimages = [];
  let hazardZones = [];

  // Director & run stats
  let currentDiff = DIFFICULTIES[0];
  let runTime = 0;
  let kills = 0;
  let score = 0;
  let creditsEarned = 0;
  let comboCount = 0;
  let comboTimer = 0;
  let spawnTimer = 0;
  let wave = 1;
  let bossSchedule = [];
  let bossesDefeated = 0;
  let endlessMode = false;
  let endlessStart = 0;
  let heat = 0; // endless escalation level, +1 per minute
  let activeBoss = null;
  let bannerTimer = 0;
  let bannerText = null;
  let pendingLevelUps = 0;
  let tutorial = false;
  let rerolls = 0;
  let lastChoices = [];
  let damageTaken = {};
  let killedBy = null;
  let bestCombo = 0;

  // Game feel
  let hitStop = 0; // seconds of frozen simulation
  let slowMo = 0; // seconds of slow motion
  let resumeRamp = 0; // seconds left of the ease-back-in after a menu closes
  const RESUME_RAMP = 1.0;
  const options = { shake: true, numbers: true, reduceFlashing: false };

  // Gamepad edge detection
  const padPrev = {};
  const pad = { active: false, mx: 0, my: 0, ax: 0, ay: 0, aiming: false };

  // Warp grid: spring mesh behind the arena that ripples on impacts
  const WARP_SPACING = 40;
  const warp = { cols: 0, rows: 0, pts: null };
  initWarp();

  let callbacks = {};

  function init(canvasEl, uiCallbacks) {
    canvas = canvasEl;
    ctx = canvas.getContext('2d', { alpha: false });
    callbacks = uiCallbacks || {};
    resize();
    window.addEventListener('resize', resize);
    bindInputs();
    lastFrameTime = performance.now();
    if (!animStarted) {
      animStarted = true;
      requestAnimationFrame(loop);
    }
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';

    // Fit the whole arena between the top HUD and bottom loadout bar
    const topPad = 96;
    const bottomPad = 56;
    const availH = Math.max(200, height - topPad - bottomPad);
    view.scale = Math.min((width - 24) / ARENA_W, availH / ARENA_H);
    view.ox = (width - ARENA_W * view.scale) / 2;
    view.oy = topPad + (availH - ARENA_H * view.scale) / 2;
  }

  function clearInput() {
    for (const k of Object.keys(keys)) keys[k] = false;
    mouse.down = false;
  }

  function toggleAim() {
    if (state !== 'playing' || !player) return;
    manualAim = !manualAim;
    spawnFloatText(player.x, player.y - 36, manualAim ? 'Manual aim' : 'Auto aim', '#3ef0ff', 14);
    if (callbacks.onAimToggle) callbacks.onAimToggle(manualAim);
  }

  function bindInputs() {
    window.addEventListener('keydown', (e) => {
      const code = e.code;
      keys[code] = true;
      if (state === 'playing') {
        if (code === 'Space' || code === 'ShiftLeft' || code === 'ShiftRight') {
          e.preventDefault();
          if (!e.repeat) triggerDash();
        } else if (code === 'KeyE' || code === 'KeyF') {
          triggerOverdrive();
        } else if (code === 'KeyM') {
          toggleAim();
        } else if (code === 'Escape' || code === 'KeyP') {
          pauseGame();
        }
      } else if (state === 'paused' && (code === 'Escape' || code === 'KeyP')) {
        if (callbacks.onResumeRequest) callbacks.onResumeRequest();
        else resumeGame();
      }
    });

    window.addEventListener('keyup', (e) => {
      keys[e.code] = false;
    });

    window.addEventListener('mousemove', (e) => {
      mouse.x = e.clientX;
      mouse.y = e.clientY;
    });

    window.addEventListener('mousedown', (e) => {
      if (e.button === 0 && state === 'playing' && e.target === canvas) mouse.down = true;
      if (e.button === 2 && state === 'playing') toggleAim();
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) mouse.down = false;
    });

    window.addEventListener('contextmenu', (e) => {
      if (state === 'playing') e.preventDefault();
    });

    // Auto-pause when the player tabs away so they never die while not looking
    window.addEventListener('blur', () => {
      clearInput();
      pauseGame();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        clearInput();
        pauseGame();
      }
    });
  }

  function setOptions(o) {
    Object.assign(options, o);
  }

  function initWarp() {
    warp.cols = Math.floor(ARENA_W / WARP_SPACING) + 1;
    warp.rows = Math.floor(ARENA_H / WARP_SPACING) + 1;
    const n = warp.cols * warp.rows;
    // x, y, vx, vy per point; rest position is implied by the index
    warp.pts = new Float32Array(n * 4);
    for (let r = 0; r < warp.rows; r++) {
      for (let c = 0; c < warp.cols; c++) {
        const i = (r * warp.cols + c) * 4;
        warp.pts[i] = c * WARP_SPACING;
        warp.pts[i + 1] = r * WARP_SPACING;
      }
    }
  }

  function pushWarp(x, y, strength, radius) {
    const pts = warp.pts;
    const c0 = Math.max(0, Math.floor((x - radius) / WARP_SPACING));
    const c1 = Math.min(warp.cols - 1, Math.ceil((x + radius) / WARP_SPACING));
    const r0 = Math.max(0, Math.floor((y - radius) / WARP_SPACING));
    const r1 = Math.min(warp.rows - 1, Math.ceil((y + radius) / WARP_SPACING));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const i = (r * warp.cols + c) * 4;
        const dx = pts[i] - x;
        const dy = pts[i + 1] - y;
        const d = Math.hypot(dx, dy) || 1;
        if (d > radius) continue;
        const f = strength * (1 - d / radius);
        pts[i + 2] += (dx / d) * f;
        pts[i + 3] += (dy / d) * f;
      }
    }
  }

  function updateWarp(dt) {
    const pts = warp.pts;
    const k = 60;
    const damp = Math.exp(-5 * dt);
    for (let r = 0; r < warp.rows; r++) {
      for (let c = 0; c < warp.cols; c++) {
        const i = (r * warp.cols + c) * 4;
        pts[i + 2] = (pts[i + 2] + (c * WARP_SPACING - pts[i]) * k * dt) * damp;
        pts[i + 3] = (pts[i + 3] + (r * WARP_SPACING - pts[i + 1]) * k * dt) * damp;
        pts[i] += pts[i + 2] * dt;
        pts[i + 1] += pts[i + 3] * dt;
      }
    }
  }

  function getPad() {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return null;
    for (const gp of navigator.getGamepads()) if (gp && gp.connected) return gp;
    return null;
  }

  function padPressed(gp, idx) {
    const now = !!(gp.buttons[idx] && gp.buttons[idx].pressed);
    const was = !!padPrev[idx];
    padPrev[idx] = now;
    return now && !was;
  }

  function dz(v, zone = 0.2) {
    return Math.abs(v) < zone ? 0 : (v - Math.sign(v) * zone) / (1 - zone);
  }

  // Gamepad: left stick move, right stick aim, A/RB dash, X/LB overdrive, Start pause
  function pollGamepad() {
    const gp = getPad();
    pad.active = !!gp;
    if (!gp) {
      pad.mx = pad.my = 0;
      pad.aiming = false;
      return;
    }
    pad.mx = dz(gp.axes[0] || 0);
    pad.my = dz(gp.axes[1] || 0);
    const ax = gp.axes[2] || 0;
    const ay = gp.axes[3] || 0;
    pad.aiming = Math.hypot(ax, ay) > 0.4;
    if (pad.aiming) {
      pad.ax = ax;
      pad.ay = ay;
    }
    const dash = padPressed(gp, 0) | padPressed(gp, 5);
    const od = padPressed(gp, 2) | padPressed(gp, 4);
    const start = padPressed(gp, 9);
    if (state !== 'playing') return;
    if (dash) triggerDash();
    if (od) triggerOverdrive();
    if (start) pauseGame();
  }

  function startRun(shipId, metaRanks, difficultyId, opts = {}) {
    const ship = SHIPS.find((s) => s.id === shipId) || SHIPS[0];
    currentDiff = DIFFICULTIES.find((d) => d.id === difficultyId) || DIFFICULTIES[0];
    const ranks = metaRanks || {};
    tutorial = !!opts.tutorial;

    const maxHp = ship.stats.maxHp + (ranks.vitality || 0) * 12;

    player = {
      shipId: ship.id,
      weaponId: ship.weaponId,
      color: ship.color,
      accent: ship.accent,
      x: ARENA_W / 2,
      y: ARENA_H / 2,
      vx: 0,
      vy: 0,
      angle: -Math.PI / 2,
      radius: PLAYER_BODY_R,
      hp: maxHp,
      maxHp,
      baseSpeed: ship.stats.speed * (1 + (ranks.speed || 0) * 0.05),
      baseDashCd: ship.stats.dashCd,
      fireRate: ship.stats.fireRate * (1 + (ranks.haste || 0) * 0.06),
      dmgMult: ship.stats.dmg * (1 + (ranks.might || 0) * 0.08),
      greedMult: (1 + (ranks.greed || 0) * 0.15) * currentDiff.creditMult,
      revivesLeft: ranks.revive || 0,

      level: 1,
      xp: 0,
      xpNeeded: xpForLevel(1),

      dashTimer: 0,
      dashCooldown: 0,
      dashDirX: 1,
      dashDirY: 0,
      invulnTimer: 1.5, // brief spawn protection
      hurtFlash: 0,

      overdriveCharge: 0,
      overdriveTimer: 0,

      up: {},
      fireTimer: 0.3,
      shotCount: 0,
      bladeAngle: 0,
    };

    enemies = [];
    spawnQueue = [];
    projectiles = [];
    enemyBullets = [];
    pickups = [];
    particles = [];
    shockwaves = [];
    lightningBolts = [];
    floatTexts = [];
    afterimages = [];
    hazardZones = [];
    shake.amt = 0;

    runTime = 0;
    kills = 0;
    score = 0;
    creditsEarned = 0;
    comboCount = 0;
    comboTimer = 0;
    spawnTimer = tutorial ? 4 : 2;
    wave = 1;
    bossSchedule = BOSS_TIMES.slice();
    bossesDefeated = 0;
    endlessMode = false;
    endlessStart = 0;
    heat = 0;
    activeBoss = null;
    bannerTimer = 0;
    pendingLevelUps = 0;
    rerolls = 2;
    damageTaken = {};
    killedBy = null;
    bestCombo = 0;
    hitStop = 0;
    slowMo = 0;
    resumeRamp = 0;
    manualAim = false;
    clearInput();
    if (callbacks.onAimToggle) callbacks.onAimToggle(false);

    state = 'playing';
    lastFrameTime = performance.now();
    window.NeonAudio.startMusic();
    window.NeonAudio.setIntensity({ overdrive: false, boss: false });
    showBanner('Wave 1', tutorial ? '' : 'Survive', 'info', 2.0);

    // Small, telegraphed opening pack far from the player
    const openCount = Math.round(4 * currentDiff.countMult);
    for (let i = 0; i < openCount; i++) queueSpawn('dart');

    if (callbacks.onHudUpdate) callbacks.onHudUpdate(getHudSnapshot());
  }

  function xpForLevel(level) {
    return Math.round(8 + level * 7 + Math.pow(level, 1.6));
  }

  function rank(id) {
    return (player && player.up[id]) || 0;
  }

  function getComputedStats() {
    const p = player;
    const od = p.overdriveTimer > 0;
    return {
      speed: p.baseSpeed * (1 + rank('thrusters') * 0.12) * (od ? 1.15 : 1),
      dashCd: p.baseDashCd * (1 - rank('thrusters') * 0.16),
      fireRate: p.fireRate * (1 + rank('overclock') * 0.24) * (od ? 1.6 : 1),
      projSpeed: 1 + rank('overclock') * 0.15,
      dmg: p.dmgMult * (1 + rank('ricochet') * 0.12) * (1 + rank('pierce') * 0.18) * (od ? 1.25 : 1),
      extraShots: rank('multishot'),
      bounces: rank('ricochet'),
      pierce: rank('pierce'),
      chainJumps: rank('chain_arc') * 2,
      blades: rank('orbit_blades') > 0 ? rank('orbit_blades') + 1 : 0,
      missiles: rank('missiles'),
      nova: rank('dash_nova'),
      critChance: 0.05 + rank('crit') * 0.14 + (od ? 0.15 : 0),
      critMult: 1.5 + rank('crit') * 0.35,
      shatter: rank('shatter'),
    };
  }

  // Enemy scaling over time (this is what eventually overwhelms the player)
  function scaling() {
    const t = runTime;
    return {
      hp: currentDiff.hpMult * (1 + t / 100) * Math.pow(1.35, heat),
      dmg: currentDiff.dmgMult * (1 + t / 360) * Math.pow(1.15, heat),
      speed: currentDiff.speedMult * (1 + Math.min(0.35, t / 600)) * Math.min(1.6, 1 + heat * 0.06),
    };
  }

  // Endless has no ceiling: every minute raises the heat level
  function updateHeat() {
    if (!endlessMode) return;
    const h = Math.floor((runTime - endlessStart) / 60);
    if (h > heat) {
      heat = h;
      showBanner(`Heat ${heat}`, 'Enemies hit harder and arrive faster', 'boss', 2.2);
    }
  }

  function pauseGame() {
    if (state !== 'playing') return;
    state = 'paused';
    clearInput();
    if (callbacks.onPause) callbacks.onPause();
  }

  function resumeGame() {
    if (state !== 'paused' && state !== 'levelup' && state !== 'chest') return;
    const fromModal = state !== 'paused';
    state = 'playing';
    clearInput();
    lastFrameTime = performance.now();
    // Ease back in from slow motion so you can see what's around you
    resumeRamp = RESUME_RAMP;
    if (fromModal) clearancePulse();
  }

  // After an upgrade or pod: shove nearby enemies back, wipe nearby bullets
  // and give a moment of invulnerability so a swarm can't kill you on resume.
  function clearancePulse() {
    const R = 260;
    player.invulnTimer = Math.max(player.invulnTimer, 1.2);
    enemyBullets = enemyBullets.filter((b) => Math.hypot(b.x - player.x, b.y - player.y) > R);
    for (const e of enemies) {
      const dx = e.x - player.x;
      const dy = e.y - player.y;
      const d = Math.hypot(dx, dy) || 1;
      if (d >= R + e.radius) continue;
      const resist = 1 - (e.kbResist || 0);
      const force = 900 * (1 - d / (R + e.radius) * 0.5) * resist;
      e.vx += (dx / d) * force;
      e.vy += (dy / d) * force;
      if (!e.boss) e.stunTimer = Math.max(e.stunTimer, 0.6);
    }
    spawnShockwave(player.x, player.y, R, '#3ef0ff', 4);
  }

  function enterEndlessMode() {
    if (state !== 'victory') return;
    endlessMode = true;
    endlessStart = runTime;
    heat = 0;
    bossSchedule.push(runTime + 90);
    state = 'playing';
    clearInput();
    lastFrameTime = performance.now();
    window.NeonAudio.startMusic();
    spawnShockwave(player.x, player.y, 420, '#ffbe0b', 5);
    showBanner('Endless', 'Heat rises every minute', 'good', 3.0);
  }

  function stopToMenu() {
    state = 'menu';
    player = null;
    activeBoss = null;
    clearInput();
    window.NeonAudio.stopMusic();
    window.NeonAudio.setIntensity({ overdrive: false, boss: false });
  }

  // --- Player actions ---
  function readMoveInput() {
    let x = 0;
    let y = 0;
    if (keys['KeyW'] || keys['ArrowUp']) y -= 1;
    if (keys['KeyS'] || keys['ArrowDown']) y += 1;
    if (keys['KeyA'] || keys['ArrowLeft']) x -= 1;
    if (keys['KeyD'] || keys['ArrowRight']) x += 1;
    if (x !== 0 || y !== 0) {
      const len = Math.hypot(x, y);
      x /= len;
      y /= len;
    } else if (pad.mx || pad.my) {
      // Analog: keep partial tilt for fine control, cap at full speed
      const len = Math.hypot(pad.mx, pad.my);
      x = pad.mx / Math.max(1, len);
      y = pad.my / Math.max(1, len);
    }
    return { x, y };
  }

  function triggerDash() {
    if (!player || player.dashCooldown > 0 || player.dashTimer > 0) return;
    const stats = getComputedStats();
    let { x: dx, y: dy } = readMoveInput();
    if (dx === 0 && dy === 0) {
      dx = Math.cos(player.angle);
      dy = Math.sin(player.angle);
    }

    player.dashDirX = dx;
    player.dashDirY = dy;
    player.dashTimer = 0.18;
    player.invulnTimer = Math.max(player.invulnTimer, 0.26);
    player.dashCooldown = stats.dashCd;

    window.NeonAudio.dash();
    pushWarp(player.x, player.y, 420, 140);
    addShake(3);
    spawnParticles(player.x, player.y, player.color, 12, 220);

    if (stats.nova > 0) {
      const radius = 90 + stats.nova * 40;
      spawnShockwave(player.x, player.y, radius, '#00f5ff', 4);
      enemyBullets = enemyBullets.filter((b) => Math.hypot(b.x - player.x, b.y - player.y) > radius);
      for (const e of grid.query(player.x, player.y, radius)) {
        if (e.dead) continue;
        if (Math.hypot(e.x - player.x, e.y - player.y) <= radius + e.radius) {
          e.stunTimer = 0.6 + stats.nova * 0.2;
          damageEnemy(e, 14 * stats.dmg, 0, 0);
        }
      }
    }
  }

  function triggerOverdrive() {
    if (!player || player.overdriveCharge < 100 || player.overdriveTimer > 0) return;
    player.overdriveCharge = 0;
    player.overdriveTimer = OVERDRIVE_DURATION;
    player.invulnTimer = Math.max(player.invulnTimer, 0.85);

    window.NeonAudio.overdrive();
    window.NeonAudio.setIntensity({ overdrive: true });
    addShake(10);
    spawnShockwave(player.x, player.y, 300, '#ffbe0b', 6);
    spawnParticles(player.x, player.y, '#ffbe0b', 36, 420);
    spawnFloatText(player.x, player.y - 42, 'OVERDRIVE', '#ffb21f', 20);
    enemyBullets = enemyBullets.filter((b) => Math.hypot(b.x - player.x, b.y - player.y) > 300);
  }

  // --- Main loop ---
  function loop(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000));
    lastFrameTime = now;
    pollGamepad();
    if (state === 'playing') {
      if (hitStop > 0) hitStop -= dt;
      else {
        if (slowMo > 0) slowMo -= dt;
        let scale = slowMo > 0 ? 0.3 : 1;
        if (resumeRamp > 0) {
          // 0.2x right after the menu closes, back to full speed over RESUME_RAMP
          scale = Math.min(scale, 0.2 + 0.8 * (1 - resumeRamp / RESUME_RAMP));
          resumeRamp -= dt;
        }
        update(dt * scale);
      }
    }
    if (state !== 'paused') updateWarp(dt);
    if (state === 'menu' && Math.random() < dt * 0.8) {
      pushWarp(Math.random() * ARENA_W, Math.random() * ARENA_H, 260 + Math.random() * 300, 220);
    }
    render(now / 1000);
    requestAnimationFrame(loop);
  }

  function update(dt) {
    runTime += dt;
    mouse.worldX = (mouse.x - view.ox) / view.scale;
    mouse.worldY = (mouse.y - view.oy) / view.scale;

    const stats = getComputedStats();
    updatePlayer(dt, stats);

    grid.clear();
    for (const e of enemies) grid.insert(e);

    updateWeapon(dt, stats);
    updateBlades(dt, stats);
    updateProjectiles(dt);
    updateEnemyBullets(dt);
    updateEnemies(dt);
    updateSpawnQueue(dt);
    updateDirector(dt);
    updateHazardZones(dt);
    updatePickups(dt);
    updateVfx(dt);

    if (enemies.some((e) => e.dead)) enemies = enemies.filter((e) => !e.dead);

    if (comboTimer > 0) {
      comboTimer -= dt;
      if (comboTimer <= 0) comboCount = 0;
    }
    if (bannerTimer > 0) bannerTimer -= dt;

    if (shake.amt > 0.1) {
      shake.amt *= Math.pow(0.02, dt);
      shake.x = (Math.random() * 2 - 1) * shake.amt;
      shake.y = (Math.random() * 2 - 1) * shake.amt;
    } else {
      shake.amt = shake.x = shake.y = 0;
    }

    // Level-ups are resolved after the frame so the world isn't mid-update
    if (state === 'playing' && pendingLevelUps > 0) openLevelUp();

    if (callbacks.onHudUpdate) callbacks.onHudUpdate(getHudSnapshot());
  }

  function updatePlayer(dt, stats) {
    const p = player;
    if (p.invulnTimer > 0) p.invulnTimer -= dt;
    if (p.hurtFlash > 0) p.hurtFlash -= dt;
    if (p.dashCooldown > 0) p.dashCooldown = Math.max(0, p.dashCooldown - dt);

    if (p.overdriveTimer > 0) {
      p.overdriveTimer -= dt;
      if (p.overdriveTimer <= 0) {
        p.overdriveTimer = 0;
        window.NeonAudio.setIntensity({ overdrive: false });
      }
    }

    if (p.dashTimer > 0) {
      p.dashTimer -= dt;
      const dashSpeed = stats.speed * 3.4;
      p.vx = p.dashDirX * dashSpeed;
      p.vy = p.dashDirY * dashSpeed;
      afterimages.push({ x: p.x, y: p.y, angle: p.angle, color: p.overdriveTimer > 0 ? '#ffbe0b' : p.color, life: 0.22, maxLife: 0.22 });
    } else {
      const input = readMoveInput();
      const accel = Math.min(1, dt * 16);
      p.vx += (input.x * stats.speed - p.vx) * accel;
      p.vy += (input.y * stats.speed - p.vy) * accel;
    }

    p.x = clamp(p.x + p.vx * dt, p.radius, ARENA_W - p.radius);
    p.y = clamp(p.y + p.vy * dt, p.radius, ARENA_H - p.radius);

    p.trail = p.trail || [];
    p.trail.push({ x: p.x - Math.cos(p.angle) * 14, y: p.y - Math.sin(p.angle) * 14 });
    if (p.trail.length > 14) p.trail.shift();

    if (pad.aiming) {
      p.angle = Math.atan2(pad.ay, pad.ax);
    } else if (isAimingAtCursor()) {
      p.angle = Math.atan2(mouse.worldY - p.y, mouse.worldX - p.x);
    } else {
      const target = findNearestEnemy(p.x, p.y, 760);
      let targetAngle = null;
      if (target) targetAngle = Math.atan2(target.y - p.y, target.x - p.x);
      else if (Math.hypot(p.vx, p.vy) > 20) targetAngle = Math.atan2(p.vy, p.vx);
      if (targetAngle !== null) {
        let diff = targetAngle - p.angle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        p.angle += diff * Math.min(1, dt * 18);
      }
    }
  }

  function isAimingAtCursor() {
    return manualAim || mouse.down;
  }

  function isManuallyAiming() {
    return pad.aiming || isAimingAtCursor();
  }

  // --- Weapons ---
  function findNearestEnemy(x, y, maxRange = 900, excludeSet = null) {
    let best = null;
    let bestD2 = maxRange * maxRange;
    for (const e of enemies) {
      if (e.dead || (excludeSet && excludeSet.has(e))) continue;
      const d2 = (e.x - x) ** 2 + (e.y - y) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = e;
      }
    }
    return best;
  }

  function updateWeapon(dt, stats) {
    const p = player;
    const w = WEAPONS[p.weaponId];
    p.fireTimer -= dt;
    if (p.fireTimer > 0) return;
    // Auto-aim only fires when something is in range; manual aim always fires
    if (!isManuallyAiming() && !findNearestEnemy(p.x, p.y, 760)) {
      p.fireTimer = 0;
      return;
    }
    p.fireTimer = w.cd / stats.fireRate;

    const aim = pad.aiming ? Math.atan2(pad.ay, pad.ax) : isAimingAtCursor() ? Math.atan2(mouse.worldY - p.y, mouse.worldX - p.x) : p.angle;
    const count = w.count + stats.extraShots;
    const step = w.spread + (p.weaponId === 'scatter' ? 0 : stats.extraShots * 0.01);
    const color = p.overdriveTimer > 0 ? '#ffbe0b' : w.color;

    for (let i = 0; i < count; i++) {
      const offset = (i - (count - 1) / 2) * step;
      const a = aim + offset;
      projectiles.push({
        kind: 'bolt',
        x: p.x + Math.cos(a) * 16,
        y: p.y + Math.sin(a) * 16,
        vx: Math.cos(a) * w.speed * stats.projSpeed,
        vy: Math.sin(a) * w.speed * stats.projSpeed,
        radius: w.radius,
        dmg: w.dmg * stats.dmg,
        pierce: w.pierce + stats.pierce,
        bounces: stats.bounces,
        chain: stats.chainJumps,
        life: w.life,
        color,
        hitSet: new Set(),
      });
    }
    p.shotCount++;
    window.NeonAudio.shoot(p.weaponId === 'rail_slug' ? 0.8 : 1.0);

    if (stats.missiles > 0 && p.shotCount % 4 === 0) {
      for (let i = 0; i < stats.missiles; i++) {
        const a = aim + (i - (stats.missiles - 1) / 2) * 0.6 + Math.PI * (Math.random() < 0.5 ? 0.5 : -0.5) * 0.4;
        projectiles.push({
          kind: 'missile',
          x: p.x,
          y: p.y,
          vx: Math.cos(a) * 300,
          vy: Math.sin(a) * 300,
          speed: 480,
          radius: 7,
          blastR: 60,
          dmg: 22 * stats.dmg,
          pierce: 1,
          bounces: 0,
          chain: 0,
          life: 2.4,
          color: '#ff5c33',
          hitSet: new Set(),
        });
      }
    }
  }

  function bladePositions(stats) {
    const out = [];
    const n = stats.blades;
    for (let i = 0; i < n; i++) {
      const a = player.bladeAngle + (i * Math.PI * 2) / n;
      out.push({ x: player.x + Math.cos(a) * 64, y: player.y + Math.sin(a) * 64 });
    }
    return out;
  }

  function updateBlades(dt, stats) {
    if (stats.blades <= 0) return;
    player.bladeAngle += dt * 3.4;
    const bladeR = 11;
    for (const b of bladePositions(stats)) {
      for (const e of grid.query(b.x, b.y, bladeR + 40)) {
        if (e.dead || e.bladeHitCd > 0) continue;
        if (Math.hypot(e.x - b.x, e.y - b.y) <= bladeR + e.radius) {
          e.bladeHitCd = 0.3;
          const d = Math.hypot(e.x - player.x, e.y - player.y) || 1;
          damageEnemy(e, 12 * stats.dmg, ((e.x - player.x) / d) * 120, ((e.y - player.y) / d) * 120);
        }
      }
      for (let i = enemyBullets.length - 1; i >= 0; i--) {
        const eb = enemyBullets[i];
        if (Math.hypot(eb.x - b.x, eb.y - b.y) <= bladeR + eb.radius) {
          enemyBullets.splice(i, 1);
          spawnParticles(eb.x, eb.y, '#ff2a85', 3, 120);
        }
      }
    }
  }

  function updateProjectiles(dt) {
    for (let i = projectiles.length - 1; i >= 0; i--) {
      const p = projectiles[i];
      p.life -= dt;
      if (p.life <= 0) {
        if (p.kind === 'missile') detonateMissile(p);
        projectiles.splice(i, 1);
        continue;
      }

      if (p.kind === 'missile') {
        const target = findNearestEnemy(p.x, p.y, 600);
        if (target) {
          const desired = Math.atan2(target.y - p.y, target.x - p.x);
          const cur = Math.atan2(p.vy, p.vx);
          let diff = desired - cur;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          const na = cur + Math.min(Math.abs(diff), dt * 7) * Math.sign(diff);
          p.vx = Math.cos(na) * p.speed;
          p.vy = Math.sin(na) * p.speed;
        }
      }

      p.x += p.vx * dt;
      p.y += p.vy * dt;

      // Arena walls: bounce (Ricochet) or vanish
      let hitWall = false;
      if (p.x < p.radius || p.x > ARENA_W - p.radius) {
        hitWall = true;
        p.vx = -p.vx;
        p.x = clamp(p.x, p.radius, ARENA_W - p.radius);
      }
      if (p.y < p.radius || p.y > ARENA_H - p.radius) {
        hitWall = true;
        p.vy = -p.vy;
        p.y = clamp(p.y, p.radius, ARENA_H - p.radius);
      }
      if (hitWall) {
        if (p.kind === 'missile') {
          detonateMissile(p);
          projectiles.splice(i, 1);
          continue;
        }
        if (p.bounces > 0) {
          p.bounces--;
          p.life = Math.max(p.life, 0.5);
          p.hitSet.clear();
        } else {
          projectiles.splice(i, 1);
          continue;
        }
      }

      let remove = false;
      for (const e of grid.query(p.x, p.y, p.radius + 50)) {
        if (e.dead || p.hitSet.has(e)) continue;
        if (Math.hypot(e.x - p.x, e.y - p.y) > p.radius + e.radius) continue;
        p.hitSet.add(e);
        if (p.kind === 'missile') {
          detonateMissile(p);
          remove = true;
          break;
        }
        const sp = Math.hypot(p.vx, p.vy) || 1;
        damageEnemy(e, p.dmg, (p.vx / sp) * 90, (p.vy / sp) * 90);
        if (p.chain > 0 && !p.chained) {
          p.chained = true;
          chainArc(e, p.chain, p.dmg * 0.5);
        }
        if (p.pierce <= 0) {
          remove = true;
          break;
        }
        p.pierce--;
      }
      if (remove) projectiles.splice(i, 1);
    }
  }

  function chainArc(from, jumps, dmg) {
    const hit = new Set([from]);
    let cur = from;
    for (let j = 0; j < jumps; j++) {
      const next = findNearestEnemy(cur.x, cur.y, 190, hit);
      if (!next) break;
      hit.add(next);
      lightningBolts.push({ pts: buildLightningPoints(cur.x, cur.y, next.x, next.y), color: '#c084fc', life: 0.16, maxLife: 0.16, width: 2.2 });
      damageEnemy(next, dmg, 0, 0);
      cur = next;
    }
    if (hit.size > 1) window.NeonAudio.zap();
  }

  function detonateMissile(p) {
    spawnShockwave(p.x, p.y, p.blastR, p.color, 3);
    spawnParticles(p.x, p.y, p.color, 10, 220);
    window.NeonAudio.explode(0.5);
    for (const e of grid.query(p.x, p.y, p.blastR + 30)) {
      if (e.dead) continue;
      const dx = e.x - p.x;
      const dy = e.y - p.y;
      const d = Math.hypot(dx, dy) || 1;
      if (d <= p.blastR + e.radius) damageEnemy(e, p.dmg, (dx / d) * 160, (dy / d) * 160);
    }
  }

  function updateEnemyBullets(dt) {
    const coreR = PLAYER_CORE_R;
    for (let i = enemyBullets.length - 1; i >= 0; i--) {
      const b = enemyBullets[i];
      b.life -= dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      if (b.life <= 0 || b.x < -20 || b.x > ARENA_W + 20 || b.y < -20 || b.y > ARENA_H + 20) {
        enemyBullets.splice(i, 1);
        continue;
      }
      const d = Math.hypot(b.x - player.x, b.y - player.y);
      if (d <= b.radius + coreR) {
        if (hurtPlayer(b.dmg, b.source)) {
          spawnParticles(b.x, b.y, b.color, 6, 150);
          enemyBullets.splice(i, 1);
        }
      } else if (!b.grazed && d <= b.radius + GRAZE_R) {
        b.grazed = true;
        score += 10;
        if (player.overdriveTimer <= 0) player.overdriveCharge = Math.min(100, player.overdriveCharge + 2.5);
      }
    }
  }

  // --- Director ---
  function unlockedTypes() {
    const t = runTime;
    const types = ['dart'];
    if (t >= 25 || endlessMode) types.push('splitter');
    if (t >= 60 || endlessMode) types.push('lancer');
    if (t >= 120 || endlessMode) types.push('sentinel');
    if (t >= 150 || endlessMode) types.push('goliath');
    return types;
  }

  function pickEnemyType() {
    const weights = { dart: 5, splitter: 3, lancer: 2.5, sentinel: 2, goliath: 1 };
    const types = unlockedTypes();
    let total = 0;
    for (const t of types) total += weights[t];
    let r = Math.random() * total;
    for (const t of types) {
      r -= weights[t];
      if (r <= 0) return t;
    }
    return types[0];
  }

  function nextBossTime() {
    return bossSchedule.length ? bossSchedule[0] : null;
  }

  function updateDirector(dt) {
    updateHeat();
    const newWave = Math.floor(runTime / WAVE_LENGTH) + 1;
    if (newWave !== wave) {
      wave = newWave;
      if (!activeBoss) showBanner(`Wave ${wave}`, waveSubtitle(), 'info', 1.8);
    }

    const bt = nextBossTime();
    if (bt !== null && runTime >= bt && !activeBoss) {
      bossSchedule.shift();
      const def = BOSS_TYPES[Math.min(bossesDefeated, BOSS_TYPES.length - 1)];
      spawnBoss(def);
      return;
    }

    // Bosses get the arena to themselves (plus their own escorts)
    if (activeBoss) return;

    spawnTimer -= dt;
    if (spawnTimer > 0) return;
    const minutes = runTime / 60;
    spawnTimer = Math.max(0.3, 1.3 - minutes * 0.3) / currentDiff.countMult / (1 + heat * 0.25);
    const cap = Math.min(110, ENEMY_CAP + heat * 10);
    const alive = enemies.length + spawnQueue.length;
    if (alive >= cap) return;
    const batch = Math.min(cap - alive, 1 + Math.floor(runTime / 40) + heat);
    for (let i = 0; i < batch; i++) queueSpawn(pickEnemyType());
  }

  // Enemies appear with a visible warning marker, never on top of the player
  function queueSpawn(type, x, y) {
    let sx = x;
    let sy = y;
    if (sx === undefined) {
      for (let tries = 0; tries < 20; tries++) {
        sx = 40 + Math.random() * (ARENA_W - 80);
        sy = 40 + Math.random() * (ARENA_H - 80);
        if (Math.hypot(sx - player.x, sy - player.y) >= SAFE_SPAWN_DIST) break;
      }
    }
    spawnQueue.push({ type, x: sx, y: sy, timer: SPAWN_WARN_TIME, maxTimer: SPAWN_WARN_TIME });
  }

  function updateSpawnQueue(dt) {
    for (let i = spawnQueue.length - 1; i >= 0; i--) {
      const s = spawnQueue[i];
      s.timer -= dt;
      if (s.timer <= 0) {
        spawnQueue.splice(i, 1);
        spawnEnemy(s.type, s.x, s.y);
      }
    }
  }

  function spawnEnemy(typeKey, x, y) {
    const def = ENEMY_TYPES[typeKey];
    const sc = scaling();
    const hp = Math.round(def.hp * sc.hp);
    const e = {
      typeKey,
      name: def.name,
      shape: def.shape,
      color: def.color,
      radius: def.radius,
      hp,
      maxHp: hp,
      speed: def.speed * sc.speed,
      dmg: Math.round(def.dmg * sc.dmg),
      xp: Math.max(1, Math.round(def.score / 20)),
      score: def.score,
      kbResist: def.kbResist || 0,
      splits: !!def.splits,
      lancer: !!def.lancer,
      sentinel: !!def.sentinel,
      goliath: !!def.goliath,
      elite: false,
      boss: false,
      dead: false,
      x: clamp(x, def.radius, ARENA_W - def.radius),
      y: clamp(y, def.radius, ARENA_H - def.radius),
      vx: 0,
      vy: 0,
      angle: Math.atan2(player.y - y, player.x - x),
      spin: 0,
      hitFlash: 0,
      slowTimer: 0,
      stunTimer: 0,
      bladeHitCd: 0,
      aiState: 'chase',
      aiTimer: 1.2 + Math.random() * 1.2,
      aimX: 0,
      aimY: 0,
      chargeVx: 0,
      chargeVy: 0,
    };
    enemies.push(e);
    return e;
  }

  function spawnBoss(def) {
    const hp = Math.round(def.hp * currentDiff.hpMult * (1 + bossesDefeated * 0.5) * (endlessMode ? 1 + runTime / 300 : 1));
    // Boss enters at the edge furthest from the player
    const x = player.x < ARENA_W / 2 ? ARENA_W - 120 : 120;
    const boss = {
      typeKey: def.id,
      name: def.name,
      shape: 'boss',
      color: def.color,
      baseColor: def.color,
      radius: def.radius,
      hp,
      maxHp: hp,
      speed: def.speed * currentDiff.speedMult,
      dmg: Math.round(def.dmg * currentDiff.dmgMult),
      xp: 40,
      score: def.score,
      kbResist: 0.98,
      elite: true,
      boss: true,
      dead: false,
      x,
      y: ARENA_H / 2,
      vx: 0,
      vy: 0,
      angle: 0,
      spin: 0,
      hitFlash: 0,
      slowTimer: 0,
      stunTimer: 0,
      bladeHitCd: 0,
      aiTimer: 2.0,
      aiPhase: -1,
      spiralTicks: 0,
      spiralTickCd: 0,
      spiralAngle: 0,
      enraged: false,
      chargeTimer: 0,
      windupTimer: 0,
      chargeVx: 0,
      chargeVy: 0,
      aimX: 0,
      aimY: 0,
    };
    // Clear the small fry so the duel is readable
    for (const e of enemies) {
      if (!e.dead) {
        e.dead = true;
        spawnParticles(e.x, e.y, e.color, 4, 160);
      }
    }
    spawnQueue = [];
    enemies.push(boss);
    activeBoss = boss;
    window.NeonAudio.bossWarning();
    window.NeonAudio.setIntensity({ boss: true });
    showBanner(def.name, 'Boss incoming', 'boss', 3.0);
    addShake(8);
  }

  function updateEnemies(dt) {
    for (const e of enemies) {
      if (e.dead) continue;
      if (e.hitFlash > 0) e.hitFlash -= dt;
      if (e.slowTimer > 0) e.slowTimer -= dt;
      if (e.bladeHitCd > 0) e.bladeHitCd -= dt;
      e.spin += dt;

      const dx = player.x - e.x;
      const dy = player.y - e.y;
      const dist = Math.hypot(dx, dy) || 1;

      if (e.stunTimer > 0) {
        e.stunTimer -= dt;
        e.slowTimer = Math.max(e.slowTimer, 0.05);
        // Per game-second, not per frame, so it behaves the same in slow motion
        const drag = Math.pow(0.85, dt * 60);
        e.vx *= drag;
        e.vy *= drag;
      } else if (e.boss) {
        updateBossAI(e, dt, dx, dy, dist);
      } else if (e.lancer) {
        updateLancerAI(e, dt, dx, dy, dist);
      } else if (e.sentinel) {
        updateSentinelAI(e, dt, dx, dy, dist);
      } else {
        const spd = e.speed * (e.slowTimer > 0 ? 0.5 : 1);
        e.vx += ((dx / dist) * spd - e.vx) * Math.min(1, dt * 6);
        e.vy += ((dy / dist) * spd - e.vy) * Math.min(1, dt * 6);
        e.angle = Math.atan2(dy, dx);
        if (e.goliath) updateGoliathGuns(e, dt, dist);
      }

      // Soft separation
      let sepX = 0;
      let sepY = 0;
      for (const o of grid.query(e.x, e.y, e.radius * 2.2)) {
        if (o === e || o.dead) continue;
        const ox = e.x - o.x;
        const oy = e.y - o.y;
        const od = Math.hypot(ox, oy);
        const minD = e.radius + o.radius;
        if (od > 0.01 && od < minD) {
          const push = (minD - od) / minD;
          sepX += (ox / od) * push * 140;
          sepY += (oy / od) * push * 140;
        }
      }

      e.x = clamp(e.x + (e.vx + sepX) * dt, e.radius, ARENA_W - e.radius);
      e.y = clamp(e.y + (e.vy + sepY) * dt, e.radius, ARENA_H - e.radius);

      if (Math.hypot(player.x - e.x, player.y - e.y) < e.radius + player.radius * 0.7) {
        hurtPlayer(e.dmg, `${e.name} (ramming)`);
      }
    }
  }

  function fireBullet(owner, angle, speed, dmg, color, radius = 6, life = 4) {
    enemyBullets.push({ x: owner.x, y: owner.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, radius, dmg, color, life, source: `${owner.name} bullet` });
  }

  function updateLancerAI(e, dt, dx, dy, dist) {
    const slow = e.slowTimer > 0 ? 0.5 : 1;
    if (e.aiState === 'chase') {
      e.angle = Math.atan2(dy, dx);
      e.vx += ((dx / dist) * e.speed * slow - e.vx) * Math.min(1, dt * 6);
      e.vy += ((dy / dist) * e.speed * slow - e.vy) * Math.min(1, dt * 6);
      e.aiTimer -= dt;
      if (e.aiTimer <= 0 && dist < 340) {
        e.aiState = 'windup';
        e.aiTimer = 0.65;
        e.chargeVx = (dx / dist) * 560;
        e.chargeVy = (dy / dist) * 560;
        e.aimX = e.x + (dx / dist) * 260;
        e.aimY = e.y + (dy / dist) * 260;
      }
    } else if (e.aiState === 'windup') {
      e.vx *= 0.7;
      e.vy *= 0.7;
      e.aiTimer -= dt;
      if (e.aiTimer <= 0) {
        e.aiState = 'dash';
        e.aiTimer = 0.42;
      }
    } else if (e.aiState === 'dash') {
      e.vx = e.chargeVx * slow;
      e.vy = e.chargeVy * slow;
      e.aiTimer -= dt;
      if (e.aiTimer <= 0) {
        e.aiState = 'chase';
        e.aiTimer = 2.0;
      }
    }
  }

  function updateSentinelAI(e, dt, dx, dy, dist) {
    e.angle = Math.atan2(dy, dx);
    const slow = e.slowTimer > 0 ? 0.5 : 1;
    // Keep mid range and strafe
    const radial = dist > 340 ? 1 : dist < 230 ? -0.8 : 0;
    const px = -dy / dist;
    const py = dx / dist;
    const tx = ((dx / dist) * radial + px * 0.5) * e.speed * slow;
    const ty = ((dy / dist) * radial + py * 0.5) * e.speed * slow;
    e.vx += (tx - e.vx) * Math.min(1, dt * 4);
    e.vy += (ty - e.vy) * Math.min(1, dt * 4);

    e.aiTimer -= dt;
    if (e.aiState === 'chase' && e.aiTimer <= 0 && dist < 520) {
      e.aiState = 'aim';
      e.aiTimer = 0.5;
      e.aimX = player.x;
      e.aimY = player.y;
    } else if (e.aiState === 'aim' && e.aiTimer <= 0) {
      const a = Math.atan2(e.aimY - e.y, e.aimX - e.x);
      const spd = 260 * currentDiff.bulletSpeedMult;
      for (let k = -1; k <= 1; k++) fireBullet(e, a + k * 0.22, spd, e.dmg, '#ff2a55');
      e.aiState = 'chase';
      e.aiTimer = 2.4;
    }
  }

  function updateGoliathGuns(e, dt, dist) {
    e.aiTimer -= dt;
    if (e.aiTimer <= 0 && dist < 600) {
      e.aiTimer = 3.6;
      const spd = 170 * currentDiff.bulletSpeedMult;
      for (let k = 0; k < 10; k++) fireBullet(e, (k * Math.PI * 2) / 10 + e.spin, spd, Math.round(e.dmg * 0.7), '#ff7b00');
      spawnShockwave(e.x, e.y, 60, '#ff7b00', 2);
    }
  }

  function updateBossAI(boss, dt, dx, dy, dist) {
    boss.angle += dt * (boss.enraged ? 1.8 : 1.0);
    const isLev = boss.typeKey === 'leviathan';

    if (!boss.enraged && boss.hp <= boss.maxHp * 0.5) {
      boss.enraged = true;
      boss.color = '#ff2a55';
      spawnShockwave(boss.x, boss.y, 260, '#ff2a55', 5);
      showBanner('Enraged', boss.name, 'boss', 2.2);
      addShake(8);
    }

    if (boss.windupTimer > 0) {
      boss.windupTimer -= dt;
      boss.vx *= 0.8;
      boss.vy *= 0.8;
      if (boss.windupTimer <= 0) boss.chargeTimer = 0.55;
      return;
    }
    if (boss.chargeTimer > 0) {
      boss.chargeTimer -= dt;
      boss.vx = boss.chargeVx;
      boss.vy = boss.chargeVy;
      return;
    }

    // Hover at mid range instead of body-blocking the player
    const radial = dist > 300 ? 1 : dist < 200 ? -1 : 0;
    const spd = boss.speed * (boss.enraged ? 1.25 : 1) * (boss.slowTimer > 0 ? 0.5 : 1);
    boss.vx += ((dx / dist) * radial * spd + (-dy / dist) * spd * 0.4 - boss.vx) * Math.min(1, dt * 3);
    boss.vy += ((dy / dist) * radial * spd + (dx / dist) * spd * 0.4 - boss.vy) * Math.min(1, dt * 3);

    const bSpd = 230 * currentDiff.bulletSpeedMult;
    const bDmg = Math.round(16 * currentDiff.dmgMult);

    if (boss.spiralTicks > 0) {
      boss.spiralTickCd -= dt;
      if (boss.spiralTickCd <= 0) {
        boss.spiralTicks--;
        boss.spiralTickCd = 0.13;
        boss.spiralAngle += 0.3;
        const arms = isLev ? 5 : 4;
        for (let k = 0; k < arms; k++) fireBullet(boss, boss.spiralAngle + (k * Math.PI * 2) / arms, bSpd, bDmg, '#00f5ff', 7);
      }
    }

    boss.aiTimer -= dt;
    if (boss.aiTimer > 0) return;
    const rate = boss.enraged ? 0.7 : 1.0;
    boss.aiPhase = (boss.aiPhase + 1) % 4;

    if (boss.aiPhase === 0) {
      // Radial ring with a gap aimed away from nothing: always dodgeable via the spaces
      const count = (isLev ? 20 : 14) + (boss.enraged ? 4 : 0);
      for (let k = 0; k < count; k++) fireBullet(boss, (k * Math.PI * 2) / count + boss.spin, bSpd, bDmg, boss.color, 7);
      spawnShockwave(boss.x, boss.y, 110, boss.color, 3);
      boss.aiTimer = 1.6 * rate;
    } else if (boss.aiPhase === 1) {
      const baseA = Math.atan2(dy, dx);
      for (let k = -2; k <= 2; k++) fireBullet(boss, baseA + k * 0.16, bSpd * 1.3, bDmg + 4, '#ffbe0b', 8);
      boss.spiralTicks = boss.enraged ? 10 : 7;
      boss.spiralTickCd = 0.1;
      boss.aiTimer = 1.8 * rate;
    } else if (boss.aiPhase === 2) {
      // Telegraphed charge: dashed line shows the path
      boss.windupTimer = 0.7;
      boss.chargeVx = (dx / dist) * 480;
      boss.chargeVy = (dy / dist) * 480;
      boss.aimX = boss.x + (dx / dist) * 264;
      boss.aimY = boss.y + (dy / dist) * 264;
      boss.aiTimer = 1.9 * rate;
    } else {
      spawnHazardCluster(boss.enraged ? 4 : 3);
      const escorts = isLev ? 3 : 2;
      for (let s = 0; s < escorts; s++) {
        const a = (s * Math.PI * 2) / escorts + Math.random();
        queueSpawn(isLev && s === 0 ? 'lancer' : 'dart', boss.x + Math.cos(a) * 90, boss.y + Math.sin(a) * 90);
      }
      boss.aiTimer = 2.0 * rate;
    }
  }

  function spawnHazardCluster(count) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const dist = i === 0 ? Math.random() * 40 : 100 + Math.random() * 140;
      hazardZones.push({
        x: clamp(player.x + player.vx * 0.4 + Math.cos(a) * dist, 30, ARENA_W - 30),
        y: clamp(player.y + player.vy * 0.4 + Math.sin(a) * dist, 30, ARENA_H - 30),
        radius: 62,
        timer: 1.4,
        maxTimer: 1.4,
        dmg: Math.round(24 * currentDiff.dmgMult),
      });
    }
  }

  function updateHazardZones(dt) {
    for (let i = hazardZones.length - 1; i >= 0; i--) {
      const h = hazardZones[i];
      h.timer -= dt;
      if (h.timer <= 0) {
        hazardZones.splice(i, 1);
        spawnShockwave(h.x, h.y, h.radius * 1.1, '#ff2a55', 3);
        window.NeonAudio.explode(0.5);
        if (Math.hypot(player.x - h.x, player.y - h.y) <= h.radius + PLAYER_CORE_R) hurtPlayer(h.dmg, 'Orbital strike');
      }
    }
  }

  // --- Damage & death ---
  function damageEnemy(e, rawDmg, kbX, kbY) {
    if (e.dead) return;
    const stats = getComputedStats();
    const isCrit = Math.random() < stats.critChance;
    const dmg = Math.max(1, Math.round(rawDmg * (isCrit ? stats.critMult : 1)));
    e.hp -= dmg;
    e.hitFlash = 0.08;
    const resist = 1 - (e.kbResist || 0);
    e.vx += kbX * resist;
    e.vy += kbY * resist;

    if (options.numbers && (isCrit || e.boss)) {
      spawnFloatText(e.x + (Math.random() - 0.5) * 10, e.y - e.radius, isCrit ? `${dmg}!` : `${dmg}`, isCrit ? '#ffbe0b' : '#ffffff', isCrit ? 15 : 12);
    }
    window.NeonAudio.hit(isCrit);
    if (e.hp <= 0) killEnemy(e);
  }

  function killEnemy(e) {
    e.dead = true;
    kills++;
    comboCount++;
    comboTimer = 2.4;
    if (comboCount > bestCombo) bestCombo = comboCount;
    score += e.score + Math.min(50, comboCount);
    if (player.overdriveTimer <= 0) {
      player.overdriveCharge = Math.min(100, player.overdriveCharge + (e.boss ? 50 : 2));
    }
    spawnParticles(e.x, e.y, e.color, e.boss ? 28 : 5, e.boss ? 300 : 170);

    if (e.splits) {
      for (let s = 0; s < 2; s++) {
        const a = Math.random() * Math.PI * 2;
        const m = spawnEnemy('mini', e.x + Math.cos(a) * 14, e.y + Math.sin(a) * 14);
        m.vx = Math.cos(a) * 160;
        m.vy = Math.sin(a) * 160;
      }
    }

    const stats = getComputedStats();
    if (stats.shatter > 0 && !e.boss) {
      const r = 50 + stats.shatter * 20;
      spawnShockwave(e.x, e.y, r, '#c084fc', 2);
      for (const o of grid.query(e.x, e.y, r + 30)) {
        if (!o.dead && o !== e && Math.hypot(o.x - e.x, o.y - e.y) <= r + o.radius) {
          damageEnemy(o, 10 * stats.shatter * stats.dmg, 0, 0);
        }
      }
    }

    if (e.boss) {
      slowMo = 1.2;
      bossesDefeated++;
      activeBoss = null;
      enemyBullets = [];
      hazardZones = [];
      addShake(10);
      window.NeonAudio.explode(1.5);
      window.NeonAudio.setIntensity({ boss: false });
      spawnShockwave(e.x, e.y, 260, '#ff2a85', 4);
      creditsEarned += Math.round(40 * player.greedMult);
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI * 2) / 8;
        pickups.push({ kind: 'xp', x: e.x + Math.cos(a) * 40, y: e.y + Math.sin(a) * 40, val: e.xp / 8 + 3, tier: 3, magnet: true });
      }
      pickups.push({ kind: 'chest', x: e.x, y: e.y, magnet: false });

      if (!endlessMode && bossesDefeated >= BOSS_TYPES.length) {
        state = 'victory';
        clearInput();
        window.NeonAudio.stopMusic();
        if (callbacks.onVictory) callbacks.onVictory(getRunSummary(true));
        return;
      }
      if (endlessMode) bossSchedule.push(runTime + 120);
      showBanner('Boss down', 'Grab the supply pod', 'good', 2.4);
      return;
    }

    pickups.push({ kind: 'xp', x: e.x, y: e.y, val: e.xp, tier: e.xp >= 3 ? 2 : 1, magnet: false });
    if (Math.random() < 0.05) pickups.push({ kind: 'credit', x: e.x + 6, y: e.y + 6, val: 3, magnet: false });
    if (Math.random() < 0.012) pickups.push({ kind: 'heal', x: e.x, y: e.y, val: 15, magnet: false, life: 10 });
  }

  // Returns true if the hit landed
  function hurtPlayer(rawDmg, source = 'Unknown') {
    if (state !== 'playing' || player.invulnTimer > 0 || player.dashTimer > 0) return false;
    const dmg = Math.max(1, Math.round(rawDmg));
    player.hp -= dmg;
    player.invulnTimer = HURT_INVULN;
    player.hurtFlash = 0.35;
    damageTaken[source] = (damageTaken[source] || 0) + dmg;
    killedBy = source;
    comboCount = 0;
    hitStop = Math.max(hitStop, 0.07);
    pushWarp(player.x, player.y, -500, 180);
    addShake(7);
    window.NeonAudio.playerDamage();
    spawnFloatText(player.x, player.y - 26, `-${dmg}`, '#ff2a55', 16);
    spawnParticles(player.x, player.y, '#ff2a55', 12, 240);

    if (player.hp <= 0) {
      if (player.revivesLeft > 0) {
        player.revivesLeft--;
        player.hp = Math.round(player.maxHp * 0.6);
        player.invulnTimer = 2.5;
        enemyBullets = [];
        spawnShockwave(player.x, player.y, 320, '#ffbe0b', 6);
        spawnFloatText(player.x, player.y - 40, 'SECOND WIND', '#ffb21f', 20);
        window.NeonAudio.evolution();
        for (const e of enemies) {
          const dx = e.x - player.x;
          const dy = e.y - player.y;
          const d = Math.hypot(dx, dy) || 1;
          if (d < 320) {
            e.vx += (dx / d) * 500 * (1 - (e.kbResist || 0));
            e.vy += (dy / d) * 500 * (1 - (e.kbResist || 0));
          }
        }
      } else {
        player.hp = 0;
        state = 'gameover';
        clearInput();
        window.NeonAudio.explode(1.8);
        window.NeonAudio.stopMusic();
        window.NeonAudio.setIntensity({ overdrive: false, boss: false });
        if (callbacks.onGameOver) callbacks.onGameOver(getRunSummary(false));
      }
    }
    return true;
  }

  // --- Pickups & level up ---
  function updatePickups(dt) {
    const magnetR = 110;
    for (let i = pickups.length - 1; i >= 0; i--) {
      const p = pickups[i];
      if (p.life !== undefined) {
        p.life -= dt;
        if (p.life <= 0) {
          pickups.splice(i, 1);
          continue;
        }
      }
      const dx = player.x - p.x;
      const dy = player.y - p.y;
      const d = Math.hypot(dx, dy) || 1;
      // Heals are never auto-pulled: grabbing one is a choice
      if (p.kind !== 'heal' && d < (p.kind === 'chest' ? 70 : magnetR)) p.magnet = true;
      if (p.magnet) {
        const pull = p.kind === 'chest' ? 320 : 620;
        p.x += (dx / d) * pull * dt;
        p.y += (dy / d) * pull * dt;
      }
      if (d < player.radius + 12) {
        pickups.splice(i, 1);
        if (p.kind === 'xp') {
          window.NeonAudio.pickupXp();
          grantXp(p.val);
        } else if (p.kind === 'credit') {
          const amt = Math.round(p.val * player.greedMult);
          creditsEarned += amt;
          spawnFloatText(player.x, player.y - 24, `+${amt}`, '#ffb21f', 13);
          window.NeonAudio.pickupXp();
        } else if (p.kind === 'heal') {
          player.hp = Math.min(player.maxHp, player.hp + p.val);
          spawnFloatText(player.x, player.y - 26, `+${p.val} HP`, '#22c55e', 15);
          window.NeonAudio.pickupXp();
        } else if (p.kind === 'chest') {
          openSupplyChest();
        }
      }
    }
  }

  function grantXp(amount) {
    player.xp += amount;
    while (player.xp >= player.xpNeeded) {
      player.xp -= player.xpNeeded;
      player.level += 1;
      player.xpNeeded = xpForLevel(player.level);
      pendingLevelUps++;
    }
  }

  function openLevelUp() {
    pendingLevelUps--;
    const choices = buildUpgradeChoices();
    if (choices.length === 0) {
      player.hp = Math.min(player.maxHp, player.hp + 10);
      creditsEarned += 10;
      spawnFloatText(player.x, player.y - 30, '+10 HULL  +10 CR', '#ffbe0b', 15);
      return;
    }
    state = 'levelup';
    lastChoices = choices;
    clearInput();
    window.NeonAudio.levelUp();
    if (callbacks.onLevelUp) callbacks.onLevelUp(choices, player.level, rerolls);
  }

  function buildUpgradeChoices(count = 3) {
    const pool = [];
    for (const u of UPGRADES) {
      const r = rank(u.id);
      if (r >= u.maxRank) continue;
      pool.push({
        id: u.id,
        title: u.name,
        subtitle: r === 0 ? 'NEW' : `RANK ${r} → ${r + 1} (max ${u.maxRank})`,
        desc: u.desc,
        icon: u.icon,
        color: u.color,
        badge: u.badge,
        rank: r,
        maxRank: u.maxRank,
      });
    }
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, count);
  }

  function applyChoice(choice) {
    player.up[choice.id] = rank(choice.id) + 1;
    if (choice.id === 'hull') {
      player.maxHp += 25;
      player.hp = Math.min(player.maxHp, player.hp + 45);
    }
  }

  function reroll() {
    if (state !== 'levelup' || rerolls <= 0) return false;
    // Prefer options that weren't just offered
    const seen = new Set(lastChoices.map((c) => c.id));
    const fresh = buildUpgradeChoices(UPGRADES.length).sort((a, b) => seen.has(a.id) - seen.has(b.id));
    const choices = fresh.slice(0, 3);
    if (choices.length === 0) return false;
    rerolls--;
    lastChoices = choices;
    window.NeonAudio.pickupXp();
    if (callbacks.onLevelUp) callbacks.onLevelUp(choices, player.level, rerolls);
    return true;
  }

  function applyUpgrade(choice) {
    if (!player || !choice || state !== 'levelup') return;
    applyChoice(choice);
    spawnFloatText(player.x, player.y - 36, choice.title, choice.color, 16);
    resumeGame();
  }

  function openSupplyChest() {
    const rewards = [];
    const choices = buildUpgradeChoices(1);
    if (choices.length > 0) {
      applyChoice(choices[0]);
      rewards.push(choices[0]);
    }
    const bonusCr = Math.round(20 * player.greedMult);
    creditsEarned += bonusCr;
    player.hp = Math.min(player.maxHp, player.hp + 30);
    rewards.push({ title: `+${bonusCr} credits`, subtitle: 'Plus 30 hull repaired', color: '#ffb21f' });
    state = 'chest';
    clearInput();
    window.NeonAudio.evolution();
    if (callbacks.onChest) callbacks.onChest(rewards);
  }

  // --- VFX helpers ---
  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function buildLightningPoints(x1, y1, x2, y2) {
    const pts = [{ x: x1, y: y1 }];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    for (let i = 1; i < 5; i++) {
      const t = i / 5;
      const j = (Math.random() - 0.5) * 22;
      pts.push({ x: x1 + dx * t + nx * j, y: y1 + dy * t + ny * j });
    }
    pts.push({ x: x2, y: y2 });
    return pts;
  }

  function spawnParticles(x, y, color, count, maxSpeed) {
    if (particles.length > 160) return;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (0.3 + Math.random() * 0.7) * maxSpeed;
      const life = 0.2 + Math.random() * 0.2;
      particles.push({ x, y, vx: Math.cos(a) * spd, vy: Math.sin(a) * spd, radius: 1.8 + Math.random() * 2, color, life, maxLife: life });
    }
  }

  function spawnShockwave(x, y, maxR, color, lineWidth = 2.5) {
    if (shockwaves.length > 18) shockwaves.shift();
    shockwaves.push({ x, y, r: 8, maxR, color, lineWidth, life: 0.24, maxLife: 0.24 });
    pushWarp(x, y, Math.min(900, maxR * 4), maxR * 1.6);
  }

  function spawnFloatText(x, y, text, color = '#ffffff', size = 14) {
    if (floatTexts.length > 12) floatTexts.shift();
    floatTexts.push({ x, y, text, color, size, life: 0.6, maxLife: 0.6 });
  }

  function showBanner(title, sub = '', kind = 'info', duration = 2.2) {
    bannerText = { title, sub, kind, id: (bannerText && bannerText.id + 1) || 1 };
    bannerTimer = duration;
  }

  function waveSubtitle() {
    const t = runTime;
    if (t >= 150 && t < 150 + WAVE_LENGTH) return 'Hex Goliaths join';
    if (t >= 120 && t < 120 + WAVE_LENGTH) return 'Crimson Sentinels join: they shoot';
    if (t >= 60 && t < 60 + WAVE_LENGTH) return 'Volt Lancers join: watch for the charge line';
    if (t >= 30 && t < 30 + WAVE_LENGTH) return 'Prism Splitters join';
    return '';
  }

  function addShake(amount) {
    if (!options.shake) return;
    shake.amt = Math.min(7, shake.amt + amount * 0.6);
  }

  function updateVfx(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) particles.splice(i, 1);
      else {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 0.94;
        p.vy *= 0.94;
      }
    }
    for (let i = shockwaves.length - 1; i >= 0; i--) {
      const s = shockwaves[i];
      s.life -= dt;
      if (s.life <= 0) shockwaves.splice(i, 1);
      else s.r = 10 + (s.maxR - 10) * (1 - Math.pow(s.life / s.maxLife, 2));
    }
    for (const list of [lightningBolts, afterimages]) {
      for (let i = list.length - 1; i >= 0; i--) {
        list[i].life -= dt;
        if (list[i].life <= 0) list.splice(i, 1);
      }
    }
    for (let i = floatTexts.length - 1; i >= 0; i--) {
      const f = floatTexts[i];
      f.life -= dt;
      f.y -= 40 * dt;
      if (f.life <= 0) floatTexts.splice(i, 1);
    }
  }

  // --- Renderer ---
  const TAU = Math.PI * 2;

  function render(time) {
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#06070b';
    ctx.fillRect(0, 0, width, height);

    if (state === 'menu' || !player) {
      renderMenuBackdrop(time);
      ctx.restore();
      return;
    }

    ctx.save();
    ctx.translate(view.ox + shake.x, view.oy + shake.y);
    ctx.scale(view.scale, view.scale);

    renderArena(time);
    renderHazardZones(time);
    renderSpawnWarnings(time);
    renderPickups(time);
    renderTrail();
    renderAfterimages();
    renderEnemies(time);
    renderBlades(time);
    drawPlayerShip(ctx, player, time);

    // Light layer: everything that emits light is drawn additively
    ctx.globalCompositeOperation = 'lighter';
    renderShockwaves();
    renderProjectiles();
    renderLightning();
    renderParticles();
    ctx.globalCompositeOperation = 'source-over';

    renderEnemyBullets();
    renderFloatTexts();
    ctx.restore();

    renderScreenEffects(time);
    if (isAimingAtCursor() && !pad.aiming && state === 'playing') renderCrosshair();
    ctx.restore();
  }

  function renderScreenEffects(time) {
    const hpFrac = player.hp / player.maxHp;
    const flashScale = options.reduceFlashing ? 0.35 : 1;
    let alpha = 0;
    if (hpFrac < 0.3) alpha = options.reduceFlashing ? 0.16 : 0.16 + Math.sin(time * 6) * 0.07;
    if (player.hurtFlash > 0) alpha = Math.max(alpha, (player.hurtFlash / 0.35) * 0.5 * flashScale);
    if (alpha > 0) {
      const grad = ctx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * 0.3, width / 2, height / 2, Math.max(width, height) * 0.7);
      grad.addColorStop(0, 'rgba(255, 61, 90, 0)');
      grad.addColorStop(1, `rgba(255, 61, 90, ${alpha.toFixed(3)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
    }
    if (player.overdriveTimer > 0) {
      const grad = ctx.createRadialGradient(width / 2, height / 2, width * 0.3, width / 2, height / 2, width * 0.7);
      grad.addColorStop(0, 'rgba(255, 178, 31, 0)');
      grad.addColorStop(1, `rgba(255, 178, 31, ${0.16 * flashScale})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
    }
    // Permanent soft vignette to frame the arena
    const v = ctx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * 0.45, width / 2, height / 2, Math.max(width, height) * 0.75);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, width, height);
  }

  function renderCrosshair() {
    ctx.save();
    ctx.translate(mouse.x, mouse.y);
    ctx.strokeStyle = '#3ef0ff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (const [x1, y1, x2, y2] of [[-14, 0, -5, 0], [5, 0, 14, 0], [0, -14, 0, -5], [0, 5, 0, 14]]) {
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
    }
    ctx.stroke();
    ctx.fillStyle = '#3ef0ff';
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }

  function strokeWarp(color, majorColor) {
    const pts = warp.pts;
    const { cols, rows } = warp;
    for (const major of [false, true]) {
      ctx.strokeStyle = major ? majorColor : color;
      ctx.beginPath();
      for (let r = 0; r < rows; r++) {
        if ((r % 4 === 0) !== major) continue;
        for (let c = 0; c < cols; c++) {
          const i = (r * cols + c) * 4;
          if (c === 0) ctx.moveTo(pts[i], pts[i + 1]);
          else ctx.lineTo(pts[i], pts[i + 1]);
        }
      }
      for (let c = 0; c < cols; c++) {
        if ((c % 4 === 0) !== major) continue;
        for (let r = 0; r < rows; r++) {
          const i = (r * cols + c) * 4;
          if (r === 0) ctx.moveTo(pts[i], pts[i + 1]);
          else ctx.lineTo(pts[i], pts[i + 1]);
        }
      }
      ctx.stroke();
    }
  }

  function renderMenuBackdrop() {
    // Same warp grid as the arena, scaled to cover the screen
    const sc = Math.max(width / ARENA_W, height / ARENA_H);
    ctx.save();
    ctx.translate((width - ARENA_W * sc) / 2, (height - ARENA_H * sc) / 2);
    ctx.scale(sc, sc);
    ctx.lineWidth = 1 / sc;
    strokeWarp('rgba(62, 240, 255, 0.05)', 'rgba(62, 240, 255, 0.11)');
    ctx.restore();
  }

  function renderArena(time) {
    ctx.fillStyle = '#080a11';
    ctx.fillRect(0, 0, ARENA_W, ARENA_H);

    ctx.lineWidth = 1;
    const od = player.overdriveTimer > 0;
    strokeWarp(od ? 'rgba(255, 178, 31, 0.06)' : 'rgba(62, 240, 255, 0.045)', od ? 'rgba(255, 178, 31, 0.12)' : 'rgba(62, 240, 255, 0.1)');

    // Thin wall line plus bright corner brackets
    const wallCol = activeBoss ? '#ff3d5a' : '#3ef0ff';
    ctx.strokeStyle = wallCol;
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(0, 0, ARENA_W, ARENA_H);
    ctx.globalAlpha = 0.6 + Math.sin(time * 2.4) * 0.2;
    ctx.lineWidth = 3;
    const L = 46;
    ctx.beginPath();
    for (const [cx, cy, sx, sy] of [[0, 0, 1, 1], [ARENA_W, 0, -1, 1], [0, ARENA_H, 1, -1], [ARENA_W, ARENA_H, -1, -1]]) {
      ctx.moveTo(cx + sx * L, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + sy * L);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function renderSpawnWarnings(time) {
    for (const s of spawnQueue) {
      const prog = 1 - s.timer / s.maxTimer;
      const def = ENEMY_TYPES[s.type];
      const r = def.radius + 28 * (1 - prog);
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.strokeStyle = def.color;
      ctx.globalAlpha = 0.25 + prog * 0.6;
      ctx.lineWidth = 1.5;
      // Four ticks closing in on the spawn point
      ctx.rotate(prog * 1.2);
      ctx.beginPath();
      for (let k = 0; k < 4; k++) {
        const a = (k * TAU) / 4;
        ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        ctx.lineTo(Math.cos(a) * (r + 8), Math.sin(a) * (r + 8));
      }
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.setLineDash([3, 5]);
      ctx.stroke();
      ctx.restore();
    }
  }

  function renderHazardZones(time) {
    for (const h of hazardZones) {
      const prog = 1 - h.timer / h.maxTimer;
      ctx.save();
      ctx.translate(h.x, h.y);
      ctx.beginPath();
      ctx.arc(0, 0, h.radius, 0, TAU);
      ctx.fillStyle = `rgba(255, 61, 90, ${0.05 + prog * 0.2})`;
      ctx.fill();
      ctx.strokeStyle = '#ff3d5a';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 6]);
      ctx.lineDashOffset = -time * 30;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(3, h.radius * (1 - prog)), 0, TAU);
      ctx.strokeStyle = '#ffb21f';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }
  }

  function renderPickups(time) {
    for (const p of pickups) {
      ctx.save();
      ctx.translate(p.x, p.y);
      if (p.kind === 'xp') {
        const col = p.tier === 3 ? '#fff1c2' : p.tier === 2 ? '#ff8a1f' : '#ffb21f';
        const r = p.tier === 3 ? 6.5 : p.tier === 2 ? 5 : 3.6;
        ctx.rotate(time * 2);
        ctx.strokeStyle = col;
        ctx.fillStyle = col;
        ctx.globalAlpha = 0.25;
        ctx.fillRect(-r, -r, r * 2, r * 2);
        ctx.globalAlpha = 1;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(-r, -r, r * 2, r * 2);
      } else if (p.kind === 'credit') {
        ctx.strokeStyle = '#ebe8df';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(-5, -2);
        ctx.lineTo(-2.5, -5);
        ctx.lineTo(2.5, -5);
        ctx.lineTo(5, -2);
        ctx.lineTo(0, 5);
        ctx.closePath();
        ctx.stroke();
      } else if (p.kind === 'heal') {
        if (p.life < 3 && Math.floor(time * 8) % 2 === 0) ctx.globalAlpha = 0.35;
        const s = 1 + Math.sin(time * 5) * 0.08;
        ctx.scale(s, s);
        ctx.strokeStyle = '#4ade80';
        ctx.fillStyle = 'rgba(74, 222, 128, 0.2)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-3, -9);
        ctx.lineTo(3, -9);
        ctx.lineTo(3, -3);
        ctx.lineTo(9, -3);
        ctx.lineTo(9, 3);
        ctx.lineTo(3, 3);
        ctx.lineTo(3, 9);
        ctx.lineTo(-3, 9);
        ctx.lineTo(-3, 3);
        ctx.lineTo(-9, 3);
        ctx.lineTo(-9, -3);
        ctx.lineTo(-3, -3);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (p.kind === 'chest') {
        const pulse = 1 + Math.sin(time * 6) * 0.06;
        ctx.scale(pulse, pulse);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = '#140f04';
        ctx.strokeStyle = '#ffb21f';
        ctx.lineWidth = 2;
        ctx.fillRect(-12, -12, 24, 24);
        ctx.strokeRect(-12, -12, 24, 24);
        ctx.strokeRect(-6, -6, 12, 12);
        ctx.rotate(-Math.PI / 4);
        ctx.globalAlpha = 0.5 + Math.sin(time * 6) * 0.3;
        ctx.beginPath();
        ctx.arc(0, 0, 26, 0, TAU);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  function renderTrail() {
    const t = player.trail;
    if (!t || t.length < 2) return;
    const col = player.overdriveTimer > 0 ? '255, 178, 31' : '62, 240, 255';
    ctx.lineCap = 'round';
    for (let i = 1; i < t.length; i++) {
      const a = i / t.length;
      ctx.strokeStyle = `rgba(${col}, ${(a * 0.35).toFixed(3)})`;
      ctx.lineWidth = a * 6;
      ctx.beginPath();
      ctx.moveTo(t[i - 1].x, t[i - 1].y);
      ctx.lineTo(t[i].x, t[i].y);
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
  }

  function renderAfterimages() {
    for (const a of afterimages) {
      ctx.save();
      ctx.globalAlpha = (a.life / a.maxLife) * 0.4;
      ctx.translate(a.x, a.y);
      ctx.rotate(a.angle);
      ctx.strokeStyle = a.color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(18, 0);
      ctx.lineTo(-12, 11);
      ctx.lineTo(-7, 0);
      ctx.lineTo(-12, -11);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }
  }

  function renderEnemies() {
    for (const e of enemies) {
      if (e.dead) continue;
      const telegraph = e.aiState === 'windup' || e.aiState === 'aim' || (e.boss && e.windupTimer > 0);
      if (telegraph) {
        ctx.save();
        ctx.strokeStyle = e.aiState === 'aim' ? 'rgba(255, 61, 90, 0.75)' : 'rgba(255, 178, 31, 0.8)';
        ctx.lineWidth = e.boss ? 3 : 1.5;
        ctx.setLineDash([10, 6]);
        ctx.beginPath();
        ctx.moveTo(e.x, e.y);
        ctx.lineTo(e.aimX, e.aimY);
        ctx.stroke();
        ctx.restore();
      }
      drawEnemyShape(ctx, e);
      if (!e.boss && e.hp < e.maxHp && e.maxHp >= 100) {
        const bw = e.radius * 2;
        ctx.fillStyle = 'rgba(0,0,0,0.7)';
        ctx.fillRect(e.x - bw / 2, e.y - e.radius - 9, bw, 3);
        ctx.fillStyle = e.color;
        ctx.fillRect(e.x - bw / 2, e.y - e.radius - 9, bw * (e.hp / e.maxHp), 3);
      }
    }
  }

  function renderBlades(time) {
    const stats = getComputedStats();
    if (stats.blades <= 0) return;
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 42, 133, 0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(player.x, player.y, 64, 0, TAU);
    ctx.stroke();
    ctx.restore();
    for (const b of bladePositions(stats)) {
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(time * 10);
      ctx.strokeStyle = '#ff2a85';
      ctx.fillStyle = '#12060c';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let k = 0; k < 6; k++) {
        const ka = (k * Math.PI) / 3;
        const kr = k % 2 === 0 ? 12 : 4;
        if (k === 0) ctx.moveTo(Math.cos(ka) * kr, Math.sin(ka) * kr);
        else ctx.lineTo(Math.cos(ka) * kr, Math.sin(ka) * kr);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  function renderProjectiles() {
    for (const p of projectiles) {
      const sp = Math.hypot(p.vx, p.vy) || 1;
      const nx = p.vx / sp;
      const ny = p.vy / sp;
      if (p.kind === 'missile') {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(Math.atan2(p.vy, p.vx));
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.moveTo(9, 0);
        ctx.lineTo(-6, 4.5);
        ctx.lineTo(-3, 0);
        ctx.lineTo(-6, -4.5);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
        continue;
      }
      // Bolt: soft colored streak plus hot white core
      const len = Math.min(26, sp * 0.022);
      ctx.strokeStyle = p.color;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(p.x - nx * len, p.y - ny * len);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(p.x - nx * len * 0.6, p.y - ny * len * 0.6);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
  }

  function renderEnemyBullets() {
    // Dark rim first so bullets read on any background, then glow, then core
    ctx.fillStyle = '#06070b';
    ctx.beginPath();
    for (const b of enemyBullets) {
      ctx.moveTo(b.x + b.radius + 3, b.y);
      ctx.arc(b.x, b.y, b.radius + 3, 0, TAU);
    }
    ctx.fill();
    ctx.globalCompositeOperation = 'lighter';
    for (const b of enemyBullets) {
      ctx.fillStyle = b.color;
      ctx.globalAlpha = 0.3;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.radius + 5, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.radius, 0, TAU);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    for (const b of enemyBullets) {
      ctx.moveTo(b.x + b.radius * 0.45, b.y);
      ctx.arc(b.x, b.y, b.radius * 0.45, 0, TAU);
    }
    ctx.fill();
  }

  function renderLightning() {
    for (const l of lightningBolts) {
      ctx.globalAlpha = (l.life / l.maxLife) * 0.9;
      ctx.strokeStyle = l.color;
      ctx.lineWidth = l.width + 2;
      ctx.beginPath();
      l.pts.forEach((pt, i) => (i === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
      ctx.stroke();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function renderShockwaves() {
    for (const s of shockwaves) {
      ctx.globalAlpha = (s.life / s.maxLife) * 0.6;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.lineWidth;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, TAU);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function renderParticles() {
    // Particles are motion streaks, which read as debris rather than dots
    ctx.lineCap = 'round';
    for (const p of particles) {
      ctx.globalAlpha = p.life / p.maxLife;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = p.radius * 0.9;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - p.vx * 0.035, p.y - p.vy * 0.035);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.lineCap = 'butt';
  }

  function renderFloatTexts() {
    ctx.save();
    ctx.textAlign = 'center';
    for (const f of floatTexts) {
      ctx.globalAlpha = Math.min(1, (f.life / f.maxLife) * 1.4);
      ctx.font = `600 ${f.size}px Bahnschrift, "Arial Narrow", sans-serif`;
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#06070b';
      ctx.strokeText(f.text, f.x, f.y);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.restore();
  }

  function currentHint() {
    if (!tutorial) return null;
    if (runTime < 5) return pad.active ? 'Left stick to move. Your ship aims and fires on its own; right stick takes over aim.' : 'WASD or arrow keys to move. Your ship aims and fires on its own.';
    if (runTime < 10) return pad.active ? 'A to dash. Nothing can hurt you mid-dash.' : 'Space to dash. Nothing can hurt you mid-dash.';
    if (runTime < 15) return 'Bullets only hit the white dot in your ship. Pick up the gems to level up.';
    if (runTime < 20) return pad.active ? 'Bullets that skim past you charge Overdrive. X when it is full.' : 'Bullets that skim past you charge Overdrive. E when it is full.';
    return null;
  }

  function getHudSnapshot() {
    if (!player) return null;
    const stats = getComputedStats();
    const bt = nextBossTime();
    return {
      hp: Math.max(0, Math.ceil(player.hp)),
      maxHp: player.maxHp,
      level: player.level,
      xp: player.xp,
      xpNeeded: player.xpNeeded,
      dashReady: player.dashCooldown <= 0,
      dashFrac: 1 - Math.min(1, player.dashCooldown / stats.dashCd),
      overdriveCharge: Math.floor(player.overdriveCharge),
      overdriveActive: player.overdriveTimer > 0,
      overdriveFrac: player.overdriveTimer / OVERDRIVE_DURATION,
      runTime,
      kills,
      score,
      creditsEarned,
      comboCount,
      manualAim,
      wave,
      heat: endlessMode ? heat : null,
      bossIn: !activeBoss && bt !== null ? Math.max(0, bt - runTime) : null,
      weaponId: player.weaponId,
      upgrades: player.up,
      revivesLeft: player.revivesLeft,
      boss: activeBoss ? { name: activeBoss.name, hp: Math.max(0, activeBoss.hp), maxHp: activeBoss.maxHp } : null,
      banner: bannerTimer > 0 ? bannerText : null,
      padActive: pad.active,
      hint: currentHint(),
    };
  }

  function getRunSummary(victory) {
    return {
      victory,
      runTime,
      kills,
      score,
      wave,
      heat: endlessMode ? heat : null,
      level: player ? player.level : 1,
      creditsEarned: creditsEarned + Math.floor(score / 100) + (victory ? Math.round(60 * player.greedMult) : 0),
      weaponId: player ? player.weaponId : null,
      upgrades: player ? { ...player.up } : {},
      killedBy: victory ? null : killedBy,
      damageTaken: { ...damageTaken },
      bestCombo,
      shipId: player ? player.shipId : null,
      difficultyId: currentDiff.id,
    };
  }

  return {
    init,
    startRun,
    pauseGame,
    resumeGame,
    stopToMenu,
    applyUpgrade,
    reroll,
    setOptions,
    enterEndlessMode,
    getState: () => state,
    // Read-only view for automated balance testing
    debugView: () => ({ player, enemies, enemyBullets, pickups, hazardZones, activeBoss, runTime }),
  };
})();
