/**
 * 모달 — 오프라인 수익, 설정, 스테이지3 잠금 티저.
 */
import { Container, Graphics, Sprite, Text } from 'pixi.js';
import { tex } from '../assets';
import { won, type OfflineReward } from '../economy';
import { crashesPerMinute, driverTag } from '../drivernames';
import type { DriverTier } from '../../sim/driver';
import type { StageDef } from '../../data/stages';
import { Button, label, panel, UI } from './widgets';

export class Modal extends Container {
  protected box: Container;
  private scrim: Graphics;
  private t = 0;
  private closing = false;
  onClose: (() => void) | null = null;

  constructor(w: number, h: number) {
    super();
    this.scrim = new Graphics();
    this.scrim.rect(0, 0, UI.W, UI.H).fill({ color: 0x0a0c14, alpha: 0.78 });
    this.scrim.eventMode = 'static';
    this.addChild(this.scrim);

    this.box = new Container();
    const bg = panel(w, h, 0x232739, 40);
    bg.stroke({ width: 4, color: 0x39405c });
    this.box.addChild(bg);
    this.box.x = (UI.W - w) / 2;
    this.box.y = (UI.H - h) / 2;
    this.box.pivot.set(w / 2, h / 2);
    this.box.x += w / 2;
    this.box.y += h / 2;
    this.addChild(this.box);
    this.box.scale.set(0.86);
    this.alpha = 0;
  }

  close(): void {
    if (this.closing) return;
    this.closing = true;
    this.onClose?.();
  }

  update(dt: number): void {
    this.t += dt;
    const k = Math.min(1, this.t * 6);
    this.alpha = this.closing ? Math.max(0, this.alpha - dt * 8) : k;
    const e = 1 - Math.pow(1 - k, 3);
    this.box.scale.set(0.86 + 0.14 * e + (this.closing ? 0 : 0));
    if (this.closing && this.alpha <= 0) this.removeFromParent();
  }

  get done(): boolean {
    return this.closing && this.alpha <= 0;
  }
}

export class OfflinePopup extends Modal {
  private btn: Button;

  /**
   * 재미설계 C1 — 돈만 주는 팝업이 아니라 "그동안 무슨 일이 있었는지" 리포트를 준다.
   * 사고 건수는 지금 배치된 세대의 실측 사고율에서 추정하고, 범인에게 이름을 붙인다.
   */
  constructor(reward: OfflineReward, tier: DriverTier, seed: number) {
    super(880, 700);
    const { seconds, amount, capped } = reward;

    const title = label('당신이 없는 동안', 42, UI.dim, '800', 'center');
    title.anchor.set(0.5, 0);
    title.x = 440;
    title.y = 48;
    this.box.addChild(title);

    const sub = label('교차로가 벌었습니다', 52, UI.text, '900', 'center');
    sub.anchor.set(0.5, 0);
    sub.x = 440;
    sub.y = 98;
    this.box.addChild(sub);

    const coin = tex('icon_coin');
    if (coin) {
      const sp = new Sprite(coin);
      sp.anchor.set(0.5);
      sp.width = 108;
      sp.height = 108;
      sp.x = 440;
      sp.y = 238;
      this.box.addChild(sp);
    } else {
      const g = new Graphics();
      g.circle(440, 238, 50).fill(UI.gold);
      g.circle(440, 238, 50).stroke({ width: 8, color: 0xc79a12 });
      g.circle(424, 222, 14).fill({ color: 0xffffff, alpha: 0.7 });
      this.box.addChild(g);
    }

    const amt = label(won(amount), 66, UI.gold, '900', 'center');
    amt.anchor.set(0.5, 0);
    amt.x = 440;
    amt.y = 306;
    this.box.addChild(amt);

    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const timeStr = h > 0 ? `${h}시간 ${m}분` : `${m}분`;
    const note = label(capped ? `${timeStr} · 상한 2시간` : timeStr, 27, UI.dim, '700', 'center');
    note.anchor.set(0.5, 0);
    note.x = 440;
    note.y = 386;
    this.box.addChild(note);

    // ---- 사고 리포트 ----
    const minutes = seconds / 60;
    const crashes = Math.round(minutes * crashesPerMinute(tier.gen));
    const culpritSeed = Math.floor(seed / 60000) + tier.gen;
    let report: string;
    if (crashes <= 0) {
      report = `그동안 사고 0건.\n${tier.gen}세대는 믿을 만합니다.`;
    } else {
      const blame = Math.max(1, Math.round(crashes * (tier.gen <= 20 ? 0.7 : 0.4)));
      report =
        `그동안 사고 ${crashes}건,\n` +
        `${driverTag(culpritSeed, tier.gen)}가 ${blame}건 냈습니다.`;
    }
    const rep = label(report, 29, crashes > 0 ? 0xffb3b3 : UI.green, '800', 'center');
    rep.anchor.set(0.5, 0);
    rep.x = 440;
    rep.y = 432;
    this.box.addChild(rep);

    this.btn = new Button(560, 96, 0x2e7d52, 30);
    const t = label('받기', 40, UI.text, '900');
    t.anchor.set(0.5);
    t.x = 280;
    t.y = 48;
    this.btn.content.addChild(t);
    this.btn.x = 160;
    this.btn.y = 556;
    this.btn.onTap = () => this.close();
    this.box.addChild(this.btn);
  }

  update(dt: number): void {
    super.update(dt);
    this.btn.update(dt);
  }
}

export class SettingsPopup extends Modal {
  private buttons: Button[] = [];
  onReset: (() => void) | null = null;
  private confirming = false;
  private resetBtn: Button;
  private resetLabel: Text;

  constructor(stats: {
    passed: number;
    crashes: number;
    earned: number;
    gen: number;
    bestStreak: number;
    nearMiss: number;
  }) {
    super(880, 860);

    const title = label('교통정리 킹', 48, UI.text, '900', 'center');
    title.anchor.set(0.5, 0);
    title.x = 440;
    title.y = 46;
    this.box.addChild(title);

    const rows: Array<[string, string]> = [
      ['총 통과 차량', `${stats.passed.toLocaleString('ko-KR')}대`],
      ['총 사고', `${stats.crashes.toLocaleString('ko-KR')}건`],
      ['누적 수입', won(stats.earned)],
      ['현재 운전자 세대', `GEN ${stats.gen}`],
      ['최장 무사고', `${stats.bestStreak.toLocaleString('ko-KR')}대`],
      ['아슬아슬 통과', `${stats.nearMiss.toLocaleString('ko-KR')}회`],
    ];
    rows.forEach(([k, v], i) => {
      const y = 150 + i * 68;
      const kk = label(k, 30, UI.dim, '700');
      kk.x = 70;
      kk.y = y;
      const vv = label(v, 32, UI.text, '900');
      vv.anchor.set(1, 0);
      vv.x = 810;
      vv.y = y - 2;
      this.box.addChild(kk, vv);
    });

    const hint = label(
      '교차로 아무 데나 탭 = 신호 전환\n사고 차량 탭 = 즉시 견인 (견인비 2배)',
      26,
      UI.dim,
      '700',
      'center',
    );
    hint.anchor.set(0.5, 0);
    hint.x = 440;
    hint.y = 578;
    this.box.addChild(hint);

    this.resetBtn = new Button(560, 88, 0x5a2330, 28);
    this.resetLabel = label('진행 초기화', 34, 0xffb3b3, '900');
    this.resetLabel.anchor.set(0.5);
    this.resetLabel.x = 280;
    this.resetLabel.y = 44;
    this.resetBtn.content.addChild(this.resetLabel);
    this.resetBtn.x = 160;
    this.resetBtn.y = 646;
    this.resetBtn.onTap = () => {
      if (!this.confirming) {
        this.confirming = true;
        this.resetLabel.text = '정말 초기화? 한 번 더 탭';
        this.resetBtn.setColor(0x8b1e35);
      } else {
        this.onReset?.();
      }
    };
    this.box.addChild(this.resetBtn);
    this.buttons.push(this.resetBtn);

    const close = new Button(560, 96, 0x33405e, 30);
    const ct = label('닫기', 38, UI.text, '900');
    ct.anchor.set(0.5);
    ct.x = 280;
    ct.y = 48;
    close.content.addChild(ct);
    close.x = 160;
    close.y = 754;
    close.onTap = () => this.close();
    this.box.addChild(close);
    this.buttons.push(close);
  }

  update(dt: number): void {
    super.update(dt);
    for (const b of this.buttons) b.update(dt);
  }
}

/** 스테이지 3 잠금 티저 (실루엣 + ???) */
export class TeaserPopup extends Modal {
  private btn: Button;

  constructor(stage: StageDef) {
    super(880, 700);

    const art = new Container();
    const t = stage.teaserAsset ? tex(stage.teaserAsset) : null;
    if (t) {
      const sp = new Sprite(t);
      sp.anchor.set(0.5);
      sp.width = 700;
      sp.height = 380;
      sp.x = 440;
      sp.y = 240;
      sp.tint = 0x4a5570;
      art.addChild(sp);
    } else {
      // 공항 실루엣 폴백 (관제탑 + 활주로)
      const g = new Graphics();
      g.roundRect(90, 90, 700, 300, 24).fill(0x161a28);
      g.rect(120, 296, 640, 30).fill(0x2b3145);
      for (let i = 0; i < 9; i++) g.rect(150 + i * 68, 306, 34, 8).fill(0x3d4664);
      g.roundRect(560, 150, 46, 150, 10).fill(0x2b3145);
      g.roundRect(540, 128, 86, 46, 12).fill(0x39405c);
      g.moveTo(200, 260).lineTo(300, 230).lineTo(360, 250).lineTo(300, 268).closePath().fill(0x39405c);
      art.addChild(g);
    }
    this.box.addChild(art);

    const q = label('? ? ?', 96, 0x5a6584, '900', 'center');
    q.anchor.set(0.5);
    q.x = 440;
    q.y = 240;
    this.box.addChild(q);

    const name = label(`${stage.emoji} ${stage.name}`, 44, UI.text, '900', 'center');
    name.anchor.set(0.5, 0);
    name.x = 440;
    name.y = 430;
    this.box.addChild(name);

    const sub = label(stage.subtitle, 28, UI.dim, '700', 'center');
    sub.anchor.set(0.5, 0);
    sub.x = 440;
    sub.y = 486;
    this.box.addChild(sub);

    const lock = label('🔒 다음 업데이트에서 개방', 26, 0x6b7490, '700', 'center');
    lock.anchor.set(0.5, 0);
    lock.x = 440;
    lock.y = 534;
    this.box.addChild(lock);

    this.btn = new Button(560, 92, 0x33405e, 30);
    const ct = label('닫기', 36, UI.text, '900');
    ct.anchor.set(0.5);
    ct.x = 280;
    ct.y = 46;
    this.btn.content.addChild(ct);
    this.btn.x = 160;
    this.btn.y = 580;
    this.btn.onTap = () => this.close();
    this.box.addChild(this.btn);
  }

  update(dt: number): void {
    super.update(dt);
    this.btn.update(dt);
  }
}
