/**
 * 시드 가능한 결정론적 RNG (mulberry32).
 * 훈련 재현성의 근간 — sim 내부에서는 Math.random() 을 절대 쓰지 않는다.
 */
export class RNG {
  private s: number;

  constructor(seed = 1) {
    // 0 시드 방지
    this.s = (seed >>> 0) || 0x9e3779b9;
  }

  /** 0..1 */
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** [min, max) */
  range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  /** [0, n) 정수 */
  int(n: number): number {
    return Math.floor(this.next() * n) % Math.max(1, n);
  }

  bool(p = 0.5): boolean {
    return this.next() < p;
  }

  /** 표준정규 (Box–Muller) */
  gauss(): number {
    let u = 0;
    let v = 0;
    while (u === 0) u = this.next();
    while (v === 0) v = this.next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  /** 가중치 배열에서 인덱스 하나 뽑기 */
  weighted(weights: readonly number[]): number {
    let total = 0;
    for (const w of weights) total += w;
    if (total <= 0) return 0;
    let r = this.next() * total;
    for (let i = 0; i < weights.length; i++) {
      r -= weights[i];
      if (r <= 0) return i;
    }
    return weights.length - 1;
  }

  pick<T>(arr: readonly T[]): T {
    return arr[this.int(arr.length)];
  }

  fork(salt: number): RNG {
    return new RNG((this.s ^ Math.imul(salt + 1, 0x85ebca6b)) >>> 0);
  }
}
