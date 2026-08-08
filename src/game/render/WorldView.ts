/**
 * 교차로 렌더링.
 *
 * 도로는 전부 코드가 그린다 (00_README §2 — 이미지로는 도로 정렬을 못 맞춘다).
 * 에셋은 지면 타일과 소품에만 쓰고, 없으면 도형으로 폴백한다.
 *
 * 좌표: 자식들은 월드 미터 단위로 배치하되 y 를 뒤집어 넣는다 (screenY = -worldY).
 * 부모 컨테이너 스케일이 px/m 를 담당한다.
 */
import { Container, Graphics, Sprite, TilingSprite } from 'pixi.js';
import type { StageDef } from '../../data/stages';
import { RNG } from '../../core/rng';
import type { Car } from '../../sim/car';
import { poseAt, TRAVEL, type Dir, type Intersection } from '../../sim/lane';
import type { World } from '../../sim/world';
import { tex } from '../assets';
import { CarView } from './CarView';
import { PROP25_BY_NAME, PROPS25, prop25Height, type Prop25Def } from './props25';

const DIRS: Dir[] = ['N', 'E', 'S', 'W'];

/**
 * 이 팔(arm)이 차지하는 사각형. 반폭 half 로 준다.
 * T자 삼거리처럼 없는 팔은 아예 그리지 않아야 도로가 끊긴 것으로 읽힌다.
 */
function armRect(dir: Dir, half: number, far: number): [number, number, number, number] {
  switch (dir) {
    case 'N':
      return [-half, half, half * 2, far - half];
    case 'S':
      return [-half, -far, half * 2, far - half];
    case 'E':
      return [half, -half, far - half, half * 2];
    default:
      return [-far, -half, far - half, half * 2];
  }
}

export class WorldView extends Container {
  private ground = new Container();
  private roadGfx = new Graphics();
  /** 도로보다 위쪽(화면상 뒤)에 서는 소품 — 차량보다 뒤에 그린다 */
  private propsBack = new Container();
  /** 도로보다 아래쪽(화면상 앞)에 서는 소품 — 차량을 가려야 자연스럽다 */
  private propsFront = new Container();
  private signalGfx = new Graphics();
  private carLayer = new Container();
  readonly fxLayer = new Container();

  private views = new Map<number, CarView>();
  private pxPerM = 10;

  constructor(
    private readonly stage: StageDef,
    private readonly it: Intersection,
  ) {
    super();
    this.addChild(
      this.ground,
      this.roadGfx,
      this.propsBack,
      this.signalGfx,
      this.carLayer,
      this.propsFront,
      this.fxLayer,
    );
    // zIndex = 화면 y (아래 있을수록 앞)
    this.propsBack.sortableChildren = true;
    this.propsFront.sortableChildren = true;
    this.drawGround();
    this.drawRoad();
    this.drawProps();
  }

  /** 월드 y → 화면 y */
  private static wy(y: number): number {
    return -y;
  }

  /**
   * 주어진 화면 영역에 교차로를 맞춘다.
   * @returns 사용된 px/m
   */
  layout(cx: number, cy: number, width: number, height: number): number {
    const span = this.it.extent * 2;
    // 진입로 끝이 살짝 잘리는 게 오히려 도로가 이어져 보인다
    const s = Math.min(width / (span * 0.94), height / (span * 0.94));
    this.pxPerM = s;
    this.scale.set(s);
    this.position.set(cx, cy);
    return s;
  }

  get scalePxPerM(): number {
    return this.pxPerM;
  }

  /** 화면(부모) 좌표 → 월드 좌표 */
  screenToWorld(sx: number, sy: number): { x: number; y: number } {
    return {
      x: (sx - this.x) / this.pxPerM,
      y: -(sy - this.y) / this.pxPerM,
    };
  }

  /** 월드 좌표 → 부모(씬) 좌표 — 이펙트를 씬 레이어에 띄울 때 쓴다 */
  worldToParent(wx: number, wy: number): { x: number; y: number } {
    return { x: this.x + wx * this.pxPerM, y: this.y - wy * this.pxPerM };
  }

  /** 특정 차량의 현재 위치를 부모 좌표로 */
  carToParent(car: Car, world: World): { x: number; y: number } {
    const p = poseAt(world.lanes[car.laneId], car.s);
    return this.worldToParent(p.x, p.y);
  }

  private get far(): number {
    return this.it.extent + 24;
  }

  private drawGround(): void {
    const { theme } = this.stage;
    const far = this.far;
    const g = new Graphics();
    g.rect(-far, -far, far * 2, far * 2).fill(theme.ground);
    this.ground.addChild(g);

    // 무대가 지정한 지면 타일만 깐다
    const t = theme.groundTile ? tex(theme.groundTile) : null;
    if (t) {
      const ts = new TilingSprite({ texture: t, width: far * 2, height: far * 2 });
      ts.x = -far;
      ts.y = -far;
      ts.tileScale.set(12 / t.width);
      ts.alpha = 0.8;
      this.ground.addChild(ts);
    }

  }

  /** 도로 양옆 인도 폭 (m) */
  private readonly sidewalkW = 3.2;

  /** 실제로 존재하는 도로 팔 (T자면 3개) */
  private get arms(): Dir[] {
    return this.stage.intersection.arms ?? DIRS;
  }

  /** 링 반지름 (로터리가 아니면 0) */
  private get ringR(): number {
    return this.it.ringRadius;
  }

  /** 방향 d 를 따라 뻗는 도로 조각을 다각형으로 (from~to 는 중심으로부터의 반경) */
  private armPoly(
    g: Graphics,
    d: { x: number; y: number },
    half: number,
    from: number,
    to: number,
  ): void {
    const r = { x: d.y, y: -d.x };
    const pt = (rad: number, lat: number) => ({
      x: -d.x * rad + r.x * lat,
      y: -d.y * rad + r.y * lat,
    });
    const a = pt(from, half);
    const b = pt(to, half);
    const c = pt(to, -half);
    const e = pt(from, -half);
    g.moveTo(a.x, WorldView.wy(a.y))
      .lineTo(b.x, WorldView.wy(b.y))
      .lineTo(c.x, WorldView.wy(c.y))
      .lineTo(e.x, WorldView.wy(e.y))
      .closePath();
  }

  /**
   * 회전교차로 렌더 (QA 최종 리포트 블로커).
   * 십자 로직은 링에 전혀 맞지 않아 통째로 분기한다.
   */
  private drawRoundaboutRoad(): void {
    const { theme, intersection: spec } = this.stage;
    const g = this.roadGfx;
    const R = this.ringR;
    const w = spec.laneWidth;
    const far = this.far;
    const sw = this.sidewalkW;
    const outer = R + w; // 링 도로 바깥 반지름
    const inner = R - w; // 링 도로 안 반지름 (= 중앙 섬 받침)

    // 1) 인도 — 링과 진입로보다 한 겹 크게
    g.circle(0, 0, outer + sw).fill(theme.sidewalk);
    for (const dir of DIRS) this.armPoly(g, TRAVEL[dir], w + sw, 0, far);
    g.fill(theme.sidewalk);

    // 2) 아스팔트 — 진입로 4방향 + 링 도넛
    for (const dir of DIRS) this.armPoly(g, TRAVEL[dir], w, 0, far);
    g.fill(theme.asphalt);
    g.circle(0, 0, outer).fill(theme.asphalt);

    // 3) 중앙 섬 받침 (링 안쪽을 인도 색으로 도려낸다)
    g.circle(0, 0, inner).fill(theme.sidewalk);
    g.circle(0, 0, inner).stroke({ width: 0.35, color: 0x000000, alpha: 0.25 });

    // 4) 링 가장자리 + 연석 음영
    g.circle(0, 0, outer).stroke({ width: 0.18, color: theme.line, alpha: 0.85 });
    g.circle(0, 0, outer + sw).stroke({ width: 0.16, color: 0xffffff, alpha: 0.18 });

    // 5) 링 중심선 (점선 원)
    const dashCount = Math.round((Math.PI * 2 * R) / 3.2);
    for (let i = 0; i < dashCount; i += 2) {
      const a0 = (i / dashCount) * Math.PI * 2;
      const a1 = ((i + 1) / dashCount) * Math.PI * 2;
      g.moveTo(Math.cos(a0) * R, WorldView.wy(Math.sin(a0) * R));
      g.lineTo(Math.cos(a1) * R, WorldView.wy(Math.sin(a1) * R));
    }
    g.stroke({ width: 0.14, color: theme.line, alpha: 0.6 });

    for (const dir of DIRS) {
      const d = TRAVEL[dir];
      const r = { x: d.y, y: -d.x };
      const at = (rad: number, lat: number) => ({
        x: -d.x * rad + r.x * lat,
        y: -d.y * rad + r.y * lat,
      });

      // 진입로 중앙선 (황색) — 링 바깥부터
      for (const off of [-0.18, 0.18]) {
        const a = at(outer + 0.5, off);
        const b = at(far, off);
        g.moveTo(a.x, WorldView.wy(a.y)).lineTo(b.x, WorldView.wy(b.y));
      }
      g.stroke({ width: 0.22, color: 0xffd740, alpha: 0.95 });

      // 진입로 가장자리
      for (const sgn of [-1, 1]) {
        const a = at(outer + 0.5, sgn * w);
        const b = at(far, sgn * w);
        g.moveTo(a.x, WorldView.wy(a.y)).lineTo(b.x, WorldView.wy(b.y));
      }
      g.stroke({ width: 0.16, color: theme.line, alpha: 0.9 });

      // 횡단보도 — 진입로 쪽만, 링 위에는 금지
      const cw = outer + 3.2;
      const stripes = 6;
      for (let i = 0; i < stripes; i++) {
        const u = -w + ((i + 0.15) / stripes) * w * 2;
        const v = -w + ((i + 0.72) / stripes) * w * 2;
        const q0 = at(cw - 0.9, u);
        const q1 = at(cw - 0.9, v);
        const q2 = at(cw + 0.9, v);
        const q3 = at(cw + 0.9, u);
        g.moveTo(q0.x, WorldView.wy(q0.y))
          .lineTo(q1.x, WorldView.wy(q1.y))
          .lineTo(q2.x, WorldView.wy(q2.y))
          .lineTo(q3.x, WorldView.wy(q3.y))
          .closePath();
      }
      g.fill({ color: theme.line, alpha: 0.5 });

      // 양보선 + ▽ 양보 마크 (신호가 없으니 이게 규칙을 알려주는 유일한 표식)
      const lane0 = this.it.byDir[dir][0];
      const yieldRad = R + (lane0.boxS - lane0.stopS);
      const a = at(yieldRad, 0.1);
      const b = at(yieldRad, w);
      g.moveTo(a.x, WorldView.wy(a.y)).lineTo(b.x, WorldView.wy(b.y));
      g.stroke({ width: 0.4, color: theme.line, alpha: 0.9 });

      const tri = at(yieldRad - 2.2, w * 0.5);
      const t1 = at(yieldRad - 1.0, w * 0.5 - 1.1);
      const t2 = at(yieldRad - 1.0, w * 0.5 + 1.1);
      g.moveTo(t1.x, WorldView.wy(t1.y))
        .lineTo(t2.x, WorldView.wy(t2.y))
        .lineTo(tri.x, WorldView.wy(tri.y))
        .closePath();
      g.stroke({ width: 0.32, color: theme.line, alpha: 0.95 });
    }
  }

  private drawRoad(): void {
    if (this.ringR > 0) {
      this.drawRoundaboutRoad();
      return;
    }
    const { theme, intersection: spec } = this.stage;
    const g = this.roadGfx;
    const hw = this.it.halfW;
    const far = this.far;
    const w = spec.laneWidth;
    const n = spec.lanesIn;

    const arms = this.arms;
    const sw = hw + this.sidewalkW;

    // 인도 — 도로보다 한 겹 큰 형태를 먼저 깔면 자연히 양옆 보도가 남는다
    for (const dir of arms) {
      const [x, y, w2, h2] = armRect(dir, sw, far);
      g.rect(x, WorldView.wy(y + h2), w2, h2).fill(theme.sidewalk);
    }
    g.rect(-sw, -sw, sw * 2, sw * 2).fill(theme.sidewalk);
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        g.circle(sx * sw, sy * sw, this.sidewalkW).fill(theme.sidewalk);
      }
    }

    // 아스팔트
    for (const dir of arms) {
      const [x, y, w2, h2] = armRect(dir, hw, far);
      g.rect(x, WorldView.wy(y + h2), w2, h2).fill(theme.asphalt);
    }
    // 교차로 박스는 살짝 어둡게 (여기가 "위험 구역"이라는 신호)
    g.rect(-hw, -hw, hw * 2, hw * 2).fill(theme.asphaltDark);

    const line = { color: theme.line, alpha: 0.9 };

    // 팔마다 중앙선·차선선·가장자리를 긋는다 (없는 팔은 건너뛴다)
    for (const dir of arms) {
      const d = TRAVEL[dir];
      const r = { x: d.y, y: -d.x };
      const at = (along: number, side: number) => ({
        x: -d.x * along + r.x * side,
        y: -d.y * along + r.y * side,
      });
      for (const off of [-0.18, 0.18]) {
        const a = at(hw, off);
        const b = at(far, off);
        g.moveTo(a.x, WorldView.wy(a.y)).lineTo(b.x, WorldView.wy(b.y));
      }
      g.stroke({ width: 0.22, color: 0xffd740, alpha: 0.95 });

      for (let k = 1; k < n; k++) {
        for (const sgn of [-1, 1]) {
          this.dashed(g, at(hw, sgn * k * w), at(far, sgn * k * w));
        }
      }
      g.stroke({ width: 0.14, color: theme.line, alpha: 0.7 });

      for (const sgn of [-1, 1]) {
        const a = at(hw, sgn * hw);
        const b = at(far, sgn * hw);
        g.moveTo(a.x, WorldView.wy(a.y)).lineTo(b.x, WorldView.wy(b.y));
      }
      g.stroke({ width: 0.16, ...line });
    }

    /* A2-2 연석(curb) 셰이딩 — 인도가 도로보다 "올라와" 보이게.
     * 위쪽 가장자리는 빛을 받아 밝고, 아래쪽 가장자리는 그림자로 어둡다.
     * 세로 인도의 긴 변은 위/아래 개념이 없어 건드리지 않는다. */
    const curbHi = { width: 0.16, color: 0xffffff, alpha: 0.25 };
    const curbLo = { width: 0.2, color: 0x000000, alpha: 0.3 };
    // 인도 바깥 라인
    g.moveTo(-far, WorldView.wy(sw)).lineTo(-sw, WorldView.wy(sw));
    g.moveTo(sw, WorldView.wy(sw)).lineTo(far, WorldView.wy(sw));
    g.stroke(curbHi);
    g.moveTo(-far, WorldView.wy(-sw)).lineTo(-sw, WorldView.wy(-sw));
    g.moveTo(sw, WorldView.wy(-sw)).lineTo(far, WorldView.wy(-sw));
    g.stroke(curbLo);
    // 인도 → 도로로 떨어지는 라인
    g.moveTo(-far, WorldView.wy(hw)).lineTo(-hw, WorldView.wy(hw));
    g.moveTo(hw, WorldView.wy(hw)).lineTo(far, WorldView.wy(hw));
    g.stroke(curbLo);
    g.moveTo(-far, WorldView.wy(-hw)).lineTo(-hw, WorldView.wy(-hw));
    g.moveTo(hw, WorldView.wy(-hw)).lineTo(far, WorldView.wy(-hw));
    g.stroke(curbHi);
    // 교차로 박스 가장자리도 동일하게 (살짝 파인 느낌)
    g.moveTo(-hw, WorldView.wy(hw)).lineTo(hw, WorldView.wy(hw));
    g.stroke({ width: 0.18, color: 0x000000, alpha: 0.22 });
    g.moveTo(-hw, WorldView.wy(-hw)).lineTo(hw, WorldView.wy(-hw));
    g.stroke({ width: 0.16, color: 0xffffff, alpha: 0.14 });

    // 정지선 (진입 차선 쪽에만 — 반대편 차선에는 긋지 않는다)
    for (const dir of arms) {
      const d = TRAVEL[dir];
      const r = { x: d.y, y: -d.x };
      const lane0 = this.it.byDir[dir][0];
      const setback = lane0.boxS - lane0.stopS;
      const base = -(hw + setback);
      const a = { x: d.x * base + r.x * 0.12, y: d.y * base + r.y * 0.12 };
      const b = { x: d.x * base + r.x * hw, y: d.y * base + r.y * hw };
      g.moveTo(a.x, WorldView.wy(a.y)).lineTo(b.x, WorldView.wy(b.y));
      g.stroke({ width: 0.5, color: theme.line, alpha: 0.95 });
    }

    // 횡단보도 (정지선과 교차로 박스 사이)
    for (const dir of arms) {
      const d = TRAVEL[dir];
      const r = { x: d.y, y: -d.x };
      const lane0 = this.it.byDir[dir][0];
      const setback = lane0.boxS - lane0.stopS;
      const mid = hw + setback * 0.55;
      const stripes = Math.max(4, Math.round((hw * 2) / 1.1));
      for (let i = 0; i < stripes; i++) {
        const u = -hw + ((i + 0.15) / stripes) * hw * 2;
        const v = -hw + ((i + 0.7) / stripes) * hw * 2;
        const q0 = { x: d.x * -mid + r.x * u, y: d.y * -mid + r.y * u };
        const q1 = { x: d.x * -mid + r.x * v, y: d.y * -mid + r.y * v };
        const th = setback * 0.42;
        g.moveTo(q0.x - d.x * th, WorldView.wy(q0.y - d.y * th))
          .lineTo(q1.x - d.x * th, WorldView.wy(q1.y - d.y * th))
          .lineTo(q1.x + d.x * th, WorldView.wy(q1.y + d.y * th))
          .lineTo(q0.x + d.x * th, WorldView.wy(q0.y + d.y * th))
          .closePath();
      }
      g.fill({ color: theme.line, alpha: 0.5 });
    }
  }

  private dashed(g: Graphics, a: { x: number; y: number }, b: { x: number; y: number }): void {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    const seg = 2.4;
    const steps = Math.max(1, Math.floor(len / seg));
    for (let i = 0; i < steps; i += 2) {
      const t0 = i / steps;
      const t1 = Math.min(1, (i + 1) / steps);
      g.moveTo(a.x + dx * t0, WorldView.wy(a.y + dy * t0));
      g.lineTo(a.x + dx * t1, WorldView.wy(a.y + dy * t1));
    }
  }

  private drawProps(): void {
    if (PROPS25.some((p) => tex(p.name))) this.drawProps25();
    else this.drawPropsLegacy();
  }

  /**
   * A1 — 3/4 뷰 소품 배치 ("동네 만들기").
   *
   * 규칙 (07 §A1 + 에셋 QA):
   *  - 회전 금지. 전부 정립.
   *  - zIndex = 화면 y (아래 있을수록 앞).
   *  - 인도 바깥 라인을 따라 정렬 배치. 랜덤 산포 금지.
   *  - 화면 가장자리까지 채운다.
   *
   * 핵심 제약: 3/4 스프라이트는 접지점에서 **위로** 높이만큼 자란다.
   * 그래서 도로 남쪽 건물은 접지점을 높이만큼 더 물려야 몸통이 도로를 덮지 않는다.
   */
  private drawProps25(): void {
    if (this.ringR > 0) {
      this.drawRoundaboutProps();
      return;
    }
    const rng = new RNG(this.stage.id * 9173 + 7);
    const hw = this.it.halfW;
    const edge = hw + this.sidewalkW; // 인도 바깥 라인
    const limit = this.it.extent + 8; // 화면 바깥 살짝까지만
    const isCity = this.stage.id >= 2;

    const pool = (names: string[]) => names.map((n) => PROP25_BY_NAME[n]).filter((d) => d && tex(d.name));
    const buildings = pool(
      isCity
        ? ['bld_tower_a', 'bld_tower_b', 'bld_store', 'bld_tower_b', 'bld_cafe', 'bld_tower_a']
        : ['bld_house_red', 'bld_house_blue', 'bld_house_yellow', 'bld_cafe', 'bld_store', 'tree25_big'],
    );
    const greens = pool(isCity ? ['tree25_small', 'bush25'] : ['tree25_big', 'tree25_small', 'bush25']);
    const street = pool(isCity ? ['lamp25', 'busstop25', 'hydrant25'] : ['lamp25', 'hydrant25', 'bush25']);

    if (!buildings.length) {
      this.drawPropsLegacy();
      return;
    }

    /** 건물 몸통이 도로+인도 십자를 침범하는가 */
    const hitsRoad = (x: number, groundY: number, def: Prop25Def): boolean => {
      const h = prop25Height(def);
      const halfW2 = def.width / 2;
      const overlapsVertical = x + halfW2 > -edge && x - halfW2 < edge;
      const overlapsHorizontal = groundY + h > -edge && groundY < edge;
      return overlapsVertical || overlapsHorizontal;
    };

    // --- 건물: 사분면마다 격자로 채운다 (도로에 가까운 칸부터) ---
    const cellW = isCity ? 15 : 12.5;
    const cellH = isCity ? 17 : 14;
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        const cols = Math.max(2, Math.floor((limit - edge) / cellW));
        const rows = Math.max(2, Math.floor((limit - edge) / cellH));
        for (let c = 0; c < cols; c++) {
          for (let r = 0; r < rows; r++) {
            if (rng.next() > (isCity ? 0.88 : 0.8)) continue; // 군데군데 비워 숨통
            const def = buildings[rng.int(buildings.length)];
            // 열/행 라인에 맞춰 정렬 — 랜덤 산포 금지, 지터는 아주 살짝만
            const x = sx * (edge + 1.2 + c * cellW + def.width / 2 + rng.range(-0.4, 0.4));
            let groundY = sy * (edge + 1.2 + r * cellH + rng.range(-0.4, 0.4));
            if (sy < 0) groundY -= prop25Height(def); // 남쪽은 몸통 높이만큼 물린다
            if (hitsRoad(x, groundY, def)) continue;
            if (Math.abs(groundY) > limit + 14 || Math.abs(x) > limit + 10) continue;
            this.placeProp(def, x, groundY);
          }
        }
      }
    }

    // --- 가로수·덤불: 인도 바깥 라인을 따라 줄지어 ---
    for (const sx of [-1, 1]) {
      for (let i = 0; i < 7; i++) {
        const y = sx * (edge + 2.6 + i * 6.5);
        if (Math.abs(y) > limit) break;
        for (const side of [-1, 1]) {
          const def = greens[rng.int(greens.length)];
          const x = side * (edge + 1.4 + def.width / 2);
          if (def.kind === 'building' && hitsRoad(x, y, def)) continue;
          this.placeProp(def, x, y);
        }
      }
    }

    // --- 가로등·소화전: 인도 위, 도로변에 규칙적으로 ---
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (let i = 0; i < 5; i++) {
          const def = street[i % street.length];
          const along = edge + 3 + i * 8.5;
          if (along > limit) break;
          // 세로 도로변
          this.placeProp(def, sx * (hw + this.sidewalkW * 0.55), sy * along);
          // 가로 도로변
          this.placeProp(def, sx * along, sy * (hw + this.sidewalkW * 0.55));
        }
      }
    }

    // 코너 장식 (푸드트럭 — 07 §A6 P1, 에셋이 있으면 한 대만)
    const truck = PROP25_BY_NAME.foodtruck25;
    if (truck && tex(truck.name)) {
      this.placeProp(truck, -(edge + 4.5), -(edge + 5));
    }
  }

  /**
   * 로터리 소품 — 중앙 분수대 섬 + 공원톤 배치.
   * 섬은 링 안쪽 원에 "가운데 맞춤"으로 놓는다. 접지선 기준으로 놓으면
   * 스프라이트가 위로 자라면서 링 위쪽 도로를 덮어버린다.
   */
  private drawRoundaboutProps(): void {
    const rng = new RNG(this.stage.id * 9173 + 7);
    const R = this.ringR;
    const w = this.stage.intersection.laneWidth;
    const inner = R - w;
    const edge = R + w + this.sidewalkW;
    const limit = this.it.extent + 8;

    // --- 중앙 섬 ---
    const island = PROP25_BY_NAME.rotary_island;
    if (island && tex(island.name)) {
      const node = new Container();
      const sp = new Sprite(tex(island.name)!);
      sp.anchor.set(island.ax, 0.5); // 접지선이 아니라 가운데 맞춤
      const size = inner * 2 * 0.9 * island.canvas;
      sp.width = size;
      sp.height = size;
      if (this.stage.theme.propTint !== undefined) sp.tint = this.stage.theme.propTint;
      node.addChild(sp);
      node.zIndex = 0;
      this.propsBack.addChild(node);
    } else {
      // 폴백: 잔디 원 + 분수 대야
      const g = new Graphics();
      g.circle(0, 0, inner * 0.86).fill(0x69b45a);
      g.circle(0, 0, inner * 0.86).stroke({ width: 0.3, color: 0x2b2d42 });
      g.circle(0, 0, inner * 0.4).fill(0x8fd3ff);
      g.circle(0, 0, inner * 0.4).stroke({ width: 0.3, color: 0xc9cdd6 });
      g.zIndex = 0;
      this.propsBack.addChild(g);
    }

    // --- 링 바깥 코너: 공원톤 (나무·벤치·화단) ---
    const pool = (names: string[]) =>
      names.map((n) => PROP25_BY_NAME[n]).filter((d) => d && tex(d.name));
    const park = pool(['tree25_big', 'tree25_small', 'park_bench', 'flowerbed', 'bush25']);
    const street = pool(['lamp25', 'hydrant25']);
    if (!park.length) return;

    // 링을 빙 둘러 소품을 깐다 (진입로 4방향은 비워 둔다)
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2 + 0.11;
      // 진입로 축(0·90·180·270도) 근처는 도로라 비운다
      const nearArm = Math.min(
        ...[0, Math.PI / 2, Math.PI, Math.PI * 1.5].map((t) =>
          Math.abs(Math.atan2(Math.sin(a - t), Math.cos(a - t))),
        ),
      );
      if (nearArm < 0.34) continue;
      const def = park[rng.int(park.length)];
      const rad = edge + 2.2 + rng.range(0, 5.5);
      this.placeProp(def, Math.cos(a) * rad, Math.sin(a) * rad);
    }

    // 진입로 변 가로등
    if (street.length) {
      for (const dir of DIRS) {
        const d = TRAVEL[dir];
        const r = { x: d.y, y: -d.x };
        for (let k = 0; k < 3; k++) {
          const rad = edge + 4 + k * 8.5;
          if (rad > limit) break;
          for (const side of [-1, 1]) {
            const def = street[(k + (side > 0 ? 0 : 1)) % street.length];
            this.placeProp(
              def,
              -d.x * rad + r.x * side * (w + this.sidewalkW * 0.55),
              -d.y * rad + r.y * side * (w + this.sidewalkW * 0.55),
            );
          }
        }
      }
    }

    // 바깥쪽 채우기 — 화면 가장자리까지 휑하지 않게
    for (let i = 0; i < 22; i++) {
      const a = rng.range(0, Math.PI * 2);
      const rad = edge + 12 + rng.range(0, limit - edge - 12);
      const x = Math.cos(a) * rad;
      const y = Math.sin(a) * rad;
      // 도로 위에는 놓지 않는다
      const onArm = DIRS.some((dir) => {
        const d = TRAVEL[dir];
        const along = -(x * d.x + y * d.y);
        const lat = Math.abs(x * d.y - y * d.x);
        return along > 0 && lat < w + this.sidewalkW + 1.5;
      });
      if (onArm) continue;
      this.placeProp(park[rng.int(park.length)], x, y);
    }
  }

  /** 정립 배치 + 접지 그림자 + 화면 y 기준 zIndex (A1·A2) */
  private placeProp(def: Prop25Def, x: number, groundY: number): void {
    const t = tex(def.name);
    if (!t) return;
    const node = new Container();
    node.x = x;
    node.y = WorldView.wy(groundY);

    // A2-1 그림자: 접지면에 반투명 타원 (파사드 폭만큼)
    const shadow = new Graphics();
    shadow
      .ellipse(0, 0, def.width * 0.5, def.width * 0.19)
      .fill({ color: 0x000000, alpha: 0.18 });
    node.addChild(shadow);

    const sp = new Sprite(t);
    // 앵커 = 알파 bbox 의 하단 중앙 → 스프라이트가 접지점에 "서 있게" 된다
    sp.anchor.set(def.ax, def.ay);
    const full = def.width * def.canvas; // 512 캔버스 전체가 차지할 월드 크기
    sp.width = full;
    sp.height = full;
    sp.rotation = 0; // 회전 금지 (원근 붕괴)
    if (this.stage.theme.propTint !== undefined) sp.tint = this.stage.theme.propTint;
    node.addChild(sp);

    // 아래 있을수록 앞
    node.zIndex = node.y;
    // 도로보다 남쪽(화면 아래)에 선 소품은 차량을 가려야 자연스럽다
    const front = groundY < -(this.it.halfW + this.sidewalkW);
    (front ? this.propsFront : this.propsBack).addChild(node);
  }

  /** props25 가 없을 때의 기존 탑다운/도형 폴백 */
  private drawPropsLegacy(): void {

    const rng = new RNG(this.stage.id * 7717 + 13);
    const hw = this.it.halfW;
    const far = this.far;
    const names = ['prop_house_a', 'prop_house_b', 'prop_shop', 'prop_tree', 'prop_building_tall'];
    const available = names.filter((n) => tex(n));

    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        const count = 5;
        for (let i = 0; i < count; i++) {
          const px = sx * rng.range(hw + this.sidewalkW + 3, far - 4);
          const py = sy * rng.range(hw + this.sidewalkW + 3, far - 4);
          const size = rng.range(6, 11);
          if (available.length) {
            const name = rng.pick(available);
            const sp = new Sprite(tex(name)!);
            sp.anchor.set(0.5);
            sp.width = size;
            sp.height = size;
            sp.x = px;
            sp.y = WorldView.wy(py);
            // 지붕형 소품은 도로 그리드에 맞춰 90도 단위로만 돌린다.
            // 자유 회전시키면 비스듬히 놓인 건물이 "떨어진 상자"나 사고 잔해처럼 보인다.
            // 수관이 원형인 나무만 자유 회전을 허용한다.
            sp.rotation =
              name === 'prop_tree' ? rng.range(0, Math.PI * 2) : rng.int(4) * (Math.PI / 2);
            this.propsBack.addChild(sp);
          } else {
            const g = new Graphics();
            const color = this.stage.theme.prop[rng.int(this.stage.theme.prop.length)];
            if (rng.bool(0.35)) {
              // 나무도 테마를 따른다 (몽타주의 어두운 시뮬레이터에서 혼자 튀면 안 된다)
              const leaf = this.stage.theme.ground === 0x0d1424 ? 0x1d3a52 : 0x4caf50;
              g.circle(0, 0, size * 0.42).fill(leaf);
              g.circle(0, 0, size * 0.42).stroke({ width: 0.22, color: 0x2b2d42 });
              g.circle(-size * 0.1, -size * 0.1, size * 0.16).fill({
                color: 0xffffff,
                alpha: 0.18,
              });
            } else {
              g.roundRect(-size / 2, -size / 2, size, size, 1).fill(color);
              g.roundRect(-size / 2, -size / 2, size, size, 1).stroke({
                width: 0.24,
                color: 0x2b2d42,
              });
              g.rect(-size * 0.28, -size * 0.28, size * 0.56, size * 0.56).fill({
                color: 0xffffff,
                alpha: 0.12,
              });
            }
            g.x = px;
            g.y = WorldView.wy(py);
            g.rotation = rng.range(-0.2, 0.2);
            this.propsBack.addChild(g);
          }
        }
      }
    }
  }

  /* ---------------- 동적 ---------------- */

  sync(world: World): void {
    this.drawSignals(world);

    const seen = new Set<number>();
    for (const car of world.cars) {
      if (car.done) continue;
      seen.add(car.id);
      let v = this.views.get(car.id);
      if (!v) {
        v = new CarView(car.spec, car.id);
        this.views.set(car.id, v);
        this.carLayer.addChild(v);
      }
      const p = poseAt(world.lanes[car.laneId], car.s);
      v.sync(car, p.x, WorldView.wy(p.y), p.heading);
    }
    for (const [id, v] of this.views) {
      if (seen.has(id)) continue;
      v.destroy({ children: true });
      this.views.delete(id);
    }
  }

  /** 씬 파기 시 차량 뷰 정리 */
  clearAll(): void {
    for (const [, v] of this.views) v.destroy({ children: true });
    this.views.clear();
  }

  private drawSignals(world: World): void {
    const g = this.signalGfx;
    g.clear();
    // 신호가 없는 무대(로터리)에는 발광 바도 신호등 헤드도 그리지 않는다
    if (this.stage.noSignals) return;
    const hw = this.it.halfW;

    for (const dir of this.arms) {
      const d = TRAVEL[dir];
      const r = { x: d.y, y: -d.x };
      const lanes = this.it.byDir[dir];
      if (!lanes.length) continue;
      const setback = lanes[0].boxS - lanes[0].stopS;

      const main = lanes.find((l) => l.turn !== 'left') ?? lanes[0];
      const leftLane = lanes.find((l) => l.turn === 'left');
      const mainLight = world.signals.lightForLane(main.id);
      const leftLight = leftLane ? world.signals.lightForLane(leftLane.id) : null;

      // 정지선 위 발광 바 — 한눈에 읽히는 게 최우선
      const barColor = lightColor(mainLight);
      const base = -(hw + setback * 0.98);
      const a = { x: d.x * base, y: d.y * base };
      const b = { x: d.x * base + r.x * hw, y: d.y * base + r.y * hw };
      g.moveTo(a.x, WorldView.wy(a.y)).lineTo(b.x, WorldView.wy(b.y));
      g.stroke({ width: 0.75, color: barColor, alpha: mainLight === 'red' ? 0.55 : 0.95 });

      if (leftLane && leftLight && leftLight !== mainLight) {
        const la = { x: d.x * base, y: d.y * base };
        const lb = {
          x: d.x * base + r.x * this.stage.intersection.laneWidth,
          y: d.y * base + r.y * this.stage.intersection.laneWidth,
        };
        g.moveTo(la.x, WorldView.wy(la.y)).lineTo(lb.x, WorldView.wy(lb.y));
        g.stroke({ width: 0.8, color: lightColor(leftLight), alpha: 0.95 });
      }

      // 신호등 헤드 (모서리, 항상 정면뷰로 세워둔다)
      const corner = hw + this.sidewalkW * 0.55;
      const hx = d.x * -(hw + setback * 0.4) + r.x * corner;
      const hy = d.y * -(hw + setback * 0.4) + r.y * corner;
      this.drawLightHead(g, hx, WorldView.wy(hy), mainLight, leftLight);
    }
  }

  private drawLightHead(
    g: Graphics,
    x: number,
    y: number,
    main: 'red' | 'yellow' | 'green',
    left: 'red' | 'yellow' | 'green' | null,
  ): void {
    const lamps = left ? 4 : 3;
    // A2-3: 2.5D 요소로 기능하도록 1.3배 확대
    const R = 0.62 * 1.3;
    const pad = 0.42 * 1.3;
    const gap = 0.24 * 1.3;
    const w = R * 2 + pad * 2;
    const h = lamps * (R * 2 + gap) + pad * 2;
    // 접지 그림자 (기둥이 서 있다는 단서)
    g.ellipse(x, y + h / 2, w * 0.62, w * 0.24).fill({ color: 0x000000, alpha: 0.22 });
    g.roundRect(x - w / 2, y - h / 2, w, h, 0.6).fill(0x24262f);
    g.roundRect(x - w / 2, y - h / 2, w, h, 0.6).stroke({ width: 0.18, color: 0x11131a });

    const order: Array<['red' | 'yellow' | 'green', boolean]> = [
      ['red', main === 'red'],
      ['yellow', main === 'yellow'],
      ['green', main === 'green'],
    ];
    let i = 0;
    for (const [name, on] of order) {
      const cy = y - h / 2 + pad + R + i * (R * 2 + gap);
      g.circle(x, cy, R).fill(on ? lightColor(name) : 0x3a3d47);
      if (on) g.circle(x, cy, R * 1.75).fill({ color: lightColor(name), alpha: 0.25 });
      i++;
    }
    if (left) {
      const cy = y - h / 2 + pad + R + 3 * (R * 2 + gap);
      const on = left === 'green' || left === 'yellow';
      g.circle(x, cy, R).fill(on ? lightColor(left) : 0x3a3d47);
      // 좌회전 화살표
      g.moveTo(x + R * 0.5, cy)
        .lineTo(x - R * 0.1, cy - R * 0.45)
        .lineTo(x - R * 0.1, cy - R * 0.15)
        .lineTo(x - R * 0.55, cy - R * 0.15)
        .lineTo(x - R * 0.55, cy + R * 0.15)
        .lineTo(x - R * 0.1, cy + R * 0.15)
        .lineTo(x - R * 0.1, cy + R * 0.45)
        .closePath()
        .fill({ color: on ? 0x0d1b12 : 0x24262f, alpha: 0.85 });
      if (on) g.circle(x, cy, R * 1.75).fill({ color: lightColor(left), alpha: 0.25 });
    }
  }

  /** 사고 차량 중 화면 탭 위치에 가장 가까운 것 */
  pickCrashed(world: World, screenX: number, screenY: number, radiusPx: number): Car | null {
    const p = this.screenToWorld(screenX, screenY);
    return world.crashedCarNear(p.x, p.y, radiusPx / this.pxPerM);
  }
}

export function lightColor(l: 'red' | 'yellow' | 'green'): number {
  return l === 'green' ? 0x69f0ae : l === 'yellow' ? 0xffd740 : 0xff5252;
}
