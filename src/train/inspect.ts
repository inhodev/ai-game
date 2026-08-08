/**
 * 개발용 점검 도구 (렌더 없이 sim 만 돌려본다).
 *   npx tsx src/train/inspect.ts
 * 기하 전처리 결과, 규칙기반 폴백 주행, 랜덤 게놈 주행, 체크포인트 주행을 비교 출력한다.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STAGES } from '../data/stages';
import { getIntersection, World } from '../sim/world';
import { CLEAN_TIER, TIERS } from '../sim/driver';
import { genomeFromCheckpoint, randomGenome, type Genome } from '../sim/brain';
import { RNG } from '../core/rng';

const HERE = dirname(fileURLToPath(import.meta.url));
const CK = resolve(HERE, '../data/checkpoints');

function geometry(): void {
  for (const stage of STAGES) {
    const it = getIntersection(stage);
    const conflictCount = it.conflicts.reduce((s, c) => s + c.length, 0) / 2;
    const lens = it.lanes.map((l) => l.length);
    console.log(
      `\n[스테이지 ${stage.id}] ${stage.emoji} ${stage.name}\n` +
        `  차선 ${it.lanes.length}개 / 대기열 ${it.groups.size}개 / halfW ${it.halfW.toFixed(1)}m / extent ${it.extent.toFixed(1)}m\n` +
        `  conflict zone 쌍 ${conflictCount}개 / 경로길이 ${Math.min(...lens).toFixed(1)}~${Math.max(...lens).toFixed(1)}m\n` +
        `  페이즈: ${stage.phases.map((p) => p.name).join(' → ')}`,
    );
    const byTurn: Record<string, number> = {};
    for (const l of it.lanes) byTurn[l.turn] = (byTurn[l.turn] ?? 0) + 1;
    console.log(`  회전별 차선수: ${JSON.stringify(byTurn)}`);
  }
}

function episode(
  label: string,
  genome: Genome | null,
  stageId = 1,
  seconds = 60,
  tier = CLEAN_TIER,
  seeds = [424242],
): void {
  const stage = STAGES.find((s) => s.id === stageId)!;
  let P = 0, C = 0, CH = 0, ST = 0, BL = 0, J = 0, JS = 0;
  for (const seed of seeds) {
  const w = new World({
    stage,
    seed,
    tier,
    genomes: genome ? [genome] : [],
    spawnMult: 1.6,
    unlockLevel: 0,
    signalIQ: 1,
    maxCars: 40,
  });
  const dt = 1 / 60;
  for (let i = 0; i < seconds / dt; i++) {
    w.tick(dt);
    w.events.length = 0;
  }
  const s = w.stats;
  P += s.passed; C += s.crashes; CH += s.chainCrashes; ST += s.greenStalls;
  BL += s.blocked; J += s.jerkSum; JS += s.jerkSamples;
  }
  const n = seeds.length;
  console.log(
    `  ${label.padEnd(24)} 통과 ${(P/n).toFixed(0).padStart(3)}  사고 ${(C/n).toFixed(1).padStart(5)}` +
      `  연쇄 ${(CH/n).toFixed(1).padStart(4)}  정체 ${(ST/n).toFixed(1).padStart(4)}` +
      `  스폰막힘 ${(BL/n).toFixed(0).padStart(3)}  jerk ${(JS?J/JS:0).toFixed(3)}`,
  );
}

function main(): void {
  geometry();

  console.log('\n[주행 비교] 스테이지 1 · 60초 · 신호 8초 자동');
  episode('규칙기반 폴백', null);

  const rng = new RNG(7);
  episode('랜덤 게놈 #1', randomGenome(() => rng.gauss(), 0.8));
  episode('랜덤 게놈 #2', randomGenome(() => rng.gauss(), 0.8));

  const SEEDS = [424242, 777, 31337, 90210, 5150];

  console.log('\n[세대별 · 노이즈 없음(가중치 실력만)] 시드 5개 평균');
  for (const tier of TIERS) {
    const f = resolve(CK, `gen${String(tier.gen).padStart(3, '0')}.json`);
    if (!existsSync(f)) {
      console.log(`  ${`gen${tier.gen} (${tier.name})`.padEnd(24)} — 체크포인트 없음`);
      continue;
    }
    const g = genomeFromCheckpoint(JSON.parse(readFileSync(f, 'utf8')));
    episode(`gen${tier.gen} ${tier.name}`, g, 1, 60, CLEAN_TIER, SEEDS);
  }

  console.log('\n[세대별 · 게임과 동일한 티어 노이즈 적용] ★ 이게 플레이어가 보는 것');
  for (const tier of TIERS) {
    const f = resolve(CK, `gen${String(tier.gen).padStart(3, '0')}.json`);
    if (!existsSync(f)) continue;
    const g = genomeFromCheckpoint(JSON.parse(readFileSync(f, 'utf8')));
    episode(`gen${tier.gen} ${tier.name}`, g, 1, 60, tier, SEEDS);
  }

  for (const id of [1, 2, 3]) {
    const st = STAGES.find((x) => x.id === id)!;
    console.log(`\n[스테이지 ${id}] ${st.emoji} ${st.name} — 60초`);
    episode('규칙기반 폴백', null, id, 60, CLEAN_TIER, SEEDS.slice(0, 3));
    for (const tier of [TIERS[0], TIERS[4]]) {
      const f = resolve(CK, `gen${String(tier.gen).padStart(3, '0')}.json`);
      if (!existsSync(f)) continue;
      const g = genomeFromCheckpoint(JSON.parse(readFileSync(f, 'utf8')));
      episode(`gen${tier.gen} ${tier.name}`, g, id, 60, tier, SEEDS.slice(0, 3));
    }
  }
}

main();
