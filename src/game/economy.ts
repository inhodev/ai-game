/**
 * 경제 — 통행료, 콤보, 니어미스 보너스, 견인비, 오프라인 수익.
 *
 * 밸런스 가드레일 (재미설계 §D):
 *   D1. 수입은 절대 0에 수렴하지 않는다 — 사고 페널티는 "돈"이 아니라 "차선 막힘"으로 준다.
 *       그래서 견인비는 통과 1대 수입 수준으로 아주 얕게 잡는다.
 */
import type { VehicleSpec } from '../sim/car';
import { tollMult, towFeeMult, type UpgradeLevels } from './upgrades';

/** 세단 기준 통행료 */
export const BASE_TOLL = 100;
/**
 * 사고 **1건당** 견인비 (차량 수와 무관하게 한 번만 받는다).
 * 일부러 작다 — 벌금이 아프면 스트레스 게임이 된다 (05 §A2).
 * 사고의 실질 페널티는 돈이 아니라 "차선 막힘"이라는 시간 손실이다.
 * 초반 세대는 분당 15건 넘게 사고를 내므로, 이 값이 크면 수입이 0에 수렴한다(05 §D1).
 */
export const BASE_TOW_FEE = 60;
/**
 * 무사고 몇 대마다 콤보 +0.5.
 * 기획서 초기값은 10이었지만, 초반 세대의 사고율에서는 10연속이 거의 안 나와
 * "첫 3분 안에 콤보 ×2 경험"(재미설계 B1)이 성립하지 않아 6으로 낮췄다.
 * (교통 활성화를 올리면 혼잡도가 올라 무사고 연속이 더 어려워지는 것도 감안했다.)
 */
export const COMBO_STEP = 6;
export const COMBO_MAX = 3;
/** 니어미스 통행료 배율 (A1) */
export const NEAR_MISS_MULT = 3;
/** 오프라인 수익 비율과 상한 */
export const OFFLINE_RATE = 0.4;
export const OFFLINE_CAP_SEC = 2 * 3600;

export class Economy {
  money = 0;
  /** 무사고 연속 통과 수 */
  streak = 0;

  /* 누적 통계 (도감·정산 카드·오프라인 리포트) */
  totalPassed = 0;
  totalCrashes = 0;
  totalEarned = 0;
  totalNearMiss = 0;
  bestCombo = 1;
  bestStreak = 0;
  maxChain = 0;

  /* 현재 스테이지 구간 통계 (정산 카드용) */
  stagePassed = 0;
  stageCrashes = 0;
  /**
   * 이번 무대에서 "번" 총액.
   * 무대 진행도는 잔고가 아니라 이 값으로 잰다 — 잔고로 재면 업그레이드를 살수록
   * 목표에서 멀어져서, 성장과 진행이 정면으로 충돌한다.
   */
  stageEarned = 0;

  /** 최근 수입률 추정 (원/초) — 오프라인 수익에 쓴다 */
  incomePerSec = 0;
  /** B2 명예 주행 등 일시 수입 버프 */
  incomeBuff = 1;

  private windowEarned = 0;
  private windowTime = 0;

  constructor(public levels: UpgradeLevels) {}

  get comboMult(): number {
    return Math.min(COMBO_MAX, 1 + Math.floor(this.streak / COMBO_STEP) * 0.5);
  }

  /** 콤보 표시는 ×2 부터 (기획서 §7) */
  get showCombo(): boolean {
    return this.comboMult >= 2;
  }

  /** 다음 콤보 단계까지 남은 대수 */
  get toNextCombo(): number {
    if (this.comboMult >= COMBO_MAX) return 0;
    return COMBO_STEP - (this.streak % COMBO_STEP);
  }

  tollFor(spec: VehicleSpec, nearMissed = false): number {
    return Math.round(
      BASE_TOLL *
        spec.tollMult *
        tollMult(this.levels.toll) *
        this.comboMult *
        this.incomeBuff *
        (nearMissed ? NEAR_MISS_MULT : 1),
    );
  }

  onPass(spec: VehicleSpec, nearMissed = false): number {
    const amount = this.tollFor(spec, nearMissed);
    this.money += amount;
    this.totalEarned += amount;
    this.stageEarned += amount;
    this.windowEarned += amount;
    this.streak++;
    this.totalPassed++;
    this.stagePassed++;
    if (this.streak > this.bestStreak) this.bestStreak = this.streak;
    if (this.comboMult > this.bestCombo) this.bestCombo = this.comboMult;
    return amount;
  }

  onNearMiss(): void {
    this.totalNearMiss++;
  }

  towFee(forced: boolean): number {
    const base = BASE_TOW_FEE * towFeeMult(this.levels.tow);
    return Math.round(base * (forced ? 2 : 1));
  }

  onCrash(chain = 2): number {
    this.streak = 0;
    this.totalCrashes++;
    this.stageCrashes++;
    if (chain > this.maxChain) this.maxChain = chain;
    const fee = this.towFee(false);
    // D1: 잔고가 마이너스로 빠지지 않는다 — 흐름을 꺾지 않는다
    this.money = Math.max(0, this.money - fee);
    return fee;
  }

  /** 탭 즉시 견인 — 견인비 2배 */
  onForceTow(): number {
    const fee = this.towFee(true);
    this.money = Math.max(0, this.money - fee);
    return fee;
  }

  spend(amount: number): boolean {
    if (this.money < amount) return false;
    this.money -= amount;
    return true;
  }

  resetStageStats(): void {
    this.stagePassed = 0;
    this.stageCrashes = 0;
    this.stageEarned = 0;
  }

  update(dt: number): void {
    this.windowTime += dt;
    if (this.windowTime >= 5) {
      const rate = this.windowEarned / this.windowTime;
      // 지수 이동 평균 — 스파이크에 휘둘리지 않게
      this.incomePerSec = this.incomePerSec * 0.6 + rate * 0.4;
      this.windowTime = 0;
      this.windowEarned = 0;
    }
  }
}

export interface OfflineReward {
  seconds: number;
  amount: number;
  capped: boolean;
}

export function computeOffline(lastSeenMs: number, incomePerSec: number): OfflineReward | null {
  if (!lastSeenMs || incomePerSec <= 0) return null;
  const rawSec = (Date.now() - lastSeenMs) / 1000;
  if (rawSec < 60) return null;
  const capped = rawSec > OFFLINE_CAP_SEC;
  const seconds = Math.min(rawSec, OFFLINE_CAP_SEC);
  const amount = Math.floor(seconds * incomePerSec * OFFLINE_RATE);
  if (amount < 1) return null;
  return { seconds, amount, capped };
}

export function won(n: number): string {
  return `₩${Math.floor(n).toLocaleString('ko-KR')}`;
}

/** 큰 수 축약 (버튼처럼 좁은 곳) */
export function wonShort(n: number): string {
  const v = Math.floor(n);
  if (v >= 100_000_000) return `₩${(v / 100_000_000).toFixed(v >= 1_000_000_000 ? 0 : 1)}억`;
  if (v >= 10_000) return `₩${(v / 10_000).toFixed(v >= 100_000 ? 0 : 1)}만`;
  return `₩${v.toLocaleString('ko-KR')}`;
}
