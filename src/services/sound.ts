/**
 * 사운드. 아직 사운드 파일이 없어서 Web Audio로 간단한 소리를 직접 만든다.
 * 나중에 BGM·효과음 파일이 생기면 이 파일 안에서만 바꾸면 된다.
 * 심사 체크리스트: 사운드 On/Off, 백그라운드 전환 시 정지·복귀 시 재생, 무음 모드에서도 게임 정상 동작.
 */

export type Sfx = "jump" | "land" | "bump" | "checkpoint" | "fall" | "arrive" | "click" | "rise";

class SoundManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private bgmGain: GainNode | null = null;
  private enabled = true;
  private bgmTimer: number | null = null;
  private bgmStep = 0;
  private bgmWanted = false;
  private hiddenPaused = false;

  constructor() {
    document.addEventListener("visibilitychange", () => {
      if (!this.ctx) return;
      if (document.hidden) {
        this.hiddenPaused = true;
        void this.ctx.suspend();
      } else if (this.hiddenPaused) {
        this.hiddenPaused = false;
        if (this.enabled) void this.ctx.resume();
      }
    });
  }

  /** 첫 터치 때 호출 (브라우저는 사용자 동작 없이 소리를 못 낸다) */
  unlock(): void {
    if (this.ctx) {
      if (this.enabled && this.ctx.state === "suspended" && !document.hidden) void this.ctx.resume();
      return;
    }
    try {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.enabled ? 0.6 : 0;
      this.master.connect(this.ctx.destination);
      this.bgmGain = this.ctx.createGain();
      this.bgmGain.gain.value = 0.18;
      this.bgmGain.connect(this.master);
      if (this.bgmWanted) this.startBgm();
    } catch {
      this.ctx = null; // 소리를 못 내도 게임은 계속
    }
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(on ? 0.6 : 0, this.ctx.currentTime, 0.02);
      if (on && !document.hidden) void this.ctx.resume();
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  private tone(freq: number, start: number, dur: number, type: OscillatorType, vol: number, slideTo?: number, dest?: AudioNode): void {
    if (!this.ctx || !this.master) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, start + dur);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(vol, start + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    osc.connect(g).connect(dest ?? this.master);
    osc.start(start);
    osc.stop(start + dur + 0.02);
  }

  play(name: Sfx): void {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    switch (name) {
      case "jump":
        this.tone(420, t, 0.16, "square", 0.12, 820);
        break;
      case "land":
        this.tone(160, t, 0.08, "triangle", 0.2, 90);
        break;
      case "bump":
        this.tone(140, t, 0.12, "square", 0.1, 100);
        break;
      case "checkpoint":
        this.tone(784, t, 0.18, "triangle", 0.2);
        this.tone(1175, t + 0.1, 0.3, "triangle", 0.2);
        break;
      case "fall":
        this.tone(600, t, 0.45, "triangle", 0.18, 120);
        break;
      case "click":
        this.tone(900, t, 0.05, "square", 0.06);
        break;
      case "rise":
        [523, 659, 784, 1047, 1319].forEach((f, i) => this.tone(f, t + i * 0.12, 0.5, "sine", 0.15));
        break;
      case "arrive":
        [392, 523, 659, 784].forEach((f, i) => this.tone(f, t + i * 0.09, 0.4, "triangle", 0.18));
        break;
    }
  }

  /** 잔잔한 BGM (오음계 종소리 반복) */
  startBgm(): void {
    this.bgmWanted = true;
    if (!this.ctx || this.bgmTimer !== null) return;
    const notes = [523, 587, 659, 784, 880, 784, 659, 587, 523, 440, 523, 659, 587, 523, 440, 392];
    const bass = [131, 131, 147, 147, 175, 175, 147, 131];
    const stepSec = 0.42;
    this.bgmTimer = window.setInterval(() => {
      if (!this.ctx || !this.bgmGain || this.ctx.state !== "running") return;
      const t = this.ctx.currentTime + 0.05;
      const i = this.bgmStep++;
      this.tone(notes[i % notes.length], t, 0.9, "sine", 0.35, undefined, this.bgmGain);
      if (i % 2 === 0) this.tone(bass[(i / 2) % bass.length], t, 0.8, "triangle", 0.25, undefined, this.bgmGain);
    }, stepSec * 1000);
  }

  stopBgm(): void {
    this.bgmWanted = false;
    if (this.bgmTimer !== null) {
      clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
  }
}

export const sound = new SoundManager();
