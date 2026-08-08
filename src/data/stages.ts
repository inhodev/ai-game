/**
 * 무대(스테이지) 정의.
 * 본선(48h)에서 현장 주제에 맞춰 무대를 재조합할 수 있도록 전부 데이터로 뺐다.
 */
import type { Dir, IntersectionSpec, Turn } from '../sim/lane';
import { turnsSingle, turnsThree } from '../sim/lane';
import type { PhaseDef } from '../sim/signals';

export interface StageTheme {
  ground: number;
  groundAlt: number;
  asphalt: number;
  asphaltDark: number;
  line: number;
  sidewalk: number;
  prop: number[];
  /**
   * 지면에 깔 타일 에셋 이름. null 이면 단색.
   * 무대마다 지면이 다르므로(잔디 동네 / 포장 도시 / 어두운 시뮬레이터)
   * 있는 타일을 전부 깔면 도시가 잔디밭이 된다 — 반드시 무대별로 고른다.
   */
  groundTile: string | null;
  /** 소품 스프라이트 틴트 (몽타주처럼 어두운 무대용). 없으면 원색 그대로 */
  propTint?: number;
}

export interface StageDef {
  id: number;
  emoji: string;
  name: string;
  subtitle: string;
  intersection: IntersectionSpec;
  phases: PhaseDef[];
  /** 방향당 기본 스폰 레이트 (대/초) */
  baseRate: number;
  dirWeights: Record<Dir, number>;
  turnWeights: Record<Turn, number>;
  /** 클리어 목표 금액 */
  goal: number;
  /** 잠금 티저 무대 */
  locked: boolean;
  teaserAsset?: string;
  theme: StageTheme;
  /** 이 무대에서 최소 보장되는 차종 해금 레벨 */
  minUnlock: number;
  /** 신호가 없는 무대(로터리) — 오직 양보 판단만으로 굴러간다 */
  noSignals?: boolean;
}

const ALL_TURNS: Turn[] = ['left', 'straight', 'right'];

export const STAGES: StageDef[] = [
  {
    id: 1,
    emoji: '🏘️',
    name: '동네 삼거리',
    subtitle: 'T자 삼거리 · 편도 1차선',
    intersection: {
      lanesIn: 1,
      laneWidth: 3.6,
      approachLength: 34,
      exitLength: 12,
      stopSetback: 3.5,
      // 북쪽 도로가 없는 T자. 없는 방향으로 가는 회전은 빌더가 알아서 걸러낸다.
      arms: ['E', 'S', 'W'],
      turnsForLane: () => turnsSingle(),
    },
    // 좌회전은 전부 보호 페이즈로 뺀다 — 편도 1차선에서 비보호 좌회전을
    // 허용하면 좌회전 대기차 한 대가 접근로 전체를 막아 버린다.
    phases: [
      { name: '동서 직진', dirs: ['E', 'W'], turns: ['straight', 'right'] },
      { name: '동서 좌회전', dirs: ['E', 'W'], turns: ['left'] },
      { name: '남측 진입', dirs: ['S'], turns: ALL_TURNS },
    ],
    // A5: 첫 화면부터 차가 북적여야 한다 (기존 0.34 → +30%).
    // 더 올리면(0.48) 밀도에 민감한 GEN20 티어의 사고율이 GEN3 대비 25%밖에
    // 안 줄어 D3 사다리(절반 이하)가 깨진다 — 실측으로 0.44 가 상한이었다.
    baseRate: 0.44,
    dirWeights: { N: 1, S: 1, E: 0.9, W: 0.9 },
    turnWeights: { straight: 0.7, right: 0.3, left: 0 },
    goal: 50_000,
    locked: false,
    minUnlock: 0,
    theme: {
      ground: 0x7ed957,
      groundAlt: 0x6dc94a,
      asphalt: 0x4a4e58,
      asphaltDark: 0x3d414a,
      line: 0xf2f4f8,
      sidewalk: 0xc9cdd6,
      prop: [0xff9e45, 0x4dd0e1, 0xffd740, 0x81c784],
      groundTile: 'tile_grass',
    },
  },
  {
    id: 2,
    emoji: '🏙️',
    name: '강남 사거리',
    subtitle: '편도 3차선 · 좌회전 전용',
    intersection: {
      lanesIn: 3,
      laneWidth: 3.4,
      approachLength: 32,
      exitLength: 12,
      turnsForLane: (i) => turnsThree(i),
    },
    phases: [
      { name: '남북 직진', dirs: ['N', 'S'], turns: ['straight', 'right'] },
      { name: '남북 좌회전', dirs: ['N', 'S'], turns: ['left'] },
      { name: '동서 직진', dirs: ['E', 'W'], turns: ['straight', 'right'] },
      { name: '동서 좌회전', dirs: ['E', 'W'], turns: ['left'] },
    ],
    baseRate: 0.62,
    dirWeights: { N: 1, S: 1, E: 1, W: 1 },
    turnWeights: { straight: 0.58, right: 0.24, left: 0.18 },
    goal: 1_000_000,
    locked: false,
    minUnlock: 2,
    theme: {
      ground: 0x9aa4b2,
      groundAlt: 0x8b95a4,
      asphalt: 0x41454e,
      asphaltDark: 0x33363d,
      line: 0xf8fafc,
      sidewalk: 0xb9c0cc,
      prop: [0x546e7a, 0x78909c, 0x455a64, 0x90a4ae],
      groundTile: 'tile_sidewalk',
    },
  },
  {
    id: 3,
    emoji: '🔄',
    name: '회전교차로',
    subtitle: '신호 없음 · 양보 판단이 전부',
    intersection: {
      lanesIn: 1,
      laneWidth: 4.0,
      approachLength: 26,
      exitLength: 10,
      // 양보선은 링 차선 바깥에 그어야 한다.
      // 링 중심선 13m + 차선 반폭 2m + 차체 반길이 2.3m + 여유 = 최소 7m 물림.
      // (십자로의 stopSetback 과 같은 이유 — 대기차가 교차 차선을 물면
      //  "AI 잘못이 아닌" 사고가 구조적으로 발생한다)
      stopSetback: 7.5,
      roundabout: { radius: 13 },
      turnsForLane: () => turnsSingle(),
    },
    // 신호가 없다. 페이즈는 형식상 하나만 두고 Signals 가 항상 초록을 돌려준다.
    phases: [{ name: '상시 통행', dirs: ['N', 'E', 'S', 'W'], turns: ALL_TURNS }],
    noSignals: true,
    baseRate: 0.5,
    dirWeights: { N: 1, S: 1, E: 1, W: 1 },
    turnWeights: { straight: 0.5, right: 0.28, left: 0.22 },
    goal: 8_000_000,
    /**
     * ⚠️ 아직 잠금.
     * 링 합류(gap acceptance) 모델이 미완이라 **규칙기반 운전자조차 분당 5회** 사고를 낸다.
     * 그 상태로 열면 사고가 "AI가 멍청해서"가 아니라 "모델이 부족해서" 나는 것이 되어
     * 이 게임의 전제와 AI 활용 문서의 정직성이 함께 무너진다.
     * 합류 모델을 마치면 이 플래그만 false 로 내리면 된다.
     */
    locked: true,
    teaserAsset: 'teaser_airport',
    minUnlock: 3,
    theme: {
      ground: 0x74c46b,
      groundAlt: 0x66b45e,
      asphalt: 0x474b55,
      asphaltDark: 0x3a3e47,
      line: 0xf2f4f8,
      sidewalk: 0xc4c9d2,
      prop: [0xff9e45, 0x4dd0e1, 0xffd740, 0x81c784],
      groundTile: 'tile_grass',
    },
  },
  {
    id: 4,
    emoji: '🚂',
    name: '오거리 + 철길',
    subtitle: '5방향 · 주기적으로 기차가 지나간다',
    intersection: {
      lanesIn: 2,
      laneWidth: 3.4,
      approachLength: 30,
      exitLength: 12,
      turnsForLane: (i) => (i === 0 ? ['left', 'straight'] : ['straight', 'right']),
    },
    phases: [
      { name: '남북', dirs: ['N', 'S'], turns: ALL_TURNS },
      { name: '동서', dirs: ['E', 'W'], turns: ALL_TURNS },
    ],
    baseRate: 0.7,
    dirWeights: { N: 1, S: 1, E: 1, W: 1 },
    turnWeights: { straight: 0.6, right: 0.24, left: 0.16 },
    goal: 60_000_000,
    locked: true,
    teaserAsset: 'teaser_airport',
    minUnlock: 4,
    theme: {
      ground: 0x36405a,
      groundAlt: 0x2e3750,
      asphalt: 0x2b2f38,
      asphaltDark: 0x22252c,
      line: 0xffd740,
      sidewalk: 0x4a5570,
      prop: [0x3f5170, 0x2f3d57, 0x506a8f, 0x24304a],
      groundTile: null,
      propTint: 0x5b7bb0,
    },
  },
  {
    id: 5,
    emoji: '🌉',
    name: '고가 인터체인지',
    subtitle: '위아래로 겹치는 2층 도로',
    intersection: {
      lanesIn: 2,
      laneWidth: 3.4,
      approachLength: 30,
      exitLength: 12,
      turnsForLane: (i) => (i === 0 ? ['left', 'straight'] : ['straight', 'right']),
    },
    phases: [
      { name: '남북', dirs: ['N', 'S'], turns: ALL_TURNS },
      { name: '동서', dirs: ['E', 'W'], turns: ALL_TURNS },
    ],
    baseRate: 0.8,
    dirWeights: { N: 1, S: 1, E: 1, W: 1 },
    turnWeights: { straight: 0.66, right: 0.2, left: 0.14 },
    goal: 400_000_000,
    locked: true,
    teaserAsset: 'teaser_airport',
    minUnlock: 5,
    theme: {
      ground: 0x2c3348,
      groundAlt: 0x252b3e,
      asphalt: 0x2b2f38,
      asphaltDark: 0x22252c,
      line: 0x69f0ae,
      sidewalk: 0x3f4864,
      prop: [0x35486b, 0x2a3a54, 0x46608c, 0x1f2a42],
      groundTile: null,
      propTint: 0x5b7bb0,
    },
  },
];

export function stageById(id: number): StageDef {
  return STAGES.find((s) => s.id === id) ?? STAGES[0];
}

/** 훈련은 항상 스테이지 1 기하로 한다 (결정론 + 가장 빡센 좁은 교차로) */
export const TRAIN_STAGE = STAGES[0];
