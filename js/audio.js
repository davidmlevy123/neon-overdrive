// Procedural WebAudio Synth & SFX Engine for NEON OVERDRIVE
// Zero external audio assets required; uses lookahead scheduling & dynamics compression.

window.NeonAudio = (() => {
  let ctx = null;
  let masterGain = null;
  let musicGain = null;
  let sfxGain = null;
  let compressor = null;
  let noiseBuffer = null;

  let initialized = false;
  let muted = false;
  let musicVol = 0.42;
  let sfxVol = 0.65;

  // Sequencer state
  let musicPlaying = false;
  let overdriveActive = false;
  let bossActive = false;
  let stepIndex = 0;
  let nextNoteTime = 0;
  let schedulerTimer = null;
  const BPM = 128;
  const STEP_SEC = 60 / BPM / 4; // 16th note

  // SFX throttle & XP combo pitch
  const lastPlayed = {};
  let xpCombo = 0;
  let lastXpTime = 0;
  const PENTATONIC = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51, 1567.98];

  // A minor synthwave chord progression (bass roots & arp notes in Hz)
  const PROGRESSION = [
    { bass: 55.0, arp: [220.0, 261.63, 329.63, 440.0] },   // Am
    { bass: 43.65, arp: [174.61, 220.0, 261.63, 349.23] }, // F
    { bass: 65.41, arp: [196.0, 261.63, 329.63, 392.0] },  // C
    { bass: 49.0, arp: [196.0, 246.94, 293.66, 392.0] },   // G
  ];

  function init() {
    if (initialized) {
      if (ctx && ctx.state === 'suspended') ctx.resume();
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    ctx = new AudioCtx();
    compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.knee.value = 18;
    compressor.ratio.value = 6;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.18;

    masterGain = ctx.createGain();
    masterGain.gain.value = muted ? 0 : 0.85;

    musicGain = ctx.createGain();
    musicGain.gain.value = musicVol;

    sfxGain = ctx.createGain();
    sfxGain.gain.value = sfxVol;

    musicGain.connect(compressor);
    sfxGain.connect(compressor);
    compressor.connect(masterGain);
    masterGain.connect(ctx.destination);

    // Precompute white noise buffer for snares, explosions, and dashes
    const len = ctx.sampleRate * 1.0;
    noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    initialized = true;
  }

  function canPlay(key, minIntervalMs) {
    const now = performance.now();
    if (lastPlayed[key] && now - lastPlayed[key] < minIntervalMs) return false;
    lastPlayed[key] = now;
    return true;
  }

  function setMuted(m) {
    muted = m;
    if (masterGain && ctx) {
      masterGain.gain.setTargetAtTime(muted ? 0 : 0.85, ctx.currentTime, 0.02);
    }
  }

  function setMusicVolume(v) {
    musicVol = Math.max(0, Math.min(1, v));
    if (musicGain && ctx) {
      musicGain.gain.setTargetAtTime(musicVol, ctx.currentTime, 0.02);
    }
  }

  function setSfxVolume(v) {
    sfxVol = Math.max(0, Math.min(1, v));
    if (sfxGain && ctx) {
      sfxGain.gain.setTargetAtTime(sfxVol, ctx.currentTime, 0.02);
    }
  }

  function setIntensity({ overdrive, boss }) {
    if (typeof overdrive === 'boolean') overdriveActive = overdrive;
    if (typeof boss === 'boolean') bossActive = boss;
  }

  // --- Music Sequencer ---
  function startMusic() {
    init();
    if (!ctx || musicPlaying) return;
    musicPlaying = true;
    stepIndex = 0;
    nextNoteTime = ctx.currentTime + 0.05;
    schedulerTimer = setInterval(scheduleNotes, 25);
  }

  function stopMusic() {
    musicPlaying = false;
    if (schedulerTimer) {
      clearInterval(schedulerTimer);
      schedulerTimer = null;
    }
  }

  function scheduleNotes() {
    if (!ctx || !musicPlaying) return;
    while (nextNoteTime < ctx.currentTime + 0.12) {
      triggerStep(stepIndex, nextNoteTime);
      nextNoteTime += STEP_SEC;
      stepIndex = (stepIndex + 1) % 64; // 4 bars of 16th notes
    }
  }

  function triggerStep(step, time) {
    if (muted || musicVol <= 0.01) return;
    const bar = Math.floor(step / 16);
    const beatStep = step % 16;
    const chord = PROGRESSION[bar];

    // Kick on every quarter note (0, 4, 8, 12)
    if (beatStep % 4 === 0) {
      playKick(time);
    }

    // Snare on 4 and 12
    if (beatStep === 4 || beatStep === 12) {
      playSnare(time);
    }

    // Offbeat hi-hat on 2, 6, 10, 14 (or 16ths in overdrive/boss)
    if (beatStep % 2 === 1 || ((overdriveActive || bossActive) && beatStep % 2 === 0)) {
      playHat(time, beatStep % 4 === 2 ? 0.12 : 0.05);
    }

    // Driving 16th-note synthwave bassline (ducked slightly on kick)
    const bassDuck = beatStep % 4 === 0 ? 0.55 : 1.0;
    const bassFreq = beatStep % 8 === 7 ? chord.bass * 1.5 : chord.bass;
    playBass(time, bassFreq, STEP_SEC * 0.85, 0.24 * bassDuck);

    // Shimmering arp (always plays softly, brighter during overdrive/boss)
    if (beatStep % 2 === 0 || overdriveActive) {
      const arpNote = chord.arp[(step + bar) % chord.arp.length] * (overdriveActive ? 2 : 1);
      playArp(time, arpNote, STEP_SEC * 1.1, overdriveActive || bossActive ? 0.11 : 0.065);
    }
  }

  function playKick(time) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(145, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.09);

    gain.gain.setValueAtTime(0.45, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.18);

    osc.connect(gain);
    gain.connect(musicGain);
    osc.start(time);
    osc.stop(time + 0.2);
  }

  function playSnare(time) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1800, time);
    filter.Q.value = 0.9;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.24, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.16);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(musicGain);
    src.start(time);
    src.stop(time + 0.18);
  }

  function playHat(time, vol) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(7500, time);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.045);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(musicGain);
    src.start(time);
    src.stop(time + 0.05);
  }

  function playBass(time, freq, dur, vol) {
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, time);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(overdriveActive ? 1400 : 750, time);
    filter.frequency.exponentialRampToValueAtTime(220, time + dur);
    filter.Q.value = 3.5;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(musicGain);
    osc.start(time);
    osc.stop(time + dur + 0.02);
  }

  function playArp(time, freq, dur, vol) {
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, time);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2400, time);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(vol, time + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(musicGain);
    osc.start(time);
    osc.stop(time + dur + 0.02);
  }

  // --- Sound Effects ---
  function shoot(pitchMult = 1) {
    if (!ctx || muted || !canPlay('shoot', 42)) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(680 * pitchMult, t);
    osc.frequency.exponentialRampToValueAtTime(190 * pitchMult, t + 0.065);

    gain.gain.setValueAtTime(0.09, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.07);

    osc.connect(gain);
    gain.connect(sfxGain);
    osc.start(t);
    osc.stop(t + 0.075);
  }

  function zap() {
    if (!ctx || muted || !canPlay('zap', 70)) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(1150, t);
    osc.frequency.linearRampToValueAtTime(340, t + 0.04);
    osc.frequency.linearRampToValueAtTime(860, t + 0.07);
    osc.frequency.exponentialRampToValueAtTime(180, t + 0.12);

    gain.gain.setValueAtTime(0.11, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.125);

    osc.connect(gain);
    gain.connect(sfxGain);
    osc.start(t);
    osc.stop(t + 0.13);
  }

  function rail() {
    if (!ctx || muted || !canPlay('rail', 110)) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(980, t);
    osc.frequency.exponentialRampToValueAtTime(75, t + 0.25);

    gain.gain.setValueAtTime(0.22, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.26);

    osc.connect(gain);
    gain.connect(sfxGain);
    osc.start(t);
    osc.stop(t + 0.27);
  }

  function hit(isCrit = false) {
    if (!ctx || muted || !canPlay(isCrit ? 'crit' : 'hit', 28)) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = isCrit ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(isCrit ? 520 : 240, t);
    osc.frequency.exponentialRampToValueAtTime(70, t + 0.05);

    gain.gain.setValueAtTime(isCrit ? 0.14 : 0.07, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.055);

    osc.connect(gain);
    gain.connect(sfxGain);
    osc.start(t);
    osc.stop(t + 0.06);
  }

  function explode(size = 1) {
    if (!ctx || muted || !canPlay('explode', 55)) return;
    const t = ctx.currentTime;
    const dur = Math.min(0.45, 0.16 * size);

    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(950, t);
    filter.frequency.exponentialRampToValueAtTime(90, t + dur);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(Math.min(0.32, 0.16 * size), t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(sfxGain);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  function pickupXp() {
    if (!ctx || muted || !canPlay('xp', 32)) return;
    const now = performance.now();
    if (now - lastXpTime > 550) xpCombo = 0;
    else xpCombo = Math.min(PENTATONIC.length - 1, xpCombo + 1);
    lastXpTime = now;

    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    const freq = PENTATONIC[xpCombo];
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.25, t + 0.06);

    gain.gain.setValueAtTime(0.09, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.08);

    osc.connect(gain);
    gain.connect(sfxGain);
    osc.start(t);
    osc.stop(t + 0.085);
  }

  function dash() {
    if (!ctx || muted || !canPlay('dash', 90)) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(450, t);
    filter.frequency.exponentialRampToValueAtTime(2600, t + 0.14);
    filter.Q.value = 1.6;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.22, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(sfxGain);
    src.start(t);
    src.stop(t + 0.18);
  }

  function playerDamage() {
    if (!ctx || muted || !canPlay('dmg', 120)) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(160, t);
    osc.frequency.linearRampToValueAtTime(55, t + 0.18);

    gain.gain.setValueAtTime(0.28, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.2);

    osc.connect(gain);
    gain.connect(sfxGain);
    osc.start(t);
    osc.stop(t + 0.21);
  }

  function levelUp() {
    if (!ctx || muted) return;
    const t = ctx.currentTime;
    const notes = [440, 554.37, 659.25, 880];
    notes.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const start = t + idx * 0.055;
      osc.frequency.setValueAtTime(f, start);
      gain.gain.setValueAtTime(0.14, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.28);
      osc.connect(gain);
      gain.connect(sfxGain);
      osc.start(start);
      osc.stop(start + 0.3);
    });
  }

  function overdrive() {
    if (!ctx || muted) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(110, t);
    osc.frequency.exponentialRampToValueAtTime(440, t + 0.22);
    osc.frequency.exponentialRampToValueAtTime(880, t + 0.45);

    gain.gain.setValueAtTime(0.25, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.52);

    osc.connect(gain);
    gain.connect(sfxGain);
    osc.start(t);
    osc.stop(t + 0.55);
  }

  function bossWarning() {
    if (!ctx || muted) return;
    const t = ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      const start = t + i * 0.28;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(290, start);
      osc.frequency.linearRampToValueAtTime(190, start + 0.22);
      gain.gain.setValueAtTime(0.22, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.24);
      osc.connect(gain);
      gain.connect(sfxGain);
      osc.start(start);
      osc.stop(start + 0.25);
    }
  }

  function evolution() {
    if (!ctx || muted) return;
    const t = ctx.currentTime;
    const chord = [523.25, 659.25, 783.99, 1046.5, 1318.51];
    chord.forEach((f, i) => {
      const start = t + i * 0.05;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, start);
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(3200, start);
      gain.gain.setValueAtTime(0.14, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.45);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(sfxGain);
      osc.start(start);
      osc.stop(start + 0.48);
    });
  }

  return {
    init,
    startMusic,
    stopMusic,
    setMuted,
    setMusicVolume,
    setSfxVolume,
    setIntensity,
    shoot,
    zap,
    rail,
    hit,
    explode,
    pickupXp,
    dash,
    playerDamage,
    levelUp,
    overdrive,
    bossWarning,
    evolution,
    getState: () => ({ muted, musicVol, sfxVol }),
  };
})();
