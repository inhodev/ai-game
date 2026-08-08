/**
 * props25 — 3/4 뷰 소품 메타데이터.
 *
 * 이 세트는 파사드가 좌하단을 향하는 아이소메트릭 3/4 뷰다.
 * **절대 회전시키지 않는다** (회전하면 원근이 무너진다). 항상 정립 배치.
 *
 * 아래 수치는 납품된 PNG 의 알파 바운딩박스를 실측해 뽑은 것이다.
 * 에셋을 다시 생성하면 아래 스크립트로 재측정할 것:
 *   python3 -c "from PIL import Image; im=Image.open('x.png').convert('RGBA'); print(im.split()[3].getbbox())"
 *
 *  width  : 접지 폭 (m) — 배치·스케일 기준
 *  aspect : 접지 폭 대비 시각적 높이 (높이 = width * aspect)
 *  ax, ay : 스프라이트 앵커 (알파 bbox 의 하단 중앙 = 접지점)
 *  canvas : 512 캔버스 / 실제 폭 — 스프라이트 전체 크기 환산용
 *  kind   : building = 도로를 절대 덮으면 안 됨 / small = 인도 가장자리 배치 허용
 */
export interface Prop25Def {
  name: string;
  width: number;
  aspect: number;
  ax: number;
  ay: number;
  canvas: number;
  kind: 'building' | 'small';
}

export const PROPS25: Prop25Def[] = [
  { name: 'bld_cafe', width: 9.6, aspect: 1.0137, ax: 0.5029, ay: 0.9238, canvas: 1.1716, kind: 'building' },
  { name: 'bld_house_blue', width: 9.0, aspect: 1.1503, ax: 0.5137, ay: 0.9355, canvas: 1.3264, kind: 'building' },
  { name: 'bld_house_red', width: 9.0, aspect: 1.1759, ax: 0.5000, ay: 0.9648, canvas: 1.2864, kind: 'building' },
  { name: 'bld_house_yellow', width: 9.2, aspect: 1.1750, ax: 0.4980, ay: 0.9668, canvas: 1.2800, kind: 'building' },
  { name: 'bld_store', width: 10.2, aspect: 1.0272, ax: 0.4990, ay: 0.9082, canvas: 1.2642, kind: 'building' },
  { name: 'bld_tower_a', width: 10.0, aspect: 2.1403, ax: 0.5049, ay: 0.9688, canvas: 2.3167, kind: 'building' },
  { name: 'bld_tower_b', width: 11.0, aspect: 1.4559, ax: 0.5039, ay: 0.9824, canvas: 1.5059, kind: 'building' },
  { name: 'flowerbed', width: 2.8, aspect: 0.8328, ax: 0.4971, ay: 0.7617, canvas: 1.7124, kind: 'small' },
  { name: 'park_bench', width: 2.4, aspect: 0.9829, ax: 0.4854, ay: 0.9082, canvas: 1.2518, kind: 'small' },
  { name: 'rotary_island', width: 16.0, aspect: 0.9355, ax: 0.5000, ay: 0.8984, canvas: 1.1797, kind: 'small' },
  { name: 'bush25', width: 2.6, aspect: 0.9149, ax: 0.5039, ay: 0.8320, canvas: 1.3617, kind: 'small' },
  { name: 'busstop25', width: 6.4, aspect: 1.0313, ax: 0.4990, ay: 0.9141, canvas: 1.2337, kind: 'small' },
  { name: 'foodtruck25', width: 6.0, aspect: 1.0410, ax: 0.4814, ay: 0.9238, canvas: 1.2337, kind: 'small' },
  { name: 'hydrant25', width: 1.0, aspect: 1.6228, ax: 0.5156, ay: 0.8398, canvas: 2.2456, kind: 'small' },
  { name: 'lamp25', width: 1.7, aspect: 2.2798, ax: 0.4775, ay: 0.9336, canvas: 2.6528, kind: 'small' },
  { name: 'tree25_big', width: 5.4, aspect: 1.1330, ax: 0.5000, ay: 0.9453, canvas: 1.2611, kind: 'building' },
  { name: 'tree25_small', width: 3.0, aspect: 1.2935, ax: 0.5000, ay: 0.7324, canvas: 2.7826, kind: 'small' },
];

export const PROP25_BY_NAME: Record<string, Prop25Def> = Object.fromEntries(
  PROPS25.map((p) => [p.name, p]),
);

/** 소품 높이 (m) */
export function prop25Height(p: Prop25Def): number {
  return p.width * p.aspect;
}
