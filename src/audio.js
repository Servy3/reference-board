// Procedural WebAudio engine — no audio assets needed.
// Generative ambient pad + adaptive tension layer, synthesised SFX.
export class AudioEngine {
  constructor() {
    this.ctx = null; this.muted = false; this.danger = 0; this.musicT = 0; this.chord = 0;
  }
  init() {
    if (this.ctx) { this.ctx.resume(); return; }
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return;
    this.ctx = new C();
    this.master = this.ctx.createGain(); this.master.gain.value = 0.85;
    this.master.connect(this.ctx.destination);
    // wind: looped filtered noise
    const len = this.ctx.sampleRate * 3;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;
    const wind = this.ctx.createBufferSource(); wind.buffer = buf; wind.loop = true;
    const wf = this.ctx.createBiquadFilter(); wf.type = 'bandpass'; wf.frequency.value = 420; wf.Q.value = 0.6;
    const wg = this.ctx.createGain(); wg.gain.value = 0.045;
    const lfo = this.ctx.createOscillator(); lfo.frequency.value = 0.07;
    const lg = this.ctx.createGain(); lg.gain.value = 0.025;
    lfo.connect(lg); lg.connect(wg.gain);
    wind.connect(wf); wf.connect(wg); wg.connect(this.master);
    wind.start(); lfo.start();
    this.windGain = wg;
    // gentle generative music scheduler
    this.musicTimer = setInterval(() => this.musicStep(), 900);
  }
  setMuted(m) { this.muted = m; if (this.master) this.master.gain.value = m ? 0 : 0.85; }
  musicStep() {
    if (!this.ctx || this.muted) return;
    const chords = [[220, 261.6, 329.6], [174.6, 220, 261.6], [196, 246.9, 293.7], [164.8, 196, 246.9]];
    const ch = chords[this.chord++ % chords.length];
    const t = this.ctx.currentTime;
    // soft pad
    for (const f of ch) {
      const o = this.ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.022, t + 1.4);
      g.gain.linearRampToValueAtTime(0, t + 3.6);
      o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 3.8);
    }
    // sparse harp pluck
    if (Math.random() < 0.75) {
      const f = ch[Math.floor(Math.random() * 3)] * (Math.random() < 0.5 ? 2 : 1);
      this.tone(f, 0.05, 'triangle', 1.1, 0.045);
    }
    // danger drums
    if (this.danger > 0.45 && Math.random() < 0.8) this.drum(this.danger);
    // birds by day, sparse
    if (this.danger < 0.3 && Math.random() < 0.4) this.bird();
  }
  tone(freq, vol = 0.08, type = 'sine', dur = 0.3, slideTo = null, delay = 0) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.05);
  }
  noise(vol = 0.1, dur = 0.25, freq = 1200, q = 1, delay = 0, type = 'bandpass') {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime + delay;
    const s = this.ctx.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true;
    const f = this.ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.master); s.start(t, Math.random()); s.stop(t + dur + 0.05);
  }
  drum(intensity) { this.tone(70, 0.16 * intensity, 'sine', 0.22, 38); this.noise(0.05, 0.08, 900, 1); }
  bird() { const f = 2400 + Math.random() * 1200; this.tone(f, 0.012, 'sine', 0.09, f * 1.25); this.tone(f * 1.1, 0.01, 'sine', 0.07, f * 0.9, 0.13); }
  // ---- SFX verbs ----
  swing() { this.noise(0.09, 0.16, 1600, 2); }
  hitFlesh() { this.tone(150, 0.14, 'sine', 0.14, 60); this.noise(0.08, 0.1, 700, 1); }
  hurt() { this.tone(190, 0.16, 'sawtooth', 0.18, 90); }
  cast(element) {
    if (element === 'fire') { this.noise(0.16, 0.4, 900, 0.7); this.tone(300, 0.08, 'sawtooth', 0.3, 90); }
    else if (element === 'frost') { [1568, 2093, 2637].forEach((f, i) => this.tone(f, 0.05, 'sine', 0.35, null, i * 0.05)); }
    else if (element === 'lightning') { this.noise(0.22, 0.3, 3200, 0.5); this.tone(1200, 0.1, 'square', 0.18, 120); }
    else if (element === 'heal') { [523, 659, 784].forEach((f, i) => this.tone(f, 0.05, 'triangle', 0.6, null, i * 0.09)); }
    else this.tone(500, 0.08, 'sine', 0.25, 180);
  }
  projHit(element) {
    if (element === 'fire') this.noise(0.13, 0.25, 800, 0.8);
    else if (element === 'frost') this.tone(1800, 0.06, 'sine', 0.2, 900);
    else if (element === 'lightning') { this.noise(0.18, 0.2, 2600, 0.4); this.tone(900, 0.07, 'square', 0.12, 200); }
    else this.tone(220, 0.1, 'sine', 0.15, 90);
  }
  loot() { this.tone(880, 0.06, 'sine', 0.12); this.tone(1318, 0.05, 'sine', 0.18, null, 0.07); }
  monsterDown() { this.tone(320, 0.18, 'sawtooth', 0.9, 45); this.drum(1); this.tone(90, 0.2, 'sine', 1.1, 35, 0.1); }
  monsterAttack() { this.tone(140, 0.12, 'sawtooth', 0.3, 60); this.noise(0.08, 0.2, 500, 1); }
  alert() { this.tone(659, 0.09, 'square', 0.14); this.tone(880, 0.09, 'square', 0.2, null, 0.12); }
  uiClick() { this.tone(700, 0.04, 'sine', 0.07); }
  mission() { [392, 523, 659, 784].forEach((f, i) => this.tone(f, 0.07, 'triangle', 0.7, null, i * 0.1)); }
  captured() { this.tone(440, 0.12, 'triangle', 0.5, 220); this.tone(330, 0.1, 'triangle', 0.8, 165, 0.3); }
  revive() { [523, 784, 1046].forEach((f, i) => this.tone(f, 0.06, 'sine', 0.4, null, i * 0.08)); }
}
