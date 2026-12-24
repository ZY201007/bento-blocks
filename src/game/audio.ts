// Tiny synthesized sound set (no audio files): a soft lo-fi chord loop plus UI feedback.
export class Sfx {
  muted = localStorage.getItem('bento-muted') === '1';
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private musicTimer = 0;
  private chordIndex = 0;

  /** Must be called from a user gesture before anything can play. */
  unlock() {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 1;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  setMuted(m: boolean) {
    this.muted = m;
    localStorage.setItem('bento-muted', m ? '1' : '0');
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 1, this.ctx.currentTime, 0.05);
  }

  private tone(freq: number, dur: number, type: OscillatorType, vol: number, slideTo?: number, delay = 0) {
    if (!this.ctx || !this.master || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  private noise(dur: number, vol: number, freq: number) {
    if (!this.ctx || !this.master || this.muted) return;
    const t0 = this.ctx.currentTime;
    const frames = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, frames, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < frames; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / frames);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = freq;
    bp.Q.value = 1.2;
    const g = this.ctx.createGain();
    g.gain.value = vol;
    src.connect(bp).connect(g).connect(this.master);
    src.start(t0);
  }

  cut() {
    this.noise(0.16, 0.5, 2600);
    this.tone(880, 0.07, 'triangle', 0.08, 660);
  }

  place() {
    this.tone(440, 0.14, 'sine', 0.22, 660);
  }

  bad() {
    this.tone(220, 0.16, 'triangle', 0.12, 150);
  }

  click() {
    this.tone(620, 0.05, 'sine', 0.1);
  }

  pick() {
    this.tone(520, 0.08, 'sine', 0.12, 700);
  }

  win() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone(f, 0.5, 'triangle', 0.16, undefined, i * 0.11));
    this.tone(1318.5, 0.9, 'sine', 0.08, undefined, 0.46);
  }

  /** Call once per frame; keeps a slow chord loop running. */
  update(dt: number) {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    this.musicTimer -= dt;
    if (this.musicTimer > 0) return;
    this.musicTimer = 3.6;
    const chords = [
      [261.63, 329.63, 392.0, 493.88],
      [220.0, 261.63, 329.63, 392.0],
      [174.61, 220.0, 261.63, 329.63],
      [196.0, 246.94, 293.66, 349.23],
    ];
    const chord = chords[this.chordIndex++ % chords.length];
    chord.forEach((f, i) => {
      const t0 = this.ctx!.currentTime + i * 0.05;
      const dur = 3.8;
      const osc = this.ctx!.createOscillator();
      const g = this.ctx!.createGain();
      osc.type = 'sine';
      osc.frequency.value = f;
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(0.035, t0 + 0.9);
      g.gain.setValueAtTime(0.035, t0 + dur - 1.2);
      g.gain.linearRampToValueAtTime(0, t0 + dur);
      osc.connect(g).connect(this.master!);
      osc.start(t0);
      osc.stop(t0 + dur);
    });
    // a soft plucked note on top
    const note = chord[Math.floor(Math.random() * chord.length)] * 2;
    this.tone(note, 0.9, 'triangle', 0.03, undefined, 0.4 + Math.random() * 1.5);
  }
}
