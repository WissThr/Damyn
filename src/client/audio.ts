/**
 * Moteur audio 100 % synthétisé (Web Audio API) : aucun fichier à télécharger.
 * - bruitages de cartes (bruit filtré) et jingles (oscillateurs) ;
 * - musique d'ambiance générative façon « lounge jazz » (pad + basse + balais + mélodie).
 * L'AudioContext ne démarre qu'après une interaction (politique d'autoplay des navigateurs).
 */
import type { SoundName } from "../shared/protocol";

export type Sfx = SoundName | "yourTurn" | "tick" | "error" | "chat" | "click";

const PREF_SFX = "damyn.sfx";
const PREF_MUSIC = "damyn.music";

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfxBus!: GainNode;
  private musicBus!: GainNode;
  private noise!: AudioBuffer;
  private music: AmbientMusic | null = null;

  sfxOn = localStorage.getItem(PREF_SFX) !== "0";
  musicOn = localStorage.getItem(PREF_MUSIC) !== "0";

  constructor() {
    const unlock = (): void => {
      this.ensure();
      void this.ctx?.resume();
    };
    // iOS Safari ne débloque l'audio que sur certains gestes (touchend/click) : on écoute large.
    for (const ev of ["pointerdown", "touchend", "click", "keydown"]) {
      window.addEventListener(ev, unlock, { passive: true });
    }
    document.addEventListener("visibilitychange", () => {
      if (!this.ctx) return;
      if (document.hidden) void this.ctx.suspend();
      else void this.ctx.resume();
    });
  }

  private ensure(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    const ctx = new Ctor();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.8;
    const comp = ctx.createDynamicsCompressor();
    this.master.connect(comp).connect(ctx.destination);
    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = this.sfxOn ? 1 : 0;
    this.sfxBus.connect(this.master);
    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = 0.32;
    this.musicBus.connect(this.master);
    this.noise = makeNoise(ctx);
    this.music = new AmbientMusic(ctx, this.musicBus, this.noise);
    if (this.musicOn) this.music.start();
    return ctx;
  }

  toggleSfx(): boolean {
    this.sfxOn = !this.sfxOn;
    localStorage.setItem(PREF_SFX, this.sfxOn ? "1" : "0");
    if (this.ctx) this.sfxBus.gain.setTargetAtTime(this.sfxOn ? 1 : 0, this.ctx.currentTime, 0.05);
    return this.sfxOn;
  }

  toggleMusic(): boolean {
    this.musicOn = !this.musicOn;
    localStorage.setItem(PREF_MUSIC, this.musicOn ? "1" : "0");
    this.ensure();
    if (this.musicOn) this.music?.start();
    else this.music?.stop();
    return this.musicOn;
  }

  play(name: Sfx): void {
    if (!this.sfxOn) return;
    const ctx = this.ctx;
    if (!ctx || ctx.state !== "running") return;
    const t = ctx.currentTime + 0.005;
    const out = this.sfxBus;
    switch (name) {
      case "draw":
        this.swish(t, 0.2, 2400, 900, 0.5);
        break;
      case "place":
        this.swish(t, 0.06, 1800, 1200, 0.35);
        this.thump(t + 0.04, 0.55);
        break;
      case "flip":
        this.click(t, 3500, 0.35);
        this.click(t + 0.07, 2600, 0.3);
        break;
      case "deal":
        for (let i = 0; i < 14; i++) this.click(t + i * 0.075, 2200 + Math.random() * 900, 0.28);
        break;
      case "shuffle":
        for (let i = 0; i < 26; i++) this.click(t + i * 0.03 + Math.random() * 0.01, 1800 + Math.random() * 1500, 0.22);
        this.swish(t + 0.8, 0.25, 1500, 600, 0.4);
        break;
      case "success":
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(ctx, out, f, t + i * 0.07, 0.35, "triangle", 0.18));
        break;
      case "fail":
        tone(ctx, out, 330, t, 0.18, "sawtooth", 0.08, 300, 800);
        tone(ctx, out, 220, t + 0.16, 0.38, "sawtooth", 0.09, 160, 700);
        break;
      case "lock":
        tone(ctx, out, 1500, t, 0.05, "square", 0.06);
        tone(ctx, out, 700, t + 0.06, 0.12, "square", 0.07);
        this.thump(t + 0.06, 0.5);
        break;
      case "turn":
        tone(ctx, out, 880, t, 0.5, "sine", 0.07);
        break;
      case "yourTurn":
        tone(ctx, out, 659.25, t, 0.25, "sine", 0.16);
        tone(ctx, out, 987.77, t + 0.12, 0.5, "sine", 0.16);
        break;
      case "effect":
        this.swish(t, 0.35, 600, 4000, 0.35);
        [1318.5, 1568, 2093].forEach((f, i) => tone(ctx, out, f, t + 0.08 + i * 0.05, 0.3, "sine", 0.06));
        break;
      case "peek":
        tone(ctx, out, 600, t, 0.35, "sine", 0.12, 950);
        break;
      case "swap":
        this.swish(t, 0.22, 900, 2600, 0.4);
        this.swish(t + 0.12, 0.22, 2600, 900, 0.4);
        break;
      case "win":
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(ctx, out, f, t + i * 0.13, 0.3, "triangle", 0.16));
        [523.25, 659.25, 783.99].forEach((f) => tone(ctx, out, f, t + 0.55, 1.2, "triangle", 0.1));
        break;
      case "join":
        tone(ctx, out, 523.25, t, 0.18, "sine", 0.1);
        tone(ctx, out, 783.99, t + 0.1, 0.3, "sine", 0.1);
        break;
      case "chat":
        tone(ctx, out, 900, t, 0.09, "sine", 0.12, 1350);
        break;
      case "tick":
        this.click(t, 1200, 0.25);
        break;
      case "click":
        this.click(t, 2500, 0.15);
        break;
      case "error":
        tone(ctx, out, 180, t, 0.09, "square", 0.05);
        tone(ctx, out, 160, t + 0.12, 0.12, "square", 0.05);
        break;
    }
  }

  /* --------- briques sonores --------- */

  /** Frottement de carte : bruit passe-bande balayé. */
  private swish(t: number, dur: number, f0: number, f1: number, gain: number): void {
    const ctx = this.ctx as AudioContext;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.Q.value = 1.2;
    bp.frequency.setValueAtTime(f0, t);
    bp.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = env(ctx, t, 0.01, dur, gain);
    src.connect(bp).connect(g).connect(this.sfxBus);
    src.start(t, Math.random() * 1.5, dur + 0.05);
  }

  /** Carte posée : petit choc grave. */
  private thump(t: number, gain: number): void {
    const ctx = this.ctx as AudioContext;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(140, t);
    o.frequency.exponentialRampToValueAtTime(55, t + 0.09);
    const g = env(ctx, t, 0.002, 0.1, gain * 0.6);
    o.connect(g).connect(this.sfxBus);
    o.start(t);
    o.stop(t + 0.15);
  }

  private click(t: number, freq: number, gain: number): void {
    const ctx = this.ctx as AudioContext;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const hp = ctx.createBiquadFilter();
    hp.type = "bandpass";
    hp.frequency.value = freq;
    hp.Q.value = 2;
    const g = env(ctx, t, 0.001, 0.035, gain);
    src.connect(hp).connect(g).connect(this.sfxBus);
    src.start(t, Math.random() * 1.5, 0.06);
  }
}

function makeNoise(ctx: AudioContext): AudioBuffer {
  const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

function env(ctx: AudioContext, t: number, attack: number, dur: number, peak: number): GainNode {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(dur, attack + 0.01));
  return g;
}

function tone(
  ctx: AudioContext,
  out: AudioNode,
  freq: number,
  t: number,
  dur: number,
  type: OscillatorType,
  gain: number,
  glideTo?: number,
  lowpass?: number,
): void {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, t + dur);
  const g = env(ctx, t, 0.01, dur, gain);
  let node: AudioNode = o;
  if (lowpass) {
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = lowpass;
    node = o.connect(f);
  }
  node.connect(g).connect(out);
  o.start(t);
  o.stop(t + dur + 0.05);
}

/* ------------------------------------------------------------------ */
/* Musique d'ambiance générative                                       */
/* ------------------------------------------------------------------ */

const midi = (n: number): number => 440 * 2 ** ((n - 69) / 12);

/** ii–V–I–vi en Do, voicings jazz (7e/9e). */
const PROGRESSION: { root: number; voicing: number[] }[] = [
  { root: 38, voicing: [53, 57, 60, 64] }, // Dm9
  { root: 43, voicing: [53, 57, 59, 64] }, // G13
  { root: 36, voicing: [52, 55, 59, 62] }, // Cmaj9
  { root: 45, voicing: [52, 55, 60, 64] }, // Am7
];
const PENTA = [72, 74, 76, 79, 81, 84];

class AmbientMusic {
  private timer: ReturnType<typeof setInterval> | null = null;
  private nextTime = 0;
  private step = 0; // croches
  private readonly bus: GainNode;
  private readonly delay: DelayNode;

  constructor(
    private readonly ctx: AudioContext,
    out: GainNode,
    private readonly noise: AudioBuffer,
  ) {
    this.bus = ctx.createGain();
    this.bus.gain.value = 0;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 2600;
    this.delay = ctx.createDelay(1);
    this.delay.delayTime.value = 0.375;
    const fb = ctx.createGain();
    fb.gain.value = 0.28;
    this.delay.connect(fb).connect(this.delay);
    this.bus.connect(lp).connect(out);
    this.delay.connect(lp);
  }

  start(): void {
    if (this.timer) return;
    const t = this.ctx.currentTime;
    this.bus.gain.cancelScheduledValues(t);
    this.bus.gain.setTargetAtTime(1, t, 1.2);
    this.nextTime = t + 0.1;
    this.timer = setInterval(() => this.schedule(), 100);
  }

  stop(): void {
    const t = this.ctx.currentTime;
    this.bus.gain.setTargetAtTime(0, t, 0.3);
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private schedule(): void {
    const eighth = 60 / 76 / 2; // 76 BPM
    while (this.nextTime < this.ctx.currentTime + 0.4) {
      const swing = this.step % 2 === 1 ? eighth * 0.33 : 0;
      this.playStep(this.step, this.nextTime + swing, eighth);
      this.nextTime += eighth;
      this.step = (this.step + 1) % (PROGRESSION.length * 8);
    }
  }

  private playStep(step: number, t: number, eighth: number): void {
    const chord = PROGRESSION[Math.floor(step / 8)] as { root: number; voicing: number[] };
    const inBar = step % 8;
    if (inBar === 0) for (const n of chord.voicing) this.pad(midi(n), t, eighth * 8);
    if (inBar === 0 || inBar === 4) this.bass(midi(inBar === 0 ? chord.root : chord.root + 7), t, eighth * 3);
    if (inBar === 6 && Math.random() < 0.5) this.bass(midi(chord.root + 12), t, eighth);
    if (inBar % 2 === 1) this.brush(t, 0.035);
    if (inBar === 2 || inBar === 6) this.brush(t, 0.06);
    if (Math.random() < 0.22) {
      const n = PENTA[Math.floor(Math.random() * PENTA.length)] as number;
      this.lead(midi(n), t, eighth * (1 + Math.floor(Math.random() * 2)));
    }
  }

  private pad(f: number, t: number, dur: number): void {
    const o = this.ctx.createOscillator();
    o.type = "triangle";
    o.frequency.value = f;
    o.detune.value = (Math.random() - 0.5) * 8;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.028, t + 0.5);
    g.gain.linearRampToValueAtTime(0.018, t + dur * 0.7);
    g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.3);
    o.connect(g).connect(this.bus);
    o.start(t);
    o.stop(t + dur + 0.4);
  }

  private bass(f: number, t: number, dur: number): void {
    const o = this.ctx.createOscillator();
    o.type = "sine";
    o.frequency.value = f;
    const g = env(this.ctx, t, 0.02, dur, 0.13);
    o.connect(g).connect(this.bus);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private brush(t: number, gain: number): void {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const hp = this.ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 6000;
    const g = env(this.ctx, t, 0.005, 0.09, gain);
    src.connect(hp).connect(g).connect(this.bus);
    src.start(t, Math.random() * 1.5, 0.12);
  }

  private lead(f: number, t: number, dur: number): void {
    const o = this.ctx.createOscillator();
    o.type = "sine";
    o.frequency.value = f;
    const g = env(this.ctx, t, 0.015, dur * 1.6, 0.04);
    o.connect(g);
    g.connect(this.bus);
    g.connect(this.delay);
    o.start(t);
    o.stop(t + dur * 1.6 + 0.05);
  }
}
