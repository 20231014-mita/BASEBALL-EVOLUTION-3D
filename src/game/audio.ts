// Fully synthesized audio (Web Audio API) + speech synthesis for umpire / PA announcer.
export class GameAudio {
  ctx: AudioContext | null = null;
  master!: GainNode;
  sfx!: GainNode;
  crowdGain!: GainNode;
  private crowdBase: GainNode | null = null;
  private crowdFilter: BiquadFilterNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private cheerTimer: number | null = null;
  volumes = { master: 0.8, sfx: 0.9, crowd: 0.6 };
  voice = true;
  private started = false;

  /** Must be called from a user gesture (iOS). */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.connect(this.ctx.destination);
    this.sfx = this.ctx.createGain();
    this.sfx.connect(this.master);
    this.crowdGain = this.ctx.createGain();
    this.crowdGain.connect(this.master);
    const len = this.ctx.sampleRate * 2;
    this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      last = (last + 0.02 * w) / 1.02; // brown-ish
      d[i] = w * 0.5 + last * 3;
    }
    this.applyVolumes();
  }

  setVolumes(master: number, sfx: number, crowd: number, voice: boolean) {
    this.volumes = { master, sfx, crowd };
    this.voice = voice;
    this.applyVolumes();
  }
  private applyVolumes() {
    if (!this.ctx) return;
    this.master.gain.value = this.volumes.master;
    this.sfx.gain.value = this.volumes.sfx;
    this.crowdGain.gain.value = this.volumes.crowd;
  }

  suspend() { void this.ctx?.suspend(); window.speechSynthesis?.cancel(); }
  resume() { if (this.ctx?.state === 'suspended') void this.ctx.resume(); }

  private noise(dur: number, filterType: BiquadFilterType, freq: number, q: number, gain: number, dest: AudioNode, attack = 0.002) {
    if (!this.ctx || !this.noiseBuf) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = 1;
    const f = this.ctx.createBiquadFilter();
    f.type = filterType;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(dest);
    src.start(t, Math.random());
    src.stop(t + dur + 0.05);
  }

  private tone(freq: number, dur: number, type: OscillatorType, gain: number, dest: AudioNode, slide = 0, delay = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  bat(power: number) {
    // sharp crack: high band noise + woody resonance
    this.noise(0.12, 'bandpass', 2600 + power * 1200, 1.2, 0.9 * (0.5 + power * 0.6), this.sfx);
    this.noise(0.25, 'bandpass', 900, 3, 0.4, this.sfx);
    this.tone(320 + power * 80, 0.09, 'triangle', 0.25, this.sfx, -120);
  }
  foulTip() { this.noise(0.06, 'highpass', 3000, 1, 0.4, this.sfx); }
  mitt() {
    this.noise(0.08, 'lowpass', 900, 1, 1.0, this.sfx);
    this.tone(140, 0.08, 'sine', 0.5, this.sfx, -60);
  }
  glove() { this.noise(0.06, 'lowpass', 1400, 1, 0.5, this.sfx); }
  whoosh() { this.noise(0.18, 'bandpass', 600, 0.8, 0.25, this.sfx, 0.05); }
  click() { this.tone(900, 0.04, 'square', 0.06, this.sfx); }
  slide() { this.noise(0.4, 'lowpass', 700, 0.7, 0.35, this.sfx, 0.03); }

  startCrowd() {
    if (!this.ctx || !this.noiseBuf || this.started) return;
    this.started = true;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 650;
    f.Q.value = 0.6;
    const g = this.ctx.createGain();
    g.gain.value = 0.18;
    src.connect(f).connect(g).connect(this.crowdGain);
    src.start();
    this.crowdBase = g;
    this.crowdFilter = f;
    // rhythmic cheer chant (drum + brass-like synth) when the home side bats
    this.cheerTimer = window.setInterval(() => this.chantBeat(), 520);
  }
  stopCrowd() {
    if (this.cheerTimer) clearInterval(this.cheerTimer);
    this.cheerTimer = null;
    this.started = false;
    if (this.crowdBase) { this.crowdBase.disconnect(); this.crowdBase = null; }
  }
  private beat = 0;
  chantOn = false;
  private chantBeat() {
    if (!this.ctx || !this.chantOn) return;
    this.beat++;
    const b = this.beat % 8;
    // drum
    if (b % 2 === 0) { this.tone(90, 0.18, 'sine', 0.35, this.crowdGain, -40); this.noise(0.08, 'lowpass', 300, 1, 0.3, this.crowdGain); }
    // trumpet motif
    const melody = [523, 0, 659, 0, 784, 784, 659, 0];
    if (melody[b]) {
      this.tone(melody[b], 0.32, 'sawtooth', 0.04, this.crowdGain);
      this.tone(melody[b] * 1.005, 0.32, 'square', 0.02, this.crowdGain);
    }
  }
  /** Crowd reaction 0..1 */
  roar(level: number, dur = 2.5) {
    if (!this.ctx || !this.crowdBase || !this.crowdFilter) return;
    const t = this.ctx.currentTime;
    const g = this.crowdBase.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(0.18 + level * 0.8, t + 0.25);
    g.linearRampToValueAtTime(0.18, t + dur);
    this.crowdFilter.frequency.setValueAtTime(650 + level * 500, t);
    this.crowdFilter.frequency.linearRampToValueAtTime(650, t + dur);
  }
  groan() {
    if (!this.ctx) return;
    this.noise(1.4, 'lowpass', 400, 0.8, 0.5, this.crowdGain, 0.3);
  }
  fanfare() {
    const notes = [523, 659, 784, 1047];
    notes.forEach((n, i) => { this.tone(n, 0.35, 'sawtooth', 0.06, this.sfx, 0, i * 0.14); this.tone(n / 2, 0.35, 'triangle', 0.08, this.sfx, 0, i * 0.14); });
  }

  speak(text: string, opts: { rate?: number; pitch?: number; force?: boolean } = {}) {
    if (!this.voice || typeof speechSynthesis === 'undefined') return;
    try {
      if (opts.force) speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'ja-JP';
      u.rate = opts.rate ?? 1.15;
      u.pitch = opts.pitch ?? 0.9;
      u.volume = Math.min(1, this.volumes.master * 1.1);
      speechSynthesis.speak(u);
    } catch { /* ignore */ }
  }
  umpire(call: 'strike' | 'ball' | 'out' | 'safe' | 'foul' | 'playball' | 'k' | 'balk') {
    const text = { strike: 'ストライーク', ball: 'ボール', out: 'アウト', safe: 'セーフ', foul: 'ファウルボール', playball: 'プレイボール', k: 'ストライク、バッターアウト', balk: 'ボーク' }[call];
    if (call === 'ball') return; // umpires don't shout balls
    this.speak(text, { rate: 1.3, pitch: 0.7, force: true });
  }
  announce(text: string) {
    this.speak(text, { rate: 1.0, pitch: 1.05 });
  }
  dispose() {
    this.stopCrowd();
    window.speechSynthesis?.cancel();
  }
}

export const audio = new GameAudio();
