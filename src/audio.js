/**
 * Pure WebAudio procedural synth (zero audio files).
 * Context initialized on first user touch/click/key gesture.
 */
export class SynthAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.noiseBuf = null;
    this.muted = false;
    this.ambientStarted = false;
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.85;
      this.master.connect(this.ctx.destination);

      // 1-second reusable white noise buffer
      const sr = this.ctx.sampleRate;
      this.noiseBuf = this.ctx.createBuffer(1, sr, sr);
      const data = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < sr; i++) data[i] = Math.random() * 2 - 1;

      this._startAmbient();
    } catch {
      // Ignore if blocked in headless environment
    }
  }

  setMuted(m) {
    this.muted = !!m;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.85, this.ctx.currentTime, 0.02);
    }
    return this.muted;
  }

  toggleMute() {
    return this.setMuted(!this.muted);
  }

  _startAmbient() {
    if (this.ambientStarted || !this.ctx) return;
    this.ambientStarted = true;
    const now = this.ctx.currentTime;

    // 55 Hz + 55.7 Hz beating Zaun industrial hum (gain 0.03)
    const humGain = this.ctx.createGain();
    humGain.gain.value = 0.03;
    humGain.connect(this.master);

    for (const freq of [55, 55.7]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      osc.connect(humGain);
      osc.start(now);
    }

    // Low-passed noise bed (gain 0.02)
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 240;
    const nGain = this.ctx.createGain();
    nGain.gain.value = 0.02;
    src.connect(lp);
    lp.connect(nGain);
    nGain.connect(this.master);
    src.start(now);
  }

  // Bandpass noise sweeping 400 -> 1800 Hz over 120 ms
  playWhoosh() {
    if (!this.ctx || this.muted || !this.noiseBuf) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2.4;
    bp.frequency.setValueAtTime(400, now);
    bp.frequency.exponentialRampToValueAtTime(1800, now + 0.12);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.24, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.13);

    src.connect(bp);
    bp.connect(g);
    g.connect(this.master);
    src.start(now);
    src.stop(now + 0.14);
  }

  // 140 -> 50 Hz sine + 60 ms noise burst
  playImpact(heavy = false) {
    if (!this.ctx || this.muted || !this.noiseBuf) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(heavy ? 160 : 140, now);
    osc.frequency.exponentialRampToValueAtTime(50, now + (heavy ? 0.16 : 0.11));

    const og = this.ctx.createGain();
    og.gain.setValueAtTime(heavy ? 0.55 : 0.4, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.18 : 0.12));
    osc.connect(og);
    og.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.2);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = heavy ? 1900 : 1400;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(heavy ? 0.42 : 0.3, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    src.connect(lp);
    lp.connect(ng);
    ng.connect(this.master);
    src.start(now);
    src.stop(now + 0.07);
  }

  playBlock() {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(210, now + 0.09);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.28, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  // Rising saw 200 -> 900 Hz + shimmer
  playSpecial(isVex = false) {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;

    const saw = this.ctx.createOscillator();
    saw.type = 'sawtooth';
    saw.frequency.setValueAtTime(isVex ? 170 : 200, now);
    saw.frequency.exponentialRampToValueAtTime(isVex ? 780 : 900, now + 0.34);

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1200, now);
    lp.frequency.exponentialRampToValueAtTime(3400, now + 0.34);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.26, now + 0.05);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    saw.connect(lp);
    lp.connect(g);
    g.connect(this.master);
    saw.start(now);
    saw.stop(now + 0.44);

    // High shimmer overtone
    const shim = this.ctx.createOscillator();
    shim.type = 'sine';
    shim.frequency.setValueAtTime(isVex ? 1040 : 1280, now + 0.06);
    shim.frequency.exponentialRampToValueAtTime(isVex ? 1680 : 2100, now + 0.42);
    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(0.001, now + 0.06);
    sg.gain.linearRampToValueAtTime(0.14, now + 0.14);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.46);
    shim.connect(sg);
    sg.connect(this.master);
    shim.start(now + 0.06);
    shim.stop(now + 0.48);
  }

  // 60 Hz boom over 600 ms
  playKO() {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(95, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.6);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.65, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.62);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.65);

    this.playImpact(true);
  }

  playRoundCue() {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    for (const [freq, delay] of [[220, 0], [330, 0.09]]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + delay);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now + delay);
      g.gain.linearRampToValueAtTime(0.18, now + delay + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, now + delay + 0.28);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now + delay);
      osc.stop(now + delay + 0.3);
    }
  }
}
