/**
 * 티어 밸런스 측정 (재미설계 D3 가드레일).
 * "세대 N→N+1 에서 사고율 절반"이 지켜지는지, 그리고 수입이 0으로 수렴하지 않는지 본다.
 *   npx tsx src/train/tune.ts
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STAGES } from '../data/stages';
import { World } from '../sim/world';
import { TIERS } from '../sim/driver';
import { genomeFromCheckpoint } from '../sim/brain';
import { BASE_TOLL, BASE_TOW_FEE } from '../game/economy';

const CK = resolve(dirname(fileURLToPath(import.meta.url)), '../data/checkpoints');
const SEEDS = [424242, 777, 31337, 90210, 5150, 1234];
const SECONDS = 120;

console.log(`스테이지1 · ${SECONDS}초 · 시드 ${SEEDS.length}개 · 교통량 ×1.0(게임 시작값)\n`);
console.log('세대            통과   사고  사고/통과  니어미스   순수입(₩)  대기최대');

let prevRate = Infinity;
for (const tier of TIERS) {
  const f = resolve(CK, `gen${String(tier.gen).padStart(3, '0')}.json`);
  if (!existsSync(f)) continue;
  const g = genomeFromCheckpoint(JSON.parse(readFileSync(f, 'utf8')));
  let P = 0, C = 0, N = 0, Q = 0;
  for (const seed of SEEDS) {
    const w = new World({
      stage: STAGES[0], seed, tier, genomes: [g],
      spawnMult: 1, unlockLevel: 0, autoLevel: 0, towTime: 8, maxCars: 40,
    });
    // 수동 신호를 사람처럼: 8초마다 탭
    let t = 0;
    for (let i = 0; i < SECONDS * 60; i++) {
      t += 1 / 60;
      if (t >= 8) { w.tapSignal(); t = 0; }
      w.tick(1 / 60);
      w.events.length = 0;
      if (i % 60 === 0) {
        for (const d of ['N', 'E', 'S', 'W'] as const) Q = Math.max(Q, w.queueLength(d));
      }
    }
    P += w.stats.passed; C += w.stats.crashes; N += w.stats.nearMisses;
  }
  const n = SEEDS.length;
  const passed = P / n, crashes = C / n, near = N / n;
  const rate = passed > 0 ? crashes / passed : 9;
  const income = passed * BASE_TOLL + near * BASE_TOLL * 2 - crashes * BASE_TOW_FEE;
  // 둘 다 사실상 0이면(12분 시뮬에 사고 1건 수준) 비율 비교는 의미가 없다
  const bothZero = rate < 0.01 && prevRate < 0.01;
  const flag = bothZero || rate <= prevRate * 0.6 ? '✅' : rate < prevRate ? '△' : '❌';
  console.log(
    `gen${String(tier.gen).padEnd(4)} ${tier.name.padEnd(7)} ${passed.toFixed(0).padStart(4)}` +
    ` ${crashes.toFixed(1).padStart(6)} ${rate.toFixed(3).padStart(9)} ${flag}` +
    ` ${near.toFixed(1).padStart(6)} ${income.toFixed(0).padStart(11)} ${Q.toString().padStart(6)}`,
  );
  prevRate = rate;
}
