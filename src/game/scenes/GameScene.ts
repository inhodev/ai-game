/**
 * 메인 플레이 씬 (v2 "관전과 수확").
 *
 * 플레이어는 신호수가 아니라 **견인차 회사 사장**이다.
 * 신호는 처음부터 자동이고 만질 수 없다. 탭으로 하는 일은 수확뿐:
 * 사고차를 주워 폐차 수익을 챙기고, 떨어진 보너스 코인을 줍는다.
 */
import { Container, Graphics, Sprite } from 'pixi.js';
import { RNG } from '../../core/rng';
import type { StageDef } from '../../data/stages';
import { STAGES } from '../../data/stages';
import { TIERS } from '../../sim/driver';
import { getIntersection, World } from '../../sim/world';
import { tex } from '../assets';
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
  sfxTow,
} from '../sound';
import { vibrate } from '../haptics';
import { HUD } from '../ui/HUD';
import { UpgradeBar } from '../ui/UpgradeBar';
import { label, UI } from '../ui/widgets';
import {
  autoTowTime,
  trafficMult,
  UPGRADE_BY_ID,
  type UpgradeId,
  type UpgradeLevels,
} from '../upgrades';
import { BONUS_COIN_EVERY, BONUS_COIN_LIFE } from '../economy';

export interface GameSceneHooks {
  onStageClear(stage: StageDef): void;
  onSchoolPurchase(fromLevel: number, toLevel: number): void;
  onOpenSettings(): void;
  onToggleMute(): void;
  onDirty(): void;
}

const WORLD_TOP = UI.hudH + 20;
const WORLD_BOTTOM = UI.H - UI.barH - 20;

/** R5 — 도로에 떨어져 8초 뒤 사라지는 보너스 코인 */
interface BonusCoin {
  wx: number;
  wy: number;
  life: number;
  node: Container;
}

/* ---- juice 튜닝 ----
 * 사고가 잦아진 v2 에서는 매 사고마다 연출을 걸면 스트레스가 된다 (R3).
 * 미세 셰이크만 남기고, 슬로모는 5중 이상 잭팟에만. */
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

  /** 슬로모 — R3 이후로는 5중 이상 연쇄추돌(잭팟)에만 걸린다 */
  private slowmoT = 0;
  private slowmoScale = 1;

  /* B2 명예 주행 — 몽타주 직후 수입 ×2 + 헤드라이트 반짝임 */
  private honorT = 0;
  private honorBanner: Container | null = null;

  /* R5 보너스 코인 */
  private bonusCoins: BonusCoin[] = [];
  private coinLayer = new Container();
  private nextCoinAt = 0;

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
      spawnMult: trafficMult(levels.signalIQ),
      unlockLevel: Math.max(stage.minUnlock, levels.vehicles),
      towTime: autoTowTime(levels.towTruck),
      signalIQ: levels.signalIQ,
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

    this.addChild(this.coinLayer);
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

    // 통과 누적은 씬을 넘어 이어지므로, 다음 코인 기준점도 현재값에서 시작해야 한다.
    // (0 으로 두면 몽타주·무대 전환 직후 밀린 코인이 한꺼번에 쏟아진다)
    this.nextCoinAt = eco.totalPassed + BONUS_COIN_EVERY;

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

  /**
   * 탭 = 수확 (08 문서 R1·R5).
   * 신호는 자동이라 만질 수 없다. 탭으로 하는 일은 두 가지뿐:
   *   ① 사고차 견인 (폐차 수익, 즉시 + 전액)
   *   ② 떨어진 보너스 코인 줍기
   */
  private onTap(localX: number, localY: number): void {
    // 보너스 코인이 더 작으니 먼저 판정한다
    const coin = this.pickBonusCoin(localX, localY);
    if (coin) {
      const amount = this.eco.onBonusCoin();
      const p = this.view.worldToParent(coin.wx, coin.wy);
      this.fx.coinBurst(p.x, p.y, 6, `+₩${amount.toLocaleString('ko-KR')}`);
      sfxCoin(4);
      vibrate(10);
      this.hideHint();
      this.hooks.onDirty();
      return;
    }

    const hit = this.view.pickCrashed(this.world, localX, localY, 72);
    if (hit) {
      const chain = hit.crashChain;
      const p = this.view.carToParent(hit, this.world);
      this.world.forceTow(hit);
      const amount = this.eco.onTow(chain, true);
      sfxTow();
      vibrate(chain >= 5 ? [20, 40, 40] : 14);
      this.fx.coinBurst(p.x, p.y, chain >= 5 ? 10 : 5, `+₩${amount.toLocaleString('ko-KR')}`);
      if (chain >= 5) this.fx.floatText(p.x, p.y - 70, '잭팟!! ×3', UI.gold, 52);
      else if (chain >= 3) this.fx.floatText(p.x, p.y - 62, '연쇄 ×1.5', UI.gold, 38);
      this.tapCount++;
      if (this.tapCount >= 2) this.hideHint();
      this.hooks.onDirty();
      return;
    }
    sfxHorn();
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
    this.world.spawnMult = trafficMult(this.levels.signalIQ);
    this.world.unlockLevel = Math.max(this.stage.minUnlock, this.levels.vehicles);
    this.world.towTime = autoTowTime(this.levels.towTruck);
    this.world.signalIQ = this.levels.signalIQ;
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
        // R3: 니어미스는 텍스트 + 스파크만. 슬로모·줌·셰이크 전부 제거.
        this.fx.spark(p.x, p.y);
        sfxNearMiss();
        vibrate(18);
      } else if (e.type === 'crash') {
        // R2 — 사고는 지출이 아니다. 여기서는 콤보만 끊기고, 돈은 견인할 때 들어온다.
        const p = this.view.worldToParent(e.x, e.y);
        this.eco.onCrash(e.chain);
        this.fx.boom(p.x, p.y);
        this.fx.smoke(p.x, p.y, 7);
        // R3: 사고가 잦아졌으므로 매번 슬로모·줌을 걸면 스트레스가 된다.
        // 미세 셰이크만 유지하고, 5중 이상 잭팟 순간에만 슬로모를 준다.
        this.shaker.add(e.chain >= 3 ? SHAKE_CHAIN : SHAKE_CRASH);
        this.crashFlashT = CRASH_FLASH_TIME;
        if (e.chain >= 5) this.slowmo(0.3, 0.32);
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
        this.fx.floatText(p.x, p.y + 42, '탭해서 견인!', UI.gold, 30);
        this.hooks.onDirty();
      } else if (e.type === 'tow' && !e.forced) {
        // 방치하면 자동 견인 — 느리고 수익은 절반. "내가 주우면 더 받는다"
        const p = this.view.worldToParent(e.x, e.y);
        const amount = this.eco.onTow(e.chain, false);
        this.fx.smoke(p.x, p.y, 2);
        this.fx.coinBurst(p.x, p.y, 2, `+₩${amount.toLocaleString('ko-KR')}`);
      }
    }
    // R5: 통과 대수가 기준을 넘을 때마다 보너스 코인을 떨군다
    while (this.eco.totalPassed >= this.nextCoinAt) {
      this.nextCoinAt += BONUS_COIN_EVERY;
      this.dropBonusCoin();
    }
  }

  /* ------------------ R5 보너스 코인 ------------------ */

  /** 도로 위 아무 데나 떨어져서 8초 뒤 사라진다. 탭해서 줍는 손맛. */
  private dropBonusCoin(): void {
    const hw = this.world.intersection.halfW;
    const reach = this.world.intersection.extent * 0.62;
    const rng = this.fxRng;
    // 도로 위(십자/원형 어디든 "차가 다니는 곳" 근처)에 떨군다
    const onVertical = rng.bool();
    const wx = onVertical ? rng.range(-hw, hw) : rng.range(-reach, reach);
    const wy = onVertical ? rng.range(-reach, reach) : rng.range(-hw, hw);

    const node = new Container();
    const t = tex('icon_coin');
    if (t) {
      const sp = new Sprite(t);
      sp.anchor.set(0.5);
      sp.width = 74;
      sp.height = 74;
      node.addChild(sp);
    } else {
      const g = new Graphics();
      g.circle(0, 0, 34).fill(UI.gold);
      g.circle(0, 0, 34).stroke({ width: 6, color: 0xc79a12 });
      node.addChild(g);
    }
    const p = this.view.worldToParent(wx, wy);
    node.x = p.x;
    node.y = p.y;
    this.coinLayer.addChild(node);
    this.bonusCoins.push({ wx, wy, life: BONUS_COIN_LIFE, node });
    sfxCoin(2);
  }

  private pickBonusCoin(localX: number, localY: number): BonusCoin | null {
    const p = this.view.screenToWorld(localX, localY);
    const r = 90 / this.view.scalePxPerM; // 넉넉한 판정 (모바일 손가락)
    let best: BonusCoin | null = null;
    let bestD = r * r;
    for (const c of this.bonusCoins) {
      const d = (c.wx - p.x) ** 2 + (c.wy - p.y) ** 2;
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    if (best) this.removeCoin(best);
    return best;
  }

  private removeCoin(c: BonusCoin): void {
    const i = this.bonusCoins.indexOf(c);
    if (i >= 0) this.bonusCoins.splice(i, 1);
    c.node.removeFromParent();
    c.node.destroy({ children: true });
  }

  private updateBonusCoins(dt: number): void {
    for (let i = this.bonusCoins.length - 1; i >= 0; i--) {
      const c = this.bonusCoins[i];
      c.life -= dt;
      if (c.life <= 0) {
        this.removeCoin(c);
        continue;
      }
      const p = this.view.worldToParent(c.wx, c.wy);
      const bob = Math.sin(c.life * 7) * 5;
      c.node.x = p.x;
      c.node.y = p.y + bob;
      // 사라지기 직전 깜빡임으로 조바심을 준다
      c.node.alpha = c.life < 2 ? 0.45 + 0.55 * Math.abs(Math.sin(c.life * 9)) : 1;
      c.node.scale.set(1 + Math.sin(c.life * 5) * 0.06);
    }
  }

  update(dt: number): void {
    this.view.sync(this.world);
    this.fx.update(dt);
    this.updateBonusCoins(dt);
    const s = this.shaker.update(dt);

    this.worldWrap.x = s.x;
    this.worldWrap.y = s.y;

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

  /** 개발용 — 화면의 사고차·코인을 전부 탭한 것과 같은 효과 (수확 실측용) */
  debugHarvest(): number {
    let n = 0;
    for (const c of [...this.bonusCoins]) {
      const p = this.view.worldToParent(c.wx, c.wy);
      this.onTap(...this.parentToLocal(p));
      n++;
    }
    for (const car of [...this.world.cars]) {
      if (!car.crashed || car.done) continue;
      const p = this.view.carToParent(car, this.world);
      this.onTap(...this.parentToLocal(p));
      n++;
    }
    return n;
  }

  /** worldWrap 로컬 좌표로 환산 (탭 이벤트와 같은 좌표계) */
  private parentToLocal(p: { x: number; y: number }): [number, number] {
    return [p.x - this.worldWrap.x, p.y - this.worldWrap.y];
  }

  /** 개발용 — 콘솔에서 업그레이드 구매 */
  debugBuy(id: string): void {
    this.buy(id as UpgradeId);
  }

  /* ------------------ 튜토리얼 힌트 ------------------ */

  private showHint(): void {
    if (this.eco.totalPassed > 30) return; // 이미 굴려본 플레이어에겐 안 띄운다
    const c = new Container();
    const t = label('👆', 96);
    t.anchor.set(0.5);
    c.addChild(t);
    // R1·R5: 신호는 자동. 탭은 "떨어진 걸 줍는" 손맛이다.
    const cap = label('사고차·코인을 탭해서 수확', 34, UI.text, '900', 'center');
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
