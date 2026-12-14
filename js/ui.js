// UI controller: menus, HUD binding, settings, gamepad menu navigation and saved progress.

(() => {
  const { SHIPS, WEAPONS, UPGRADES, META_UPGRADES, DIFFICULTIES } = window.NeonData;
  const { svg } = window.NeonIcons;
  const SAVE_KEY = 'neon_overdrive_save_v2';
  const UPGRADE_BY_ID = Object.fromEntries(UPGRADES.map((u) => [u.id, u]));
  const CHOICE_LOCK_MS = 400; // ignore input right after a level-up appears
  const HP_PER_CELL = 10;

  const DEFAULT_SAVE = {
    credits: 0,
    bestScore: 0,
    bestTime: 0,
    selectedShip: 'viper',
    selectedDiff: 'standard',
    ranks: {},
    records: {},
    tutorialDone: false,
    musicVol: 42,
    sfxVol: 65,
    muted: false,
    shake: true,
    numbers: true,
    reduceFlashing: false,
  };

  let save = loadSave();
  let selectedShipId = SHIPS.some((s) => s.id === save.selectedShip) ? save.selectedShip : SHIPS[0].id;
  let selectedDiffId = DIFFICULTIES.some((d) => d.id === save.selectedDiff) ? save.selectedDiff : DIFFICULTIES[0].id;
  let currentLevelChoices = [];
  let levelUpShownAt = 0;
  let cardFocus = 0;
  let settingsReturnTo = null;
  let modalOpenedAt = -Infinity; // gamepad input is ignored briefly after a menu opens

  const $ = (id) => document.getElementById(id);
  const hud = $('hud');
  const menuScreen = $('menu-screen');
  const armoryModal = $('armory-modal');
  const settingsModal = $('settings-modal');
  const levelupModal = $('levelup-modal');
  const chestModal = $('chest-modal');
  const pauseModal = $('pause-modal');
  const summaryModal = $('summary-modal');

  // ---------- Save ----------
  function loadSave() {
    let raw = null;
    try {
      raw = localStorage.getItem(SAVE_KEY);
    } catch (err) {
      console.error('[NeonOverdrive] Could not read save (storage unavailable). Progress will not persist.', err);
      return { ...DEFAULT_SAVE };
    }
    if (!raw) return { ...DEFAULT_SAVE };
    try {
      const parsed = JSON.parse(raw);
      return { ...DEFAULT_SAVE, ...parsed, ranks: parsed.ranks || {}, records: parsed.records || {} };
    } catch (err) {
      console.error('[NeonOverdrive] Save data is corrupted; starting fresh.', err);
      return { ...DEFAULT_SAVE };
    }
  }

  function persistSave() {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(save));
    } catch (err) {
      console.error('[NeonOverdrive] Could not write save; progress from this session may be lost.', err);
    }
  }

  function recordFor(shipId, diffId) {
    return save.records[`${shipId}|${diffId}`] || { bestTime: 0, bestScore: 0, wins: 0, runs: 0 };
  }

  // ---------- Formatting ----------
  function formatTime(sec) {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function isOpen(el) {
    return !el.classList.contains('hidden');
  }

  const textCache = new Map();
  function setText(el, value) {
    const v = String(value);
    if (textCache.get(el) === v) return;
    textCache.set(el, v);
    el.textContent = v;
  }

  function rankPips(rank, max, showNext = false) {
    let out = '<span class="rank-pips">';
    for (let i = 0; i < max; i++) out += `<i class="${i < rank ? 'on' : showNext && i === rank ? 'next' : ''}"></i>`;
    return out + '</span>';
  }

  function meter(value, min, max) {
    const filled = Math.max(1, Math.min(5, Math.round(1 + ((value - min) / (max - min)) * 4)));
    let out = '<span class="meter">';
    for (let i = 0; i < 5; i++) out += `<i class="${i < filled ? 'on' : ''}"></i>`;
    return out + '</span>';
  }

  // ---------- Static icons ----------
  $('ico-kills').innerHTML = svg('kills', 14);
  $('ico-credits').innerHTML = svg('credits', 14);
  $('ico-menu-credits').innerHTML = svg('credits', 14);
  $('ico-armory-credits').innerHTML = svg('credits', 22);
  $('btn-pause').innerHTML = svg('pause', 14);
  $('btn-reroll').insertAdjacentHTML('afterbegin', svg('reroll', 16));

  // ---------- Menu ----------
  function drawShipPreview(canvas, ship) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = 72 * dpr;
    canvas.height = 56 * dpr;
    const c = canvas.getContext('2d');
    c.scale(dpr, dpr);
    c.translate(36, 28);
    c.scale(1.35, 1.35);
    window.NeonEntities.drawPlayerShip(
      c,
      { x: 0, y: 0, angle: 0, shipId: ship.id, color: ship.color, accent: ship.accent, invulnTimer: 0, overdriveTimer: 0 },
      0.3
    );
  }

  function renderMenu() {
    setText($('menu-credits'), save.credits);

    const list = $('ship-list');
    list.innerHTML = '';
    SHIPS.forEach((ship, idx) => {
      const weapon = WEAPONS[ship.weaponId];
      const row = document.createElement('div');
      row.className = 'ship-row' + (ship.id === selectedShipId ? ' selected' : '');
      row.style.setProperty('--ship', ship.color);
      row.innerHTML = `
        <canvas></canvas>
        <div>
          <div class="ship-name" style="color:${ship.color}">${ship.name}<span class="ship-role">${ship.title}</span></div>
          <div class="ship-desc">${ship.desc}</div>
          <div class="ship-weapon" style="color:${weapon.color}">${svg(ship.weaponId, 16)}${weapon.name}</div>
        </div>
        <div class="ship-stats">
          <div class="stat-line"><span>HULL</span>${meter(ship.stats.maxHp, 60, 100)}</div>
          <div class="stat-line"><span>SPEED</span>${meter(ship.stats.speed, 240, 300)}</div>
          <div class="stat-line"><span>DASH</span>${meter(1 / ship.stats.dashCd, 1 / 1.3, 1 / 0.9)}</div>
        </div>
      `;
      row.title = `Select ${ship.name} [${idx + 1}]`;
      row.addEventListener('click', () => selectShip(ship.id));
      list.appendChild(row);
      drawShipPreview(row.querySelector('canvas'), ship);
    });

    const seg = $('diff-grid');
    seg.innerHTML = '';
    DIFFICULTIES.forEach((d) => {
      const b = document.createElement('button');
      b.textContent = d.name;
      b.style.setProperty('--diff', d.color);
      if (d.id === selectedDiffId) b.className = 'selected';
      b.addEventListener('click', () => selectDiff(d.id));
      seg.appendChild(b);
    });
    const diff = DIFFICULTIES.find((d) => d.id === selectedDiffId);
    setText($('diff-desc'), diff.desc);

    const ship = SHIPS.find((s) => s.id === selectedShipId);
    const rec = recordFor(selectedShipId, selectedDiffId);
    setText($('record-scope'), `${ship.name} · ${diff.name}`);
    $('records').innerHTML = `
      <div class="rec"><b class="num">${rec.runs ? formatTime(rec.bestTime) : '-'}</b><span>Best time</span></div>
      <div class="rec"><b class="num">${rec.runs ? rec.bestScore.toLocaleString() : '-'}</b><span>Best score</span></div>
      <div class="rec"><b class="num">${rec.wins}</b><span>Wins</span></div>
      <div class="rec"><b class="num">${rec.runs}</b><span>Runs</span></div>
    `;
  }

  function selectShip(id) {
    window.NeonAudio.init();
    window.NeonAudio.pickupXp();
    selectedShipId = id;
    save.selectedShip = id;
    persistSave();
    renderMenu();
  }

  function selectDiff(id) {
    window.NeonAudio.init();
    window.NeonAudio.pickupXp();
    selectedDiffId = id;
    save.selectedDiff = id;
    persistSave();
    renderMenu();
  }

  function cycle(list, currentId, dir) {
    const i = list.findIndex((x) => x.id === currentId);
    return list[(i + dir + list.length) % list.length].id;
  }

  // ---------- Armory ----------
  function renderArmory() {
    setText($('armory-credits'), save.credits);
    const grid = $('armory-grid');
    grid.innerHTML = '';
    META_UPGRADES.forEach((u) => {
      const rank = save.ranks[u.id] || 0;
      const maxed = rank >= u.maxRank;
      const cost = u.baseCost + rank * u.stepCost;
      const short = !maxed && save.credits < cost;
      const item = document.createElement('div');
      item.className = 'armory-item' + (maxed ? ' maxed' : '');
      item.innerHTML = `
        <div class="armory-head">${svg(u.id, 20)}<span>${u.name}</span><span class="rank num">${rank}/${u.maxRank}</span></div>
        ${rankPips(rank, u.maxRank)}
        <div class="sub">${u.desc}</div>
        <button class="btn buy-btn" ${maxed || short ? 'disabled' : ''}>
          ${maxed ? 'Maxed' : `Buy <span class="btn-meta num">${svg('credits', 13)}${cost}</span>`}
        </button>
        ${short ? `<div class="sub">${cost - save.credits} more credits needed</div>` : ''}
      `;
      item.querySelector('.buy-btn').addEventListener('click', () => {
        if (maxed || save.credits < cost) return;
        window.NeonAudio.init();
        window.NeonAudio.levelUp();
        save.credits -= cost;
        save.ranks[u.id] = rank + 1;
        persistSave();
        renderArmory();
        renderMenu();
      });
      grid.appendChild(item);
    });
  }

  // ---------- Settings ----------
  function applySettings() {
    window.NeonAudio.setMusicVolume(save.musicVol / 100);
    window.NeonAudio.setSfxVolume(save.sfxVol / 100);
    window.NeonAudio.setMuted(save.muted);
    window.NeonGame.setOptions({ shake: save.shake, numbers: save.numbers, reduceFlashing: save.reduceFlashing });
    $('btn-mute').innerHTML = svg(save.muted ? 'mute' : 'sound', 14);
    hud.classList.toggle('calm', save.reduceFlashing);
  }

  function openSettings(from) {
    settingsReturnTo = from;
    $('slider-music').value = save.musicVol;
    $('slider-sfx').value = save.sfxVol;
    $('opt-shake').checked = save.shake;
    $('opt-numbers').checked = save.numbers;
    $('opt-flash').checked = save.reduceFlashing;
    $('opt-tutorial').checked = !save.tutorialDone;
    settingsModal.classList.remove('hidden');
  }

  function closeSettings() {
    settingsModal.classList.add('hidden');
    persistSave();
    settingsReturnTo = null;
  }

  // ---------- HUD ----------
  let lastCellsMax = -1;
  let lastBannerId = null;

  function updateHud(snap) {
    if (!snap) return;
    $('xp-fill').style.width = Math.min(100, (snap.xp / snap.xpNeeded) * 100) + '%';
    setText($('level-text'), snap.level);

    // Hull as skewed cells of 10 HP each
    const cellsEl = $('hp-cells');
    const nCells = Math.ceil(snap.maxHp / HP_PER_CELL);
    if (nCells !== lastCellsMax) {
      lastCellsMax = nCells;
      cellsEl.innerHTML = '<div class="cell"><i></i></div>'.repeat(nCells);
    }
    const cells = cellsEl.children;
    for (let i = 0; i < cells.length; i++) {
      const fill = Math.max(0, Math.min(1, (snap.hp - i * HP_PER_CELL) / HP_PER_CELL));
      const w = Math.round(fill * 100) + '%';
      const inner = cells[i].firstChild;
      if (inner.style.width !== w) inner.style.width = w;
    }
    setText($('hp-text'), `${snap.hp}/${snap.maxHp}`);
    hud.classList.toggle('low-hp', snap.hp / snap.maxHp < 0.3);
    $('revive-tag').classList.toggle('hidden', !snap.revivesLeft);

    $('dash-fill').style.width = Math.round(snap.dashFrac * 100) + '%';
    $('dash-ab').classList.toggle('ready', snap.dashReady);

    const od = $('od-ab');
    od.classList.toggle('active', snap.overdriveActive);
    od.classList.toggle('ready', !snap.overdriveActive && snap.overdriveCharge >= 100);
    $('od-fill').style.width = (snap.overdriveActive ? Math.round(snap.overdriveFrac * 100) : snap.overdriveCharge) + '%';

    setText($('timer-text'), formatTime(snap.runTime));
    const waveEl = $('wave-text');
    waveEl.classList.toggle('boss', !!snap.boss);
    setText(
      waveEl,
      snap.boss
        ? 'BOSS'
        : `${snap.heat !== null ? `HEAT ${snap.heat}  ·  ` : ''}WAVE ${snap.wave}${snap.bossIn !== null ? `  ·  BOSS ${formatTime(snap.bossIn)}` : ''}`
    );
    setText($('score-text'), snap.score.toLocaleString());
    setText($('combo-text'), snap.comboCount >= 5 ? `x${snap.comboCount}` : '');
    setText($('kills-text'), snap.kills.toLocaleString());
    setText($('credits-text'), snap.creditsEarned);

    const bossHud = $('boss-hud');
    bossHud.classList.toggle('hidden', !snap.boss);
    if (snap.boss) {
      setText($('boss-name'), snap.boss.name);
      const pct = Math.max(0, snap.boss.hp / snap.boss.maxHp);
      setText($('boss-pct'), Math.ceil(pct * 100) + '%');
      $('boss-fill').style.width = pct * 100 + '%';
    }

    const banner = $('alert-banner');
    if (snap.banner) {
      if (snap.banner.id !== lastBannerId) {
        lastBannerId = snap.banner.id;
        banner.dataset.kind = snap.banner.kind;
        setText($('banner-title'), snap.banner.title);
        setText($('banner-sub'), snap.banner.sub);
        // Restart the entrance animation
        banner.classList.add('hidden');
        void banner.offsetWidth;
      }
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }

    const hint = $('hint-banner');
    hint.classList.toggle('hidden', !snap.hint);
    if (snap.hint) setText(hint, snap.hint);

    renderLoadoutBar(snap.weaponId, snap.upgrades);
  }

  let lastLoadoutSig = '';
  function renderLoadoutBar(weaponId, upgrades) {
    const sig = weaponId + '|' + JSON.stringify(upgrades);
    if (sig === lastLoadoutSig) return;
    lastLoadoutSig = sig;
    const bar = $('loadout-bar');
    const w = WEAPONS[weaponId];
    let html = `<div class="tile weapon" style="--tc:${w.color}" title="${w.name}">${svg(weaponId, 20)}</div>`;
    for (const [id, r] of Object.entries(upgrades)) {
      const def = UPGRADE_BY_ID[id];
      let pips = '';
      for (let i = 0; i < def.maxRank; i++) pips += `<i class="${i < r ? 'on' : ''}"></i>`;
      html += `<div class="tile" style="--tc:${def.color}" title="${def.name} ${r}/${def.maxRank}: ${def.desc}">${svg(id, 18)}<span class="pips">${pips}</span></div>`;
    }
    bar.innerHTML = html;
  }

  function loadoutListHtml(weaponId, upgrades) {
    const w = WEAPONS[weaponId];
    let html = w ? `<div class="lo-row" style="--tc:${w.color}">${svg(weaponId, 18)}<span>${w.name}</span><span class="sub">weapon</span></div>` : '';
    const entries = Object.entries(upgrades);
    for (const [id, r] of entries) {
      const def = UPGRADE_BY_ID[id];
      html += `<div class="lo-row" style="--tc:${def.color}">${svg(id, 18)}<span>${def.name}</span>${rankPips(r, def.maxRank)}</div>`;
    }
    if (!entries.length) html += '<div class="lo-empty">No upgrades picked yet.</div>';
    return html;
  }

  // ---------- Level up ----------
  function showLevelUp(choices, level, rerollsLeft) {
    currentLevelChoices = choices;
    levelUpShownAt = performance.now();
    cardFocus = 0;
    setText($('levelup-title'), `Level ${level}`);
    const wrap = $('upgrade-cards');
    wrap.innerHTML = '';
    choices.forEach((c, idx) => {
      const card = document.createElement('div');
      card.className = 'card';
      card.style.setProperty('--cc', c.color);
      card.innerHTML = `
        <div class="card-key num">${idx + 1}</div>
        <div class="card-icon">${svg(c.id, 32)}</div>
        <div class="card-badge">${c.badge}</div>
        <div class="card-title">${c.title}</div>
        <div class="card-rank">${c.rank === 0 ? '<span class="new">New</span>' : ''}${rankPips(c.rank, c.maxRank, true)}</div>
        <div class="card-desc">${c.desc}</div>
      `;
      card.addEventListener('click', () => selectUpgrade(idx));
      wrap.appendChild(card);
    });
    const rr = $('btn-reroll');
    rr.disabled = rerollsLeft <= 0;
    setText($('reroll-count'), `${rerollsLeft} left`);
    levelupModal.classList.remove('hidden');
    refreshPadFocus();
  }

  function selectUpgrade(idx) {
    if (!isOpen(levelupModal)) return;
    if (performance.now() - levelUpShownAt < CHOICE_LOCK_MS) return;
    const choice = currentLevelChoices[idx];
    if (!choice) return;
    levelupModal.classList.add('hidden');
    window.NeonAudio.pickupXp();
    window.NeonGame.applyUpgrade(choice);
  }

  function doReroll() {
    if (!isOpen(levelupModal) || performance.now() - levelUpShownAt < CHOICE_LOCK_MS) return;
    window.NeonGame.reroll();
  }

  // ---------- Supply pod ----------
  function showChest(rewards) {
    $('chest-rewards').innerHTML = rewards
      .map(
        (r) => `<div class="reward" style="--rc:${r.color}">${svg(r.id && UPGRADE_BY_ID[r.id] ? r.id : 'credits', 26)}<div><b>${r.title}</b><span>${r.desc || r.subtitle || ''}</span></div></div>`
      )
      .join('');
    chestModal.classList.remove('hidden');
    modalOpenedAt = performance.now();
  }

  function claimChest() {
    chestModal.classList.add('hidden');
    window.NeonGame.resumeGame();
  }

  // ---------- Pause ----------
  let lastSnap = null;
  function showPause() {
    if (lastSnap) $('pause-loadout').innerHTML = loadoutListHtml(lastSnap.weaponId, lastSnap.upgrades);
    pauseModal.classList.remove('hidden');
    modalOpenedAt = performance.now();
  }

  function resumeFromPause() {
    pauseModal.classList.add('hidden');
    window.NeonGame.resumeGame();
  }

  // ---------- Summary ----------
  function showSummary(summary) {
    const key = `${summary.shipId}|${summary.difficultyId}`;
    const prev = recordFor(summary.shipId, summary.difficultyId);
    const newBest = summary.score > prev.bestScore;
    const newTime = summary.runTime > prev.bestTime;
    save.records[key] = {
      bestTime: Math.max(prev.bestTime, summary.runTime),
      bestScore: Math.max(prev.bestScore, summary.score),
      wins: prev.wins + (summary.victory ? 1 : 0),
      runs: prev.runs + 1,
    };
    save.credits += summary.creditsEarned;
    save.bestScore = Math.max(save.bestScore, summary.score);
    save.bestTime = Math.max(save.bestTime, summary.runTime);
    save.tutorialDone = true;
    persistSave();

    const kicker = $('summary-kicker');
    kicker.className = summary.victory ? 'kicker amber' : 'kicker red';
    setText(kicker, summary.victory ? 'Sector cleared' : 'Destroyed');
    setText($('summary-title'), summary.victory ? 'Victory' : newBest ? 'New best score' : 'Run over');
    $('summary-cause').innerHTML = summary.victory
      ? 'Both bosses are down. You can bank it, or keep going in endless mode.'
      : `Killed by <b>${summary.killedBy || 'unknown'}</b> at ${formatTime(summary.runTime)}, wave ${summary.wave}${summary.heat !== null ? `, heat ${summary.heat}` : ''}.`;

    $('summary-stats').innerHTML = `
      <div class="rec ${newTime ? 'best' : ''}"><b class="num">${formatTime(summary.runTime)}</b><span>${newTime ? 'Best time!' : 'Time'}</span></div>
      <div class="rec ${newBest ? 'best' : ''}"><b class="num">${summary.score.toLocaleString()}</b><span>${newBest ? 'Best score!' : 'Score'}</span></div>
      <div class="rec"><b class="num">${summary.kills}</b><span>Kills · best combo ${summary.bestCombo}</span></div>
      <div class="rec"><b class="num">+${summary.creditsEarned}</b><span>Credits · ${save.credits} total</span></div>
    `;

    const dmg = Object.entries(summary.damageTaken).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const maxDmg = dmg.length ? dmg[0][1] : 1;
    $('summary-damage').innerHTML = dmg.length
      ? dmg.map(([src, v]) => `<div class="dmg-row"><span>${src}</span><span class="bar" style="width:${(v / maxDmg) * 100}%"></span><span class="v num">${v}</span></div>`).join('')
      : '<div class="lo-empty">Not a scratch.</div>';
    $('summary-weapons').innerHTML = loadoutListHtml(summary.weaponId, summary.upgrades);

    const affordable = META_UPGRADES.some((u) => {
      const r = save.ranks[u.id] || 0;
      return r < u.maxRank && save.credits >= u.baseCost + r * u.stepCost;
    });
    setText($('summary-tip'), summary.victory ? '' : affordable ? 'You can afford an Armory upgrade.' : tipFor(summary));

    $('btn-endless').classList.toggle('hidden', !summary.victory);
    hud.classList.add('hidden');
    summaryModal.classList.remove('hidden');
    modalOpenedAt = performance.now();
    refreshPadFocus();
  }

  function tipFor(summary) {
    const src = summary.killedBy || '';
    if (src.includes('ramming')) return 'Most damage came from collisions. Dash through gaps instead of around crowds.';
    if (src.includes('Lancer')) return 'Lancers draw a dashed line before charging. Step sideways, not backwards.';
    if (src.includes('bullet')) return 'Only the white core of your ship can be hit. You can squeeze between bullets.';
    if (src.includes('Orbital')) return 'Orbital strikes land when the inner ring closes. Leave the red circle before then.';
    return 'Bullets that skim past you fill Overdrive faster than kills do.';
  }

  // ---------- Flow ----------
  function hideAllModals() {
    [armoryModal, settingsModal, levelupModal, chestModal, pauseModal, summaryModal].forEach((m) => m.classList.add('hidden'));
  }

  function launchGame() {
    window.NeonAudio.init();
    applySettings();
    hideAllModals();
    menuScreen.classList.add('hidden');
    hud.classList.remove('hidden');
    lastLoadoutSig = '';
    lastCellsMax = -1;
    lastBannerId = null;
    textCache.clear();
    window.NeonGame.startRun(selectedShipId, save.ranks, selectedDiffId, { tutorial: !save.tutorialDone });
  }

  function goToMenu() {
    hideAllModals();
    hud.classList.add('hidden');
    window.NeonGame.stopToMenu();
    renderMenu();
    menuScreen.classList.remove('hidden');
  }

  // ---------- Events ----------
  $('btn-launch').addEventListener('click', launchGame);
  $('btn-armory').addEventListener('click', () => {
    window.NeonAudio.init();
    renderArmory();
    armoryModal.classList.remove('hidden');
  });
  $('btn-armory-back').addEventListener('click', () => armoryModal.classList.add('hidden'));
  $('btn-settings').addEventListener('click', () => openSettings('menu'));
  $('btn-pause-settings').addEventListener('click', () => openSettings('pause'));
  $('btn-settings-back').addEventListener('click', closeSettings);
  $('btn-chest-claim').addEventListener('click', claimChest);
  $('btn-pause').addEventListener('click', () => window.NeonGame.pauseGame());
  $('btn-resume').addEventListener('click', resumeFromPause);
  $('btn-quit').addEventListener('click', goToMenu);
  $('btn-retry').addEventListener('click', launchGame);
  $('btn-hangar').addEventListener('click', goToMenu);
  $('btn-reroll').addEventListener('click', doReroll);
  $('btn-endless').addEventListener('click', () => {
    summaryModal.classList.add('hidden');
    hud.classList.remove('hidden');
    window.NeonGame.enterEndlessMode();
  });

  $('btn-mute').addEventListener('click', () => {
    window.NeonAudio.init();
    save.muted = !save.muted;
    persistSave();
    applySettings();
  });

  $('btn-aim').addEventListener('click', (e) => {
    e.currentTarget.blur();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyM' }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyM' }));
  });

  $('slider-music').addEventListener('input', (e) => {
    save.musicVol = Number(e.target.value);
    window.NeonAudio.setMusicVolume(save.musicVol / 100);
  });
  $('slider-sfx').addEventListener('input', (e) => {
    save.sfxVol = Number(e.target.value);
    window.NeonAudio.setSfxVolume(save.sfxVol / 100);
  });
  $('opt-shake').addEventListener('change', (e) => {
    save.shake = e.target.checked;
    applySettings();
  });
  $('opt-numbers').addEventListener('change', (e) => {
    save.numbers = e.target.checked;
    applySettings();
  });
  $('opt-flash').addEventListener('change', (e) => {
    save.reduceFlashing = e.target.checked;
    applySettings();
  });
  $('opt-tutorial').addEventListener('change', (e) => {
    save.tutorialDone = !e.target.checked;
  });

  // Keyboard shortcuts. Registered before the game's listener, so
  // stopImmediatePropagation keeps e.g. SPACE-to-claim from also dashing.
  window.addEventListener('keydown', (e) => {
    const consume = () => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    if (isOpen(settingsModal)) {
      if (e.code === 'Escape') {
        closeSettings();
        consume();
      }
    } else if (isOpen(levelupModal)) {
      const idx = ['Digit1', 'Digit2', 'Digit3', 'Numpad1', 'Numpad2', 'Numpad3'].indexOf(e.code) % 3;
      if (idx >= 0 && !e.repeat) selectUpgrade(idx);
      else if (e.code === 'KeyR' && !e.repeat) doReroll();
      consume();
    } else if (isOpen(chestModal)) {
      if ((e.code === 'Space' || e.code === 'Enter') && !e.repeat) claimChest();
      consume();
    } else if (isOpen(pauseModal)) {
      if (e.code === 'Escape' || e.code === 'KeyP' || e.code === 'Enter') {
        resumeFromPause();
        consume();
      }
    } else if (isOpen(summaryModal)) {
      if (e.code === 'Enter' || e.code === 'KeyR') {
        launchGame();
        consume();
      } else if (e.code === 'KeyH' || e.code === 'Escape') {
        goToMenu();
        consume();
      }
    } else if (isOpen(armoryModal)) {
      if (e.code === 'Escape') {
        armoryModal.classList.add('hidden');
        consume();
      }
    } else if (isOpen(menuScreen)) {
      if (e.code === 'Enter') {
        launchGame();
        consume();
      } else if (/^Digit[1-9]$/.test(e.code)) {
        const ship = SHIPS[Number(e.code.slice(5)) - 1];
        if (ship) selectShip(ship.id);
      } else if (e.code === 'ArrowUp' || e.code === 'ArrowDown') {
        selectShip(cycle(SHIPS, selectedShipId, e.code === 'ArrowUp' ? -1 : 1));
        consume();
      } else if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
        selectDiff(cycle(DIFFICULTIES, selectedDiffId, e.code === 'ArrowLeft' ? -1 : 1));
        consume();
      }
    }
  });

  // ---------- Gamepad menu navigation ----------
  // A confirm, B back, Y reroll / endless, D-pad or left stick to move.
  const padPrev = {};
  let stickLatch = false;

  function refreshPadFocus() {
    document.querySelectorAll('.pad-focus').forEach((el) => el.classList.remove('pad-focus'));
    if (!padSeen) return;
    if (isOpen(levelupModal)) {
      const card = $('upgrade-cards').children[cardFocus];
      if (card) card.classList.add('pad-focus');
    }
  }

  let padSeen = false;
  function pollMenuPad() {
    requestAnimationFrame(pollMenuPad);
    if (!navigator.getGamepads) return;
    let gp = null;
    for (const g of navigator.getGamepads()) if (g && g.connected) gp = gp || g;
    if (!gp) return;
    if (!padSeen) {
      padSeen = true;
      refreshPadFocus();
    }
    const pressed = (i) => {
      const now = !!(gp.buttons[i] && gp.buttons[i].pressed);
      const hit = now && !padPrev[i];
      padPrev[i] = now;
      return hit;
    };
    const A = pressed(0);
    const B = pressed(1);
    const Y = pressed(3);
    const start = pressed(9);
    let dx = (pressed(15) ? 1 : 0) - (pressed(14) ? 1 : 0);
    let dy = (pressed(13) ? 1 : 0) - (pressed(12) ? 1 : 0);
    const sx = gp.axes[0] || 0;
    const sy = gp.axes[1] || 0;
    if (Math.max(Math.abs(sx), Math.abs(sy)) > 0.6) {
      if (!stickLatch) {
        stickLatch = true;
        if (Math.abs(sx) > Math.abs(sy)) dx = Math.sign(sx);
        else dy = Math.sign(sy);
      }
    } else if (Math.max(Math.abs(sx), Math.abs(sy)) < 0.3) {
      stickLatch = false;
    }

    // The same button press that opened a menu (e.g. Start to pause) must not also close it
    if (performance.now() - modalOpenedAt < 250) return;

    const state = window.NeonGame.getState();
    if (isOpen(settingsModal)) {
      if (B) closeSettings();
    } else if (isOpen(levelupModal)) {
      if (dx) {
        cardFocus = (cardFocus + dx + currentLevelChoices.length) % currentLevelChoices.length;
        refreshPadFocus();
      }
      if (A) selectUpgrade(cardFocus);
      if (Y) doReroll();
    } else if (isOpen(chestModal)) {
      if (A || B) claimChest();
    } else if (isOpen(pauseModal)) {
      if (A || B || start) resumeFromPause();
    } else if (isOpen(summaryModal)) {
      if (A) launchGame();
      else if (B) goToMenu();
      else if (Y && !$('btn-endless').classList.contains('hidden')) $('btn-endless').click();
    } else if (isOpen(armoryModal)) {
      if (B) armoryModal.classList.add('hidden');
    } else if (isOpen(menuScreen) && state === 'menu') {
      if (dy) selectShip(cycle(SHIPS, selectedShipId, dy));
      if (dx) selectDiff(cycle(DIFFICULTIES, selectedDiffId, dx));
      if (A || start) launchGame();
    }
  }

  window.addEventListener('gamepadconnected', () => {
    padSeen = true;
    document.querySelector('.pad-note').textContent = 'Gamepad connected: A launch, D-pad choose';
  });

  // ---------- Init ----------
  renderMenu();
  window.NeonGame.init($('game-canvas'), {
    onHudUpdate: (snap) => {
      lastSnap = snap;
      updateHud(snap);
    },
    onLevelUp: showLevelUp,
    onChest: showChest,
    onPause: showPause,
    onResumeRequest: resumeFromPause,
    onGameOver: showSummary,
    onVictory: showSummary,
    onAimToggle: (isManual) => {
      const b = $('btn-aim');
      b.textContent = isManual ? 'Manual aim' : 'Auto aim';
      b.classList.toggle('on', isManual);
    },
  });
  applySettings();
  requestAnimationFrame(pollMenuPad);
})();
