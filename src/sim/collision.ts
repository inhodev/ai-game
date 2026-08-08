/**
 * 충돌 판정.
 * 차량을 OBB 대신 경로상 점 2개(앞범퍼/뒷범퍼)의 원으로 근사한다.
 * 40~60대 규모에서는 브루트포스로 충분하다.
 */
import { COLLISION_SLACK, type Car } from './car';
import { poseAt, type Lane } from './lane';

export interface Bumper {
  car: Car;
  x: number;
  y: number;
  r: number;
}

export interface CollisionPair {
  a: Car;
  b: Car;
  x: number;
  y: number;
}

/**
 * 니어미스 판정 거리 (m).
 * 재미설계 A1 — 판정은 후하게, 연출은 요란하게.
 * "사고와 니어미스가 종이 한 장 차이"라는 긴장이 이 게임의 스킬 표현이다.
 */
export const NEAR_MISS_GAP = 1.35;

/** 재사용 버퍼 (GC 압박 제거) */
const bumpers: Bumper[] = [];

function dedup(list: CollisionPair[], a: Car, b: Car): boolean {
  for (let k = 0; k < list.length; k++) {
    const p = list[k];
    if ((p.a === a && p.b === b) || (p.a === b && p.b === a)) return true;
  }
  return false;
}

export function detectCollisions(
  lanes: Lane[],
  cars: Car[],
  out: CollisionPair[],
  nearMiss?: CollisionPair[],
): void {
  out.length = 0;
  if (nearMiss) nearMiss.length = 0;
  let n = 0;
  for (let i = 0; i < cars.length; i++) {
    const c = cars[i];
    if (c.done) continue;
    const lane = lanes[c.laneId];
    const r = Math.max(0.2, c.spec.width * 0.5 - COLLISION_SLACK * 0.5);
    const half = Math.max(0.1, c.spec.length * 0.5 - c.spec.width * 0.5 - COLLISION_SLACK * 0.5);
    for (let k = -1; k <= 1; k += 2) {
      const p = poseAt(lane, c.s + half * k);
      let b = bumpers[n];
      if (!b) {
        b = { car: c, x: 0, y: 0, r: 0 };
        bumpers[n] = b;
      }
      b.car = c;
      b.x = p.x;
      b.y = p.y;
      b.r = r;
      n++;
    }
  }

  for (let i = 0; i < n; i++) {
    const a = bumpers[i];
    for (let j = i + 1; j < n; j++) {
      const b = bumpers[j];
      if (a.car === b.car) continue;
      if (a.car.crashed && b.car.crashed) continue;
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const rr = a.r + b.r;
      const d2 = dx * dx + dy * dy;
      const hit = d2 <= rr * rr;

      if (!hit) {
        if (!nearMiss) continue;
        // 니어미스: 스치듯 지나갔는가.
        // 같은 대기열(줄서기)은 제외 — 나란히 서 있는 건 아슬아슬한 게 아니다.
        const near = rr + NEAR_MISS_GAP;
        if (d2 > near * near) continue;
        if (a.car.crashed || b.car.crashed) continue;
        if (a.car.v < 2.5 && b.car.v < 2.5) continue;
        const la = lanes[a.car.laneId];
        const lb = lanes[b.car.laneId];
        if (la.approachKey === lb.approachKey || la.dir === lb.dir) continue;
        if (dedup(nearMiss, a.car, b.car)) continue;
        nearMiss.push({ a: a.car, b: b.car, x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 });
        continue;
      }

      if (dedup(out, a.car, b.car)) continue;
      out.push({ a: a.car, b: b.car, x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 });
    }
  }
}
