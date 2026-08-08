/**
 * 유전 알고리즘 훈련 (헤드리스).
 *
 *   npm run train                    # 기본: pop 80 / 1000세대
 *   npm run train -- --gens 200      # 짧게
 *   npm run train:quick              # 파이프라인 점검용
 *
 * 산출물:
 *   src/data/checkpoints/gen003.json … gen1000.json
 *   src/data/checkpoints/train-log.csv   (학습 곡선 그래프용)
 *
 * sim 은 시드 RNG 만 쓰므로 같은 인자 = 같은 결과 (재현성 = 문서 신뢰성).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RNG } from '../core/rng';
import { cloneGenome, GENOME_SIZE, randomGenome, type Genome } from '../sim/brain';
import { TIERS } from '../sim/driver';
import { DEFAULT_EPISODE, evaluate, type EpisodeConfig, type EpisodeResult } from './fitness';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = resolve(HERE, '../data/checkpoints');

interface Args {
  pop: number;
  gens: number;
  secs: number;
  seed: number;
  eliteFrac: number;
  mutSigma: number;
  mutProb: number;
  seedsPerGen: number;
  spawnMult: number;
}

function parseArgs(): Args {
  const a: Args = {
    pop: 80,
    gens: 1000,
    secs: 45,
    seed: 20260808,
    eliteFrac: 0.2,
    mutSigma: 0.15,
    mutProb: 0.1,
    seedsPerGen: 2,
    spawnMult: DEFAULT_EPISODE.spawnMult,
  };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i].replace(/^--/, '');
    const val = argv[i + 1];
    if (val === undefined || val.startsWith('--')) continue;
    switch (key) {
      case 'pop': a.pop = +val; i++; break;
      case 'gens': a.gens = +val; i++; break;
      case 'secs': a.secs = +val; i++; break;
      case 'seed': a.seed = +val; i++; break;
      case 'elite': a.eliteFrac = +val; i++; break;
      case 'sigma': a.mutSigma = +val; i++; break;
      case 'mutprob': a.mutProb = +val; i++; break;
      case 'seeds': a.seedsPerGen = +val; i++; break;
      case 'traffic': a.spawnMult = +val; i++; break;
      default: break;
    }
  }
  return a;
}

/** 체크포인트를 뜰 세대 (기술명세 §4) */
const CHECKPOINT_GENS = TIERS.map((t) => t.gen); // [3, 20, 80, 300, 1000]

/** 체크포인트 개체가 최소한 이만큼은 통행시켜야 무대에 올릴 수 있다 */
const MIN_PASSED_FOR_CHECKPOINT = 12;

/**
 * 체크포인트 감사(audit) 시드.
 * 세대마다 평가 시드가 다르면 gen20 과 gen80 의 적합도를 비교할 수 없다.
 * 체크포인트를 뜰 때만은 모든 세대가 이 고정 시드 세트로 다시 평가받는다
 * → 저장된 세대들이 같은 자로 잰 값이 되고, 학습 곡선이 실제로 단조롭게 보인다.
 */
const AUDIT_SEEDS = [11_000_1, 22_000_2, 33_000_3, 44_000_4];
/** 감사 대상: 그 세대 상위 N개 (전수 평가는 낭비) */
const AUDIT_TOP_N = 24;

function checkpointName(gen: number): string {
  return `gen${String(gen).padStart(3, '0')}.json`;
}

function tournament(rng: RNG, scores: number[], k = 3): number {
  let best = rng.int(scores.length);
  for (let i = 1; i < k; i++) {
    const c = rng.int(scores.length);
    if (scores[c] > scores[best]) best = c;
  }
  return best;
}

function crossover(rng: RNG, a: Genome, b: Genome): Float64Array {
  const out = new Float64Array(GENOME_SIZE);
  for (let i = 0; i < GENOME_SIZE; i++) out[i] = rng.bool() ? a[i] : b[i];
  return out;
}

function mutate(rng: RNG, g: Float64Array, sigma: number, prob: number): void {
  for (let i = 0; i < GENOME_SIZE; i++) {
    if (rng.next() < prob) g[i] += rng.gauss() * sigma;
  }
}

function fmt(n: number, d = 1): string {
  return n.toFixed(d);
}

async function main(): Promise<void> {
  const args = parseArgs();
  const cfg: EpisodeConfig = {
    ...DEFAULT_EPISODE,
    seconds: args.secs,
    spawnMult: args.spawnMult,
  };

  mkdirSync(OUT_DIR, { recursive: true });

  const rng = new RNG(args.seed);
  let population: Float64Array[] = [];
  for (let i = 0; i < args.pop; i++) population.push(randomGenome(() => rng.gauss(), 0.8));

  const eliteCount = Math.max(2, Math.round(args.pop * args.eliteFrac));
  const log: string[] = [
    'generation,best_fitness,mean_fitness,best_passed,best_crashes,best_green_stalls,best_avg_jerk',
  ];

  const t0 = Date.now();
  let bestEver: { g: Float64Array; r: EpisodeResult } | null = null;

  for (let gen = 1; gen <= args.gens; gen++) {
    // 세대마다 시드를 바꾸되, 그 세대 안에서는 모든 개체가 같은 시드를 쓴다 (공정 비교)
    const seeds: number[] = [];
    for (let s = 0; s < args.seedsPerGen; s++) seeds.push(args.seed + gen * 7919 + s * 104729);

    const results: EpisodeResult[] = new Array(args.pop);
    const scores: number[] = new Array(args.pop);
    for (let i = 0; i < args.pop; i++) {
      const r = evaluate(population[i], seeds, cfg);
      results[i] = r;
      scores[i] = r.fitness;
    }

    const order = scores.map((_, i) => i).sort((x, y) => scores[y] - scores[x]);
    const bestIdx = order[0];
    const best = results[bestIdx];
    const mean = scores.reduce((s, v) => s + v, 0) / args.pop;

    log.push(
      [
        gen,
        fmt(best.fitness, 2),
        fmt(mean, 2),
        fmt(best.passed, 1),
        fmt(best.crashes, 2),
        fmt(best.greenStalls, 2),
        fmt(best.avgJerk, 4),
      ].join(','),
    );

    if (!bestEver || best.fitness > bestEver.r.fitness) {
      bestEver = { g: cloneGenome(population[bestIdx]), r: best };
    }

    if (gen % 10 === 0 || gen <= 5 || CHECKPOINT_GENS.includes(gen)) {
      const el = ((Date.now() - t0) / 1000).toFixed(0);
      process.stdout.write(
        `[gen ${String(gen).padStart(4)}] best ${fmt(best.fitness, 1).padStart(8)} ` +
          `mean ${fmt(mean, 1).padStart(8)} | 통과 ${fmt(best.passed, 0).padStart(3)} ` +
          `사고 ${fmt(best.crashes, 1).padStart(5)} 정체 ${fmt(best.greenStalls, 1).padStart(5)} ` +
          `jerk ${fmt(best.avgJerk, 3)} | ${el}s\n`,
      );
    }

    if (CHECKPOINT_GENS.includes(gen)) {
      const tier = TIERS.find((t) => t.gen === gen);
      // 체크포인트는 "그 세대에서 실제로 차를 통행시킨 개체 중 최고 적합도"를 저장한다.
      // 초기 세대의 최고 적합도 개체는 아예 출발하지 않는 쪽이 유리할 때가 있는데,
      // 그런 가중치는 무대에 올릴 수 없다 (교차로가 텅 빈다).
      const auditPool = order.slice(0, Math.min(AUDIT_TOP_N, order.length));
      const audited = auditPool.map((i) => ({ i, r: evaluate(population[i], AUDIT_SEEDS, cfg) }));
      audited.sort((a, b) => b.r.fitness - a.r.fitness);
      let pick = audited.find((a) => a.r.passed >= MIN_PASSED_FOR_CHECKPOINT);
      if (!pick) pick = audited.reduce((a, b) => (b.r.passed > a.r.passed ? b : a), audited[0]);
      const ckIdx = pick.i;
      const ck = pick.r;
      const file = {
        generation: gen,
        label: tier?.name ?? `${gen}세대`,
        fitness: +ck.fitness.toFixed(3),
        passed: +ck.passed.toFixed(2),
        crashes: +ck.crashes.toFixed(2),
        greenStalls: +ck.greenStalls.toFixed(2),
        avgJerk: +ck.avgJerk.toFixed(4),
        /** 그 세대 전체의 최고 적합도 (학습 곡선과 대조용) */
        generationBestFitness: +best.fitness.toFixed(3),
        selectedByThroughput: ckIdx !== bestIdx,
        auditSeeds: AUDIT_SEEDS,
        trainedAt: new Date().toISOString(),
        config: { pop: args.pop, seconds: cfg.seconds, spawnMult: cfg.spawnMult, seed: args.seed },
        weights: Array.from(population[ckIdx], (v) => +v.toFixed(6)),
      };
      writeFileSync(resolve(OUT_DIR, checkpointName(gen)), JSON.stringify(file), 'utf8');
      process.stdout.write(`  ↳ 체크포인트 저장: ${checkpointName(gen)}\n`);
      writeFileSync(resolve(OUT_DIR, 'train-log.csv'), log.join('\n'), 'utf8');
    }

    if (gen === args.gens) break;

    // --- 다음 세대 ---
    const next: Float64Array[] = [];
    for (let i = 0; i < eliteCount; i++) next.push(cloneGenome(population[order[i]]));
    while (next.length < args.pop) {
      const pa = population[tournament(rng, scores)];
      const pb = population[tournament(rng, scores)];
      const child = crossover(rng, pa, pb);
      mutate(rng, child, args.mutSigma, args.mutProb);
      next.push(child);
    }
    population = next;
  }

  writeFileSync(resolve(OUT_DIR, 'train-log.csv'), log.join('\n'), 'utf8');
  const el = ((Date.now() - t0) / 1000).toFixed(1);
  process.stdout.write(
    `\n완료. ${args.gens}세대 / 개체 ${args.pop} / ${el}s\n` +
      `최고 적합도 ${bestEver ? fmt(bestEver.r.fitness, 2) : '-'}\n` +
      `산출물: ${OUT_DIR}\n`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
