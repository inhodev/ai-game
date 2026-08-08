/**
 * 신경망 운전자.
 *
 * 세대별 "멍청함"은 이중으로 보장한다.
 *   ① 실제 유전 알고리즘 초기 세대의 가중치 (진짜 학습 산물)
 *   ② 티어별 런타임 노이즈 (지각 노이즈 / 반응 지연 / 신호 무시 확률)
 * ②가 있어서 코미디가 우연에 안 맡겨지고, ①이 있어서 "AI가 학습했다"는 말이 정직하다.
 */
import type { Car } from './car';
import { MAX_ACCEL, MAX_BRAKE } from './car';
import { poseAt, type ConflictSpan, type Lane } from './lane';
import { forward, type Genome } from './brain';
import type { RNG } from '../core/rng';

export interface DriverTier {
  gen: number;
  name: string;
  desc: string;
  /** 입력에 섞이는 가우시안 노이즈 표준편차 */
  perceptionNoise: number;
  /** 판단 갱신 주기 (ms) — 클수록 늦게 반응한다 */
  reactionDelayMs: number;
  /** 접근 1회당 신호를 무시할 확률 */
  redlightIgnoreProb: number;

  /* ---- 티어별 "눈에 보이는 행동" 스크립트 (재미설계 D3) ----
   * 학습된 가중치만으로는 세대 간 차이가 밋밋할 수 있다.
   * 재미가 우연에 안 맡겨지도록 세대마다 관찰 가능한 버릇을 하나씩 심는다.
   * 어디까지가 학습이고 어디부터가 연출인지는 AI 활용 문서에 그대로 적는다. */

  /** 급출발·급브레이크 확률. 판단할 때마다 명령을 극단으로 튕긴다 */
  jerkProb: number;
  /** 꼬리물기 성향 0..1 — 앞차와의 거리를 실제보다 넓게 지각한다 */
  tailgate: number;
  /** 황색에 미리 감속하는 성향 0..1 (베테랑부터 생긴다) */
  anticipation: number;
}

/** 운전학원 레벨 = 이 배열의 인덱스 */
export const TIERS: DriverTier[] = [
  {
    gen: 3,
    name: '장롱면허',
    desc: '3세대. 신호? 그게 뭔데요. 앞차 보고도 늦게 밟습니다.',
    perceptionNoise: 0.21,
    reactionDelayMs: 610,
    redlightIgnoreProb: 0.1,
    jerkProb: 0.2,
    tailgate: 0.34,
    anticipation: 0,
  },
  {
    gen: 20,
    name: '초보운전',
    desc: '20세대. 신호는 지키는데 급브레이크·급출발·꼬리물기.',
    perceptionNoise: 0.075,
    reactionDelayMs: 330,
    redlightIgnoreProb: 0.009,
    jerkProb: 0.07,
    tailgate: 0.09,
    anticipation: 0,
  },
  {
    gen: 80,
    name: '일반 운전자',
    desc: '80세대. 급브레이크가 사라졌습니다. 꼬리물기도 거의 안 해요.',
    perceptionNoise: 0.055,
    reactionDelayMs: 250,
    redlightIgnoreProb: 0.01,
    jerkProb: 0.015,
    tailgate: 0.05,
    anticipation: 0.3,
  },
  {
    gen: 300,
    name: '베테랑',
    desc: '300세대. 차간거리를 지키고 신호 바뀌기 전에 미리 감속합니다.',
    perceptionNoise: 0.015,
    reactionDelayMs: 115,
    redlightIgnoreProb: 0,
    jerkProb: 0,
    tailgate: 0,
    anticipation: 0.75,
  },
  {
    gen: 1000,
    name: '관제 AI',
    desc: '1000세대. 서로 양보하며 흐르듯 교차합니다.',
    perceptionNoise: 0,
    reactionDelayMs: 60,
    redlightIgnoreProb: 0,
    jerkProb: 0,
    tailgate: 0,
    anticipation: 1,
  },
];

/** 훈련 중 사용하는 중립 티어 (노이즈 0 — 가중치의 실력만 측정) */
export const CLEAN_TIER: DriverTier = {
  gen: 0,
  name: 'clean',
  desc: '훈련용 무노이즈',
  perceptionNoise: 0,
  reactionDelayMs: 100,
  redlightIgnoreProb: 0,
  jerkProb: 0,
  tailgate: 0,
  anticipation: 0,
};

/** 감지 한계 (m) */
export const SENSE_RANGE = 30;

/** 같은 대기열의 형제 차선 차량을 앞차로 인정하는 정지선 이후 여유 (m) */
export const SIBLING_LEAD_WINDOW = 6;

/** 운전자가 인지하는 최고속도 정규화 기준 */
export const REF_VMAX = 14;

export interface SenseContext {
  lanes: Lane[];
  /** 로터리라면 링 반지름(m), 아니면 0 — 링 위 합류 추종에 쓴다 */
  ringRadius: number;
  cars: Car[];
  conflicts: ConflictSpan[][];
  carsByLane: Car[][];
  groupLanes: Map<string, number[]>;
  signalValue(laneId: number): number;
  signalEpoch: number;
}

const inputBuf = new Float64Array(7);
const outBuf = new Float64Array(2);

export interface LeaderInfo {
  car: Car;
  /** 내 앞범퍼 ~ 앞차 뒷범퍼 사이 거리 (m). 링 위 합류는 각도로 잰다 */
  gap: number;
}

/**
 * 바로 앞차와 그 간격.
 *
 * 주의: 앞차는 같은 차선이 아닐 수 있다(로터리 합류). 그래서 간격은 반드시
 * 이 함수가 함께 돌려준다 — 호출부가 s 차이로 다시 계산하면 다른 차선끼리는
 * 완전히 엉뚱한 값(음수)이 나와 전원이 급정지한다.
 */
export function findLeaderInfo(ctx: SenseContext, car: Car): LeaderInfo | null {
  const lane = ctx.lanes[car.laneId];
  const myFront = car.s + car.spec.length / 2;
  let best: Car | null = null;
  let bestGap = Infinity;

  const scan = (list: Car[], sameLane: boolean) => {
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (o === car || o.done) continue;
      // 형제 차선 차량은 경로가 실질적으로 겹치는 구간까지만 "앞차"로 본다.
      // (좌회전 대기차가 직진 대기열을 막고 서 있는 상황을 놓치면 그대로 추돌한다.
      //  로터리에서는 이 구간이 링을 도는 내내 이어진다.)
      if (!sameLane && o.s > lane.siblingS) continue;
      const gap = o.s - o.spec.length / 2 - myFront;
      if (gap < -0.5) continue; // 뒤에 있음(혹은 겹침 = 이미 사고)
      if (gap < bestGap) {
        bestGap = gap;
        best = o;
      }
    }
  };

  scan(ctx.carsByLane[car.laneId], true);
  if (car.s < lane.siblingS) {
    const siblings = ctx.groupLanes.get(lane.approachKey);
    if (siblings) {
      for (const lid of siblings) {
        if (lid === car.laneId) continue;
        scan(ctx.carsByLane[lid], false);
      }
    }
  }

  // 로터리: 링 위에서는 진입로가 달라도 같은 원을 돈다.
  // 각도 기준으로 바로 앞차를 찾지 않으면 합류 지점마다 추돌한다.
  if (ctx.ringRadius > 0 && car.s > lane.boxS - 4 && car.s < lane.exitS) {
    const ringLead = findRingLeader(ctx, car);
    if (ringLead && ringLead.gap < bestGap) return ringLead;
  }
  return best ? { car: best, gap: Math.max(0, bestGap) } : null;
}

/** 앞차만 필요할 때 */
export function findLeader(ctx: SenseContext, car: Car): Car | null {
  return findLeaderInfo(ctx, car)?.car ?? null;
}

/** 링 위 각도 순서로 바로 앞차 찾기 (반시계 진행) */
function findRingLeader(ctx: SenseContext, car: Car): { car: Car; gap: number } | null {
  const R = ctx.ringRadius;
  const mine = poseAt(ctx.lanes[car.laneId], car.s);
  const myAngle = Math.atan2(mine.y, mine.x);
  let best: Car | null = null;
  let bestGap = Infinity;
  for (const o of ctx.cars) {
    if (o === car || o.done) continue;
    const ol = ctx.lanes[o.laneId];
    if (o.s <= ol.boxS || o.s >= ol.exitS) continue; // 링 위에 있는 차만
    if (ol.approachKey === ctx.lanes[car.laneId].approachKey) continue; // 형제는 이미 처리됨
    const p = poseAt(ol, o.s);
    let da = Math.atan2(p.y, p.x) - myAngle;
    while (da < 0) da += Math.PI * 2;
    while (da > Math.PI * 2) da -= Math.PI * 2;
    if (da > Math.PI) continue; // 반 바퀴 넘게 앞이면 "앞차"가 아니다
    const gap = da * R - (car.spec.length + o.spec.length) * 0.5;
    if (gap < -0.5) continue;
    if (gap < bestGap) {
      bestGap = gap;
      best = o;
    }
  }
  return best ? { car: best, gap: bestGap } : null;
}

/**
 * 상대 차량이 이 conflict zone 을 실제로 "경합"하고 있는가.
 *
 * 중요: 빨간불에 정지선에 서 있는 차는 위협이 아니다.
 * 이걸 위협으로 세면 사방이 서로 양보하다가 교차로 전체가 얼어붙는다.
 */
export function isContesting(
  ctx: SenseContext,
  o: Car,
  zone: ConflictSpan,
  self?: Car,
): boolean {
  if (o.done) return false;
  if (o.s > zone.otherS2) return false; // 이미 빠져나감
  const dOther = zone.otherS1 - o.s;
  if (dOther > SENSE_RANGE) return false;
  // 구간을 막고 있는 파손 차량
  if (o.crashed) return dOther < 2;
  const otherLane = ctx.lanes[o.laneId];
  const otherCommitted = o.s > otherLane.boxS - 0.5;

  /* 교차로(로터리에서는 링) 안에 있는 쪽이 우선이다.
   * 내가 이미 들어와 있는데 바깥에서 다가오는 차에 양보하면
   * 교차로 한가운데서 멈춰 서서 오히려 사고를 만든다.
   * 로터리의 "원 안 차량 우선" 규칙이 이 한 줄로 성립한다. */
  if (self) {
    const selfLane = ctx.lanes[self.laneId];
    const selfCommitted = self.s > selfLane.boxS - 0.5;
    if (selfCommitted && !otherCommitted) return false;
    /* 로터리: 둘 다 링 안이라면 이건 "교차"가 아니라 "합류"다.
     * 양보로 풀면 서로 멈춰서 링 전체가 얼어붙는다 — 차량 추종(findRingLeader)이 맡는다. */
    if (ctx.ringRadius > 0 && selfCommitted && otherCommitted) return false;
  }

  // 이미 교차로에 진입해 버린 차 (신호와 무관하게 통행권을 가진다)
  if (otherCommitted) return true;
  // 아직 진입로에 있다면, 실제로 달려오고 있을 때만 위협
  if (o.v < 1.0) return false;
  // 상대가 빨간불이면 "설 것"이라고 믿는다.
  // 단 ① 신호를 무시하기로 한 차 ② 물리적으로 못 서는 속도의 차 는 예외.
  if (!o.ignoresRed && ctx.signalValue(o.laneId) < 0.4) {
    const dToStop = otherLane.stopS - o.s;
    const canStop = o.v * o.v <= 2 * MAX_BRAKE * Math.max(0, dToStop);
    if (canStop) return false;
  }
  return dOther / o.v < 3.0;
}

/**
 * 같은 대기열의 형제 차선 차가 아직 교차로 안에 있는가.
 * 편도 1차선에서 좌회전 대기차가 박스 안에 서 있는데 뒤차가 밀고 들어가면
 * 기하학적으로 반드시 부딪힌다 — 정지선에서 기다려야 한다.
 */
function siblingOccupiesBox(ctx: SenseContext, car: Car): boolean {
  // 로터리에서는 같은 진입로 차량도 링을 한참 함께 돈다.
  // 여기서 막으면 "내 쪽 차가 링 어딘가에 있으면 영영 못 들어감"이 되어 교착한다.
  // 링 위 추종(findRingLeader)이 이미 처리하므로 이 규칙은 십자로 전용이다.
  if (ctx.ringRadius > 0) return false;
  const lane = ctx.lanes[car.laneId];
  const siblings = ctx.groupLanes.get(lane.approachKey);
  if (!siblings || siblings.length < 2) return false;
  for (const lid of siblings) {
    if (lid === car.laneId) continue;
    const other = ctx.lanes[lid];
    for (const o of ctx.carsByLane[lid]) {
      if (o.done) continue;
      if (o.s > other.boxS - 1 && o.s < other.exitS) return true;
    }
  }
  return false;
}

/**
 * 가장 가까운 "경합 중인" conflict zone 까지의 거리.
 */
export function conflictThreat(ctx: SenseContext, car: Car): number {
  const lane = ctx.lanes[car.laneId];
  let best = SENSE_RANGE;

  // 아직 교차로에 안 들어갔다면, 형제 차선이 박스를 점유한 경우 정지선이 곧 벽이다
  if (car.s < lane.boxS - 0.5 && siblingOccupiesBox(ctx, car)) {
    best = Math.max(0, lane.stopS - car.s);
  }

  const zones = ctx.conflicts[car.laneId];
  if (!zones || zones.length === 0) return best;
  for (let z = 0; z < zones.length; z++) {
    const zone = zones[z];
    if (car.s > zone.myS2) continue; // 이미 통과
    const dMe = Math.max(0, zone.myS1 - car.s);
    if (dMe >= best) continue;
    const others = ctx.carsByLane[zone.other];
    for (let i = 0; i < others.length; i++) {
      if (isContesting(ctx, others[i], zone, car)) {
        best = dMe;
        break;
      }
    }
  }
  /* 로터리: 링 밖에서 기다릴 때는 zone 접점(링 위)이 아니라 양보선까지만 간다.
   * 접점까지 기어가면 대기 중에 이미 순환 차선을 물고 서게 된다. */
  if (ctx.ringRadius > 0 && best < SENSE_RANGE) {
    const lane = ctx.lanes[car.laneId];
    if (car.s < lane.boxS) best = Math.min(best, Math.max(0, lane.stopS - car.s));
  }
  return Math.min(best, SENSE_RANGE);
}

export function senseInputs(ctx: SenseContext, car: Car, tier: DriverTier, rng: RNG): Float64Array {
  const lane = ctx.lanes[car.laneId];
  const lead = findLeaderInfo(ctx, car);

  // 1) 자기 속도
  inputBuf[0] = Math.min(1, car.v / REF_VMAX);

  // 2) 앞차까지 거리, 3) 상대속도
  if (lead) {
    const leader = lead.car;
    // 꼬리물기: 실제보다 여유가 있다고 지각한다 → 바짝 붙는다
    inputBuf[1] = Math.min(1, (lead.gap / SENSE_RANGE) * (1 + tier.tailgate * 1.7));
    inputBuf[2] = 0.5 + 0.5 * Math.max(-1, Math.min(1, (leader.v - car.v) / REF_VMAX));
  } else {
    inputBuf[1] = 1;
    inputBuf[2] = 1;
  }

  // 4) 정지선까지 거리
  const dStop = lane.stopS - car.s;
  inputBuf[3] = dStop < 0 ? 1 : Math.min(1, dStop / SENSE_RANGE);

  // 5) 신호
  inputBuf[4] = car.ignoresRed ? 1 : ctx.signalValue(car.laneId);

  // 6) conflict zone 위협
  inputBuf[5] = car.forceGo > 0 ? 1 : conflictThreat(ctx, car) / SENSE_RANGE;

  // 7) bias
  inputBuf[6] = 1;

  if (tier.perceptionNoise > 0) {
    for (let i = 0; i < 6; i++) {
      inputBuf[i] = Math.max(0, Math.min(1, inputBuf[i] + rng.gauss() * tier.perceptionNoise));
    }
  }
  return inputBuf;
}

/**
 * 한 대의 운전 판단. 반응 지연 동안에는 직전 판단을 유지한다 (= 늦게 밟는 코미디).
 * 반환: 이번 프레임 가속도 명령 (m/s^2)
 */
export function driveDecision(
  ctx: SenseContext,
  car: Car,
  genome: Genome,
  tier: DriverTier,
  rng: RNG,
  dt: number,
): number {
  car.thinkTimer -= dt;
  if (car.thinkTimer <= 0) {
    const inputs = senseInputs(ctx, car, tier, rng);
    forward(genome, inputs, outBuf);
    car.cmdA = outBuf[0];
    car.cmdGate = outBuf[1];
    // 급출발·급브레이크: 명령을 극단으로 튕긴다 (초보 세대의 시그니처 동작)
    if (tier.jerkProb > 0 && rng.bool(tier.jerkProb)) {
      car.cmdA = car.cmdA >= 0 ? 1 : -1;
    }
    const base = tier.reactionDelayMs / 1000;
    car.thinkTimer = base * rng.range(0.75, 1.25);
  }

  // 가속 명령은 ±1 → 가속쪽 MAX_ACCEL, 제동쪽 MAX_BRAKE 로 비대칭 스케일
  let a =
    car.cmdA >= 0
      ? car.cmdA * MAX_ACCEL * car.spec.accelMult
      : car.cmdA * MAX_BRAKE;
  if (car.cmdGate < 0) {
    // gate = 정지 의지. -1 이면 최대 제동.
    a = Math.min(a, MAX_BRAKE * car.cmdGate);
  }
  // 미리 감속: 황색을 보면 딜레마존에 들어가기 전에 스스로 속도를 줄인다.
  // 베테랑 세대부터 생기는 버릇이라 "운전이 부드러워졌다"가 눈에 보인다.
  if (tier.anticipation > 0 && !car.ignoresRed) {
    const lane = ctx.lanes[car.laneId];
    const dStop = lane.stopS - car.s;
    if (dStop > 0 && ctx.signalValue(car.laneId) < 0.75) {
      const canStop = car.v * car.v <= 2 * MAX_BRAKE * 0.8 * dStop;
      if (canStop) a = Math.min(a, -MAX_BRAKE * 0.3 * tier.anticipation);
    }
  }

  if (car.forceGo > 0) {
    // 교착 해소: 서로 양보하다 얼어붙은 경우 살살 밀어준다
    a = Math.max(a, 1.2);
  }
  return Math.max(-MAX_BRAKE, Math.min(MAX_ACCEL, a));
}
