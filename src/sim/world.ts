/**
 * 시뮬레이션 월드. 순수 로직 — PixiJS 를 절대 import 하지 않는다.
 * 게임과 훈련 스크립트가 이 파일을 그대로 공유한다.
 */
import { RNG } from '../core/rng';
import type { StageDef } from '../data/stages';
import {
  COMFORT_BRAKE,
  makeCar,
  MAX_ACCEL,
  MAX_BRAKE,
  MIN_FOLLOW_GAP,
  VEHICLES,
  type Car,
  type VehicleSpec,
} from './car';
import { detectCollisions, type CollisionPair } from './collision';
import {
  CLEAN_TIER,
  conflictThreat,
  driveDecision,
  findLeaderInfo,
  isContesting,
  SENSE_RANGE,
  type DriverTier,
  type SenseContext,
} from './driver';
import type { Genome } from './brain';
import {
  buildIntersection,
  poseAt,
  type ConflictSpan,
  type Dir,
  type Intersection,
  type Lane,
} from './lane';
import { buildPhaseMasks, Signals, type PhaseDef } from './signals';
import { Spawner } from './spawner';

export type SimEvent =
  | { type: 'pass'; car: Car; x: number; y: number; nearMissed: boolean }
  | { type: 'crash'; a: Car; b: Car; x: number; y: number; chain: number }
  | { type: 'tow'; car: Car; x: number; y: number; forced: boolean; chain: number }
  | { type: 'nearmiss'; a: Car; b: Car; x: number; y: number }
  | { type: 'spawn'; car: Car };

export interface WorldOptions {
  stage: StageDef;
  seed?: number;
  tier?: DriverTier;
  genomes?: Genome[];
  /** 교통 활성화 업그레이드 배율 */
  spawnMult?: number;
  /** 차종 해금 레벨 */
  unlockLevel?: number;
  /** 사고 견인 시간 (초) */
  towTime?: number;
  /** 신호기 지능 레벨 (R1 — 신호는 항상 자동) */
  signalIQ?: number;
  /** 동시 존재 차량 상한 */
  maxCars?: number;
  /**
   * 초반 혼돈 보험 (재미설계 A5).
   * 첫 무대·최저 세대에서 CHAOS_INSURANCE_AT 초까지 사고가 한 건도 없으면
   * 다음에 스폰되는 차 한 대를 강제로 신호무시 성향으로 만든다.
   * "첫 사고(웃음)"를 운에 맡기지 않기 위한 스크립트 주입.
   */
  chaosInsurance?: boolean;
}

/** 이 시각까지 무사고면 보험이 발동한다 (초) */
export const CHAOS_INSURANCE_AT = 35;

/** 교차로 기하는 무겁게 전처리되므로 스테이지별로 캐시한다 */
const intersectionCache = new Map<number, Intersection>();

export function getIntersection(stage: StageDef): Intersection {
  let it = intersectionCache.get(stage.id);
  if (!it) {
    it = buildIntersection(stage.intersection);
    intersectionCache.set(stage.id, it);
  }
  return it;
}

export interface WorldStats {
  passed: number;
  crashes: number;
  chainCrashes: number;
  /** 녹색인데 5초 이상 멈춰 있던 이벤트 수 */
  greenStalls: number;
  jerkSum: number;
  jerkSamples: number;
  spawned: number;
  /** 스폰하려 했으나 자리가 없어 실패한 횟수 (정체 지표) */
  blocked: number;
  /** 니어미스 횟수 */
  nearMisses: number;
}

export class World implements SenseContext {
  readonly stage: StageDef;
  readonly intersection: Intersection;
  readonly lanes: Lane[];
  readonly conflicts: ConflictSpan[][];
  readonly ringRadius: number;
  readonly groupLanes: Map<string, number[]>;
  readonly phases: PhaseDef[];
  readonly signals: Signals;
  readonly rng: RNG;
  readonly spawner: Spawner;

  cars: Car[] = [];
  carsByLane: Car[][];
  events: SimEvent[] = [];
  time = 0;
  tier: DriverTier;
  genomes: Genome[];
  spawnMult: number;
  unlockLevel: number;
  towTime: number;
  signalIQ: number;
  maxCars: number;
  chaosInsurance: boolean;

  stats: WorldStats = {
    passed: 0,
    crashes: 0,
    chainCrashes: 0,
    greenStalls: 0,
    jerkSum: 0,
    jerkSamples: 0,
    spawned: 0,
    blocked: 0,
    nearMisses: 0,
  };

  private nextCarId = 1;
  private chaosInjected = false;
  private collisions: CollisionPair[] = [];
  private nearMisses: CollisionPair[] = [];
  private lastSignalEpoch = 0;
  private queueByPhase: number[];

  constructor(opts: WorldOptions) {
    this.stage = opts.stage;
    this.intersection = getIntersection(opts.stage);
    this.lanes = this.intersection.lanes;
    this.conflicts = this.intersection.conflicts;
    this.ringRadius = this.intersection.ringRadius;
    this.groupLanes = this.intersection.groups;
    this.phases = opts.stage.phases;
    this.signals = new Signals(this.phases, buildPhaseMasks(this.lanes, this.phases));
    this.rng = new RNG(opts.seed ?? 12345);
    this.tier = opts.tier ?? CLEAN_TIER;
    this.genomes = opts.genomes ?? [];
    this.spawnMult = opts.spawnMult ?? 1;
    this.unlockLevel = opts.unlockLevel ?? opts.stage.minUnlock;
    this.towTime = opts.towTime ?? 8;
    this.signalIQ = opts.signalIQ ?? 0;
    this.signals.noSignals = opts.stage.noSignals === true;
    this.maxCars = opts.maxCars ?? 48;
    this.chaosInsurance = opts.chaosInsurance ?? false;
    this.carsByLane = this.lanes.map(() => []);
    this.queueByPhase = this.phases.map(() => 0);
    this.spawner = new Spawner(this);
  }

  get signalEpoch(): number {
    return this.signals.epoch;
  }

  signalValue(laneId: number): number {
    return this.signals.signalValue(laneId);
  }

  /** 현재 해금된 차종 목록 */
  availableVehicles(): VehicleSpec[] {
    const list = VEHICLES.filter((v) => v.unlockLevel <= this.unlockLevel);
    return list.length ? list : [VEHICLES[0]];
  }

  /** 플레이어 탭 */
  tapSignal(): boolean {
    return this.signals.advance();
  }

  addCar(laneId: number, spec: VehicleSpec): Car {
    const car = makeCar(this.nextCarId++, laneId, spec, this.time);
    car.v = Math.min(spec.vmax, spec.vmax * 0.55);
    car.ignoresRed = this.tier.redlightIgnoreProb > 0 && this.rng.bool(this.tier.redlightIgnoreProb);
    if (
      this.chaosInsurance &&
      !this.chaosInjected &&
      this.stats.crashes === 0 &&
      this.time >= CHAOS_INSURANCE_AT
    ) {
      // 보험 발동: 이 한 대는 반드시 신호를 무시한다
      car.ignoresRed = true;
      this.chaosInjected = true;
    }
    car.thinkTimer = this.rng.range(0, this.tier.reactionDelayMs / 1000);
    this.cars.push(car);
    this.carsByLane[laneId].push(car);
    this.stats.spawned++;
    this.events.push({ type: 'spawn', car });
    return car;
  }

  /** 탭으로 즉시 견인 */
  forceTow(car: Car): boolean {
    if (!car.crashed || car.done) return false;
    car.towTimer = 0;
    const p = poseAt(this.lanes[car.laneId], car.s);
    car.done = true;
    this.events.push({ type: 'tow', car, x: p.x, y: p.y, forced: true, chain: car.crashChain });
    return true;
  }

  /** 화면 좌표계 없이, 월드 좌표로 가장 가까운 사고 차량 찾기 (탭 견인용) */
  crashedCarNear(x: number, y: number, radius: number): Car | null {
    let best: Car | null = null;
    let bestD = radius * radius;
    for (const c of this.cars) {
      if (!c.crashed || c.done) continue;
      const p = poseAt(this.lanes[c.laneId], c.s);
      const d = (p.x - x) ** 2 + (p.y - y) ** 2;
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    return best;
  }

  private genomeFor(car: Car): Genome {
    return this.genomes[car.genomeIdx] ?? this.genomes[0];
  }

  tick(dt: number): void {
    this.time += dt;

    // --- 신호 (R1: 항상 자동) ---
    this.signals.update(dt);
    if (!this.signals.noSignals) {
      this.computeQueues();
      this.signals.auto(this.signalIQ, this.queueByPhase, () => this.rng.next());
    }
    if (this.signals.epoch !== this.lastSignalEpoch) {
      this.lastSignalEpoch = this.signals.epoch;
      this.rerollRedlightDice();
    }

    // --- 스폰 ---
    this.spawner.update(dt);

    // --- 운전 판단 + 적분 ---
    const genome = this.genomes[0];
    for (let i = 0; i < this.cars.length; i++) {
      const car = this.cars[i];
      if (car.done) continue;
      const lane = this.lanes[car.laneId];

      if (car.crashed) {
        car.v = 0;
        car.a = 0;
        car.towTimer -= dt;
        if (car.towTimer <= 0) {
          const p = poseAt(lane, car.s);
          car.done = true;
          this.events.push({
            type: 'tow',
            car,
            x: p.x,
            y: p.y,
            forced: false,
            chain: car.crashChain,
          });
        }
        continue;
      }

      if (car.forceGo > 0) car.forceGo -= dt;
      if (car.nearMissCooldown > 0) car.nearMissCooldown -= dt;

      const g = genome ? this.genomeFor(car) : null;
      let a = 0;
      if (g) {
        a = driveDecision(this, car, g, this.tier, this.rng, dt);
      } else {
        // 게놈이 없으면(체크포인트 로드 실패 등) 안전한 규칙 기반 폴백
        a = fallbackDrive(this, car);
      }

      car.jerkSum += Math.abs(a - car.prevA);
      this.stats.jerkSum += Math.abs(a - car.prevA);
      this.stats.jerkSamples++;
      car.prevA = a;
      car.a = a;

      car.v += a * dt;
      if (car.v < 0) car.v = 0;
      const vmax = car.spec.vmax;
      if (car.v > vmax) car.v = vmax;
      car.s += car.v * dt;

      // --- 교착 감시 ---
      const greenish = this.signals.signalValue(car.laneId) > 0.4;
      const inBox = car.s > lane.boxS;
      if (car.v < 0.35 && (greenish || inBox)) {
        car.stoppedFor += dt;
        car.greenIdle += dt;
        if (car.stoppedFor > 3.2) {
          const lead = findLeaderInfo(this, car);
          if ((lead?.gap ?? Infinity) > 6) {
            car.forceGo = 1.8;
            car.stoppedFor = 0;
            this.stats.greenStalls++;
          }
        }
      } else {
        car.stoppedFor = 0;
        car.greenIdle = 0;
      }

      // --- 퇴장 ---
      if (car.s - car.spec.length / 2 > lane.length) {
        const p = poseAt(lane, lane.length);
        car.done = true;
        this.stats.passed++;
        this.events.push({ type: 'pass', car, x: p.x, y: p.y, nearMissed: car.nearMissed });
      }
    }

    // --- 충돌 + 니어미스 ---
    detectCollisions(this.lanes, this.cars, this.collisions, this.nearMisses);
    for (const pair of this.collisions) {
      this.resolveCrash(pair);
    }
    for (const pair of this.nearMisses) {
      this.resolveNearMiss(pair);
    }

    this.sweep();
  }

  private resolveCrash(pair: CollisionPair): void {
    const { a, b } = pair;
    if (a.done || b.done) return;
    if (a.crashed && b.crashed) return;
    const wasChain = a.crashed || b.crashed;
    for (const c of [a, b]) {
      if (c.crashed) continue;
      c.crashed = true;
      c.v = 0;
      c.a = 0;
      c.towTimer = this.towTime;
      c.crashSpin = this.rng.range(-0.38, 0.38);
    }
    this.stats.crashes++;
    // 사고 지점 주변의 파손 차량 수 = 연쇄 규모
    let chain = 0;
    for (const c of this.cars) {
      if (!c.crashed || c.done) continue;
      const p = poseAt(this.lanes[c.laneId], c.s);
      if ((p.x - pair.x) ** 2 + (p.y - pair.y) ** 2 < 14 * 14) chain++;
    }
    if (wasChain) this.stats.chainCrashes++;
    // R2: 견인 수익은 연쇄 규모에 비례한다 → 사고 시점의 규모를 차에 새겨 둔다
    for (const c of this.cars) {
      if (!c.crashed || c.done) continue;
      const p = poseAt(this.lanes[c.laneId], c.s);
      if ((p.x - pair.x) ** 2 + (p.y - pair.y) ** 2 < 14 * 14) {
        c.crashChain = Math.max(c.crashChain, chain);
      }
    }
    this.events.push({ type: 'crash', a, b, x: pair.x, y: pair.y, chain });
  }

  /** 재미설계 A1 — 아슬아슬하게 스쳐 지나가면 보상한다 */
  private resolveNearMiss(pair: CollisionPair): void {
    const { a, b } = pair;
    if (a.crashed || b.crashed || a.done || b.done) return;
    if (a.nearMissCooldown > 0 || b.nearMissCooldown > 0) return;
    a.nearMissCooldown = 1.2;
    b.nearMissCooldown = 1.2;
    a.nearMissed = true;
    b.nearMissed = true;
    this.stats.nearMisses++;
    this.events.push({ type: 'nearmiss', a, b, x: pair.x, y: pair.y });
  }

  private rerollRedlightDice(): void {
    const p = this.tier.redlightIgnoreProb;
    for (const car of this.cars) {
      if (car.done || car.crashed) continue;
      const lane = this.lanes[car.laneId];
      if (car.s >= lane.stopS) continue;
      car.ignoresRed = p > 0 && this.rng.bool(p);
    }
  }

  private computeQueues(): void {
    for (let p = 0; p < this.queueByPhase.length; p++) this.queueByPhase[p] = 0;
    for (const car of this.cars) {
      if (car.done || car.crashed) continue;
      const lane = this.lanes[car.laneId];
      if (car.s > lane.stopS) continue;
      if (car.v > 4) continue;
      for (let p = 0; p < this.phases.length; p++) {
        const ph = this.phases[p];
        if (ph.dirs.includes(lane.dir) && ph.turns.includes(lane.turn)) {
          this.queueByPhase[p] += 1;
        }
      }
    }
  }

  /** done 차량 제거 + 차선 인덱스 재구축 */
  private sweep(): void {
    let dirty = false;
    for (const c of this.cars) {
      if (c.done) {
        dirty = true;
        break;
      }
    }
    if (!dirty) return;
    this.cars = this.cars.filter((c) => !c.done);
    for (const arr of this.carsByLane) arr.length = 0;
    for (const c of this.cars) this.carsByLane[c.laneId].push(c);
  }

  /** 이번 틱에 쌓인 이벤트를 꺼내간다 */
  drainEvents(): SimEvent[] {
    if (this.events.length === 0) return EMPTY_EVENTS;
    const e = this.events;
    this.events = [];
    return e;
  }

  /** 방향별 대기 차량 수 (HUD 표시용) */
  queueLength(dir: Dir): number {
    let n = 0;
    for (const car of this.cars) {
      if (car.done) continue;
      const lane = this.lanes[car.laneId];
      if (lane.dir !== dir) continue;
      if (car.s < lane.stopS) n++;
    }
    return n;
  }
}

const EMPTY_EVENTS: SimEvent[] = [];

/**
 * 체크포인트가 없을 때만 쓰는 규칙 기반 폴백.
 * (에셋/데이터가 없어도 게임이 죽지 않는다는 원칙 — 크래시 금지)
 */
function fallbackDrive(w: World, car: Car): number {
  const lane = w.lanes[car.laneId];
  /** 거리 d 안에 멈추려면 지금 몇 m/s 이하여야 하는가 */
  const safeSpeed = (d: number) => Math.sqrt(2 * COMFORT_BRAKE * Math.max(0, d));

  let target = car.spec.vmax;

  const lead = findLeaderInfo(w, car);
  if (lead) {
    // "앞차가 지금 세게 밟아도 내가 뒤에 설 수 있는가" 속도.
    // gap == MIN_FOLLOW_GAP 에서 정확히 앞차 속도가 되므로 정지 시 간격이 유지된다.
    const v2 = lead.car.v * lead.car.v + 2 * COMFORT_BRAKE * (lead.gap - MIN_FOLLOW_GAP);
    target = Math.min(target, Math.sqrt(Math.max(0, v2)));
  }

  const dStop = lane.stopS - car.s;
  if (dStop > -0.5 && w.signals.signalValue(car.laneId) < 0.6) {
    target = Math.min(target, safeSpeed(dStop - 1.2));
  }

  // conflictThreat 는 형제 차선의 교차로 점유까지 포함한 "벽까지의 거리"다
  const threat = conflictThreat(w, car);
  if (threat < SENSE_RANGE) target = Math.min(target, safeSpeed(threat - 1.0));

  const zones = w.conflicts[car.laneId];
  if (zones) {
    for (const z of zones) {
      if (car.s > z.myS1 - 0.5) continue; // 이미 진입했으면 그냥 빠져나간다
      let contested = false;
      for (const o of w.carsByLane[z.other]) {
        if (isContesting(w, o, z, car)) {
          contested = true;
          break;
        }
      }
      if (contested) target = Math.min(target, safeSpeed(z.myS1 - car.s - 1.5));
    }
  }

  if (car.forceGo > 0) target = Math.max(target, 3);

  const dv = target - car.v;
  return Math.max(-MAX_BRAKE, Math.min(MAX_ACCEL, dv * 3.5));
}
