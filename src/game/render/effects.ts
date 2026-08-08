/**
 * juice — 코인 파티클, 연기, 만화 텍스트, 화면 흔들림.
 * 전부 풀링해서 GC 스파이크를 없앤다.
 */
import { Container, Graphics, Sprite, Text, TextStyle } from 'pixi.js';
import { tex } from '../assets';

export const FONT_STACK =
  '-apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", Pretendard, "Noto Sans KR", "Malgun Gothic", system-ui, sans-serif';

interface Particle {
  node: Container;
  life: number;
  maxLife: number;
  vx: number;
  vy: number;
  vr: number;
  grav: number;
  scaleTo: number;
  /** 목표점으로 빨려들어가는 코인 */
  homing: boolean;
  tx: number;
  ty: number;
  delay: number;
  active: boolean;
}

export class Effects extends Container {
  private pool: Particle[] = [];
  /** 코인이 빨려들어갈 화면 좌표 (잔고 표시 위치) */
  coinTarget = { x: 120, y: 90 };

  private obtain(node: Container): Particle {
    let p = this.pool.find((q) => !q.active);
    if (!p) {
      p = {
        node,
        life: 0,
        maxLife: 1,
        vx: 0,
        vy: 0,
        vr: 0,
        grav: 0,
        scaleTo: 1,
        homing: false,
        tx: 0,
        ty: 0,
        delay: 0,
        active: true,
      };
      this.pool.push(p);
    } else {
      p.node.destroy({ children: true });
      p.node = node;
    }
    p.active = true;
    p.delay = 0;
    p.homing = false;
    p.grav = 0;
    p.vr = 0;
    p.scaleTo = 1;
    this.addChild(node);
    return p;
  }

  /** 통과 보상 코인 — 잔고로 빨려들어간다 */
  coinBurst(x: number, y: number, count: number, label?: string): void {
    for (let i = 0; i < count; i++) {
      const node = new Container();
      const t = tex('icon_coin');
      if (t) {
        const sp = new Sprite(t);
        sp.anchor.set(0.5);
        sp.width = 34;
        sp.height = 34;
        node.addChild(sp);
      } else {
        const g = new Graphics();
        g.circle(0, 0, 15).fill(0xffd740);
        g.circle(0, 0, 15).stroke({ width: 3, color: 0xc79a12 });
        g.circle(-4, -4, 4.5).fill({ color: 0xffffff, alpha: 0.7 });
        node.addChild(g);
      }
      node.x = x;
      node.y = y;
      const p = this.obtain(node);
      p.maxLife = 0.62;
      p.life = p.maxLife;
      p.delay = i * 0.045;
      const ang = -Math.PI / 2 + (Math.random() - 0.5) * 1.6;
      const sp = 170 + Math.random() * 130;
      p.vx = Math.cos(ang) * sp;
      p.vy = Math.sin(ang) * sp;
      p.homing = true;
      p.tx = this.coinTarget.x;
      p.ty = this.coinTarget.y;
      node.visible = false;
    }
    if (label) this.floatText(x, y - 26, label, 0xffd740, 30);
  }

  /** 사고 연기 */
  smoke(x: number, y: number, count = 6): void {
    for (let i = 0; i < count; i++) {
      const node = new Container();
      const t = tex('fx_smoke');
      if (t) {
        const sp = new Sprite(t);
        sp.anchor.set(0.5);
        sp.width = 90;
        sp.height = 90;
        node.addChild(sp);
      } else {
        const g = new Graphics();
        const r = 22 + Math.random() * 16;
        g.circle(0, 0, r).fill({ color: 0x9aa0ad, alpha: 0.55 });
        g.circle(r * 0.4, -r * 0.3, r * 0.6).fill({ color: 0xb6bcc8, alpha: 0.45 });
        node.addChild(g);
      }
      node.x = x + (Math.random() - 0.5) * 30;
      node.y = y + (Math.random() - 0.5) * 30;
      node.scale.set(0.5);
      const p = this.obtain(node);
      p.maxLife = 1.1 + Math.random() * 0.5;
      p.life = p.maxLife;
      p.vx = (Math.random() - 0.5) * 60;
      p.vy = -35 - Math.random() * 50;
      p.vr = (Math.random() - 0.5) * 2;
      p.scaleTo = 1.8;
      p.delay = i * 0.04;
      node.visible = false;
    }
  }

  /** 니어미스 반짝임 (A1) */
  spark(x: number, y: number, count = 8): void {
    for (let i = 0; i < count; i++) {
      const node = new Container();
      const t = tex('fx_spark');
      if (t) {
        const sp = new Sprite(t);
        sp.anchor.set(0.5);
        sp.width = 46;
        sp.height = 46;
        node.addChild(sp);
      } else {
        const g = new Graphics();
        g.star(0, 0, 4, 20, 6).fill(0xffd740);
        g.star(0, 0, 4, 11, 3).fill(0xffffff);
        node.addChild(g);
      }
      node.x = x;
      node.y = y;
      const p = this.obtain(node);
      p.maxLife = 0.5 + Math.random() * 0.2;
      p.life = p.maxLife;
      const ang = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const sp = 200 + Math.random() * 180;
      p.vx = Math.cos(ang) * sp;
      p.vy = Math.sin(ang) * sp;
      p.vr = (Math.random() - 0.5) * 12;
      p.grav = 220;
      p.scaleTo = 0.4;
    }
  }

  /** 충돌 스타버스트 */
  boom(x: number, y: number): void {
    const node = new Container();
    const t = tex('fx_boom');
    if (t) {
      const sp = new Sprite(t);
      sp.anchor.set(0.5);
      sp.width = 190;
      sp.height = 190;
      node.addChild(sp);
    } else {
      const g = new Graphics();
      g.star(0, 0, 9, 92, 42).fill(0xffd740);
      g.star(0, 0, 9, 92, 42).stroke({ width: 5, color: 0xff5252 });
      g.star(0, 0, 9, 52, 24).fill(0xffffff);
      node.addChild(g);
    }
    node.x = x;
    node.y = y;
    node.scale.set(0.4);
    const p = this.obtain(node);
    p.maxLife = 0.4;
    p.life = p.maxLife;
    p.vx = 0;
    p.vy = 0;
    p.vr = 0.8;
    p.scaleTo = 1.25;
  }

  floatText(x: number, y: number, text: string, color = 0xffffff, size = 34): void {
    const node = new Text({
      text,
      style: new TextStyle({
        fontFamily: FONT_STACK,
        fontSize: size,
        fontWeight: '900',
        fill: color,
        stroke: { color: 0x1a1c26, width: Math.max(4, size * 0.18) },
        align: 'center',
      }),
    });
    node.anchor.set(0.5);
    node.x = x;
    node.y = y;
    const p = this.obtain(node);
    p.maxLife = 1.0;
    p.life = p.maxLife;
    p.vx = (Math.random() - 0.5) * 40;
    p.vy = -120;
    p.grav = 130;
    p.scaleTo = 1.1;
  }

  update(dt: number): void {
    for (const p of this.pool) {
      if (!p.active) continue;
      if (p.delay > 0) {
        p.delay -= dt;
        if (p.delay <= 0) p.node.visible = true;
        continue;
      }
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        p.node.visible = false;
        p.node.removeFromParent();
        continue;
      }
      const t = 1 - p.life / p.maxLife;
      if (p.homing) {
        // 초반엔 튀어오르고 후반엔 잔고로 빨려들어간다
        const ease = t * t;
        p.node.x += p.vx * dt * (1 - ease);
        p.node.y += p.vy * dt * (1 - ease);
        p.node.x += (p.tx - p.node.x) * ease * 0.42;
        p.node.y += (p.ty - p.node.y) * ease * 0.42;
        p.node.scale.set(1 - ease * 0.55);
        p.node.alpha = 1 - ease * ease;
      } else {
        p.vy += p.grav * dt;
        p.node.x += p.vx * dt;
        p.node.y += p.vy * dt;
        p.node.rotation += p.vr * dt;
        p.node.scale.set(1 + (p.scaleTo - 1) * t);
        p.node.alpha = 1 - t * t;
      }
    }
  }

  clearAll(): void {
    for (const p of this.pool) {
      p.active = false;
      p.node.removeFromParent();
      p.node.destroy({ children: true });
    }
    this.pool.length = 0;
  }
}

/** 화면 흔들림 — 감쇠 진동 */
export class Shaker {
  private amount = 0;
  private time = 0;

  add(px: number): void {
    this.amount = Math.min(26, Math.max(this.amount, px));
  }

  update(dt: number): { x: number; y: number } {
    if (this.amount <= 0.05) {
      this.amount = 0;
      return { x: 0, y: 0 };
    }
    this.time += dt;
    this.amount *= Math.pow(0.008, dt); // 0.3초쯤에 사그라든다
    const a = this.amount;
    return {
      x: Math.sin(this.time * 71) * a,
      y: Math.cos(this.time * 63) * a * 0.8,
    };
  }
}
