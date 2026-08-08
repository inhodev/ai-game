/**
 * 초소형 MLP: 7 → 8(tanh) → 2(tanh)
 * 출력: [가속도 명령(-1..1), 진입 의지 gate(-1..1)]
 *
 * 가중치 벡터 길이 = 7*8 + 8 + 8*2 + 2 = 82
 * 게임과 트레이너가 정확히 같은 코드를 쓴다.
 */

export const N_IN = 7;
export const N_HID = 8;
export const N_OUT = 2;
export const GENOME_SIZE = N_IN * N_HID + N_HID + N_HID * N_OUT + N_OUT; // 82

const O_W1 = 0;
const O_B1 = O_W1 + N_IN * N_HID; // 56
const O_W2 = O_B1 + N_HID; // 64
const O_B2 = O_W2 + N_HID * N_OUT; // 80

export type Genome = Float64Array | number[];

/** 은닉층 임시 버퍼 (할당 없는 forward) */
const hidden = new Float64Array(N_HID);

export function forward(w: Genome, input: ArrayLike<number>, out: Float64Array): void {
  for (let h = 0; h < N_HID; h++) {
    let sum = w[O_B1 + h];
    const base = O_W1 + h * N_IN;
    for (let i = 0; i < N_IN; i++) sum += w[base + i] * input[i];
    hidden[h] = Math.tanh(sum);
  }
  for (let o = 0; o < N_OUT; o++) {
    let sum = w[O_B2 + o];
    const base = O_W2 + o * N_HID;
    for (let h = 0; h < N_HID; h++) sum += w[base + h] * hidden[h];
    out[o] = Math.tanh(sum);
  }
}

export function randomGenome(rand: () => number, sigma = 0.8): Float64Array {
  const g = new Float64Array(GENOME_SIZE);
  for (let i = 0; i < GENOME_SIZE; i++) g[i] = rand() * sigma;
  return g;
}

export function cloneGenome(g: Genome): Float64Array {
  const out = new Float64Array(GENOME_SIZE);
  for (let i = 0; i < GENOME_SIZE; i++) out[i] = g[i];
  return out;
}

/** 두 게놈 선형 보간 — 몽타주에서 세대 사이를 부드럽게 넘길 때 쓴다 */
export function lerpGenome(a: Genome, b: Genome, t: number): Float64Array {
  const out = new Float64Array(GENOME_SIZE);
  for (let i = 0; i < GENOME_SIZE; i++) out[i] = a[i] + (b[i] - a[i]) * t;
  return out;
}

export interface CheckpointFile {
  generation: number;
  label: string;
  fitness: number;
  passed: number;
  crashes: number;
  weights: number[];
}

export function genomeFromCheckpoint(c: CheckpointFile): Float64Array {
  if (!c || !Array.isArray(c.weights) || c.weights.length !== GENOME_SIZE) {
    throw new Error(`체크포인트 가중치 길이 불일치: ${c?.weights?.length} != ${GENOME_SIZE}`);
  }
  return Float64Array.from(c.weights);
}
