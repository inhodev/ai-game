/**
 * 스폰 스케줄. 전부 월드의 시드 RNG 만 사용한다 (훈련 재현성).
 */
import type { Dir, Turn } from './lane';
import type { World } from './world';

const DIRS: Dir[] = ['N', 'E', 'S', 'W'];
const TURNS: Turn[] = ['straight', 'right', 'left'];

export class Spawner {
  private timers: Record<Dir, number> = { N: 0, E: 0, S: 0, W: 0 };
  /** 진입 차선별 스폰 가능 여부 판정에 쓰는 최소 여유 (m) */
  private readonly clearance = 7;

  constructor(private readonly w: World) {
    // 첫 웨이브는 빨리 온다 — 게임을 켜자마자 차가 보여야 한다 (QA 1차 관찰노트)
    for (const d of DIRS) this.timers[d] = w.rng.range(0.05, 1.1);
  }

  private intervalFor(dir: Dir): number {
    const w = this.w;
    const rate = Math.max(0.02, w.stage.baseRate * w.stage.dirWeights[dir] * w.spawnMult);
    return (1 / rate) * w.rng.range(0.55, 1.55);
  }

  /**
   * 대기 스트레스 상한 (재미설계 D2).
   * 한 방향 대기열이 이만큼 넘으면 유저 모르게 스폰을 늦춘다.
   * 대기줄이 화면 밖까지 늘어지는 순간 게임은 스트레스가 된다.
   */
  private readonly queueSoftCap = 8;

  private queueLength(dir: Dir): number {
    const w = this.w;
    let n = 0;
    for (const lane of w.intersection.byDir[dir]) {
      for (const c of w.carsByLane[lane.id]) {
        if (c.done) continue;
        if (c.s < lane.boxS) n++;
      }
    }
    return n;
  }

  update(dt: number): void {
    const w = this.w;
    for (const dir of DIRS) {
      this.timers[dir] -= dt;
      if (this.timers[dir] > 0) continue;
      if (w.cars.length >= w.maxCars) {
        this.timers[dir] = 0.6;
        continue;
      }
      const q = this.queueLength(dir);
      if (q > this.queueSoftCap) {
        // 조용히 숨을 고른다. 초과분이 클수록 더 오래 쉰다.
        this.timers[dir] = 0.7 + (q - this.queueSoftCap) * 0.35;
        continue;
      }
      if (this.trySpawn(dir)) {
        this.timers[dir] = this.intervalFor(dir);
      } else {
        w.stats.blocked++;
        this.timers[dir] = 0.45;
      }
    }
  }

  private pickTurn(): Turn {
    const tw = this.w.stage.turnWeights;
    const idx = this.w.rng.weighted(TURNS.map((t) => tw[t]));
    return TURNS[idx];
  }

  private trySpawn(dir: Dir): boolean {
    const w = this.w;
    const turn = this.pickTurn();
    const lanesOfDir = w.intersection.byDir[dir];
    let candidates = lanesOfDir.filter((l) => l.turn === turn);
    if (candidates.length === 0) candidates = lanesOfDir;

    const vehicles = w.availableVehicles();
    const spec = vehicles[w.rng.weighted(vehicles.map((v) => v.weight))];
    const need = spec.length + this.clearance;

    // 같은 대기열을 공유하는 차선 전체의 점유를 본다
    let bestLane = -1;
    let bestFree = -Infinity;
    for (const lane of candidates) {
      const siblings = w.groupLanes.get(lane.approachKey) ?? [lane.id];
      let free = Infinity;
      for (const lid of siblings) {
        for (const c of w.carsByLane[lid]) {
          if (c.done) continue;
          const tail = c.s - c.spec.length / 2;
          if (tail < free) free = tail;
        }
      }
      if (free > bestFree) {
        bestFree = free;
        bestLane = lane.id;
      }
    }
    if (bestLane < 0 || bestFree < need) return false;

    w.addCar(bestLane, spec);
    return true;
  }
}
