/**
 * 업그레이드 정의 (v2 "관전과 수확" 개편).
 *
 * 카드 5장. 가격 곡선은 기본가 × 1.6^레벨 (Eatventure 류 표준 지수 곡선),
 * 운전학원·신호기 지능처럼 계단식 점프가 필요한 축만 별도 테이블을 쓴다.
 *
 * 개편 내역 (08 문서 R1·R4):
 *  - 카드 설명 텍스트는 유지한다 (R4 의 "설명 제거"는 사용자 지시로 취소됨).
 *  - "신호 자동화" → **"신호기 지능"**. 신호는 이제 처음부터 자동이고,
 *    이 축이 "고물 신호기 → AI 관제" 곡선을 담당한다.
 *  - "견인 업그레이드" → **"견인차"**. 자동견인 속도와 폐차 수익 배율을 올린다.
 *  - **"교통 활성화" 카드 삭제** (6장 → 5장).
 *    신호를 못 만지게 된 마당에 교통량만 손으로 올리는 건 조작 없는 스트레스라,
 *    교통량 증가를 신호기 지능에 붙였다 — "신호기가 좋아져서 더 받아낸다".
 */
import { TIERS } from '../sim/driver';
import { VEHICLES } from '../sim/car';

export type UpgradeId = 'school' | 'signalIQ' | 'toll' | 'vehicles' | 'towTruck';

export interface UpgradeDef {
  id: UpgradeId;
  emoji: string;
  /** assets/ui/ 아이콘 이름 (없으면 이모지 폴백) */
  icon: string;
  name: string;
  maxLevel: number;
  color: number;
  /** level = 현재 레벨. 다음 레벨을 사는 가격 */
  price(level: number): number;
  /** 현재 레벨 요약 — 카드에 회색 설명으로 띄운다 */
  effect(level: number): string;
}

const geo = (base: number, growth = 1.6) => (level: number) =>
  Math.round((base * Math.pow(growth, level)) / 10) * 10;

/** 운전학원: 세대 점프라 가격이 계단식이다 */
const SCHOOL_PRICES = [6_000, 65_000, 550_000, 3_200_000];
/** 신호기 지능: 사고율을 직접 깎는 축이라 비싸다 */
const SIGNAL_PRICES = [2_500, 22_000, 180_000, 1_400_000];

/** 신호기 지능 레벨 이름 (R1) */
export const SIGNAL_TIERS = [
  '고물 신호기',
  '주기 최적화',
  '대기열 감지',
  '실시간 제어',
  'AI 관제',
] as const;

export const UPGRADES: UpgradeDef[] = [
  {
    id: 'school',
    emoji: '🎓',
    icon: 'icon_school',
    name: '운전학원',
    maxLevel: TIERS.length - 1,
    color: 0xffd740,
    price: (lv) => SCHOOL_PRICES[Math.min(lv, SCHOOL_PRICES.length - 1)],
    effect: (lv) => `${TIERS[lv].gen}세대 · ${TIERS[lv].name}`,
  },
  {
    id: 'signalIQ',
    emoji: '🚦',
    icon: 'icon_traffic',
    name: '신호기 지능',
    maxLevel: SIGNAL_TIERS.length - 1,
    color: 0xff5252,
    price: (lv) => SIGNAL_PRICES[Math.min(lv, SIGNAL_PRICES.length - 1)],
    effect: (lv) => `${SIGNAL_TIERS[lv]} · 교통량 ×${trafficMult(lv).toFixed(2)}`,
  },
  {
    id: 'toll',
    emoji: '💰',
    icon: 'icon_toll',
    name: '통행료 인상',
    maxLevel: 24,
    color: 0x69f0ae,
    price: geo(200),
    effect: (lv) => `수입 ×${tollMult(lv).toFixed(2)}`,
  },
  {
    id: 'towTruck',
    emoji: '🛻',
    icon: 'icon_tow',
    name: '견인차',
    maxLevel: 8,
    color: 0xb388ff,
    price: geo(900),
    effect: (lv) => `폐차 ×${salvageMult(lv).toFixed(2)} · 자동 ${autoTowTime(lv).toFixed(1)}초`,
  },
  {
    id: 'vehicles',
    emoji: '🚙',
    icon: 'icon_car_unlock',
    name: '차종 해금',
    maxLevel: 5,
    color: 0xff9e45,
    price: (lv) => [700, 5_000, 38_000, 240_000, 1_300_000][Math.min(lv, 4)],
    effect: (lv) => VEHICLES.filter((v) => v.unlockLevel <= lv).map((v) => v.label).join('·'),
  },
];

export const UPGRADE_BY_ID: Record<UpgradeId, UpgradeDef> = Object.fromEntries(
  UPGRADES.map((u) => [u.id, u]),
) as Record<UpgradeId, UpgradeDef>;

/* ---- 효과 함수 (게임 로직이 참조하는 단일 진실) ---- */

/** 신호기가 좋아질수록 더 많은 차를 받아낸다 (구 "교통 활성화" 대체) */
export function trafficMult(signalIQ: number): number {
  return [1, 1.18, 1.36, 1.58, 1.85][Math.min(signalIQ, 4)];
}

export function tollMult(level: number): number {
  return 1 + 0.3 * level;
}

/** 방치 시 자동 견인까지 걸리는 시간 (초) */
export function autoTowTime(level: number): number {
  return Math.max(2.5, 9 - 0.9 * level);
}

/** 폐차 수익 배율 */
export function salvageMult(level: number): number {
  return 1 + 0.35 * level;
}

export type UpgradeLevels = Record<UpgradeId, number>;

export function defaultLevels(): UpgradeLevels {
  return { school: 0, signalIQ: 0, toll: 0, vehicles: 0, towTruck: 0 };
}
