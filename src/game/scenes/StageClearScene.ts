/**
 * 스테이지 클리어 정산 — 새 무대 오픈 연출.
 */
import { Container, Graphics } from 'pixi.js';
import type { StageDef } from '../../data/stages';
import { won } from '../economy';
import { sfxLevelUp } from '../sound';
import { Button, label, panel, UI } from '../ui/widgets';

export class StageClearScene extends Container {
  private t = 0;
  private box: Container;
  private btn: Button;
  private confetti: Array<{ g: Graphics; vx: number; vy: number; vr: number }> = [];
  onNext: (() => void) | null = null;

  constructor(
    cleared: StageDef,
    next: StageDef,
    stats: {
      passed: number;
      crashes: number;
      earned: number;
      bestCombo: number;
      maxChain: number;
      nearMiss: number;
    },
  ) {
    super();
    const bg = new Graphics();
    bg.rect(0, 0, UI.W, UI.H).fill(0x0f1220);
    this.addChild(bg);

    this.box = new Container();
    const p = panel(920, 1110, 0x1e2130, 44);
    p.stroke({ width: 4, color: 0x39405c });
    this.box.addChild(p);
    this.box.x = (UI.W - 920) / 2;
    this.box.y = 370;
    this.addChild(this.box);

    const kicker = label('무대 클리어!', 44, UI.gold, '900', 'center');
    kicker.anchor.set(0.5, 0);
    kicker.x = 460;
    kicker.y = 56;
    this.box.addChild(kicker);

    const name = label(`${cleared.emoji} ${cleared.name}`, 58, UI.text, '900', 'center');
    name.anchor.set(0.5, 0);
    name.x = 460;
    name.y = 118;
    this.box.addChild(name);

    // 별점: 사고 수 기준 (재미설계 B3)
    const per100 = stats.passed > 0 ? (stats.crashes / stats.passed) * 100 : 99;
    // 3세대 운전자의 실측 사고율이 통과 대비 ~27% 라, 첫 클리어가 무조건 0별이 되면
    // 성장 동기가 아니라 벌점이 된다. 1별을 첫 클리어 근처에 두고 위로 여유를 남긴다.
    const stars = per100 <= 4 ? 3 : per100 <= 12 ? 2 : per100 <= 35 ? 1 : 0;
    const starText = label(
      '★★★'.slice(0, stars).padEnd(3, '☆'),
      66,
      stars > 0 ? UI.gold : 0x4a5570,
      '900',
      'center',
    );
    starText.anchor.set(0.5, 0);
    starText.x = 460;
    starText.y = 182;
    this.box.addChild(starText);

    const rows: Array<[string, string]> = [
      ['통과시킨 차량', `${stats.passed.toLocaleString('ko-KR')}대`],
      ['일으킨 사고', `${stats.crashes.toLocaleString('ko-KR')}건`],
      ['최고 콤보', `×${stats.bestCombo.toFixed(1)}`],
      ['최다 연쇄추돌', stats.maxChain >= 3 ? `${stats.maxChain}중 💥` : '없음'],
      ['아슬아슬 통과', `${stats.nearMiss.toLocaleString('ko-KR')}회`],
      ['누적 통행료', won(stats.earned)],
    ];
    rows.forEach(([k, v], i) => {
      const y = 276 + i * 60;
      const kk = label(k, 29, UI.dim, '700');
      kk.x = 70;
      kk.y = y;
      const vv = label(v, 32, UI.text, '900');
      vv.anchor.set(1, 0);
      vv.x = 850;
      vv.y = y - 3;
      this.box.addChild(kk, vv);
    });

    const div = new Graphics();
    div.rect(70, 648, 780, 3).fill(0x39405c);
    this.box.addChild(div);

    const openTitle = label('새 무대 개방', 34, UI.green, '900', 'center');
    openTitle.anchor.set(0.5, 0);
    openTitle.x = 460;
    openTitle.y = 682;
    this.box.addChild(openTitle);

    const nextName = label(`${next.emoji} ${next.name}`, 62, UI.text, '900', 'center');
    nextName.anchor.set(0.5, 0);
    nextName.x = 460;
    nextName.y = 726;
    this.box.addChild(nextName);

    const nextSub = label(next.subtitle, 30, UI.dim, '700', 'center');
    nextSub.anchor.set(0.5, 0);
    nextSub.x = 460;
    nextSub.y = 800;
    this.box.addChild(nextSub);

    const goal = label(`목표 ${won(next.goal)}`, 34, UI.gold, '900', 'center');
    goal.anchor.set(0.5, 0);
    goal.x = 460;
    goal.y = 850;
    this.box.addChild(goal);

    const note = label(
      next.id === 2 ? '좌회전 전용 차선 · 버스와 트럭 등장' : '새로운 규칙이 기다린다',
      27,
      0x8b90a8,
      '700',
      'center',
    );
    note.anchor.set(0.5, 0);
    note.x = 460;
    note.y = 896;
    this.box.addChild(note);

    this.btn = new Button(700, 110, 0x2e7d52, 34);
    const bt = label('다음 무대로 →', 42, UI.text, '900');
    bt.anchor.set(0.5);
    bt.x = 350;
    bt.y = 55;
    this.btn.content.addChild(bt);
    this.btn.x = 110;
    this.btn.y = 950;
    this.btn.onTap = () => this.onNext?.();
    this.box.addChild(this.btn);

    const title = label('🚦 교통정리 킹', 46, 0x5a6584, '900', 'center');
    title.anchor.set(0.5, 0);
    title.x = UI.W / 2;
    title.y = 210;
    this.addChild(title);

    for (let i = 0; i < 42; i++) {
      const g = new Graphics();
      const c = [0xffd740, 0x69f0ae, 0xff5252, 0x448aff, 0xff9e45][i % 5];
      g.roundRect(-9, -14, 18, 28, 4).fill(c);
      g.x = Math.random() * UI.W;
      g.y = -Math.random() * 700;
      this.addChild(g);
      this.confetti.push({
        g,
        vx: (Math.random() - 0.5) * 90,
        vy: 240 + Math.random() * 320,
        vr: (Math.random() - 0.5) * 7,
      });
    }

    this.box.scale.set(0.88);
    this.box.pivot.set(460, 555);
    this.box.x = UI.W / 2;
    this.box.y = 370 + 555;
    sfxLevelUp();
  }

  update(dt: number): void {
    this.t += dt;
    const k = Math.min(1, this.t * 2.4);
    const e = 1 - Math.pow(1 - k, 3);
    this.box.scale.set(0.88 + 0.12 * e);
    this.btn.update(dt);

    for (const c of this.confetti) {
      c.g.x += c.vx * dt;
      c.g.y += c.vy * dt;
      c.g.rotation += c.vr * dt;
      if (c.g.y > UI.H + 40) {
        c.g.y = -40;
        c.g.x = Math.random() * UI.W;
      }
    }
  }

  destroy(): void {
    super.destroy({ children: true });
  }
}
