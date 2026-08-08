/**
 * 차량 1대의 표시.
 * 내부 좌표계는 "1 유닛 = 1 미터, 차머리가 위(-y)" — 에셋 계약과 동일하다.
 * 스케일은 부모(WorldView)가 px/m 로 준다.
 */
import { Container, Graphics, Sprite } from 'pixi.js';
import type { Car, VehicleSpec } from '../../sim/car';
import { tex } from '../assets';

export class CarView extends Container {
  private body: Container;
  private shadow: Graphics;
  private dents: Graphics | null = null;
  private wasCrashed = false;
  readonly spec: VehicleSpec;

  constructor(spec: VehicleSpec, variantSeed = 0) {
    super();
    this.spec = spec;

    this.shadow = new Graphics();
    // A2-1: 차량 그림자는 작게 (소품 그림자와 톤을 맞춘다)
    this.shadow
      .ellipse(0, spec.length * 0.08, spec.width * 0.46, spec.length * 0.42)
      .fill({ color: 0x000000, alpha: 0.18 });
    this.addChild(this.shadow);

    this.body = CarView.buildBody(spec, variantSeed);
    this.addChild(this.body);
  }

  /** 에셋이 있으면 스프라이트, 없으면 도형 폴백 (크래시 금지 원칙) */
  private static buildBody(spec: VehicleSpec, variantSeed: number): Container {
    let name = spec.asset;
    if (spec.assetVariants && spec.assetVariants.length) {
      const available = spec.assetVariants.filter((v) => tex(v));
      if (available.length) name = available[variantSeed % available.length];
    }
    const t = tex(name);
    if (t) {
      const sp = new Sprite(t);
      sp.anchor.set(0.5);
      // 스케일 계약: 캔버스 대비 차체 길이 = assetRatio
      const size = spec.length / spec.assetRatio;
      sp.width = size;
      sp.height = size;
      const wrap = new Container();
      wrap.addChild(sp);
      return wrap;
    }

    const g = new Graphics();
    const L = spec.length;
    const W = spec.width;
    const dark = 0x2b2d42;
    // 차체
    g.roundRect(-W / 2, -L / 2, W, L, Math.min(W, L) * 0.28).fill(spec.color);
    // 앞유리 (위쪽 = 차머리)
    g.roundRect(-W * 0.34, -L * 0.36, W * 0.68, L * 0.2, W * 0.12).fill({
      color: 0x1b2233,
      alpha: 0.85,
    });
    // 지붕
    g.roundRect(-W * 0.36, -L * 0.12, W * 0.72, L * 0.34, W * 0.12).fill({
      color: 0xffffff,
      alpha: 0.16,
    });
    // 뒷유리
    g.roundRect(-W * 0.3, L * 0.26, W * 0.6, L * 0.13, W * 0.1).fill({
      color: 0x1b2233,
      alpha: 0.7,
    });
    // 헤드라이트
    g.circle(-W * 0.3, -L * 0.44, W * 0.11).fill(0xfff8e1);
    g.circle(W * 0.3, -L * 0.44, W * 0.11).fill(0xfff8e1);
    // 외곽선
    g.roundRect(-W / 2, -L / 2, W, L, Math.min(W, L) * 0.28).stroke({
      width: 0.18,
      color: dark,
      alignment: 0.5,
    });
    const wrap = new Container();
    wrap.addChild(g);
    return wrap;
  }

  setCrashed(crashed: boolean): void {
    if (crashed === this.wasCrashed) return;
    this.wasCrashed = crashed;
    if (crashed) {
      this.body.alpha = 0.92;
      if (!this.dents) {
        const t = tex('car_crashed_overlay');
        const d = new Graphics();
        if (!t) {
          // 만화식 찌그러짐 별
          const W = this.spec.width;
          d.star(0, -this.spec.length * 0.32, 7, W * 0.42, W * 0.18).fill({
            color: 0x9aa0ad,
            alpha: 0.95,
          });
          d.star(0, -this.spec.length * 0.32, 7, W * 0.42, W * 0.18).stroke({
            width: 0.12,
            color: 0x2b2d42,
          });
        }
        this.dents = d;
        this.addChild(d);
        if (t) {
          const sp = new Sprite(t);
          sp.anchor.set(0.5);
          sp.width = this.spec.width * 1.1;
          sp.height = this.spec.width * 1.1;
          sp.y = -this.spec.length * 0.3;
          d.addChild(sp);
        }
      }
      this.dents.visible = true;
    } else if (this.dents) {
      this.dents.visible = false;
    }
  }

  /** heading 은 월드 각(라디안, 0=동쪽·반시계 +). 화면은 y 가 뒤집혀 있다. */
  sync(car: Car, sx: number, sy: number, heading: number): void {
    this.x = sx;
    this.y = sy;
    this.rotation = Math.PI / 2 - heading + car.crashSpin;
    this.setCrashed(car.crashed);
  }
}
