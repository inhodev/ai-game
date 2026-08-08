/**
 * 상단 HUD — 잔고, 콤보, 스테이지 진행바, 세대 뱃지.
 */
import { Container, Graphics, Sprite, Text } from 'pixi.js';
import type { StageDef } from '../../data/stages';
import { TIERS } from '../../sim/driver';
import { tex } from '../assets';
import { won } from '../economy';
import { Button, label, panel, UI } from './widgets';

export class HUD extends Container {
  private moneyText: Text;
  private goalText: Text;
  private stageText: Text;
  private genText: Text;
  private comboText: Text;
  private comboBox: Container;
  private bar = new Graphics();
  private barBg = new Graphics();
  private shownMoney = 0;
  private comboPulse = 0;

  readonly muteBtn: Button;
  readonly menuBtn: Button;

  constructor(private stage: StageDef) {
    super();

    const bg = panel(UI.W + 40, UI.hudH + 30, 0x171a27, 34);
    bg.x = -20;
    bg.y = -30;
    this.addChild(bg);

    // 잔고
    const coin = tex('icon_coin');
    if (coin) {
      const sp = new Sprite(coin);
      sp.anchor.set(0.5);
      sp.width = 62;
      sp.height = 62;
      sp.x = 62;
      sp.y = 66;
      this.addChild(sp);
    } else {
      const g = new Graphics();
      g.circle(62, 66, 29).fill(UI.gold);
      g.circle(62, 66, 29).stroke({ width: 5, color: 0xc79a12 });
      g.circle(54, 58, 8).fill({ color: 0xffffff, alpha: 0.75 });
      this.addChild(g);
    }

    this.moneyText = label('₩0', 56, UI.text, '900');
    this.moneyText.x = 106;
    this.moneyText.y = 38;
    this.addChild(this.moneyText);

    // 콤보 뱃지
    this.comboBox = new Container();
    const cb = panel(220, 62, 0x3a1f1f, 31);
    this.comboBox.addChild(cb);
    this.comboText = label('🔥 ×2.0', 36, UI.gold, '900');
    this.comboText.x = 24;
    this.comboText.y = 12;
    this.comboBox.addChild(this.comboText);
    this.comboBox.x = UI.W - 412;
    this.comboBox.y = 30;
    this.comboBox.visible = false;
    this.addChild(this.comboBox);

    // 스테이지 · 세대
    this.stageText = label('', 30, UI.dim, '700');
    this.stageText.x = 30;
    this.stageText.y = 118;
    this.addChild(this.stageText);

    this.genText = label('', 29, UI.green, '800');
    this.genText.anchor.set(1, 0);
    this.genText.x = UI.W - 30;
    this.genText.y = 118;
    this.addChild(this.genText);

    // 진행바
    this.barBg.roundRect(30, 166, UI.W - 60, 26, 13).fill(0x0f111b);
    this.addChild(this.barBg, this.bar);

    this.goalText = label('', 26, UI.dim, '700');
    this.goalText.anchor.set(0.5, 0);
    this.goalText.x = UI.W / 2;
    this.goalText.y = 200;
    this.addChild(this.goalText);

    // 설정 (우측 상단 작은 버튼 2개)
    this.muteBtn = new Button(74, 74, 0x252a3d, 22);
    const mIcon = label('🔊', 38);
    mIcon.anchor.set(0.5);
    mIcon.x = 37;
    mIcon.y = 37;
    this.muteBtn.content.addChild(mIcon);
    this.muteBtn.x = UI.W - 172;
    this.muteBtn.y = 24;
    this.addChild(this.muteBtn);

    this.menuBtn = new Button(74, 74, 0x252a3d, 22);
    const gIcon = label('⚙️', 34);
    gIcon.anchor.set(0.5);
    gIcon.x = 37;
    gIcon.y = 37;
    this.menuBtn.content.addChild(gIcon);
    this.menuBtn.x = UI.W - 88;
    this.menuBtn.y = 24;
    this.addChild(this.menuBtn);
  }

  setMuteIcon(muted: boolean): void {
    const t = this.muteBtn.content.children[0] as Text;
    t.text = muted ? '🔇' : '🔊';
  }

  setStage(stage: StageDef): void {
    this.stage = stage;
  }

  update(
    dt: number,
    money: number,
    stageEarned: number,
    comboMult: number,
    showCombo: boolean,
    schoolLevel: number,
  ): void {
    // 잔고 카운트업
    const diff = money - this.shownMoney;
    if (Math.abs(diff) < 1) this.shownMoney = money;
    else this.shownMoney += diff * Math.min(1, dt * 9);
    this.moneyText.text = won(this.shownMoney);

    const tier = TIERS[Math.min(schoolLevel, TIERS.length - 1)];
    this.genText.text = `🧠 GEN ${tier.gen} · ${tier.name}`;
    this.stageText.text = `${this.stage.emoji} ${this.stage.name}`;

    const p = Math.max(0, Math.min(1, stageEarned / this.stage.goal));
    this.bar.clear();
    if (p > 0.001) {
      this.bar
        .roundRect(30, 166, Math.max(26, (UI.W - 60) * p), 26, 13)
        .fill(p >= 1 ? UI.green : UI.gold);
    }
    this.goalText.text =
      p >= 1
        ? '목표 달성! 다음 무대로 →'
        : `다음 무대까지 ${won(Math.max(0, this.stage.goal - stageEarned))}`;
    this.goalText.style.fill = p >= 1 ? UI.green : UI.dim;

    this.comboBox.visible = showCombo;
    if (showCombo) {
      this.comboText.text = `🔥 ×${comboMult.toFixed(1)}`;
      this.comboPulse += dt * 6;
      this.comboBox.scale.set(1 + Math.sin(this.comboPulse) * 0.03);
      this.comboBox.pivot.set(110, 31);
      this.comboBox.x = UI.W - 412 + 110;
      this.comboBox.y = 30 + 31;
    }

    this.muteBtn.update(dt);
    this.menuBtn.update(dt);
  }

  /** 코인이 빨려들어갈 목표점 */
  get coinTarget(): { x: number; y: number } {
    return { x: 62, y: 66 };
  }
}
