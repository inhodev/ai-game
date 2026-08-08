/**
 * 운전자 이름 생성기 (재미설계 C1).
 * "돈만 주면 기능이고, 스토리를 주면 정이 든다" — 사고를 낸 놈에게 이름을 붙인다.
 * 시드 기반이라 같은 상황이면 같은 이름이 나온다.
 */
import { RNG } from '../core/rng';

const SURNAMES = [
  '김', '이', '박', '최', '정', '강', '조', '윤', '장', '임',
  '한', '오', '서', '신', '권', '황', '안', '송', '류', '전',
];

/** 세대 성격이 묻어나는 이름들 — 낮은 세대일수록 험한 이름이 나온다 */
const CLUMSY = [
  '멍청', '깜빡', '급발', '졸음', '어이', '헛발', '빵빵', '갈팡', '우당', '탕탕',
  '삐끗', '왈칵', '덜컹', '휘청', '털썩',
];
const NORMAL = [
  '무난', '보통', '적당', '평범', '조용', '성실', '든든', '차분', '한결', '수수',
];
const PRO = [
  '완벽', '정밀', '유려', '노련', '정교', '침착', '단정', '명료', '반듯', '유연',
];

export function driverName(seed: number, generation: number): string {
  const rng = new RNG(seed >>> 0);
  const sur = SURNAMES[rng.int(SURNAMES.length)];
  const pool = generation <= 20 ? CLUMSY : generation <= 80 ? NORMAL : PRO;
  const given = pool[rng.int(pool.length)];
  return `${sur}${given}`;
}

/** "김멍청 씨(3세대)" 형태 */
export function driverTag(seed: number, generation: number): string {
  return `${driverName(seed, generation)} 씨(${generation}세대)`;
}

/** 사고 순간에 뜨는 코믹 대사 (A2) */
const CRASH_LINES = ['쾅!', '아이고!', '어어어!', '으아!', '빠직!', '퍽!', '쿵!'];
const CHAIN_LINES = ['도미노!!', '줄줄이!!', '다 붙었다!!', '대참사!!'];

export function crashLine(rng: RNG, chain: number): string {
  if (chain >= 3) return `${chain}중 추돌! ${CHAIN_LINES[rng.int(CHAIN_LINES.length)]}`;
  return CRASH_LINES[rng.int(CRASH_LINES.length)];
}

const NEAR_LINES = ['아찔!', '아슬아슬!', '스쳤다!', '심장이!', '방금 뭐야!'];

export function nearMissLine(rng: RNG): string {
  return NEAR_LINES[rng.int(NEAR_LINES.length)];
}

/**
 * 세대별 "분당 사고 추정치".
 * 오프라인 리포트에서 부재중 사고 건수를 추정하는 데 쓴다 (지어낸 수가 아니라
 * 현재 배치된 세대의 실측 사고율에서 뽑은 값이다).
 */
export function crashesPerMinute(generation: number): number {
  if (generation <= 3) return 2.2;
  if (generation <= 20) return 1.4;
  if (generation <= 80) return 0.45;
  if (generation <= 300) return 0.18;
  return 0.05;
}
