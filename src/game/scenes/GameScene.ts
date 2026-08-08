/**
 * 메인 플레이 씬.
 * 조작은 전부 "탭" 하나로 수렴한다 — 교차로 탭 = 신호 전환, 사고차 탭 = 즉시 견인.
 */
import { Container, Graphics } from 'pixi.js';
import { RNG } from '../../core/rng';
import type { StageDef } from '../../data/stages';
import { STAGES } from '../../data/stages';
import { TIERS } from '../../sim/driver';
import { getIntersection, World } from '../../sim/world';
import { genomeForLevel } from '../checkpoints';
import { crashLine, nearMissLine } from '../drivernames';
import { Economy } from '../economy';
import { Effects, Shaker } from '../render/effects';
import { WorldView } from '../render/WorldView';
import {
  sfxBuy,
  sfxCoin,
  sfxCrash,
  sfxDenied,
  sfxHorn,
  sfxLevelUp,
  sfxNearMiss,
  sfxTap,
  sfxTow,
} from '../sound';
import { vibrate } from '../haptics';
import { HUD } from '../ui/HUD';
import { UpgradeBar } from '../ui/UpgradeBar';
import { label, UI } from '../ui/widgets';
import {
  towTime,
  trafficMult,
  UPGRADE_BY_ID,
  type UpgradeId,
  type UpgradeLevels,
} from '../upgrades';

export interface GameSceneHooks {
  onStageClear(stage: StageDef): void;
  onSchoolPurchase(fromLevel: number, toLevel: number): void;
  onOpenSettings(): void;
  onToggleMute(): void;
  onDirty(): void;
}

const WORLD_TOP = UI.hudH + 20;
const WORLD_BOTTOM = UI.H - UI.barH - 20;

/* ---- A4 juice 튜닝 (플레이 피드백 ①: 사고 화면흔들림 과함) ----
 * 슬로모·줌은 그대로 둔다 (시선을 사고 지점에 모아주는 역할).
 * 흔들림만 "쿵" 정도로 낮춘다. */
const SHAKE_CRASH = 5;
const SHAKE_CHAIN = 9;
const CRASH_FLASH_TIME = 0.1;
const CRASH_FLASH_ALPHA = 0.22;

export class GameScene extends Container {
  readonly world: World;
  readonly view: WorldView;
  private worldWrap = new Container();
  private fx = new Effects();
  private shaker = new Shaker();
  private hud: HUD;
  private bar: UpgradeBar;
  private hint: Container | null = null;
  private hintTimer = 0;
  private tapCount = 0;
  private clearTriggered = false;
  private crashFlash = new Graphics();
  private crashFlashT = 0;

  /* 슬로모·줌 (재미설계 A1/A2) — 사고와 니어미스를 "구경거리"로 만든다 */
  private slowmoT = 0;
  private slowmoScale = 1;
  private zoomT = 0;
  private zoomDur = 0;
  private zoomFocus = { x: UI.W / 2, y: (WORLD_TOP + WORLD_BOTTOM) / 2 };
  private zoomAmount = 0;

  /* B2 명예 주행 — 몽타주 직후 수입 ×2 + 헤드라이트 반짝임 */
  private honorT = 0;
  private honorBanner: Container | null = null;

  private fxRng = new RNG(0xc0ffee);

  constructor(
    public stage: StageDef,
    private readonly eco: Economy,
    private readonly levels: UpgradeLevels,
    private readonly hooks: GameSceneHooks,
  ) {
    super();

    this.world = new World({
      stage,
      seed: (Date.now() & 0xffff) + stage.id * 977,
      tier: TIERS[levels.school],
      genomes: genomeFor(levels.school),
      spawnMult: trafficMult(levels.traffic),
      unlockLevel: Math.max(stage.minUnlock, levels.vehicles),
      towTime: towTime(levels.tow),
      autoLevel: levels.autoSignal,
      maxCars: 48,
      // 첫 무대·최저 세대에서만 — GEN 1000 운전자가 갑자기 신호를 씹으면 안 된다
      chaosInsurance: stage.id === 1 && levels.school === 0,
    });

    const it = getIntersection(stage);
    this.view = new WorldView(stage, it);
    this.worldWrap.addChild(this.view);
    this.addChild(this.worldWrap);

    // 교차로 영역 전체가 탭 판정 (원버튼 철학 — 신호등만 맞히라고 하면 모바일에서 짜증난다)
    const tapZone = new Graphics();
    tapZone
      .rect(0, WORLD_TOP, UI.W, WORLD_BOTTOM - WORLD_TOP)
      .fill({ color: 0xffffff, alpha: 0.001 });
    tapZone.eventMode = 'static';
    tapZone.cursor = 'pointer';
    tapZone.on('pointertap', (e) => {
      const p = e.getLocalPosition(this.worldWrap);
      this.onTap(p.x, p.y);
    });
    this.addChild(tapZone);

    this.addChild(this.fx);

    this.crashFlash.rect(0, 0, UI.W, UI.H).fill({ color: 0xff5252, alpha: 1 });
    this.crashFlash.alpha = 0;
    this.addChild(this.crashFlash);

    this.hud = new HUD(stage);
    this.hud.muteBtn.onTap = () => hooks.onToggleMute();
    this.hud.menuBtn.onTap = () => hooks.onOpenSettings();
    this.addChild(this.hud);

    this.bar = new UpgradeBar();
    this.bar.y = UI.H - UI.barH;
    this.bar.onBuy = (id) => this.buy(id);
    this.addChild(this.bar);

    this.fx.coinTarget = this.hud.coinTarget;
    this.layoutWorld();
    this.showHint();
  }

  setMuteIcon(muted: boolean): void {
    this.hud.setMuteIcon(muted);
  }

  private layoutWorld(): void {
    this.view.layout(
      UI.W / 2,
      (WORLD_TOP + WORLD_BOTTOM) / 2,
      UI.W,
      WORLD_BOTTOM - WORLD_TOP,
    );
  }

  /* ------------------ 입력 ------------------ */

  private onTap(localX: number, localY: number): void {
    // 사고 차량을 정확히 노렸으면 즉시 견인
    const hit = this.view.pickCrashed(this.world, localX, localY, 64);
    if (hit) {
      const fee = this.eco.onForceTow();
      this.world.forceTow(hit);
      sfxTow();
      vibrate(12);
      const p = this.view.carToParent(hit, this.world);
      this.fx.floatText(p.x, p.y, `-₩${fee.toLocaleString('ko-KR')}`, 0xff8a80, 30);
      this.hooks.onDirty();
      return;
    }

    if (this.levels.autoSignal >= 1) {
      // 자동화 상태에서도 수동 개입은 허용 (조바심 해소)
      if (this.world.tapSignal()) sfxTap();
      return;
    }
    if (this.world.tapSignal()) {
      sfxTap();
      this.tapCount++;
      if (this.tapCount >= 2) this.hideHint();
    } else {
      sfxHorn();
    }
  }

  private buy(id: UpgradeId): void {
    const def = UPGRADE_BY_ID[id];
    const lv = this.levels[id];
    if (lv >= def.maxLevel) return;
    const cost = def.price(lv);
    if (!this.eco.spend(cost)) {
      sfxDenied();
      return;
    }
    this.levels[id] = lv + 1;
    sfxBuy();
    this.applyUpgrades();
    this.hooks.onDirty();

    if (id === 'school') {
      this.hooks.onSchoolPurchase(lv, lv + 1);
    } else {
      sfxLevelUp();
      this.fx.floatText(UI.W / 2, WORLD_BOTTOM - 60, `${def.emoji} ${def.name} Lv.${lv + 1}`, UI.gold, 40);
    }
  }

  /** 업그레이드 레벨 → 월드 파라미터 반영 */
  applyUpgrades(): void {
    this.world.spawnMult = trafficMult(this.levels.traffic);
    this.world.unlockLevel = Math.max(this.stage.minUnlock, this.levels.vehicles);
    this.world.towTime = towTime(this.levels.tow);
    this.world.autoLevel = this.levels.autoSignal;
    this.world.tier = TIERS[this.levels.school];
    this.world.genomes = genomeFor(this.levels.school);
  }

  /* ------------------ 루프 ------------------ */

  fixedUpdate(dt: number): void {
    // 슬로모: sim 시간만 늦춘다 (UI·이펙트는 실시간이라 팝업이 끊기지 않는다)
    if (this.slowmoT > 0) {
      this.slowmoT -= dt;
      if (this.slowmoT <= 0) this.slowmoScale = 1;
    }
    if (this.honorT > 0) {
      this.honorT -= dt;
      if (this.honorT <= 0) this.endHonorRun();
    }
    this.world.tick(dt * this.slowmoScale);
    this.eco.update(dt);
    this.drainEvents();

    if (!this.clearTriggered && this.eco.stageEarned >= this.stage.goal) {
      const next = STAGES.find((s) => s.id === this.stage.id + 1);
      if (next) {
        this.clearTriggered = true;
        this.hooks.onStageClear(this.stage);
      }
    }
  }

  private drainEvents(): void {
    for (const e of this.world.drainEvents()) {
      if (e.type === 'pass') {
        const amount = this.eco.onPass(e.car.spec, e.nearMissed);
        const p = this.view.worldToParent(e.x, e.y);
        const combo = this.eco.comboMult;
        this.fx.coinBurst(
          p.x,
          p.y,
          Math.min(9, (e.nearMissed ? 5 : 2) + Math.floor(e.car.spec.tollMult)),
          `+₩${amount.toLocaleString('ko-KR')}${e.nearMissed ? ' ×3' : ''}`,
        );
        sfxCoin(Math.floor((combo - 1) * 2) + Math.min(4, Math.floor(this.eco.streak / 10)));
      } else if (e.type === 'nearmiss') {
        // A1 — 아슬아슬하게 끊고 싶어지게 만드는 핵심 훅
        const p = this.view.worldToParent(e.x, e.y);
        this.eco.onNearMiss();
        this.fx.floatText(p.x, p.y - 40, nearMissLine(this.fxRng), 0xffd740, 56);
        this.fx.floatText(p.x, p.y + 34, '통행료 ×3', 0x69f0ae, 30);
        this.fx.spark(p.x, p.y);
        // A4: 니어미스는 흔들지 않는다 — 스파크 + 슬로모로만 알린다
        this.slowmo(0.22, 0.35);
        this.zoomTo(p.x, p.y, 0.1, 0.45);
        sfxNearMiss();
        vibrate(18);
      } else if (e.type === 'crash') {
        // A2 — 사고는 손해가 아니라 구경거리. 슬로모 + 줌 + 코믹 텍스트.
        const p = this.view.worldToParent(e.x, e.y);
        const fee = this.eco.onCrash(e.chain);
        this.fx.boom(p.x, p.y);
        this.fx.smoke(p.x, p.y, 7);
        this.shaker.add(e.chain >= 3 ? SHAKE_CHAIN : SHAKE_CRASH);
        this.crashFlashT = CRASH_FLASH_TIME;
        this.slowmo(0.32, 0.28);
        this.zoomTo(p.x, p.y, e.chain >= 3 ? 0.18 : 0.12, 0.7);
        sfxCrash(e.chain);
        sfxHorn();
        vibrate(e.chain >= 3 ? [30, 40, 60] : 28);
        this.fx.floatText(
          p.x,
          p.y - 64,
          crashLine(this.fxRng, e.chain),
          0xff5252,
          e.chain >= 3 ? 54 : 60,
        );
        this.fx.floatText(p.x, p.y + 40, `-₩${fee.toLocaleString('ko-KR')}`, 0xff8a80, 28);
        this.hooks.onDirty();
      } else if (e.type === 'tow' && !e.forced) {
        const p = this.view.worldToParent(e.x, e.y);
        this.fx.smoke(p.x, p.y, 2);
      }
    }
  }

  update(dt: number): void {
    this.view.sync(this.world);
    this.fx.update(dt);
    const s = this.shaker.update(dt);

    // 줌 인 — 사고·니어미스 순간에 살짝 당겼다가 부드럽게 복귀
    let zs = 1;
    if (this.zoomT > 0) {
      this.zoomT -= dt;
      const k = Math.max(0, this.zoomT / this.zoomDur);
      const ease = k < 0.25 ? k / 0.25 : 1 - (k - 0.25) / 0.75;
      zs = 1 + this.zoomAmount * Math.max(0, Math.min(1, ease));
    }
    this.worldWrap.scale.set(zs);
    const fx = this.zoomFocus.x;
    const fy = this.zoomFocus.y;
    this.worldWrap.x = s.x + fx - fx * zs;
    this.worldWrap.y = s.y + fy - fy * zs;

    if (this.honorBanner) {
      this.honorBanner.alpha = Math.min(1, this.honorT * 2);
      this.honorBanner.y = 300 + Math.sin(this.world.time * 5) * 6;
    }

    if (this.crashFlashT > 0) {
      this.crashFlashT -= dt;
      this.crashFlash.alpha = Math.max(0, this.crashFlashT) * CRASH_FLASH_ALPHA;
    } else {
      this.crashFlash.alpha = 0;
    }

    this.hud.update(
      dt,
      this.eco.money,
      this.eco.stageEarned,
      this.eco.comboMult,
      this.eco.showCombo,
      this.levels.school,
    );
    this.bar.update(dt, this.levels, this.eco);

    if (this.hint) {
      this.hintTimer += dt;
      const k = (Math.sin(this.hintTimer * 4) + 1) / 2;
      this.hint.alpha = 0.45 + k * 0.55;
      this.hint.scale.set(0.94 + k * 0.08);
      if (this.hintTimer > 14) this.hideHint();
    }
  }

  /** sim 을 잠시 느리게 (scale=0.28 이면 3.5배 슬로모) */
  private slowmo(seconds: number, scale: number): void {
    this.slowmoT = Math.max(this.slowmoT, seconds);
    this.slowmoScale = Math.min(this.slowmoScale, scale);
  }

  private zoomTo(x: number, y: number, amount: number, seconds: number): void {
    this.zoomFocus.x = x;
    this.zoomFocus.y = y;
    this.zoomAmount = Math.max(this.zoomAmount * 0.5, amount);
    this.zoomDur = seconds;
    this.zoomT = seconds;
  }

  /**
   * 재미설계 B2 — 몽타주 직후 10초 "명예 주행".
   * 새 세대가 진짜 달라졌다는 걸 유저가 의심할 틈 없이 확정시킨다.
   */
  startHonorRun(seconds = 10): void {
    this.honorT = seconds;
    this.eco.incomeBuff = 2;

    const c = new Container();
    const bg = new Graphics();
    bg.roundRect(-300, -46, 600, 92, 46).fill({ color: 0x1b3a2a, alpha: 0.92 });
    bg.roundRect(-300, -46, 600, 92, 46).stroke({ width: 4, color: UI.green });
    c.addChild(bg);
    const t = label('✨ 명예 주행 · 수입 ×2', 38, UI.green, '900', 'center');
    t.anchor.set(0.5);
    c.addChild(t);
    c.x = UI.W / 2;
    c.y = 300;
    this.honorBanner = c;
    this.addChild(c);
    sfxLevelUp();
  }

  private endHonorRun(): void {
    this.eco.incomeBuff = 1;
    if (this.honorBanner) {
      this.honorBanner.removeFromParent();
      this.honorBanner.destroy({ children: true });
      this.honorBanner = null;
    }
  }

  /** 개발용 — 콘솔에서 업그레이드 구매 */
  debugBuy(id: string): void {
    this.buy(id as UpgradeId);
  }

  /* ------------------ 튜토리얼 힌트 ------------------ */

  private showHint(): void {
    if (this.levels.autoSignal > 0) return;
    const c = new Container();
    const t = label('👆', 96);
    t.anchor.set(0.5);
    c.addChild(t);
    const cap = label('탭해서 신호 바꾸기', 34, UI.text, '900', 'center');
    cap.anchor.set(0.5, 0);
    cap.y = 54;
    c.addChild(cap);
    // 교차로 위쪽에 띄운다 — 정작 봐야 할 차들을 가리면 안내가 아니라 방해다
    c.x = UI.W / 2;
    c.y = WORLD_TOP + 130;
    c.pivot.set(0, 0);
    this.hint = c;
    this.addChild(c);
    // 힌트는 HUD/업그레이드바 아래에 두면 안 된다
    this.setChildIndex(c, this.children.length - 1);
  }

  private hideHint(): void {
    if (!this.hint) return;
    this.hint.removeFromParent();
    this.hint.destroy({ children: true });
    this.hint = null;
  }

  destroy(): void {
    this.fx.clearAll();
    this.view.clearAll();
    super.destroy({ children: true });
  }
}

function genomeFor(schoolLevel: number): Float64Array[] {
  const g = genomeForLevel(schoolLevel);
  return g ? [g] : [];
}
