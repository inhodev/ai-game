/**
 * 진동 (재미설계 D4 — 보상 순간에 아끼지 말 것).
 * iOS 사파리는 Vibration API 를 지원하지 않으므로 조용히 무시된다.
 */
import { isMuted } from './sound';

const supported =
  typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';

export function vibrate(pattern: number | number[]): void {
  if (!supported || isMuted()) return;
  try {
    navigator.vibrate(pattern);
  } catch {
    /* 사용자 제스처 없이 호출되면 던지는 브라우저가 있다 */
  }
}
