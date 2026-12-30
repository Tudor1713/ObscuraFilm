// Small synthesised foley: the rustle of film over felt, perforation ticks, the can lifting and landing,
// and a soft sweep when a frame is developed back to colour. All of that is generated; the one recording is the
// opening's (opening.ogg), which the opening plays through overture / sing / follow / hush.

const LEAD_IN = 0.07;    // what a seek costs before it is heard
const WAKE = 700;        // ms the opening may wait for the sound card, from when overture was called
const DRIFT = 0.18;      // further apart than this and the sound goes back to meet the picture

export class Sound {
  constructor() {
    this.on = true;
    try { this.on = localStorage.getItem('anhe-sound') !== 'off'; } catch {}
    this.ctx = null;
  }

  toggle() {
    this.on = !this.on;
    try { localStorage.setItem('anhe-sound', this.on ? 'on' : 'off'); } catch {}
    if (!this.on) { this.rustle(0); this.hush(); }
    return this.on;
  }

  ensure() {
    if (this.ctx || !window.AudioContext) return this.ctx;
    const ctx = this.ctx = new AudioContext();
    // everything audible meets on one bus: the foley (through master) and a playing video
    this.bus = ctx.createGain();
    this.bus.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.value = 0.55;
    this.master.connect(this.bus);
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = this.noise; src.loop = true;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 3400; bp.Q.value = 0.7;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1200;
    this.rustleGain = ctx.createGain(); this.rustleGain.gain.value = 0;
    src.connect(bp).connect(hp).connect(this.rustleGain).connect(this.master);
    src.start();
    return ctx;
  }

  // send a <video>'s sound through the graph too, so a screen recording hears it
  media(el) {
    const ctx = this.ensure();
    if (!ctx || el.anheSource) return;
    ctx.resume?.();
    el.anheSource = ctx.createMediaElementSource(el);
    el.anheSource.connect(this.bus);
  }

  // A sound card that has been asleep takes a third of a second to wake, so the recording starts unheard while the
  // shelf is still loading; the first frame of the opening puts it back to zero and lets it be heard. The pictures
  // keep the time (they run late on a slow machine). What is left after the last frame rings out on its own.
  overture() {
    if (!this.on || this.tune) return;
    const t = this.tune = new Audio();
    this.woken = performance.now();
    t.volume = 0.0005;      // never 0: Chromium leaves the sound card shut for a silent element
    t.addEventListener('ended', () => this.drop(t));
    // read whole first: anhe:// does not serve ranges, and the sound has to be able to jump
    fetch('opening.ogg').then(r => r.blob()).then(b => {
      if (this.tune !== t) return;
      t.src = URL.createObjectURL(b);
      return t.play();
    }).catch(() => this.drop(t));
  }

  // resolves once the recording is really moving: a cold start gets to 0.07 s, then stands still for a third of a second
  awake() {
    return new Promise(res => {
      const look = () => { if (!this.tune || this.tune.currentTime > 0.1 || performance.now() - this.woken > WAKE) res(); else setTimeout(look, 8); };
      look();
    });
  }

  sing() {
    const t = this.tune;
    if (!t) return;
    t.currentTime = LEAD_IN; t.volume = 1;
    this.met = performance.now();
  }

  // returns how fast the pictures should run to close a small gap: 6% is not seen, a jump in the music is heard
  follow(sec) {
    const t = this.tune;
    if (!t || t.paused || t.seeking || performance.now() - this.met < 400) return 1;
    this.gap = t.currentTime - sec;
    if (Math.abs(this.gap) > DRIFT) { this.met = performance.now(); this.pulls = (this.pulls || 0) + 1; t.currentTime = sec + LEAD_IN; return 1; }
    return Math.abs(this.gap) < 0.03 ? 1 : 1 + Math.max(-0.06, Math.min(0.06, this.gap));
  }

  hush(ms = 220) {
    const t = this.tune;
    if (!t) return;
    this.tune = null;
    const from = t.volume, at = performance.now();
    const id = setInterval(() => {
      const k = Math.min(1, (performance.now() - at) / ms);
      t.volume = from * (1 - k) ** 2;
      if (k >= 1) { clearInterval(id); this.drop(t); }
    }, 16);
  }

  drop(t) {
    if (this.tune === t) this.tune = null;
    t.pause(); URL.revokeObjectURL(t.src); t.removeAttribute('src'); t.load();
  }

  get live() { return this.on && this.ctx && this.ctx.state === 'running'; }

  rustle(speed) {
    if (!this.ctx) return;
    const g = this.on ? Math.min(1, Math.abs(speed) / 26) ** 1.4 * 0.16 : 0;
    this.rustleGain.gain.setTargetAtTime(g, this.ctx.currentTime, 0.05);
  }

  burst(t, dur, freq, q, gain) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random()); src.stop(t + dur + 0.02);
  }

  tone(t, dur, f0, f1, gain, type = 'sine') {
    const ctx = this.ctx;
    const o = ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + dur + 0.02);
  }

  tick(level = 1) {
    if (!this.live) return;
    const t = this.ctx.currentTime;
    this.burst(t, 0.018, 2600, 2.2, 0.16 * level);
    this.tone(t, 0.03, 1900, 1400, 0.025 * level);
  }

  // felt against a can as the pointer passes over it: no attack, barely there, never two on top of each other
  brush() {
    if (!this.live) return;
    const ctx = this.ctx, t = ctx.currentTime;
    if (t - (this.brushed || 0) < 0.09) return;
    this.brushed = t;
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 0.8; f.frequency.value = 1500 + Math.random() * 500;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.022, t + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random()); src.stop(t + 0.22);
  }

  lift() {
    if (!this.live) return;
    const t = this.ctx.currentTime;
    this.burst(t, 0.06, 900, 1.1, 0.12);
    this.tone(t, 0.12, 220, 120, 0.05);
  }

  land() {
    if (!this.live) return;
    const t = this.ctx.currentTime;
    this.tone(t, 0.16, 150, 70, 0.14);
    this.burst(t, 0.035, 1800, 1.6, 0.14);
  }

  develop() {
    if (!this.live) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.4;
    f.frequency.setValueAtTime(500, t); f.frequency.exponentialRampToValueAtTime(3600, t + 0.7);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.07, t + 0.18); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.85);
    src.connect(f).connect(g).connect(this.master);
    src.start(t); src.stop(t + 0.9);
  }
}
