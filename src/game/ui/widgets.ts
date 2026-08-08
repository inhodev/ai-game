/**
 * 공용 UI 조각. 논리 해상도 1080×1920 기준의 픽셀 값을 그대로 쓴다.
 */
import { Container, Graphics, Text, TextStyle } from 'pixi.js';
import { FONT_STACK } from '../render/effects';

export const UI = {
  W: 1080,
  H: 1920,
  hudH: 250,
  barH: 470,
  navy: 0x2b2d42,
  panel: 0x1e2130,
  panelLight: 0x2a2e41,
  gold: 0xffd740,
  green: 0x69f0ae,
  red: 0xff5252,
  blue: 0x448aff,
  text: 0xf2f4f8,
  dim: 0x8b90a8,
} as const;

export function label(
  text: string,
  size: number,
  color: number = UI.text,
  weight: '400' | '600' | '700' | '800' | '900' = '800',
  align: 'left' | 'center' | 'right' = 'left',
): Text {
  return new Text({
    text,
    style: new TextStyle({
      fontFamily: FONT_STACK,
      fontSize: size,
      fontWeight: weight,
      fill: color,
      align,
      letterSpacing: -0.4,
    }),
  });
}

export function outlined(text: string, size: number, color: number, stroke = 0x1a1c26): Text {
  return new Text({
    text,
    style: new TextStyle({
      fontFamily: FONT_STACK,
      fontSize: size,
      fontWeight: '900',
      fill: color,
      stroke: { color: stroke, width: Math.max(4, size * 0.16) },
      align: 'center',
    }),
  });
}

export function panel(
  w: number,
  h: number,
  color: number = UI.panel,
  radius = 26,
  alpha = 1,
): Graphics {
  const g = new Graphics();
  g.roundRect(0, 0, w, h, radius).fill({ color, alpha });
  return g;
}

/** 눌리는 느낌이 나는 버튼 컨테이너 */
export class Button extends Container {
  private bg = new Graphics();
  private glow = new Graphics();
  readonly content = new Container();
  private w: number;
  private h: number;
  private radius: number;
  private baseColor: number;
  private pressed = false;
  private glowT = 0;
  private glowing = false;
  enabled = true;

  onTap: (() => void) | null = null;

  constructor(w: number, h: number, color: number = UI.panelLight, radius = 24) {
    super();
    this.w = w;
    this.h = h;
    this.radius = radius;
    this.baseColor = color;
    this.addChild(this.glow, this.bg, this.content);
    this.redraw();

    this.eventMode = 'static';
    this.cursor = 'pointer';
    this.hitArea = { contains: (x: number, y: number) => x >= 0 && y >= 0 && x <= this.w && y <= this.h };

    this.on('pointerdown', () => {
      if (!this.enabled) return;
      this.pressed = true;
      this.content.y = this.content.pivot.y + 3;
      this.redraw();
    });
    const release = (fire: boolean) => {
      if (!this.pressed) return;
      this.pressed = false;
      this.content.y = this.content.pivot.y;
      this.redraw();
      if (fire && this.enabled) this.onTap?.();
    };
    this.on('pointerup', () => release(true));
    this.on('pointerupoutside', () => release(false));
    this.on('pointercancel', () => release(false));
  }

  setColor(c: number): void {
    this.baseColor = c;
    this.redraw();
  }

  setEnabled(v: boolean): void {
    if (this.enabled === v) return;
    this.enabled = v;
    this.alpha = v ? 1 : 0.45;
    this.cursor = v ? 'pointer' : 'default';
  }

  /** 구매 가능할 때 은은하게 맥동 */
  setGlow(on: boolean): void {
    this.glowing = on;
    if (!on) this.glow.clear();
  }

  resize(w: number, h: number): void {
    this.w = w;
    this.h = h;
    this.redraw();
  }

  update(dt: number): void {
    if (!this.glowing) {
      // 글로우가 꺼지면 크기를 원래대로 되돌린다
      if (this.content.scale.x !== 1) {
        const k = 1 + (this.content.scale.x - 1) * Math.pow(0.001, dt);
        this.content.scale.set(Math.abs(k - 1) < 0.002 ? 1 : k);
      }
      return;
    }
    this.glowT += dt * 3.4;
    const wave = Math.sin(this.glowT);
    const a = 0.18 + wave * 0.14;
    this.glow.clear();
    this.glow
      .roundRect(-8, -8, this.w + 16, this.h + 16, this.radius + 8)
      .fill({ color: UI.gold, alpha: Math.max(0, a) });
    // 통통 튐 (재미설계 A3) — "지금 살 수 있다"가 눈에 걸리게
    if (!this.pressed) {
      this.content.pivot.set(this.w / 2, this.h / 2);
      this.content.position.set(this.w / 2, this.h / 2);
      this.content.scale.set(1 + Math.max(0, wave) * 0.022);
    }
  }

  private redraw(): void {
    const g = this.bg;
    g.clear();
    const off = this.pressed ? 0 : 6;
    // 밑판 (입체감)
    g.roundRect(0, off, this.w, this.h, this.radius).fill({ color: 0x11131f, alpha: 0.9 });
    g.roundRect(0, 0, this.w, this.h, this.radius).fill(this.baseColor);
    g.roundRect(0, 0, this.w, this.h * 0.42, this.radius).fill({
      color: 0xffffff,
      alpha: 0.06,
    });
  }
}
