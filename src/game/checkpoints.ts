/**
 * 훈련 산출물(체크포인트) 로더.
 *
 * import.meta.glob 을 쓰면 파일이 하나도 없어도 빌드가 깨지지 않는다
 * → `npm run train` 을 아직 안 돌린 상태에서도 게임이 뜬다 (규칙기반 폴백 주행).
 */
import { GENOME_SIZE, type CheckpointFile } from '../sim/brain';
import { TIERS } from '../sim/driver';

const modules = import.meta.glob<CheckpointFile>('../data/checkpoints/gen*.json', {
  eager: true,
  import: 'default',
});

export interface Checkpoint {
  generation: number;
  label: string;
  fitness: number;
  passed: number;
  crashes: number;
  weights: Float64Array;
}

const byGen = new Map<number, Checkpoint>();

for (const raw of Object.values(modules)) {
  if (!raw || !Array.isArray(raw.weights) || raw.weights.length !== GENOME_SIZE) continue;
  byGen.set(raw.generation, {
    generation: raw.generation,
    label: raw.label ?? `${raw.generation}세대`,
    fitness: raw.fitness ?? 0,
    passed: raw.passed ?? 0,
    crashes: raw.crashes ?? 0,
    weights: Float64Array.from(raw.weights),
  });
}

export function hasCheckpoints(): boolean {
  return byGen.size > 0;
}

export function checkpointCount(): number {
  return byGen.size;
}

/** 운전학원 레벨 → 게놈. 해당 세대가 없으면 가장 가까운 하위 세대로 폴백 */
export function genomeForLevel(level: number): Float64Array | null {
  const lv = Math.max(0, Math.min(TIERS.length - 1, level));
  const want = TIERS[lv].gen;
  const exact = byGen.get(want);
  if (exact) return exact.weights;
  let best: Checkpoint | null = null;
  for (const c of byGen.values()) {
    if (c.generation > want) continue;
    if (!best || c.generation > best.generation) best = c;
  }
  if (best) return best.weights;
  const any = [...byGen.values()].sort((a, b) => a.generation - b.generation)[0];
  return any ? any.weights : null;
}

export function checkpointForLevel(level: number): Checkpoint | null {
  const lv = Math.max(0, Math.min(TIERS.length - 1, level));
  return byGen.get(TIERS[lv].gen) ?? null;
}

/** 몽타주에서 훑을 세대 목록 (오름차순) */
export function allCheckpoints(): Checkpoint[] {
  return [...byGen.values()].sort((a, b) => a.generation - b.generation);
}
