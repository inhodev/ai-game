/**
 * localStorage 저장. 스키마가 깨져도 게임이 죽지 않게 전부 방어적으로 읽는다.
 */
import { defaultLevels, UPGRADES, type UpgradeLevels } from './upgrades';

export const SAVE_KEY = 'traffic-king-save-v1';

export interface SaveData {
  version: 1;
  money: number;
  levels: UpgradeLevels;
  stageId: number;
  lastSeen: number;
  incomePerSec: number;
  totalPassed: number;
  totalCrashes: number;
  totalEarned: number;
  bestCombo: number;
  bestStreak: number;
  maxChain: number;
  totalNearMiss: number;
  /** 현재 무대에서 누적으로 번 금액 (무대 진행도) */
  stageEarned: number;
  stagePassed: number;
  stageCrashes: number;
  /** 본 적 있는 세대 (도감) */
  seenGenerations: number[];
  muted: boolean;
}

export function emptySave(): SaveData {
  return {
    version: 1,
    money: 0,
    levels: defaultLevels(),
    stageId: 1,
    lastSeen: Date.now(),
    incomePerSec: 0,
    totalPassed: 0,
    totalCrashes: 0,
    totalEarned: 0,
    bestCombo: 1,
    bestStreak: 0,
    maxChain: 0,
    totalNearMiss: 0,
    stageEarned: 0,
    stagePassed: 0,
    stageCrashes: 0,
    seenGenerations: [],
    muted: false,
  };
}

function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

export function loadSave(): SaveData {
  const base = emptySave();
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<SaveData>;
    const levels = defaultLevels();
    // v2 개편으로 이름이 바뀐 축은 옛 세이브에서 옮겨 받는다
    // (신호 자동화 → 신호기 지능, 견인 업그레이드 → 견인차)
    const legacy = (parsed.levels ?? {}) as Record<string, unknown>;
    const RENAMED: Record<string, string> = { signalIQ: 'autoSignal', towTruck: 'tow' };
    for (const u of UPGRADES) {
      const raw = legacy[u.id] ?? legacy[RENAMED[u.id] ?? ''];
      levels[u.id] = Math.max(0, Math.min(u.maxLevel, Math.floor(num(raw, 0))));
    }
    return {
      version: 1,
      money: Math.max(0, num(parsed.money, 0)),
      levels,
      stageId: Math.max(1, Math.floor(num(parsed.stageId, 1))),
      lastSeen: num(parsed.lastSeen, Date.now()),
      incomePerSec: Math.max(0, num(parsed.incomePerSec, 0)),
      totalPassed: Math.max(0, num(parsed.totalPassed, 0)),
      totalCrashes: Math.max(0, num(parsed.totalCrashes, 0)),
      totalEarned: Math.max(0, num(parsed.totalEarned, 0)),
      bestCombo: Math.max(1, num(parsed.bestCombo, 1)),
      bestStreak: Math.max(0, num(parsed.bestStreak, 0)),
      maxChain: Math.max(0, num(parsed.maxChain, 0)),
      totalNearMiss: Math.max(0, num(parsed.totalNearMiss, 0)),
      stageEarned: Math.max(0, num(parsed.stageEarned, 0)),
      stagePassed: Math.max(0, num(parsed.stagePassed, 0)),
      stageCrashes: Math.max(0, num(parsed.stageCrashes, 0)),
      seenGenerations: Array.isArray(parsed.seenGenerations)
        ? parsed.seenGenerations.filter((n) => typeof n === 'number')
        : [],
      muted: parsed.muted === true,
    };
  } catch {
    return base;
  }
}

let pending: number | null = null;

export function writeSave(data: SaveData): void {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify({ ...data, lastSeen: Date.now() }));
  } catch {
    /* 사파리 프라이빗 모드 등 — 저장 실패해도 플레이는 계속된다 */
  }
}

/** 잦은 저장을 묶는다 */
export function scheduleSave(data: SaveData, delay = 1500): void {
  if (pending !== null) return;
  pending = window.setTimeout(() => {
    pending = null;
    writeSave(data);
  }, delay);
}

export function flushSave(data: SaveData): void {
  if (pending !== null) {
    clearTimeout(pending);
    pending = null;
  }
  writeSave(data);
}

/** 예약된 저장을 취소한다 (초기화 직전에 반드시 호출 — 안 하면 지운 뒤에 되살아난다) */
export function cancelPendingSave(): void {
  if (pending !== null) {
    clearTimeout(pending);
    pending = null;
  }
}

export function resetSave(): void {
  cancelPendingSave();
  try {
    localStorage.removeItem(SAVE_KEY);
  } catch {
    /* noop */
  }
}
