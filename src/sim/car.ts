/**
 * 경로 위 1D 운동학. 월드 좌표/헤딩은 폴리라인 보간으로 유도한다.
 */

export type VehicleKind =
  | 'sedan'
  | 'taxi'
  | 'truck'
  | 'bus'
  | 'sports'
  | 'police'
  | 'ambulance';

export interface VehicleSpec {
  kind: VehicleKind;
  label: string;
  /** 차체 길이 (m) */
  length: number;
  /** 차폭 (m) */
  width: number;
  /** 최고속도 (m/s) */
  vmax: number;
  /** 통행료 배율 */
  tollMult: number;
  /** 가속 성능 배율 */
  accelMult: number;
  /** 에셋 파일명 (assets/vehicles/) */
  asset: string;
  /** 512px 캔버스 대비 차체 길이 비율 (에셋 지시서 §2 스케일 계약) */
  assetRatio: number;
  /** 같은 차종의 색 변형 (있으면 차량마다 돌려 쓴다 — 도로가 단조로워 보이지 않게) */
  assetVariants?: string[];
  /** 폴백 도형 색 */
  color: number;
  /** 해금되는 "차종 해금" 업그레이드 레벨 */
  unlockLevel: number;
  /** 스폰 가중치 */
  weight: number;
}

/** 세단 = 4.5m 기준으로 전 차종 통일 스케일 */
export const VEHICLES: VehicleSpec[] = [
  {
    kind: 'sedan',
    label: '세단',
    length: 4.5,
    width: 1.9,
    vmax: 14,
    tollMult: 1,
    accelMult: 1,
    asset: 'car_sedan_red',
    assetRatio: 0.55,
    assetVariants: ['car_sedan_red', 'car_sedan_blue', 'car_sedan_yellow', 'car_sedan_mint'],
    color: 0xff5252,
    unlockLevel: 0,
    weight: 100,
  },
  {
    kind: 'taxi',
    label: '택시',
    length: 4.6,
    width: 1.9,
    vmax: 15,
    tollMult: 1.5,
    accelMult: 1.1,
    asset: 'car_taxi',
    assetRatio: 0.55,
    color: 0xff9e45,
    unlockLevel: 1,
    weight: 55,
  },
  {
    kind: 'truck',
    label: '트럭',
    length: 7.0,
    width: 2.3,
    vmax: 11,
    tollMult: 2,
    accelMult: 0.7,
    asset: 'car_truck',
    assetRatio: 0.72,
    color: 0x448aff,
    unlockLevel: 2,
    weight: 35,
  },
  {
    kind: 'bus',
    label: '버스',
    length: 11.0,
    width: 2.5,
    vmax: 10,
    tollMult: 3,
    accelMult: 0.6,
    asset: 'car_bus',
    assetRatio: 0.85,
    color: 0x69f0ae,
    unlockLevel: 3,
    weight: 22,
  },
  {
    kind: 'sports',
    label: '스포츠카',
    length: 4.2,
    width: 1.95,
    vmax: 21,
    tollMult: 5,
    accelMult: 1.6,
    asset: 'car_sports',
    assetRatio: 0.5,
    color: 0xb388ff,
    unlockLevel: 4,
    weight: 14,
  },
  {
    kind: 'police',
    label: '경찰차',
    length: 4.8,
    width: 2.0,
    vmax: 18,
    tollMult: 4,
    accelMult: 1.3,
    asset: 'car_police',
    assetRatio: 0.55,
    color: 0xeceff1,
    unlockLevel: 5,
    weight: 9,
  },
  {
    kind: 'ambulance',
    label: '구급차',
    length: 5.6,
    width: 2.1,
    vmax: 17,
    tollMult: 6,
    accelMult: 1.2,
    asset: 'car_ambulance',
    assetRatio: 0.65,
    color: 0xfff8e1,
    unlockLevel: 5,
    weight: 7,
  },
];

export const VEHICLE_BY_KIND: Record<VehicleKind, VehicleSpec> = Object.fromEntries(
  VEHICLES.map((v) => [v.kind, v]),
) as Record<VehicleKind, VehicleSpec>;

/** 훈련에서는 항상 세단만 쓴다 (결정론 + 단순화) */
export const TRAIN_VEHICLE = VEHICLE_BY_KIND.sedan;

/** 가속 명령 스케일 (기술명세 §3.2) */
export const MAX_ACCEL = 3.5; // m/s^2
/**
 * 제동은 가속보다 훨씬 강하다 (실차 급제동 ≈ 7~8 m/s²).
 * 이걸 3.5 로 묶으면 34m 진입로에서 50km/h 차가 물리적으로 못 서서
 * "AI가 멍청해서"가 아니라 "물리가 불가능해서" 사고가 난다.
 */
export const MAX_BRAKE = 7.0; // m/s^2
/** 안전 감속 목표 (규칙기반 폴백·적합도 기준) */
export const COMFORT_BRAKE = 4.5;
/** 정지 시 유지해야 할 차간거리 (m) */
export const MIN_FOLLOW_GAP = 2.2;
/**
 * 충돌 판정 여유 (m).
 * 이게 없으면 정체 대기열이 범퍼를 맞대는 순간 시속 0km 짜리 "사고"가 난다.
 */
export const COLLISION_SLACK = 0.32;

export interface Car {
  id: number;
  laneId: number;
  spec: VehicleSpec;
  /** 경로상 위치 (차체 중심) */
  s: number;
  v: number;
  a: number;
  /** 태어난 시각 */
  bornAt: number;
  /** 사고 상태 */
  crashed: boolean;
  /** 견인까지 남은 시간 */
  towTimer: number;
  /** 사고 시 시각 연출용 랜덤 회전 (rad) */
  crashSpin: number;
  /** 이 차가 휘말린 사고의 연쇄 규모 (견인 수익 배율 근거) */
  crashChain: number;
  /** 통과 처리 완료 (경로 끝 도달) */
  done: boolean;
  /** 이번 통행 중 니어미스를 겪었는가 (통행료 ×3 · 재미설계 A1) */
  nearMissed: boolean;
  /** 니어미스 중복 집계 방지 쿨다운 */
  nearMissCooldown: number;

  /* --- 운전자(드라이버) 런타임 상태 --- */
  /** 반응 지연: 다음 판단까지 남은 시간 */
  thinkTimer: number;
  /** 마지막 판단 결과 [accelCmd, gate] */
  cmdA: number;
  cmdGate: number;
  /** 이번 접근에서 신호를 무시하기로 했는가 */
  ignoresRed: boolean;
  /** 정지 지속 시간 (교착 해소용) */
  stoppedFor: number;
  /** 교착 해소 강제 진행 남은 시간 */
  forceGo: number;
  /** 누적 |jerk| (적합도용) */
  jerkSum: number;
  /** 녹색인데 멈춰있던 시간 (적합도용) */
  greenIdle: number;
  /** 직전 프레임 가속도 (jerk 계산용) */
  prevA: number;
  /** 이 차가 쓰는 게놈 (몽타주에서 개체별로 다를 수 있음) */
  genomeIdx: number;
}

export function makeCar(
  id: number,
  laneId: number,
  spec: VehicleSpec,
  time: number,
  genomeIdx = 0,
): Car {
  return {
    id,
    laneId,
    spec,
    s: 0,
    v: spec.vmax * 0.6,
    a: 0,
    bornAt: time,
    crashed: false,
    towTimer: 0,
    crashSpin: 0,
    crashChain: 0,
    done: false,
    nearMissed: false,
    nearMissCooldown: 0,
    thinkTimer: 0,
    cmdA: 0,
    cmdGate: 0,
    ignoresRed: false,
    stoppedFor: 0,
    forceGo: 0,
    jerkSum: 0,
    greenIdle: 0,
    prevA: 0,
    genomeIdx,
  };
}
