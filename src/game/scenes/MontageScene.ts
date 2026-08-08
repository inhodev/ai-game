/**
 * 훈련소 몽타주 — 이 게임의 시그니처.
 *
 * 연출용 가짜 카운터가 아니다. 실제 sim 을 12배속으로 돌리면서
 * 운전자 가중치를 낮은 세대 체크포인트 → 높은 세대 체크포인트로 실제로 갈아끼운다.
 * 화면의 사고 카운터는 그 sim 에서 실제로 난 사고 수다.
 */
import { Container, Graphics, Sprite, Text } from 'pixi.js';
import { STAGES, type StageTheme } from '../../data/stages';
import { lerpGenome } from '../../sim/brain';
import { TIERS } from '../../sim/driver';
import { getIntersection, World } from '../../sim/world';
import { genomeForLevel } from '../checkpoints';
import { tex } from '../assets';
import { Effects } from '../render/effects';
import { WorldView } from '../render/WorldView';
import { sfxGenTick, sfxLevelUp } from '../sound';
import { label, panel, UI } from '../ui/widgets';

/**
 * 훈련소는 실제 도로가 아니라 시뮬레이터 안이다.
 * 같은 교차로 기하를 쓰되 테마만 어두운 홀로그램으로 갈아끼운다.
 */
const MONTAGE_THEME: StageTheme = {
  ground: 0x0d1424,
  groundAlt: 0x0a1020,
  asphalt: 0x1a2540,
  asphaltDark: 0x142036,
  line: 0x1de9b6,
  sidewalk: 0x131d33,
  prop: [0x16233c, 0x1b2c49, 0x122038, 0x1e3352],
  groundTile: null,
  // 훈련소 안이므로 소품도 홀로그램 색으로 눌러 준다
  propTint: 0x33507d,
};

/** 시뮬 배속 */
const SPEED = 12;
/** 총 연출 시간 (초) */
const DURATION = 5.8;
/** 마지막 "배치 완료" 홀드 */
const OUTRO = 1.4;

const TOP = 430;
const BOTTOM = 1500;

export class MontageScene extends Container {
  private world: World;
  private view: WorldView;
  private fx = new Effects();
  private genText: Text;
  private crashText: Text;
  private passText: Text;
  private titleText: Text;
  private doneText: Text;
  private grid = new Graphics();
  private scrim = new Graphics();

  private t = 0;
  private outroT = 0;
  private lastStep = -1;
  private crashCount = 0;
  private displayGen = 0;
  private shownCrash = 0;
  private finished = false;

  onDone: (() => void) | null = null;

  constructor(
    private readonly fromLevel: number,
    private readonly toLevel: number,
  ) {
    super();

    const bg = new Graphics();
    bg.rect(0, 0, UI.W, UI.H).fill(0x0d1020);
    this.addChild(bg);

    const bgTex = tex('bg_montage');
    if (bgTex) {
      const sp = new Sprite(bgTex);
      sp.width = UI.W;
      sp.height = UI.H;
      sp.alpha = 0.9;
      this.addChild(sp);
    } else {
      for (let x = 0; x <= UI.W; x += 60) {
        this.grid.moveTo(x, 0).lineTo(x, UI.H);
      }
      for (let y = 0; y <= UI.H; y += 60) {
        this.grid.moveTo(0, y).lineTo(UI.W, y);
      }
      this.grid.stroke({ width: 1.5, color: 0x1de9b6, alpha: 0.1 });
      this.addChild(this.grid);
    }

    // 실제 sim — 훈련과 동일한 스테이지 1 기하, 8초 자동 신호
    const stage = { ...STAGES[0], theme: MONTAGE_THEME };
    this.world = new World({
      stage,
      seed: 90210,
      tier: TIERS[fromLevel],
      genomes: [genomeForLevel(fromLevel) ?? new Float64Array(82)],
      spawnMult: 2.2,
      unlockLevel: 0,
      towTime: 3.5,
      autoLevel: 1,
      maxCars: 34,
    });

    this.view = new WorldView(stage, getIntersection(stage));
    this.view.alpha = 0.96;
    this.addChild(this.view);
    this.view.layout(UI.W / 2, (TOP + BOTTOM) / 2, UI.W * 0.96, BOTTOM - TOP);

    this.scrim.rect(0, 0, UI.W, UI.H).fill({ color: 0x0d1020, alpha: 1 });
    this.addChild(this.scrim);

    this.addChild(this.fx);

    // ---- 홀로그램 패널 ----
    const head = panel(UI.W - 120, 300, 0x101a2e, 34, 0.92);
    head.x = 60;
    head.y = 90;
    head.stroke({ width: 3, color: 0x1de9b6, alpha: 0.5 });
    this.addChild(head);

    this.titleText = label('🎓 운전학원 · 신경망 재훈련', 38, 0x1de9b6, '900', 'center');
    this.titleText.anchor.set(0.5, 0);
    this.titleText.x = UI.W / 2;
    this.titleText.y = 124;
    this.addChild(this.titleText);

    this.genText = label('GEN 003', 108, UI.gold, '900', 'center');
    this.genText.anchor.set(0.5, 0);
    this.genText.x = UI.W / 2;
    this.genText.y = 176;
    this.addChild(this.genText);

    this.crashText = label('사고 0', 40, 0xff5252, '900');
    this.crashText.anchor.set(0, 0);
    this.crashText.x = 110;
    this.crashText.y = 312;
    this.addChild(this.crashText);

    this.passText = label('통과 0', 40, 0x69f0ae, '900');
    this.passText.anchor.set(1, 0);
    this.passText.x = UI.W - 110;
    this.passText.y = 312;
    this.addChild(this.passText);

    this.doneText = label('', 52, UI.text, '900', 'center');
    this.doneText.anchor.set(0.5);
    this.doneText.x = UI.W / 2;
    this.doneText.y = 1660;
    this.addChild(this.doneText);

    const foot = label(
      '유전 알고리즘 체크포인트를 실시간으로 교체하는 중',
      26,
      0x6b7490,
      '700',
      'center',
    );
    foot.anchor.set(0.5, 0);
    foot.x = UI.W / 2;
    foot.y = 1740;
    this.addChild(foot);
  }

  /** 진행도 0..1 에 해당하는 세대·게놈으로 운전자를 교체한다 */
  private applyProgress(p: number): void {
    const a = TIERS[this.fromLevel];
    const b = TIERS[this.toLevel];
    // 세대 카운터는 로그 스케일로 올라가야 3 → 1000 이 자연스럽다
    const gen = Math.round(Math.exp(Math.log(a.gen) + (Math.log(b.gen) - Math.log(a.gen)) * p));
    this.displayGen = gen;

    const ga = genomeForLevel(this.fromLevel);
    const gb = genomeForLevel(this.toLevel);
    if (ga && gb) {
      this.world.genomes = [lerpGenome(ga, gb, p)];
    }
    // 노이즈 파라미터도 같이 보간 — 행동 개선이 눈에 보여야 한다
    this.world.tier = {
      gen,
      name: p < 0.5 ? a.name : b.name,
      desc: '',
      perceptionNoise: a.perceptionNoise + (b.perceptionNoise - a.perceptionNoise) * p,
      reactionDelayMs: a.reactionDelayMs + (b.reactionDelayMs - a.reactionDelayMs) * p,
      redlightIgnoreProb:
        a.redlightIgnoreProb + (b.redlightIgnoreProb - a.redlightIgnoreProb) * p,
      jerkProb: a.jerkProb + (b.jerkProb - a.jerkProb) * p,
      tailgate: a.tailgate + (b.tailgate - a.tailgate) * p,
      anticipation: a.anticipation + (b.anticipation - a.anticipation) * p,
    };
  }

  update(dt: number): void {
    if (this.finished) return;

    if (this.t < DURATION) {
      const p = Math.min(1, this.t / DURATION);
      this.applyProgress(p);

      // 12배속 sim (프레임당 스텝 수 상한을 둬서 저사양에서 늘어지지 않게)
      const step = 1 / 60;
      let budget = Math.min(dt, 0.05) * SPEED;
      let guard = 0;
      while (budget > 0 && guard++ < 40) {
        this.world.tick(step);
        budget -= step;
        for (const e of this.world.events) {
          if (e.type === 'crash') this.crashCount++;
        }
        this.world.events.length = 0;
      }

      this.view.sync(this.world);
      this.scrim.alpha = Math.max(0, 0.55 - this.t * 1.6);

      // 세대 카운터 틱 사운드
      const step10 = Math.floor(p * 10);
      if (step10 !== this.lastStep) {
        this.lastStep = step10;
        sfxGenTick(step10);
      }

      this.genText.text = `GEN ${String(this.displayGen).padStart(3, '0')}`;
      // 사고 카운터는 "구간 누적"이 아니라 최근 추세로 보여야 감소가 읽힌다
      const recent = this.crashCount;
      this.shownCrash += (recent - this.shownCrash) * Math.min(1, dt * 8);
      this.crashText.text = `사고 ${Math.round(this.shownCrash)}`;
      this.passText.text = `통과 ${this.world.stats.passed}`;

      this.titleText.alpha = 0.7 + Math.sin(this.t * 6) * 0.3;
      this.t += dt;
      if (this.t >= DURATION) {
        sfxLevelUp();
        const tier = TIERS[this.toLevel];
        this.doneText.text = `🎓 ${tier.gen}세대 운전자 배치 완료!`;
        this.genText.text = `GEN ${String(tier.gen).padStart(3, '0')}`;
      }
    } else {
      this.outroT += dt;
      const k = Math.min(1, this.outroT * 3);
      this.doneText.scale.set(0.7 + 0.3 * (1 - Math.pow(1 - k, 3)));
      // 배치 완료 후에도 sim 은 계속 돌아 새 운전자를 보여준다
      for (let i = 0; i < 6; i++) this.world.tick(1 / 60);
      this.world.events.length = 0;
      this.view.sync(this.world);
      this.passText.text = `통과 ${this.world.stats.passed}`;
      if (this.outroT >= OUTRO) {
        this.finished = true;
        this.onDone?.();
      }
    }

    this.fx.update(dt);
  }

  destroy(): void {
    this.fx.clearAll();
    this.view.clearAll();
    super.destroy({ children: true });
  }
}
