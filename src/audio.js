/**
 * Procedural Web Audio API Sound Engine + Energetic Daytime Anime Synth-Rock BGM
 * for UNDERBRIDGE: ASHA vs VEX.
 * Zero external audio files required; unlocks cleanly on first user click/key gesture.
 */

function midiToFreq(m) {
  return 440 * Math.pow(2, (m - 69) / 12);
}

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.sfxBus = null;
    this.bgmBus = null;
    this.noiseBuf = null;
    this.muted = false;
    this.initialized = false;

    // Energetic daytime anime action synth-rock sequencer state
    this.bgmMode = 'silent'; // 'silent' | 'title' | 'street' | 'combat' | 'boss' | 'victory'
    this._bgmTimer = null;
    this._step = 0;
    this._nextNoteTime = 0;
    this._gestureBound = false;
    this._lastStepTime = 0;
  }

  /**
   * Initialize or resume Web Audio context. Safe to call repeatedly;
   * automatically binds one-time user gesture listeners so browsers unlock audio cleanly.
   */
  init() {
    if (!this._gestureBound && typeof window !== 'undefined') {
      this._gestureBound = true;
      const unlockHandler = () => {
        this._ensureContext();
        if (this.ctx && this.ctx.state === 'suspended') {
          this.ctx.resume().catch(() => {});
        }
      };
      window.addEventListener('pointerdown', unlockHandler, { passive: true });
      window.addEventListener('keydown', unlockHandler, { passive: true });
    }

    this._ensureContext();
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  unlock() {
    this.init();
  }

  _ensureContext() {
    if (this.ctx) return true;
    if (typeof window === 'undefined') return false;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;

    try {
      this.ctx = new AC();
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.knee.value = 18;
      comp.ratio.value = 6;
      comp.attack.value = 0.004;
      comp.release.value = 0.14;

      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.85;
      this.master.connect(comp);
      comp.connect(this.ctx.destination);

      this.sfxBus = this.ctx.createGain();
      this.sfxBus.gain.value = 0.95;
      this.sfxBus.connect(this.master);

      this.bgmBus = this.ctx.createGain();
      this.bgmBus.gain.value = 0.24;
      this.bgmBus.connect(this.master);

      // Reusable 1.5s white noise buffer
      const sr = this.ctx.sampleRate;
      const len = Math.floor(sr * 1.5);
      this.noiseBuf = this.ctx.createBuffer(1, len, sr);
      const data = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      this.initialized = true;
      if (this.bgmMode !== 'silent') {
        this._startBgmLoop();
      }
      return true;
    } catch {
      return false;
    }
  }

  _ready() {
    if (this.muted) return false;
    if (!this.ctx) this._ensureContext();
    if (!this.ctx) return false;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx.state === 'running';
  }

  isMuted() {
    return this.muted;
  }

  setMuted(val) {
    this.muted = !!val;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.85, this.ctx.currentTime, 0.02);
    }
    return this.muted;
  }

  toggleMute() {
    return this.setMuted(!this.muted);
  }

  // ─── Combat & Action SFX ──────────────────────────────────────────────────

  playPunch(heavy = false) {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;

    // Punchy body thud
    const osc = this.ctx.createOscillator();
    osc.type = heavy ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(heavy ? 185 : 155, now);
    osc.frequency.exponentialRampToValueAtTime(heavy ? 42 : 52, now + (heavy ? 0.19 : 0.11));

    const og = this.ctx.createGain();
    og.gain.setValueAtTime(heavy ? 0.65 : 0.44, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.21 : 0.12));
    osc.connect(og);
    og.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + (heavy ? 0.22 : 0.13));

    // Crisp impact snap noise
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(heavy ? 1600 : 1200, now);
    bp.Q.value = 1.1;

    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(heavy ? 0.5 : 0.32, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.11 : 0.065));
    src.connect(bp);
    bp.connect(ng);
    ng.connect(this.sfxBus);
    src.start(now);
    src.stop(now + 0.12);

    // Blazing Gauntlet fiery burst sizzle on heavy hit
    if (heavy) {
      const fire = this.ctx.createBufferSource();
      fire.buffer = this.noiseBuf;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.setValueAtTime(2800, now);
      hp.frequency.exponentialRampToValueAtTime(680, now + 0.26);
      hp.Q.value = 1.8;

      const fg = this.ctx.createGain();
      fg.gain.setValueAtTime(0.001, now);
      fg.gain.linearRampToValueAtTime(0.32, now + 0.02);
      fg.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      fire.connect(hp);
      hp.connect(fg);
      fg.connect(this.sfxBus);
      fire.start(now);
      fire.stop(now + 0.3);
    }
  }

  playImpact(heavy = false) {
    this.playPunch(heavy);
  }

  playKick() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;

    // Snappy whip crack + resonant mid thump
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(230, now);
    osc.frequency.exponentialRampToValueAtTime(64, now + 0.14);

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1100, now);
    lp.frequency.exponentialRampToValueAtTime(240, now + 0.14);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.42, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(lp);
    lp.connect(g);
    g.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.17);

    // High air slap
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2200, now);
    bp.Q.value = 1.6;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.34, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    src.connect(bp);
    bp.connect(ng);
    ng.connect(this.sfxBus);
    src.start(now);
    src.stop(now + 0.085);
  }

  playWhoosh() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2.6;
    bp.frequency.setValueAtTime(380, now);
    bp.frequency.exponentialRampToValueAtTime(2100, now + 0.09);
    bp.frequency.exponentialRampToValueAtTime(620, now + 0.16);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.26, now + 0.035);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.165);

    src.connect(bp);
    bp.connect(g);
    g.connect(this.sfxBus);
    src.start(now);
    src.stop(now + 0.175);
  }

  playBlock() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;

    for (const [freq, dur, vol] of [[440, 0.09, 0.24], [690, 0.07, 0.16]]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.55, now + dur);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(vol, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + dur);
      osc.connect(g);
      g.connect(this.sfxBus);
      osc.start(now);
      osc.stop(now + dur + 0.01);
    }
  }

  playParry() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;

    // Iconic crystalline anime parry ring (stacked metallic harmonics)
    const freqs = [1174.66, 1760, 2637, 3520];
    freqs.forEach((f, idx) => {
      const osc = this.ctx.createOscillator();
      osc.type = idx % 2 === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 1.04, now + 0.38);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.24 / (idx * 0.65 + 1), now + 0.008);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
      osc.connect(g);
      g.connect(this.sfxBus);
      osc.start(now);
      osc.stop(now + 0.44);
    });

    // Sub impact freeze drop
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(160, now);
    sub.frequency.exponentialRampToValueAtTime(48, now + 0.18);
    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(0.45, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    sub.connect(sg);
    sg.connect(this.sfxBus);
    sub.start(now);
    sub.stop(now + 0.22);
  }

  playSlam() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;

    // Deep earth-shaking sub boom
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(125, now);
    sub.frequency.exponentialRampToValueAtTime(32, now + 0.48);

    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(0.72, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.54);
    sub.connect(sg);
    sg.connect(this.sfxBus);
    sub.start(now);
    sub.stop(now + 0.56);

    // Explosive low-mid fiery roar blast
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2400, now);
    lp.frequency.exponentialRampToValueAtTime(260, now + 0.45);

    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.58, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
    src.connect(lp);
    lp.connect(ng);
    ng.connect(this.sfxBus);
    src.start(now);
    src.stop(now + 0.5);
  }

  playShatter() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;

    // Cascading roof panel / wood crate debris clatters
    for (let i = 0; i < 6; i++) {
      const delay = i * 0.032 + Math.random() * 0.02;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;

      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 900 + Math.random() * 2600;
      bp.Q.value = 3.2;

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now + delay);
      g.gain.linearRampToValueAtTime(0.24 * (1 - i * 0.1), now + delay + 0.006);
      g.gain.exponentialRampToValueAtTime(0.001, now + delay + 0.11);

      src.connect(bp);
      bp.connect(g);
      g.connect(this.sfxBus);
      src.start(now + delay);
      src.stop(now + delay + 0.12);
    }
  }

  playVexRoar() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;

    // Monstrous layered FM growl + formant sweep
    const carrier = this.ctx.createOscillator();
    carrier.type = 'sawtooth';
    carrier.frequency.setValueAtTime(118, now);
    carrier.frequency.linearRampToValueAtTime(148, now + 0.18);
    carrier.frequency.exponentialRampToValueAtTime(52, now + 1.15);

    const mod = this.ctx.createOscillator();
    mod.type = 'square';
    mod.frequency.setValueAtTime(34, now);
    mod.frequency.linearRampToValueAtTime(19, now + 1.15);
    const modGain = this.ctx.createGain();
    modGain.gain.value = 46;
    mod.connect(modGain);
    modGain.connect(carrier.frequency);

    const formant = this.ctx.createBiquadFilter();
    formant.type = 'bandpass';
    formant.Q.value = 2.4;
    formant.frequency.setValueAtTime(340, now);
    formant.frequency.exponentialRampToValueAtTime(980, now + 0.28);
    formant.frequency.exponentialRampToValueAtTime(280, now + 1.15);

    const cg = this.ctx.createGain();
    cg.gain.setValueAtTime(0.001, now);
    cg.gain.linearRampToValueAtTime(0.55, now + 0.1);
    cg.gain.setValueAtTime(0.5, now + 0.72);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 1.25);

    carrier.connect(formant);
    formant.connect(cg);
    cg.connect(this.sfxBus);

    carrier.start(now);
    mod.start(now);
    carrier.stop(now + 1.28);
    mod.stop(now + 1.28);

    // Sub bass chest rumble
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(68, now);
    sub.frequency.exponentialRampToValueAtTime(36, now + 1.2);
    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(0.001, now);
    sg.gain.linearRampToValueAtTime(0.45, now + 0.12);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 1.25);
    sub.connect(sg);
    sg.connect(this.sfxBus);
    sub.start(now);
    sub.stop(now + 1.28);

    // Raspy breath noise
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(720, now);
    bp.Q.value = 1.4;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.001, now);
    ng.gain.linearRampToValueAtTime(0.28, now + 0.14);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 1.15);
    src.connect(bp);
    bp.connect(ng);
    ng.connect(this.sfxBus);
    src.start(now);
    src.stop(now + 1.2);
  }

  playFireDragon() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;

    // 1. Blazing golden anime cut-in chime
    for (const [f, d] of [[880, 0], [1318.5, 0.05], [1760, 0.11]]) {
      const ch = this.ctx.createOscillator();
      ch.type = 'triangle';
      ch.frequency.setValueAtTime(f, now + d);
      const cg = this.ctx.createGain();
      cg.gain.setValueAtTime(0.001, now + d);
      cg.gain.linearRampToValueAtTime(0.22, now + d + 0.02);
      cg.gain.exponentialRampToValueAtTime(0.001, now + d + 0.55);
      ch.connect(cg);
      cg.connect(this.sfxBus);
      ch.start(now + d);
      ch.stop(now + d + 0.58);
    }

    // 2. Soaring dragon flame roar (filtered noise sweep over 2.1s)
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.6;
    bp.frequency.setValueAtTime(360, now);
    bp.frequency.exponentialRampToValueAtTime(1950, now + 0.75);
    bp.frequency.exponentialRampToValueAtTime(920, now + 1.65);
    bp.frequency.exponentialRampToValueAtTime(2400, now + 2.1);

    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.001, now);
    ng.gain.linearRampToValueAtTime(0.42, now + 0.25);
    ng.gain.setValueAtTime(0.38, now + 1.6);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 2.25);
    src.connect(bp);
    bp.connect(ng);
    ng.connect(this.sfxBus);
    src.start(now);
    src.stop(now + 2.3);

    // 3. Dramatic rising brass/synth dragon screech harmonic
    const saw = this.ctx.createOscillator();
    saw.type = 'sawtooth';
    saw.frequency.setValueAtTime(220, now + 0.15);
    saw.frequency.exponentialRampToValueAtTime(660, now + 1.05);
    saw.frequency.exponentialRampToValueAtTime(440, now + 1.95);

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(900, now + 0.15);
    lp.frequency.exponentialRampToValueAtTime(3400, now + 1.15);

    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(0.001, now + 0.15);
    sg.gain.linearRampToValueAtTime(0.24, now + 0.45);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 2.05);

    saw.connect(lp);
    lp.connect(sg);
    sg.connect(this.sfxBus);
    saw.start(now + 0.15);
    saw.stop(now + 2.1);
  }

  playStep() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    if (now - this._lastStepTime < 0.12) return;
    this._lastStepTime = now;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 650 + Math.random() * 260;
    bp.Q.value = 2.0;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.08, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.045);

    src.connect(bp);
    bp.connect(g);
    g.connect(this.sfxBus);
    src.start(now);
    src.stop(now + 0.05);
  }

  playComboTick(n = 1) {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    // Bright pentatonic anime climb scaled by combo count
    const pentatonic = [69, 72, 74, 76, 79, 81, 84, 86, 88, 91, 93];
    const note = pentatonic[Math.min(pentatonic.length - 1, Math.max(0, (n | 0) - 1) % pentatonic.length)];
    const octBoost = n >= 12 ? 12 : 0;

    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(midiToFreq(note + octBoost), now);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.14, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.13);

    osc.connect(g);
    g.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  // ─── Energetic Daytime Anime Synth-Rock BGM ───────────────────────────────

  setBgmMode(mode = 'street') {
    if (this.bgmMode === mode) return;
    this.bgmMode = mode;

    if (mode === 'silent') {
      this._stopBgmLoop();
      return;
    }

    if (this.ctx) {
      this._startBgmLoop();
    }
  }

  _stopBgmLoop() {
    if (this._bgmTimer !== null) {
      clearInterval(this._bgmTimer);
      this._bgmTimer = null;
    }
  }

  _startBgmLoop() {
    if (this._bgmTimer !== null || !this.ctx) return;
    this._nextNoteTime = this.ctx.currentTime + 0.06;
    this._bgmTimer = setInterval(() => this._scheduleBgm(), 50);
  }

  _scheduleBgm() {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted || this.bgmMode === 'silent') {
      if (this.ctx) this._nextNoteTime = this.ctx.currentTime + 0.08;
      return;
    }

    const bpm = this.bgmMode === 'boss' ? 148 : this.bgmMode === 'combat' ? 140 : this.bgmMode === 'title' ? 126 : 134;
    const stepDur = 60 / bpm / 4; // 16th-note step

    while (this._nextNoteTime < this.ctx.currentTime + 0.18) {
      this._playBgmStep(this._step, this._nextNoteTime, stepDur);
      this._nextNoteTime += stepDur;
      this._step = (this._step + 1) % 32;
    }
  }

  _playBgmStep(step, t, dur) {
    const mode = this.bgmMode;

    // Driving anime rock chord progression in A minor / Dorian (Am -> F -> G -> E/G)
    const bassLineStreet = [
      45, 0, 45, 0, 45, 0, 48, 0,
      41, 0, 41, 0, 41, 0, 43, 0,
      43, 0, 43, 0, 43, 0, 45, 0,
      40, 0, 43, 0, 45, 0, 48, 0,
    ];
    const bassLineBoss = [
      45, 45, 0, 45, 48, 0, 45, 43,
      41, 41, 0, 41, 45, 0, 43, 41,
      43, 43, 0, 43, 47, 0, 45, 43,
      40, 40, 43, 40, 47, 45, 43, 40,
    ];
    const leadCombat = [
      69, 0, 72, 0, 76, 0, 79, 76,
      74, 0, 72, 0, 69, 0, 0, 0,
      71, 0, 74, 0, 79, 0, 81, 79,
      76, 0, 74, 72, 71, 0, 76, 0,
    ];
    const leadBoss = [
      69, 72, 76, 0, 81, 0, 79, 76,
      77, 0, 76, 74, 72, 0, 69, 0,
      71, 74, 79, 0, 83, 0, 81, 79,
      76, 79, 81, 83, 84, 0, 81, 0,
    ];
    const leadVictory = [
      72, 0, 76, 0, 79, 0, 84, 0,
      81, 0, 79, 0, 76, 0, 0, 0,
      74, 0, 79, 0, 83, 0, 86, 0,
      84, 0, 81, 0, 79, 0, 0, 0,
    ];

    // 1. Kick drum
    const isKick =
      mode === 'boss'
        ? step % 4 === 0 || step % 16 === 10
        : mode === 'combat'
          ? step % 8 === 0 || step % 8 === 6
          : step % 8 === 0;

    if (isKick && mode !== 'title') {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(128, t);
      osc.frequency.exponentialRampToValueAtTime(42, t + 0.09);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.45, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
      osc.connect(g);
      g.connect(this.bgmBus);
      osc.start(t);
      osc.stop(t + 0.12);
    }

    // 2. Crisp snare on beats 2 & 4
    if ((step % 8 === 4) && mode !== 'title') {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 1100;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.24, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.095);
      src.connect(hp);
      hp.connect(g);
      g.connect(this.bgmBus);
      src.start(t);
      src.stop(t + 0.105);
    }

    // 3. Driving hi-hat
    const hatHit = mode === 'boss' || mode === 'combat' ? step % 2 === 0 : step % 4 === 2;
    if (hatHit) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 6500;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(mode === 'title' ? 0.04 : 0.085, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.032);
      src.connect(hp);
      hp.connect(g);
      g.connect(this.bgmBus);
      src.start(t);
      src.stop(t + 0.038);
    }

    // 4. Driving synth-rock bass
    const bassArr = mode === 'boss' ? bassLineBoss : bassLineStreet;
    const bassNote = bassArr[step];
    if (bassNote > 0) {
      const osc = this.ctx.createOscillator();
      osc.type = mode === 'boss' ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(midiToFreq(bassNote), t);

      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(mode === 'boss' ? 920 : 620, t);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(mode === 'title' ? 0.16 : 0.28, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur * 1.7);

      osc.connect(lp);
      lp.connect(g);
      g.connect(this.bgmBus);
      osc.start(t);
      osc.stop(t + dur * 1.8);
    }

    // 5. Energetic daytime anime synth lead melody
    const leadArr =
      mode === 'boss'
        ? leadBoss
        : mode === 'victory'
          ? leadVictory
          : leadCombat;
    const leadNote = leadArr[step];
    if (leadNote > 0 && (mode !== 'street' || step % 2 === 0)) {
      const osc = this.ctx.createOscillator();
      osc.type = mode === 'boss' ? 'sawtooth' : 'square';
      osc.frequency.setValueAtTime(midiToFreq(leadNote), t);

      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(mode === 'boss' ? 2800 : 2100, t);

      const g = this.ctx.createGain();
      const vol = mode === 'title' ? 0.075 : mode === 'street' ? 0.095 : 0.14;
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(vol, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur * 1.85);

      osc.connect(lp);
      lp.connect(g);
      g.connect(this.bgmBus);
      osc.start(t);
      osc.stop(t + dur * 1.9);
    }
  }
}

export default SoundEngine;
