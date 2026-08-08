/**
 * 업그레이드 정의.
 * 가격 곡선은 기본가 × 1.6^레벨 (Eatventure 류 표준 지수 곡선).
 * 운전학원만 세대 점프라서 별도 테이블을 쓴다.
 */
import { TIERS } from '../sim/driver';
import { VEHICLES } from '../sim/car';

export type UpgradeId = 'school' | 'traffic' | 'toll' | 'vehicles' | 'autoSignal' | 'tow';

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
  /** 현재 레벨에서의 효과 설명 */
  effect(level: number): string;
  /** 다음 레벨 효과 미리보기 */
  next(level: number): string;
}

const geo = (base: number, growth = 1.6) => (level: number) =>
  Math.round((base * Math.pow(growth, level)) / 10) * 10;

/** 운전학원: 세대 점프라 가격이 계단식이다 */
const SCHOOL_PRICES = [6_000, 65_000, 550_000, 3_200_000];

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
    next: (lv) =>
      lv >= TIERS.length - 1 ? '최종 세대' : `→ ${TIERS[lv + 1].gen}세대 ${TIERS[lv + 1].name}`,
  },
  {
    id: 'traffic',
    emoji: '🚗',
    icon: 'icon_traffic',
    name: '교통 활성화',
    maxLevel: 14,
    color: 0x448aff,
    price: geo(320),
    effect: (lv) => `교통량 ×${trafficMult(lv).toFixed(2)}`,
    next: (lv) => `→ ×${trafficMult(lv + 1).toFixed(2)}`,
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
    next: (lv) => `→ ×${tollMult(lv + 1).toFixed(2)}`,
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
    next: (lv) => {
      const nxt = VEHICLES.filter((v) => v.unlockLevel === lv + 1);
      return nxt.length ? `→ ${nxt.map((v) => v.label).join('·')} 해금` : '전 차종 해금';
    },
  },
  {
    id: 'autoSignal',
    emoji: '🚦',
    icon: 'icon_traffic',
    name: '신호 자동화',
    maxLevel: 2,
    color: 0xff5252,
    price: (lv) => [9_000, 140_000][Math.min(lv, 1)],
    effect: (lv) => ['수동 조작', '고정 8초 주기', '스마트(대기열 감지)'][lv],
    next: (lv) => ['→ 고정 8초 자동', '→ 스마트 자동', '최종'][Math.min(lv, 2)],
  },
  {
    id: 'tow',
    emoji: '🛻',
    icon: 'icon_tow',
    name: '견인 업그레이드',
    maxLevel: 6,
    color: 0xb388ff,
    price: geo(600),
    effect: (lv) => `${towTime(lv).toFixed(1)}초 · 견인비 ×${towFeeMult(lv).toFixed(2)}`,
    next: (lv) => `→ ${towTime(lv + 1).toFixed(1)}초 · ×${towFeeMult(lv + 1).toFixed(2)}`,
  },
];

export const UPGRADE_BY_ID: Record<UpgradeId, UpgradeDef> = Object.fromEntries(
  UPGRADES.map((u) => [u.id, u]),
) as Record<UpgradeId, UpgradeDef>;

/* ---- 효과 함수 (게임 로직이 참조하는 단일 진실) ---- */

export function trafficMult(level: number): number {
  return 1 + 0.16 * level;
}

export function tollMult(level: number): number {
  return 1 + 0.3 * level;
}

export function towTime(level: number): number {
  return Math.max(2.2, 8 - 1.0 * level);
}

export function towFeeMult(level: number): number {
  return Math.max(0.25, 1 - 0.13 * level);
}

export type UpgradeLevels = Record<UpgradeId, number>;

export function defaultLevels(): UpgradeLevels {
  return { school: 0, traffic: 0, toll: 0, vehicles: 0, autoSignal: 0, tow: 0 };
}
