import { CarTelemetry, GameSettings, WeatherType } from '../types';
import { getShorelineX } from './cityLayout';

/**
 * Procedural Web Audio synthesizer delivering a screaming Ferrari 6.3L V12 sound,
 * HY-KERS electric whine, tire screech, wind rush, coastal waves, rain & horn.
 * Zero external audio assets needed — crisp, responsive, instant in Chrome & Safari!
 */
export class GameAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineGain: GainNode | null = null;
  private ambientGain: GainNode | null = null;

  private oscMain: OscillatorNode | null = null;
  private oscHarm2: OscillatorNode | null = null;
  private oscSub: OscillatorNode | null = null;
  private oscKers: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private kersGain: GainNode | null = null;

  private screechGain: GainNode | null = null;
  private screechFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private oceanGain: GainNode | null = null;
  private rainGain: GainNode | null = null;

  private started = false;
  private muted = false;
  private lastGear = 1;

  // Built-in Radio Player for the user's uploaded cruising track (/audio/radio.m4a)
  private readonly radioEl: HTMLAudioElement;
  public radioEnabled = false;
  public radioVolume = 0.65;

  constructor() {
    this.radioEl = new Audio('./audio/radio.m4a');
    this.radioEl.loop = true;
    this.radioEl.preload = 'metadata';
    this.radioEl.volume = this.radioVolume;
  }

  public setRadioVolume(vol: number): void {
    this.radioVolume = Math.max(0, Math.min(1, vol));
    this.syncRadioGain(0.72);
  }

  private syncRadioGain(masterVol: number): void {
    this.radioEl.volume = this.muted ? 0 : Math.max(0, Math.min(1, this.radioVolume * masterVol));
  }

  public toggleRadio(): boolean {
    this.unlock();
    this.radioEnabled = !this.radioEnabled;
    if (this.radioEnabled) {
      this.radioEl.play().catch(() => {
        this.radioEnabled = false;
      });
    } else {
      this.radioEl.pause();
    }
    return this.radioEnabled;
  }

  public isRadioPlaying(): boolean {
    return this.radioEnabled && !this.radioEl.paused;
  }

  public unlock(): void {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.72;
      this.masterGain.connect(this.ctx.destination);

      // Engine Bus
      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.value = 0.0;
      this.engineFilter = this.ctx.createBiquadFilter();
      this.engineFilter.type = 'lowpass';
      this.engineFilter.frequency.value = 800;
      this.engineFilter.Q.value = 2.4;
      this.engineFilter.connect(this.engineGain);
      this.engineGain.connect(this.masterGain);

      // Multi-oscillator V12 harmonic signature
      this.oscMain = this.ctx.createOscillator();
      this.oscMain.type = 'sawtooth';
      this.oscHarm2 = this.ctx.createOscillator();
      this.oscHarm2.type = 'triangle';
      this.oscSub = this.ctx.createOscillator();
      this.oscSub.type = 'sawtooth';

      const gMain = this.ctx.createGain();
      gMain.gain.value = 0.34;
      const gHarm2 = this.ctx.createGain();
      gHarm2.gain.value = 0.22;
      const gSub = this.ctx.createGain();
      gSub.gain.value = 0.24;

      this.oscMain.connect(gMain).connect(this.engineFilter);
      this.oscHarm2.connect(gHarm2).connect(this.engineFilter);
      this.oscSub.connect(gSub).connect(this.engineFilter);

      // HY-KERS Electric Motor Whine
      this.oscKers = this.ctx.createOscillator();
      this.oscKers.type = 'sine';
      this.kersGain = this.ctx.createGain();
      this.kersGain.gain.value = 0;
      this.oscKers.connect(this.kersGain).connect(this.masterGain);

      // Reusable white noise buffer for tire screech, wind, ocean & rain
      const bufSize = this.ctx.sampleRate * 2;
      const noiseBuf = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < bufSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      // Ambient Bus
      this.ambientGain = this.ctx.createGain();
      this.ambientGain.gain.value = 0.45;
      this.ambientGain.connect(this.masterGain);

      // Tire screech
      const screechSrc = this.ctx.createBufferSource();
      screechSrc.buffer = noiseBuf;
      screechSrc.loop = true;
      this.screechFilter = this.ctx.createBiquadFilter();
      this.screechFilter.type = 'bandpass';
      this.screechFilter.frequency.value = 1450;
      this.screechFilter.Q.value = 7.5;
      this.screechGain = this.ctx.createGain();
      this.screechGain.gain.value = 0;
      screechSrc.connect(this.screechFilter).connect(this.screechGain).connect(this.masterGain);

      // Wind rush
      const windSrc = this.ctx.createBufferSource();
      windSrc.buffer = noiseBuf;
      windSrc.loop = true;
      const windFilter = this.ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 420;
      windFilter.Q.value = 0.8;
      this.windGain = this.ctx.createGain();
      this.windGain.gain.value = 0;
      windSrc.connect(windFilter).connect(this.windGain).connect(this.ambientGain);

      // Ocean waves
      const oceanSrc = this.ctx.createBufferSource();
      oceanSrc.buffer = noiseBuf;
      oceanSrc.loop = true;
      const oceanFilter = this.ctx.createBiquadFilter();
      oceanFilter.type = 'lowpass';
      oceanFilter.frequency.value = 260;
      this.oceanGain = this.ctx.createGain();
      this.oceanGain.gain.value = 0;
      oceanSrc.connect(oceanFilter).connect(this.oceanGain).connect(this.ambientGain);

      // Rain noise
      const rainSrc = this.ctx.createBufferSource();
      rainSrc.buffer = noiseBuf;
      rainSrc.loop = true;
      const rainFilter = this.ctx.createBiquadFilter();
      rainFilter.type = 'highpass';
      rainFilter.frequency.value = 1200;
      this.rainGain = this.ctx.createGain();
      this.rainGain.gain.value = 0;
      rainSrc.connect(rainFilter).connect(this.rainGain).connect(this.ambientGain);

      this.oscMain.start();
      this.oscHarm2.start();
      this.oscSub.start();
      this.oscKers.start();
      screechSrc.start();
      windSrc.start();
      oceanSrc.start();
      rainSrc.start();

      this.started = true;
    } catch {
      // Ignore audio errors if blocked by browser policy
    }
  }

  public setMuted(mute: boolean): void {
    this.muted = mute;
  }

  public update(telemetry: CarTelemetry, settings: GameSettings, weather: WeatherType, isPlaying: boolean): void {
    if (!this.started || !this.ctx || !this.masterGain || !this.engineGain || !this.ambientGain) return;
    const now = this.ctx.currentTime;

    const targetMaster = this.muted ? 0 : settings.masterVolume;
    this.syncRadioGain(targetMaster);
    this.masterGain.gain.setTargetAtTime(targetMaster, now, 0.08);
    this.ambientGain.gain.setTargetAtTime(settings.ambientVolume, now, 0.1);

    if (!isPlaying) {
      this.engineGain.gain.setTargetAtTime(0.03 * settings.engineVolume, now, 0.25);
      this.screechGain?.gain.setTargetAtTime(0, now, 0.1);
      this.windGain?.gain.setTargetAtTime(0, now, 0.1);
      this.kersGain?.gain.setTargetAtTime(0, now, 0.1);
      this.oceanGain?.gain.setTargetAtTime(0.22, now, 0.3);
      this.rainGain?.gain.setTargetAtTime(weather === 'rain' ? 0.2 : 0, now, 0.3);
      return;
    }

    // V12 fundamental frequency scales dramatically with RPM (distinct 12-cylinder wail!)
    const rpmNorm = Math.max(0, Math.min(1, (telemetry.rpm - 1000) / (telemetry.redline - 1000)));
    const f0 = 62 + rpmNorm * 245;
    this.oscMain?.frequency.setTargetAtTime(f0, now, 0.03);
    this.oscHarm2?.frequency.setTargetAtTime(f0 * 1.5, now, 0.03); // fiery fifth harmonic
    this.oscSub?.frequency.setTargetAtTime(f0 * 0.5, now, 0.03); // deep exhaust burble

    const cutoff = 380 + rpmNorm * 2400 + telemetry.throttle * 1100;
    this.engineFilter?.frequency.setTargetAtTime(cutoff, now, 0.04);

    const engVol = (0.1 + rpmNorm * 0.2 + telemetry.throttle * 0.12) * settings.engineVolume;
    this.engineGain.gain.setTargetAtTime(engVol, now, 0.05);

    // Exhaust pop / crackle on aggressive upshift
    if (telemetry.gear > this.lastGear && telemetry.rpm > 5000 && this.lastGear >= 1) {
      this.playExhaustPop();
    }
    this.lastGear = telemetry.gear;

    // HY-KERS whine
    const kersTarget = telemetry.boostActive ? 0.055 * settings.engineVolume : 0;
    this.oscKers?.frequency.setTargetAtTime(480 + telemetry.speedMs * 22, now, 0.05);
    this.kersGain?.gain.setTargetAtTime(kersTarget, now, 0.06);

    // Tire screech
    const screechTarget =
      telemetry.slipRatio > 0.28 && telemetry.speedKmh > 18
        ? Math.min(0.24, (telemetry.slipRatio - 0.28) * 0.34)
        : 0;
    this.screechFilter?.frequency.setTargetAtTime(1150 + telemetry.slipRatio * 520, now, 0.05);
    this.screechGain?.gain.setTargetAtTime(screechTarget, now, 0.05);

    // Wind rush
    this.windGain?.gain.setTargetAtTime(Math.min(0.32, (telemetry.speedKmh / 280) * 0.32), now, 0.12);

    // Ocean ambience scales up when cruising near Solaria Beach / Ocean Drive
    const distToShore = Math.abs(getShorelineX(telemetry.z) - telemetry.x);
    const oceanVol = Math.max(0.03, Math.min(0.32, 0.32 - distToShore * 0.0012));
    this.oceanGain?.gain.setTargetAtTime(oceanVol, now, 0.35);

    // Rain ambience
    this.rainGain?.gain.setTargetAtTime(weather === 'rain' ? 0.35 : 0, now, 0.4);
  }

  public playExhaustPop(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.09);
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  public playCollision(intensity: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(110 + intensity * 60, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + 0.18);
    g.gain.setValueAtTime(Math.min(0.5, 0.15 + intensity * 0.35), now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.24);
  }

  public playHorn(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    // Classic dual-tone Italian supercar horn (F4 + A4)
    for (const freq of [349.2, 440.0]) {
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.value = freq;
      filter.type = 'lowpass';
      filter.frequency.value = 1800;
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.11, now + 0.02);
      g.gain.setValueAtTime(0.11, now + 0.26);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
      osc.connect(filter).connect(g).connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.36);
    }
  }

  public playCheckpoint(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.exponentialRampToValueAtTime(990, now + 0.12);
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.25);
  }

  public speakText(text: string, enabled: boolean): void {
    if (!enabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.rate = 1.02;
      utter.pitch = 1.0;
      utter.volume = 0.85;
      window.speechSynthesis.speak(utter);
    } catch {
      // Ignore if speech synthesis unavailable
    }
  }

  public stopSpeech(): void {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // noop
      }
    }
  }
}
