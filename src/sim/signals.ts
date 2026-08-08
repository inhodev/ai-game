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
/** 자동 Lv1 고정 주기 */
export const AUTO_FIXED_PERIOD = 8.0;
/** 자동 Lv2 최소 녹색 시간 */
export const AUTO_MIN_GREEN = 4.0;
/** 수동 조작 시에도 이 시간 안에는 다시 못 바꾼다 (연타 방지) */
export const MANUAL_MIN_GREEN = 0.9;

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

  constructor(
    readonly phases: PhaseDef[],
    private readonly masks: number[],
  ) {}

  get inYellow(): boolean {
    return this.pendingPhase >= 0;
  }

  lightForLane(laneId: number): Light {
    const green = (this.masks[laneId] & (1 << this.phase)) !== 0;
    if (!green) return 'red';
    return this.inYellow ? 'yellow' : 'green';
  }

  /** 신경망 입력 5번용: 녹 1 / 황 0.5 / 적 0 */
  signalValue(laneId: number): number {
    const l = this.lightForLane(laneId);
    return l === 'green' ? 1 : l === 'yellow' ? 0.5 : 0;
  }

  /** 다음 페이즈로 순환 요청. 성공하면 true */
  advance(): boolean {
    return this.requestPhase((this.phase + 1) % this.phases.length);
  }

  requestPhase(target: number): boolean {
    if (this.inYellow) return false;
    if (target === this.phase) return false;
    if (this.timeInPhase < MANUAL_MIN_GREEN) return false;
    this.pendingPhase = target;
    this.yellowTimer = YELLOW_TIME;
    return true;
  }

  update(dt: number): void {
    this.timeInPhase += dt;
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
   * 자동 운영.
   * level 1: 고정 주기 / level 2: 대기열 가중 (최소 녹색시간 보장)
   */
  auto(level: number, queueByPhase: number[]): void {
    if (level <= 0 || this.inYellow) return;
    if (level === 1) {
      if (this.timeInPhase >= AUTO_FIXED_PERIOD) this.advance();
      return;
    }
    if (this.timeInPhase < AUTO_MIN_GREEN) return;
    let best = this.phase;
    let bestScore = queueByPhase[this.phase] * 0.6; // 현 페이즈에 관성 부여
    for (let p = 0; p < this.phases.length; p++) {
      if (p === this.phase) continue;
      // 오래 굶은 페이즈에 가산점
      const score = queueByPhase[p];
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
    if (best !== this.phase) this.requestPhase(best);
    else if (this.timeInPhase >= AUTO_FIXED_PERIOD * 1.6) this.advance();
  }
}
