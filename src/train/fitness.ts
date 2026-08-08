/**
 * 적합도 평가 — 헤드리스 에피소드 1회.
 * 게임과 완전히 같은 sim 코드를 쓴다 (렌더 의존 0).
 */
import { World } from '../sim/world';
import { CLEAN_TIER } from '../sim/driver';
import { TRAIN_STAGE } from '../data/stages';
import type { Genome } from '../sim/brain';

export interface EpisodeConfig {
  /** 시뮬 시간 (초) */
  seconds: number;
  /** 고정 타임스텝 */
  dt: number;
  /** 교통량 배율 */
  spawnMult: number;
  /** 신호 자동 주기 레벨 (1 = 8초 고정) */
  autoLevel: number;
}

export const DEFAULT_EPISODE: EpisodeConfig = {
  seconds: 45,
  dt: 1 / 60,
  spawnMult: 1.6,
  autoLevel: 1,
};

export interface EpisodeResult {
  fitness: number;
  passed: number;
  crashes: number;
  greenStalls: number;
  avgJerk: number;
  blocked: number;
}

export function runEpisode(genome: Genome, seed: number, cfg: EpisodeConfig): EpisodeResult {
  const world = new World({
    stage: TRAIN_STAGE,
    seed,
    tier: CLEAN_TIER,
    genomes: [genome],
    spawnMult: cfg.spawnMult,
    unlockLevel: 0, // 훈련은 세단만
    towTime: 8,
    autoLevel: cfg.autoLevel,
    maxCars: 40,
  });

  const steps = Math.round(cfg.seconds / cfg.dt);
  for (let i = 0; i < steps; i++) {
    world.tick(cfg.dt);
    world.events.length = 0; // 이벤트는 훈련에서 필요 없다
  }

  const s = world.stats;
  const avgJerk = s.jerkSamples > 0 ? s.jerkSum / s.jerkSamples : 0;
  const fitness =
    s.passed * 10 - s.crashes * 100 - s.greenStalls * 5 - avgJerk * 2 - s.blocked * 0.4;

  return {
    fitness,
    passed: s.passed,
    crashes: s.crashes,
    greenStalls: s.greenStalls,
    avgJerk,
    blocked: s.blocked,
  };
}

/** 여러 시드 평균 — 운으로 뽑히는 개체를 걸러낸다 */
export function evaluate(genome: Genome, seeds: number[], cfg: EpisodeConfig): EpisodeResult {
  let fitness = 0;
  let passed = 0;
  let crashes = 0;
  let greenStalls = 0;
  let avgJerk = 0;
  let blocked = 0;
  for (const seed of seeds) {
    const r = runEpisode(genome, seed, cfg);
    fitness += r.fitness;
    passed += r.passed;
    crashes += r.crashes;
    greenStalls += r.greenStalls;
    avgJerk += r.avgJerk;
    blocked += r.blocked;
  }
  const n = seeds.length;
  return {
    fitness: fitness / n,
    passed: passed / n,
    crashes: crashes / n,
    greenStalls: greenStalls / n,
    avgJerk: avgJerk / n,
    blocked: blocked / n,
  };
}
