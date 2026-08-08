/**
 * 하단 업그레이드 바 — 6버튼 (2행 × 3열).
 * 구매 가능하면 금색 글로우, 최대 레벨이면 잠금 표시.
 */
import { Container, Sprite, Text } from 'pixi.js';
import type { Economy } from '../economy';
import { wonShort } from '../economy';
import { tex } from '../assets';
import { UPGRADES, type UpgradeDef, type UpgradeId, type UpgradeLevels } from '../upgrades';
import { Button, label, panel, UI } from './widgets';

const COLS = 3;
const ROWS = 2;
const PAD = 18;

interface Cell {
  def: UpgradeDef;
  btn: Button;
  lv: Text;
  effect: Text;
  price: Text;
}

export class UpgradeBar extends Container {
  private cells: Cell[] = [];
  onBuy: ((id: UpgradeId) => void) | null = null;

  constructor() {
    super();
    const bg = panel(UI.W + 40, UI.barH + 40, 0x171a27, 36);
    bg.x = -20;
    this.addChild(bg);

    const cw = (UI.W - PAD * (COLS + 1)) / COLS;
    const ch = (UI.barH - PAD * (ROWS + 1)) / ROWS;

    UPGRADES.forEach((def, i) => {
      const col = i % COLS;
      const row = Math.floor(i / COLS);
      const btn = new Button(cw, ch, 0x2a2e41, 26);
      btn.x = PAD + col * (cw + PAD);
      btn.y = PAD + row * (ch + PAD);
      btn.onTap = () => this.onBuy?.(def.id);

      // 아이콘
      const t = tex(def.icon);
      if (t) {
        const sp = new Sprite(t);
        sp.anchor.set(0.5);
        sp.width = 62;
        sp.height = 62;
        sp.x = 52;
        sp.y = 48;
        btn.content.addChild(sp);
      } else {
        const e = label(def.emoji, 50);
        e.anchor.set(0.5);
        e.x = 52;
        e.y = 48;
        btn.content.addChild(e);
      }

      const name = label(def.name, 29, UI.text, '900');
      name.x = 92;
      name.y = 18;
      btn.content.addChild(name);

      const lv = label('Lv.0', 25, UI.gold, '800');
      lv.x = 92;
      lv.y = 54;
      btn.content.addChild(lv);

      const effect = label('', 23, UI.dim, '700');
      effect.x = 22;
      effect.y = 96;
      btn.content.addChild(effect);

      const price = label('', 32, UI.green, '900');
      price.x = 22;
      price.y = 132;
      btn.content.addChild(price);

      this.addChild(btn);
      this.cells.push({ def, btn, lv, effect, price });
    });
  }

  update(dt: number, levels: UpgradeLevels, eco: Economy): void {
    for (const c of this.cells) {
      const lv = levels[c.def.id];
      const maxed = lv >= c.def.maxLevel;
      const cost = c.def.price(lv);
      const can = !maxed && eco.money >= cost;

      c.lv.text = `Lv.${lv}${maxed ? ' MAX' : ''}`;
      c.effect.text = truncate(c.def.effect(lv), 20);
      c.price.text = maxed ? '완료' : wonShort(cost);
      c.price.style.fill = maxed ? UI.dim : can ? UI.green : UI.dim;
      c.btn.setEnabled(!maxed);
      c.btn.setGlow(can);
      c.btn.setColor(can ? 0x33405e : 0x2a2e41);
      c.btn.update(dt);
    }
  }
}

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}
