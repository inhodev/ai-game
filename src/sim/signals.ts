/**
 * 신호 페이즈 상태기계.
 * 플레이어 탭 → 황색 1초 자동 삽입 → 다음 페이즈.
 * 자동화 Lv1 = 고정 주기, Lv2 = 대기열 많은 방향 우선.
 */
import type { Dir, Lane, Turn } from './lane';

export interface PhaseDef {
  name: string;
  dirs: Dir[];
  turns: Turn[];
}

export type Light = 'green' | 'yellow' | 'red';

export const YELLOW_TIME = 1.0;
/** 최소 녹색 시간 */
export const AUTO_MIN_GREEN = 4.0;

/**
 * 신호기 지능(signalIQ) 레벨별 운영 파라미터 — 08 문서 R1.
 * 신호는 게임 시작부터 자동이고, 플레이어는 만질 수 없다.
 * 대신 신호기 자체가 성장 축이다: 고물 → AI 관제.
 */
export interface SignalSpec {
  /** 녹색 유지 시간 (초) */
  period: number;
  /** 대기열을 보고 다음 페이즈를 고르는가 */
  smart: boolean;
  /** 페이즈 전환마다 "양쪽 다 초록" 오작동이 날 확률 */
  glitchProb: number;
  /** 오작동 지속 시간 (초) */
  glitchTime: number;
}

export const SIGNAL_SPECS: SignalSpec[] = [
  // Lv0 고물 — 사고 제조기. 초반 혼돈의 절반은 이 녀석 담당이다.
  { period: 7.5, smart: false, glitchProb: 0.45, glitchTime: 0.7 },
  { period: 7.5, smart: false, glitchProb: 0.08, glitchTime: 0.4 },
  { period: 6.5, smart: true, glitchProb: 0.025, glitchTime: 0.35 },
  { period: 5.5, smart: true, glitchProb: 0, glitchTime: 0 },
  // Lv4 AI 관제
  { period: 4.8, smart: true, glitchProb: 0, glitchTime: 0 },
];

export function signalSpec(level: number): SignalSpec {
  return SIGNAL_SPECS[Math.max(0, Math.min(SIGNAL_SPECS.length - 1, level))];
}

export function laneInPhase(lane: Lane, phase: PhaseDef): boolean {
  return phase.dirs.includes(lane.dir) && phase.turns.includes(lane.turn);
}

/** 차선별 페이즈 비트마스크 사전계산 */
export function buildPhaseMasks(lanes: Lane[], phases: PhaseDef[]): number[] {
  return lanes.map((l) => {
    let m = 0;
    for (let p = 0; p < phases.length; p++) if (laneInPhase(l, phases[p])) m |= 1 << p;
    return m;
  });
}

export class Signals {
  phase = 0;
  /** 황색 진행 중이면 목표 페이즈, 아니면 -1 */
  pendingPhase = -1;
  yellowTimer = 0;
  timeInPhase = 0;
  /** 페이즈가 바뀔 때마다 증가 — 운전자 신호무시 주사위 재굴림 트리거 */
  epoch = 0;
  /**
   * 고물 신호기 오작동 — 남은 시간 동안 **모든 방향이 초록**이 된다.
   * 0.5초짜리 사고 제조기. 연출(스파크)은 게임 레이어가 이 값을 보고 띄운다.
   */
  glitchTimer = 0;
  /** 이번 오작동 연출을 아직 안 띄웠는가 */
  glitchFresh = false;
  /** 신호 없는 무대(로터리)에서는 항상 초록 */
  noSignals = false;

  constructor(
    readonly phases: PhaseDef[],
    private readonly masks: number[],
  ) {}

  get inYellow(): boolean {
    return this.pendingPhase >= 0;
  }

  lightForLane(laneId: number): Light {
    if (this.noSignals) return 'green';
    if (this.glitchTimer > 0) return 'green'; // 오작동: 사방이 다 초록
    const green = (this.masks[laneId] & (1 << this.phase)) !== 0;
    if (!green) return 'red';
    return this.inYellow ? 'yellow' : 'green';
  }

  /** 신경망 입력 5번용: 녹 1 / 황 0.5 / 적 0 */
  signalValue(laneId: number): number {
    const l = this.lightForLane(laneId);
    return l === 'green' ? 1 : l === 'yellow' ? 0.5 : 0;
  }

  /** 다음 페이즈로 순환 */
  advance(): boolean {
    return this.requestPhase((this.phase + 1) % this.phases.length);
  }

  requestPhase(target: number): boolean {
    if (this.inYellow) return false;
    if (target === this.phase) return false;
    this.pendingPhase = target;
    this.yellowTimer = YELLOW_TIME;
    return true;
  }

  update(dt: number): void {
    this.timeInPhase += dt;
    if (this.glitchTimer > 0) this.glitchTimer -= dt;
    if (this.inYellow) {
      this.yellowTimer -= dt;
      if (this.yellowTimer <= 0) {
        this.phase = this.pendingPhase;
        this.pendingPhase = -1;
        this.yellowTimer = 0;
        this.timeInPhase = 0;
        this.epoch++;
      }
    }
  }

  /**
   * 자동 운영 (R1 — 신호는 항상 자동).
   * @param level 신호기 지능 레벨
   * @param rollGlitch 0..1 난수 공급 (월드의 시드 RNG). 결정론 유지용.
   */
  auto(level: number, queueByPhase: number[], rollGlitch: () => number): void {
    if (this.noSignals || this.inYellow) return;
    const spec = signalSpec(level);

    if (spec.smart && this.timeInPhase >= AUTO_MIN_GREEN) {
      let best = this.phase;
      let bestScore = queueByPhase[this.phase] * 0.6; // 현 페이즈에 관성
      for (let p = 0; p < this.phases.length; p++) {
        if (p === this.phase) continue;
        if (queueByPhase[p] > bestScore) {
          bestScore = queueByPhase[p];
          best = p;
        }
      }
      if (best !== this.phase) {
        this.startPhaseChange(best, spec, rollGlitch);
        return;
      }
    }
    if (this.timeInPhase >= spec.period) {
      this.startPhaseChange((this.phase + 1) % this.phases.length, spec, rollGlitch);
    }
  }

  private startPhaseChange(target: number, spec: SignalSpec, roll: () => number): void {
    // 고물 신호기는 전환 순간에 가끔 사방을 다 초록으로 만든다
    if (spec.glitchProb > 0 && roll() < spec.glitchProb) {
      this.glitchTimer = spec.glitchTime;
      this.glitchFresh = true;
    }
    this.requestPhase(target);
  }
}
