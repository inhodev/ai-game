/**
 * 에셋 로더.
 *
 * 계약(00_README §2): `public/assets/` 규약 경로에 PNG 가 있으면 자동으로 쓰고,
 * 없으면 도형 폴백으로 굴러간다. 어떤 경우에도 크래시하지 않는다.
 * → 에셋 제작(GPT)과 코드(Opus)가 서로를 기다리지 않는다.
 */
import { Assets, Texture } from 'pixi.js';
import { VEHICLES } from '../sim/car';
import { PROPS25 } from './render/props25';

const BASE = import.meta.env.BASE_URL || '/';

const MANIFEST: Record<string, string> = {};

for (const v of VEHICLES) {
  MANIFEST[v.asset] = `vehicles/${v.asset}.png`;
  for (const variant of v.assetVariants ?? []) MANIFEST[variant] = `vehicles/${variant}.png`;
}
MANIFEST.car_crashed_overlay = 'vehicles/car_crashed_overlay.png';
MANIFEST.car_tow = 'vehicles/car_tow.png';

for (const p of ['light_pole', 'light_red', 'light_yellow', 'light_green']) {
  MANIFEST[p] = `props/${p}.png`;
}

/**
 * 구 탑다운 소품 — props25 가 하나라도 있으면 쓰지 않는다.
 * 폴백으로만 남겨두므로 초기 로드에서 제외한다 (약 1.1MB 절약).
 */
const LEGACY_PROPS = [
  'prop_house_a',
  'prop_house_b',
  'prop_shop',
  'prop_tree',
  'prop_building_tall',
  'prop_bus_stop',
];
for (const p of LEGACY_PROPS) MANIFEST[p] = `props/${p}.png`;

for (const t of ['tile_grass', 'tile_sidewalk']) MANIFEST[t] = `tiles/${t}.png`;

// 3/4 뷰 소품 세트 (아트 피벗 07). 없으면 기존 props/ 로 폴백한다.
for (const p of PROPS25) MANIFEST[p.name] = `props25/${p.name}.png`;

for (const u of [
  'icon_coin',
  'icon_school',
  'icon_traffic',
  'icon_car_unlock',
  'icon_toll',
  'icon_tow',
  'icon_brain',
  'icon_lock',
]) {
  MANIFEST[u] = `ui/${u}.png`;
}

for (const f of [
  'fx_smoke',
  'fx_boom',
  'fx_spark',
  'bg_montage',
  'teaser_airport',
  'teaser_railroad',
  'teaser_highway',
  'logo_emblem',
]) {
  MANIFEST[f] = `fx/${f}.png`;
}

/**
 * 첫 화면에 필요 없는 대형 이미지 — 플레이가 시작된 뒤 백그라운드로 받는다.
 * bg_montage / teaser_airport 는 각각 1MB 가 넘는 전체화면 이미지라
 * 초기 로드에 넣으면 "3초 내 플레이"(기술명세 §8-1)를 깎아먹는다.
 * 아직 안 받았으면 각 씬이 도형으로 폴백하므로 깨지지 않는다.
 */
const DEFERRED = new Set([
  'bg_montage',
  'teaser_airport',
  'teaser_railroad',
  'teaser_highway',
  'logo_emblem',
]);

const loaded = new Map<string, Texture>();
let ready = false;

/** 존재하지 않는 파일을 Assets.load 로 때리면 콘솔이 시끄러워서 먼저 HEAD 로 확인한다 */
async function exists(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { method: 'HEAD', cache: 'force-cache' });
    if (!res.ok) return false;
    const type = res.headers.get('content-type') ?? '';
    // dev 서버는 없는 경로에 index.html 을 돌려주기도 한다
    return !type.includes('text/html');
  } catch {
    return false;
  }
}

async function loadOne(name: string, path: string): Promise<void> {
  if (loaded.has(name)) return;
  const url = `${BASE}assets/${path}`;
  if (!(await exists(url))) return;
  try {
    const t = await Assets.load<Texture>(url);
    if (t) loaded.set(name, t);
  } catch {
    /* 로드 실패 = 도형 폴백 */
  }
}

export async function preloadAssets(): Promise<number> {
  if (ready) return loaded.size;

  // 1) 3/4 뷰 소품 세트를 먼저 확인한다 — 있으면 구 소품은 아예 받지 않는다
  const props25 = Object.entries(MANIFEST).filter(([, p]) => p.startsWith('props25/'));
  await Promise.all(props25.map(([n, p]) => loadOne(n, p)));
  const has25 = props25.some(([n]) => loaded.has(n));

  const core = Object.entries(MANIFEST).filter(([name, path]) => {
    if (path.startsWith('props25/')) return false;
    if (DEFERRED.has(name)) return false;
    if (has25 && LEGACY_PROPS.includes(name)) return false;
    return true;
  });
  await Promise.all(core.map(([n, p]) => loadOne(n, p)));

  ready = true;
  return loaded.size;
}

/** 플레이 시작 후 백그라운드로 대형 이미지를 마저 받는다 (실패해도 무해) */
export function preloadDeferred(): void {
  for (const name of DEFERRED) {
    const path = MANIFEST[name];
    if (path) void loadOne(name, path);
  }
}

/** 없으면 null — 호출부는 반드시 폴백을 그린다 */
export function tex(name: string): Texture | null {
  return loaded.get(name) ?? null;
}

export function hasTex(name: string): boolean {
  return loaded.has(name);
}

export function loadedCount(): number {
  return loaded.size;
}

export function manifestCount(): number {
  return Object.keys(MANIFEST).length;
}
