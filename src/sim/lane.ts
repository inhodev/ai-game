/**
 * 차선 = 진입로 → 교차로 통과 → 출구까지의 폴리라인.
 * 차는 이 경로 위에서 1차원 운동만 한다 (조향은 학습 대상이 아니다).
 *
 * 좌표계: 미터 단위 월드. x = 동쪽(+), y = 북쪽(+).
 *         렌더러가 화면 y 를 뒤집는다.
 */

export type Dir = 'N' | 'E' | 'S' | 'W';
export type Turn = 'left' | 'straight' | 'right';

export interface Pt {
  x: number;
  y: number;
}

export interface Pose {
  x: number;
  y: number;
  /** 라디안. 0 = 동쪽(+x), 반시계 양수 */
  heading: number;
}

export interface Lane {
  id: number;
  /** 어느 방향에서 진입하는가 (도로의 origin side) */
  dir: Dir;
  turn: Turn;
  /** 진입 차선 인덱스 (0 = 중앙선에 가장 가까운 안쪽 차선) */
  laneIndex: number;
  /** 같은 대기열을 공유하는 진입 차선 키 */
  approachKey: string;
  /** 나가는 방향 */
  exitDir: Dir;
  pts: Pt[];
  /** cum[i] = pts[0]..pts[i] 누적 거리 */
  cum: number[];
  length: number;
  /** 정지선까지의 호길이. 교차로 박스 앞으로 stopSetback 만큼 물러나 있다 */
  stopS: number;
  /** 교차로 박스에 실제로 진입하는 호길이 */
  boxS: number;
  /** 교차로 박스를 빠져나가는 호길이 */
  exitS: number;
}

export interface ConflictSpan {
  /** 상대 차선 id */
  other: number;
  /** 내 경로에서 겹치는 구간 */
  myS1: number;
  myS2: number;
  /** 상대 경로에서 겹치는 구간 */
  otherS1: number;
  otherS2: number;
}

/** 진입 방향(from) → 진행 벡터 */
export const TRAVEL: Record<Dir, Pt> = {
  S: { x: 0, y: 1 }, // 남쪽에서 와서 북쪽으로
  N: { x: 0, y: -1 },
  W: { x: 1, y: 0 },
  E: { x: -1, y: 0 },
};

/** 진행 벡터 기준 오른쪽 */
function right(d: Pt): Pt {
  return { x: d.y, y: -d.x };
}

function rotLeft(d: Pt): Pt {
  return { x: -d.y, y: d.x };
}

function rotRight(d: Pt): Pt {
  return { x: d.y, y: -d.x };
}

/** 진행 벡터 → 그 벡터로 진행 중인 차가 "빠져나가는 쪽"의 Dir 표기 */
function dirOfTravel(d: Pt): Dir {
  if (d.y > 0.5) return 'N';
  if (d.y < -0.5) return 'S';
  if (d.x > 0.5) return 'E';
  return 'W';
}

function turnedVec(d: Pt, turn: Turn): Pt {
  if (turn === 'left') return rotLeft(d);
  if (turn === 'right') return rotRight(d);
  return d;
}

export interface IntersectionSpec {
  /** 방향당 진입 차선 수 (= 편도 차선 수) */
  lanesIn: number;
  /** 차선 폭 (m) */
  laneWidth: number;
  /** 진입로 길이 (m) — 스폰 지점부터 정지선까지 */
  approachLength: number;
  /** 출구 길이 (m) */
  exitLength: number;
  /**
   * 정지선을 교차로 박스 앞으로 얼마나 물릴 것인가 (m).
   * 0 이면 정지선에 선 차의 앞범퍼가 교차 차선을 반쯤 물고 서게 된다
   * (= 좌회전 대기차와 물리적으로 겹쳐서 "AI 잘못이 아닌" 사고가 난다).
   * 실제 교차로도 같은 이유로 정지선을 물려 긋는다. 기본 3m.
   */
  stopSetback?: number;
  /** 차선 인덱스 → 허용 회전 */
  turnsForLane(index: number, lanesIn: number): Turn[];
}

/** 편도 1차선: 한 차선이 좌/직/우 전부 담당 */
export function turnsSingle(): Turn[] {
  return ['left', 'straight', 'right'];
}

/**
 * 편도 1차선 · 좌회전 없음 (스테이지 1).
 * 기획서상 좌회전 페이즈는 스테이지 2의 신규 요소다.
 * 편도 1차선에서 비보호 좌회전을 허용하면 좌회전 대기차 한 대가 접근로 전체를
 * 막아버려 교차로가 사실상 정지한다 — 스테이지 1은 "흐름"을 배우는 무대여야 한다.
 */
export function turnsNoLeft(): Turn[] {
  return ['straight', 'right'];
}

/** 편도 3차선: 0 = 좌회전 전용, 1 = 직진, 2 = 직진+우회전 */
export function turnsThree(index: number): Turn[] {
  if (index === 0) return ['left'];
  if (index === 1) return ['straight'];
  return ['straight', 'right'];
}

const DIRS: Dir[] = ['N', 'E', 'S', 'W'];

function add(a: Pt, b: Pt): Pt {
  return { x: a.x + b.x, y: a.y + b.y };
}
function scale(a: Pt, k: number): Pt {
  return { x: a.x * k, y: a.y * k };
}
function dot(a: Pt, b: Pt): number {
  return a.x * b.x + a.y * b.y;
}
function dist(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function quadBezier(p0: Pt, p1: Pt, p2: Pt, t: number): Pt {
  const u = 1 - t;
  return {
    x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
    y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
  };
}

/** 중복점 제거하며 폴리라인에 추가 */
function push(pts: Pt[], p: Pt): void {
  const last = pts[pts.length - 1];
  if (last && dist(last, p) < 1e-4) return;
  pts.push(p);
}

export interface Intersection {
  lanes: Lane[];
  /** 교차로 박스 half-size (m) */
  halfW: number;
  spec: IntersectionSpec;
  /** 월드 반경 (렌더 카메라 계산용) */
  extent: number;
  /** laneId → 충돌 구간 목록 */
  conflicts: ConflictSpan[][];
  /** approachKey → 해당 대기열을 공유하는 차선 id 목록 */
  groups: Map<string, number[]>;
  byDir: Record<Dir, Lane[]>;
}

/**
 * 교차로 기하 생성.
 * 회전 경로는 정지선 지점 P0 과 출구 지점 P2 사이의 2차 베지어로 만든다.
 * 제어점 P1 은 두 직선의 교점이므로 항상 접선이 맞아떨어진다.
 */
export function buildIntersection(spec: IntersectionSpec): Intersection {
  const { lanesIn: n, laneWidth: w, approachLength, exitLength } = spec;
  const setback = spec.stopSetback ?? 3;
  const halfW = n * w;
  const lanes: Lane[] = [];
  let id = 0;

  for (const from of DIRS) {
    const d = TRAVEL[from];
    const r = right(d);
    for (let i = 0; i < n; i++) {
      const offIn = (i + 0.5) * w;
      const start = add(scale(d, -(halfW + approachLength)), scale(r, offIn));
      const p0 = add(scale(d, -halfW), scale(r, offIn));

      for (const turn of spec.turnsForLane(i, n)) {
        const d2 = turnedVec(d, turn);
        const r2 = right(d2);
        const j = turn === 'left' ? 0 : turn === 'right' ? n - 1 : i;
        const offOut = (j + 0.5) * w;
        const p2 = add(scale(d2, halfW), scale(r2, offOut));
        const end = add(scale(d2, halfW + exitLength), scale(r2, offOut));

        // P1 = 진입 직선과 출구 직선의 교점
        const t = dot({ x: p2.x - p0.x, y: p2.y - p0.y }, d);
        const p1 = add(p0, scale(d, t));

        const pts: Pt[] = [];
        push(pts, start);
        push(pts, p0);
        const straightish = turn === 'straight';
        const segs = straightish ? 1 : 16;
        for (let k = 1; k <= segs; k++) {
          push(pts, quadBezier(p0, p1, p2, k / segs));
        }
        push(pts, end);

        const cum = [0];
        for (let k = 1; k < pts.length; k++) {
          cum.push(cum[k - 1] + dist(pts[k - 1], pts[k]));
        }
        const length = cum[cum.length - 1];
        // p0 은 pts[1] 이다 (start 와 겹치지 않는 한)
        const boxS = cum[1];
        const stopS = Math.max(1, boxS - setback);
        const exitS = length - exitLength;

        lanes.push({
          id: id++,
          dir: from,
          turn,
          laneIndex: i,
          approachKey: `${from}:${i}`,
          exitDir: dirOfTravel(d2),
          pts,
          cum,
          length,
          stopS,
          boxS,
          exitS,
        });
      }
    }
  }

  const groups = new Map<string, number[]>();
  for (const l of lanes) {
    const arr = groups.get(l.approachKey);
    if (arr) arr.push(l.id);
    else groups.set(l.approachKey, [l.id]);
  }

  const byDir = { N: [], E: [], S: [], W: [] } as Record<Dir, Lane[]>;
  for (const l of lanes) byDir[l.dir].push(l);

  const conflicts = computeConflicts(lanes, halfW);

  return {
    lanes,
    halfW,
    spec,
    extent: halfW + approachLength,
    conflicts,
    groups,
    byDir,
  };
}

/**
 * conflict zone 전처리.
 * 서로 다른 대기열에서 온 차선 쌍에 대해, 교차로 구간을 촘촘히 샘플링해
 * 임계거리 안으로 접근하는 (sA, sB) 범위를 하나의 박스로 묶는다.
 */
const CONFLICT_THRESHOLD = 3.0; // m
const SAMPLE_STEP = 0.5; // m

function computeConflicts(lanes: Lane[], halfW: number): ConflictSpan[][] {
  const out: ConflictSpan[][] = lanes.map(() => []);
  // 교차로 구간만 샘플링 (정지선 ~ 출구 직후)
  const samples = lanes.map((l) => {
    const from = l.boxS;
    const to = Math.min(l.length, l.exitS + halfW * 0.5);
    const arr: { s: number; p: Pt }[] = [];
    for (let s = from; s <= to; s += SAMPLE_STEP) arr.push({ s, p: poseAt(l, s) });
    return arr;
  });

  for (let a = 0; a < lanes.length; a++) {
    for (let b = a + 1; b < lanes.length; b++) {
      const la = lanes[a];
      const lb = lanes[b];
      // 같은 대기열(같은 진입 차선)에서 갈라지는 차선끼리는 충돌이 아니라 같은 줄이다
      if (la.approachKey === lb.approachKey) continue;
      // 같은 방향에서 온 차선끼리는 나란히 달릴 뿐 (교차 없음)
      if (la.dir === lb.dir) continue;

      let aMin = Infinity;
      let aMax = -Infinity;
      let bMin = Infinity;
      let bMax = -Infinity;
      const sa = samples[a];
      const sb = samples[b];
      for (let i = 0; i < sa.length; i++) {
        for (let k = 0; k < sb.length; k++) {
          if (dist(sa[i].p, sb[k].p) < CONFLICT_THRESHOLD) {
            if (sa[i].s < aMin) aMin = sa[i].s;
            if (sa[i].s > aMax) aMax = sa[i].s;
            if (sb[k].s < bMin) bMin = sb[k].s;
            if (sb[k].s > bMax) bMax = sb[k].s;
          }
        }
      }
      if (aMin === Infinity) continue;
      out[a].push({ other: b, myS1: aMin, myS2: aMax, otherS1: bMin, otherS2: bMax });
      out[b].push({ other: a, myS1: bMin, myS2: bMax, otherS1: aMin, otherS2: aMax });
    }
  }
  return out;
}

/** 호길이 s 에서의 위치·헤딩 */
export function poseAt(lane: Lane, s: number): Pose {
  const { pts, cum, length } = lane;
  const sc = Math.max(0, Math.min(length, s));
  // 이진 탐색
  let lo = 0;
  let hi = cum.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= sc) lo = mid;
    else hi = mid;
  }
  const seg = cum[hi] - cum[lo];
  const t = seg > 1e-6 ? (sc - cum[lo]) / seg : 0;
  const a = pts[lo];
  const b = pts[hi];
  const x = a.x + (b.x - a.x) * t;
  const y = a.y + (b.y - a.y) * t;
  // s 가 경로 끝을 넘어가면 마지막 방향으로 외삽 (퇴장 애니메이션용)
  const over = s - length;
  const heading = Math.atan2(b.y - a.y, b.x - a.x);
  if (over > 0) {
    return { x: x + Math.cos(heading) * over, y: y + Math.sin(heading) * over, heading };
  }
  return { x, y, heading };
}
