/**
 * Web Audio 신스 사운드. 외부 파일 0개 (다운로드 리스크·용량 0).
 * 첫 사용자 제스처에서 AudioContext 를 깨운다.
 */
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let muted = false;
let noiseBuf: AudioBuffer | null = null;

export function initAudio(): void {
  if (ctx) {
    if (ctx.state === 'suspended') void ctx.resume();
    return;
  }
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    ctx = new Ctor();
    master = ctx.createGain();
    master.gain.value = 0.25;
    master.connect(ctx.destination);

    const len = Math.floor(ctx.sampleRate * 0.4);
    noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  } catch {
    ctx = null;
  }
}

export function setMuted(m: boolean): void {
  muted = m;
  if (master) master.gain.value = m ? 0 : 0.25;
}

export function isMuted(): boolean {
  return muted;
}

function beep(
  freq: number,
  dur: number,
  type: OscillatorType = 'square',
  gain = 0.5,
  slideTo?: number,
): void {
  if (!ctx || !master || muted) return;
  const t = ctx.currentTime;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(master);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

function noise(dur: number, gain: number, filterHz: number, sweepTo?: number): void {
  if (!ctx || !master || muted || !noiseBuf) return;
  const t = ctx.currentTime;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const filt = ctx.createBiquadFilter();
  filt.type = 'lowpass';
  filt.frequency.setValueAtTime(filterHz, t);
  if (sweepTo) filt.frequency.exponentialRampToValueAtTime(Math.max(60, sweepTo), t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(filt).connect(g).connect(master);
  src.start(t);
  src.stop(t + dur);
}

/** 콤보가 오를수록 피치가 올라가는 코인 소리 */
export function sfxCoin(comboStep = 0): void {
  const base = 880 * Math.pow(1.16, Math.min(comboStep, 8));
  beep(base, 0.07, 'square', 0.28);
  setTimeout(() => beep(base * 1.5, 0.07, 'square', 0.2), 45);
}

export function sfxCrash(chain = 2): void {
  noise(0.35, 0.75, 2600, 180);
  beep(140 - chain * 6, 0.22, 'sawtooth', 0.4, 55);
  if (chain >= 3) setTimeout(() => noise(0.3, 0.6, 1800, 140), 110);
}

/** 니어미스 — 스치는 바람 소리 + 짧은 금속 링 (A1) */
export function sfxNearMiss(): void {
  noise(0.22, 0.35, 5200, 900);
  beep(1320, 0.1, 'triangle', 0.26, 1980);
  setTimeout(() => beep(1760, 0.12, 'triangle', 0.2), 60);
}

export function sfxHorn(): void {
  beep(420, 0.28, 'sawtooth', 0.22);
  beep(316, 0.28, 'sawtooth', 0.18);
}

export function sfxTap(): void {
  beep(660, 0.05, 'triangle', 0.22);
}

export function sfxBuy(): void {
  beep(523, 0.09, 'triangle', 0.3);
  setTimeout(() => beep(784, 0.09, 'triangle', 0.3), 70);
  setTimeout(() => beep(1046, 0.14, 'triangle', 0.32), 140);
}

export function sfxDenied(): void {
  beep(180, 0.12, 'square', 0.22, 110);
}

export function sfxTow(): void {
  beep(300, 0.1, 'triangle', 0.22, 500);
  noise(0.18, 0.28, 900);
}

export function sfxLevelUp(): void {
  const notes = [523, 659, 784, 1046, 1318];
  notes.forEach((n, i) => setTimeout(() => beep(n, 0.16, 'square', 0.3), i * 90));
}

/** 훈련소 몽타주 8bit 틱 */
export function sfxGenTick(step: number): void {
  beep(320 + step * 42, 0.05, 'square', 0.18);
}
