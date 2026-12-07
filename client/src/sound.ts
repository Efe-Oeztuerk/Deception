// Sound-Effekte und Atmosphäre – komplett synthetisch erzeugt (Web Audio API), keine Dateien nötig.

type Pos = { x: number; z: number };

class Sound {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private fx!: GainNode;
  private amb!: GainNode;
  private noiseBuf!: AudioBuffer;
  private ambience: { stop: () => void } | null = null;
  private ambienceKind = '';
  private birdTimer = 0;
  listener = { x: 0, z: 0, yaw: 0 };
  volume = { master: 0.8, fx: 0.9, ambience: 0.5 };

  /** Muss nach einer Nutzeraktion aufgerufen werden (Browser-Regel). */
  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return; }
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    this.ctx = new Ctx();
    this.master = this.ctx.createGain();
    this.master.connect(this.ctx.destination);
    this.fx = this.ctx.createGain();
    this.fx.connect(this.master);
    this.amb = this.ctx.createGain();
    this.amb.connect(this.master);
    this.applyVolume();
    const len = this.ctx.sampleRate * 2;
    this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }

  applyVolume() {
    if (!this.ctx) return;
    this.master.gain.value = this.volume.master;
    this.fx.gain.value = this.volume.fx;
    this.amb.gain.value = this.volume.ambience;
  }

  get destination(): AudioNode | null { return this.ctx ? this.master : null; }

  /** Gibt einen Ausgang zurück – mit 3D-Position, falls angegeben. */
  private out(pos?: Pos, range = 30): AudioNode | null {
    if (!this.ctx) return null;
    if (!pos) return this.fx;
    const dx = pos.x - this.listener.x, dz = pos.z - this.listener.z;
    const dist = Math.hypot(dx, dz);
    if (dist > range) return null;
    const g = this.ctx.createGain();
    g.gain.value = Math.max(0, 1 - dist / range) ** 1.4;
    const pan = this.ctx.createStereoPanner();
    // Richtung relativ zur Blickrichtung (rechts = positiv)
    const rightX = Math.cos(this.listener.yaw), rightZ = -Math.sin(this.listener.yaw);
    pan.pan.value = dist > 0.5 ? Math.max(-1, Math.min(1, (dx * rightX + dz * rightZ) / dist)) * 0.8 : 0;
    g.connect(pan).connect(this.fx);
    return g;
  }

  private tone(freq: number, dur: number, type: OscillatorType, vol: number, dest: AudioNode, delay = 0, slideTo?: number) {
    const c = this.ctx!;
    const t = c.currentTime + delay;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private noise(dur: number, vol: number, dest: AudioNode, filter: BiquadFilterType, freq: number, delay = 0, q = 1) {
    const c = this.ctx!;
    const t = c.currentTime + delay;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = c.createBiquadFilter();
    f.type = filter; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(dest);
    src.start(t, Math.random());
    src.stop(t + dur + 0.05);
  }

  // ---------- Effekte ----------
  step(surface: 'stone' | 'grass' | 'wood', pos?: Pos, vol = 0.18) {
    const d = this.out(pos, 14); if (!d) return;
    const f = surface === 'grass' ? 900 : surface === 'wood' ? 500 : 1600;
    this.noise(0.08, vol, d, 'bandpass', f * (0.85 + Math.random() * 0.3), 0, 1.2);
  }

  bell() {
    const d = this.out(); if (!d) return;
    for (let i = 0; i < 3; i++) {
      for (const [m, v] of [[1, 0.35], [2.01, 0.15], [2.76, 0.1], [5.4, 0.05]] as const) this.tone(392 * m, 2.6, 'sine', v, d, i * 0.9);
    }
  }

  scream(pos?: Pos) {
    const d = this.out(pos, 40) ?? this.out(); if (!d) return;
    this.tone(900, 0.7, 'sawtooth', 0.12, d, 0, 500);
    this.tone(1150, 0.6, 'sawtooth', 0.06, d, 0.05, 620);
  }

  crash(pos?: Pos) {
    const d = this.out(pos, 40) ?? this.out(); if (!d) return;
    for (let i = 0; i < 3; i++) { this.noise(0.25, 0.5, d, 'lowpass', 700, i * 0.35); this.tone(70, 0.25, 'square', 0.15, d, i * 0.35, 40); }
  }

  howl() {
    const d = this.out(); if (!d) return;
    this.tone(330, 2.2, 'sine', 0.12, d, 0, 520);
    this.tone(520, 1.4, 'sine', 0.1, d, 2.0, 300);
  }

  chime() {
    const d = this.out(); if (!d) return;
    [660, 880, 1320].forEach((f, i) => this.tone(f, 0.35, 'triangle', 0.15, d, i * 0.08));
  }

  click() {
    const d = this.out(); if (!d) return;
    this.tone(1200, 0.05, 'square', 0.04, d);
  }

  alarm() {
    const d = this.out(); if (!d) return;
    for (let i = 0; i < 4; i++) this.tone(i % 2 ? 620 : 880, 0.28, 'square', 0.08, d, i * 0.3);
  }

  reveal(evil: boolean) {
    const d = this.out(); if (!d) return;
    const notes = evil ? [220, 207.6, 196, 146.8] : [261.6, 329.6, 392, 523.2];
    notes.forEach((f, i) => this.tone(f, 0.9, 'triangle', 0.14, d, i * 0.18));
  }

  victory(won: boolean) {
    const d = this.out(); if (!d) return;
    const notes = won ? [392, 523.2, 659.3, 784, 1046.5] : [392, 349.2, 311.1, 261.6];
    notes.forEach((f, i) => this.tone(f, 0.6, 'triangle', 0.16, d, i * 0.2));
  }

  kill() {
    const d = this.out(); if (!d) return;
    this.noise(0.4, 0.5, d, 'lowpass', 400);
    this.tone(110, 0.5, 'sawtooth', 0.2, d, 0, 50);
  }

  // ---------- Atmosphäre ----------
  setAmbience(kind: 'day' | 'dusk' | 'night' | 'meeting' | 'off') {
    if (!this.ctx || kind === this.ambienceKind) return;
    this.ambienceKind = kind;
    this.ambience?.stop();
    this.ambience = null;
    clearInterval(this.birdTimer);
    if (kind === 'off') return;
    const c = this.ctx;
    const nodes: AudioScheduledSourceNode[] = [];
    const gain = c.createGain();
    gain.gain.setValueAtTime(0.0001, c.currentTime);
    gain.gain.exponentialRampToValueAtTime(1, c.currentTime + 2);
    gain.connect(this.amb);
    // Wind
    const wind = c.createBufferSource();
    wind.buffer = this.noiseBuf; wind.loop = true;
    const wf = c.createBiquadFilter(); wf.type = 'lowpass'; wf.frequency.value = kind === 'night' ? 420 : 260;
    const wg = c.createGain(); wg.gain.value = kind === 'night' ? 0.09 : 0.04;
    const lfo = c.createOscillator(); lfo.frequency.value = 0.07;
    const lfoG = c.createGain(); lfoG.gain.value = kind === 'night' ? 0.05 : 0.02;
    lfo.connect(lfoG).connect(wg.gain);
    wind.connect(wf).connect(wg).connect(gain);
    wind.start(); lfo.start();
    nodes.push(wind, lfo);
    // Tiefer Klangteppich (Musik-Ersatz)
    const pad = kind === 'night' ? [55, 82.4, 103.8] : kind === 'meeting' ? [98, 146.8, 185] : kind === 'dusk' ? [73.4, 110, 138.6] : [130.8, 196, 246.9];
    for (const f of pad) {
      const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f;
      const og = c.createGain(); og.gain.value = kind === 'night' ? 0.03 : 0.018;
      const vib = c.createOscillator(); vib.frequency.value = 0.1 + Math.random() * 0.1;
      const vg = c.createGain(); vg.gain.value = 1.5;
      vib.connect(vg).connect(o.frequency);
      o.connect(og).connect(gain);
      o.start(); vib.start();
      nodes.push(o, vib);
    }
    // Vögel am Tag, Grillen nachts
    this.birdTimer = window.setInterval(() => {
      if (!this.ctx) return;
      if (kind === 'day' && Math.random() < 0.5) {
        const f = 2200 + Math.random() * 1500;
        for (let i = 0; i < 2 + Math.floor(Math.random() * 3); i++) this.tone(f * (1 + Math.random() * 0.2), 0.09, 'sine', 0.025, gain, i * 0.12, f * 1.3);
      }
      if (kind === 'night') {
        for (let i = 0; i < 6; i++) this.tone(4300, 0.025, 'square', 0.006, gain, i * 0.05);
        if (Math.random() < 0.08) this.tone(300, 1.8, 'sine', 0.03, gain, 0, 480); // ferner Wolf
      }
    }, 1400);
    this.ambience = {
      stop: () => {
        const t = c.currentTime;
        gain.gain.setValueAtTime(gain.gain.value, t);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.5);
        setTimeout(() => { for (const n of nodes) { try { n.stop(); } catch { /* schon gestoppt */ } } gain.disconnect(); }, 1700);
      },
    };
  }
}

export const sound = new Sound();
