/**
 * 부트스트랩 — 리사이즈(9:16 레터박스), 씬 전환, 저장 수명주기.
 *
 * (참고: 단일 씬으로 만든 초기 버전은 legacy/main.singlescene.ts 에 보존돼 있다.)
 */
import { Application, Container } from 'pixi.js';
import { FixedLoop } from './core/loop';
import { STAGES, stageById, type StageDef } from './data/stages';
import { TIERS } from './sim/driver';
import { preloadAssets, preloadDeferred } from './game/assets';
import { checkpointCount } from './game/checkpoints';
import { computeOffline, Economy } from './game/economy';
import { GameScene } from './game/scenes/GameScene';
import { MontageScene } from './game/scenes/MontageScene';
import { StageClearScene } from './game/scenes/StageClearScene';
import { initAudio, isMuted, setMuted } from './game/sound';
import { Modal, OfflinePopup, SettingsPopup, TeaserPopup } from './game/ui/popups';
import { UI } from './game/ui/widgets';
import {
  cancelPendingSave,
  flushSave,
  loadSave,
  resetSave,
  scheduleSave,
  type SaveData,
} from './game/save';

class Game {
  private app = new Application();
  private root = new Container();
  private scene: Container | null = null;
  private modal: Modal | null = null;
  private loop: FixedLoop;
  private save: SaveData;
  private eco: Economy;
  private game: GameScene | null = null;
  private paused = false;
  /**
   * 초기화 진행 중 플래그.
   * resetSave() 로 키를 지워도 리로드 과정에서 pagehide → persist() 가 즉시 다시 써버려
   * "초기화했는데 그대로"가 된다. 리셋을 누른 순간부터 모든 저장을 봉인한다.
   */
  private resetting = false;
  /**
   * 부팅 시점에 읽은 "마지막 접속 시각".
   * persist() 가 save.lastSeen 을 현재 시각으로 덮어쓰기 때문에,
   * 오프라인 수익은 반드시 이 스냅샷으로 계산해야 한다.
   */
  private readonly bootLastSeen: number;

  constructor() {
    this.save = loadSave();
    this.bootLastSeen = this.save.lastSeen;
    this.eco = new Economy(this.save.levels);
    this.eco.money = this.save.money;
    this.eco.totalPassed = this.save.totalPassed;
    this.eco.totalCrashes = this.save.totalCrashes;
    this.eco.totalEarned = this.save.totalEarned;
    this.eco.incomePerSec = this.save.incomePerSec;
    this.eco.bestCombo = this.save.bestCombo;
    this.eco.bestStreak = this.save.bestStreak;
    this.eco.maxChain = this.save.maxChain;
    this.eco.totalNearMiss = this.save.totalNearMiss;
    this.eco.stageEarned = this.save.stageEarned;
    this.eco.stagePassed = this.save.stagePassed;
    this.eco.stageCrashes = this.save.stageCrashes;

    this.loop = new FixedLoop(
      (dt) => this.fixedUpdate(dt),
      (_alpha, dt) => this.render(dt),
    );
  }

  async start(): Promise<void> {
    await this.app.init({
      backgroundColor: 0x11131f,
      antialias: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      autoDensity: true,
      powerPreference: 'high-performance',
      autoStart: false, // 고정 타임스텝은 우리가 직접 돌린다
    });
    const host = document.getElementById('app');
    host?.appendChild(this.app.canvas as HTMLCanvasElement);
    this.app.stage.addChild(this.root);

    await preloadAssets();

    window.addEventListener('resize', () => this.resize());
    window.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 120));
    this.resize();

    setMuted(this.save.muted);

    // 오디오는 첫 제스처에서 깨운다 (모바일 자동재생 정책)
    const wake = () => {
      initAudio();
      window.removeEventListener('pointerdown', wake);
      window.removeEventListener('keydown', wake);
    };
    window.addEventListener('pointerdown', wake);
    window.addEventListener('keydown', wake);

    document.addEventListener('visibilitychange', () => {
      this.paused = document.hidden;
      if (document.hidden) this.persist(true);
      else this.save.lastSeen = Date.now();
    });
    window.addEventListener('pagehide', () => this.persist(true));

    this.enterGame(stageById(this.save.stageId));
    this.showOfflineIfAny();

    this.loop.start();
    document.getElementById('boot')?.classList.add('gone');

    // 플레이가 시작된 뒤에 몽타주 배경·티저 같은 대형 이미지를 마저 받는다
    preloadDeferred();

    if (import.meta.env.DEV) {
      // 헤드리스 QA 용: 탭이 백그라운드면 rAF 가 멈추므로 수동으로 프레임을 굴린다
      (window as unknown as Record<string, unknown>).__tk = {
        step: (frames = 60, dt = 1 / 60) => {
          for (let i = 0; i < frames; i++) {
            this.fixedUpdate(dt);
            this.render(dt);
          }
          return this.debugState();
        },
        state: () => this.debugState(),
        eco: () => this.eco,
        give: (amount: number) => {
          this.eco.money += amount;
          return Math.round(this.eco.money);
        },
        buy: (id: string) => this.game?.debugBuy(id),
        harvest: () => this.game?.debugHarvest() ?? 0,
        tap: () => this.game?.world.tapSignal() ?? false,
        reset: () => this.doReset(),
        stage: (id: number) => {
          this.eco.resetStageStats();
          this.enterGame(stageById(id));
          return id;
        },
      };
    }

    console.info(
      `[교통정리 킹] 체크포인트 ${checkpointCount()}개 로드 · 현재 GEN ${TIERS[this.save.levels.school].gen}`,
    );
  }

  private debugState(): Record<string, unknown> {
    const w = this.game?.world;
    return {
      scene: this.scene?.constructor.name,
      money: Math.round(this.eco.money),
      combo: this.eco.comboMult,
      cars: w?.cars.length ?? 0,
      passed: w?.stats.passed ?? 0,
      crashes: w?.stats.crashes ?? 0,
      nearMiss: w?.stats.nearMisses ?? 0,
      time: w ? +w.time.toFixed(1) : 0,
      phase: w?.signals.phase,
      levels: { ...this.save.levels },
    };
  }

  /* ---------------- 레이아웃 ---------------- */

  private resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.app.renderer.resize(w, h);
    const s = Math.min(w / UI.W, h / UI.H);
    this.root.scale.set(s);
    this.root.x = (w - UI.W * s) / 2;
    this.root.y = (h - UI.H * s) / 2;
  }

  /* ---------------- 씬 ---------------- */

  private setScene(next: Container): void {
    if (this.scene) {
      this.scene.removeFromParent();
      this.scene.destroy({ children: true });
    }
    this.scene = next;
    this.root.addChildAt(next, 0);
  }

  private enterGame(stage: StageDef): void {
    const scene = new GameScene(stage, this.eco, this.save.levels, {
      onStageClear: (cleared) => this.onStageClear(cleared),
      onSchoolPurchase: (from, to) => this.enterMontage(from, to),
      onOpenSettings: () => this.openSettings(),
      onToggleMute: () => this.toggleMute(),
      onDirty: () => this.persist(false),
    });
    scene.setMuteIcon(isMuted());
    this.game = scene;
    this.save.stageId = stage.id;
    this.setScene(scene);
    this.persist(false);
  }

  private enterMontage(from: number, to: number): void {
    const m = new MontageScene(from, to);
    const stage = stageById(this.save.stageId);
    m.onDone = () => {
      this.enterGame(stage);
      // B2: 몽타주 직후 "명예 주행" — 새 세대를 즉시·과장되게 체감시킨다
      this.game?.startHonorRun();
      const gen = TIERS[to].gen;
      if (!this.save.seenGenerations.includes(gen)) this.save.seenGenerations.push(gen);
      this.persist(true);
    };
    this.game = null;
    this.setScene(m);
  }

  private onStageClear(cleared: StageDef): void {
    const next = STAGES.find((s) => s.id === cleared.id + 1);
    if (!next) return;
    const scene = new StageClearScene(cleared, next, {
      passed: this.eco.stagePassed,
      crashes: this.eco.stageCrashes,
      earned: this.eco.totalEarned,
      bestCombo: this.eco.bestCombo,
      maxChain: this.eco.maxChain,
      nearMiss: this.eco.totalNearMiss,
    });
    scene.onNext = () => {
      this.eco.resetStageStats();
      if (next.locked) {
        // 잠금 무대는 티저만 보여주고 현재 무대를 계속 굴린다
        this.enterGame(cleared);
        this.openModal(new TeaserPopup(next));
        return;
      }
      this.enterGame(next);
    };
    this.game = null;
    this.setScene(scene);
  }

  /* ---------------- 모달 ---------------- */

  private openModal(m: Modal): void {
    this.modal?.removeFromParent();
    this.modal = m;
    this.root.addChild(m);
  }

  private openSettings(): void {
    const s = new SettingsPopup({
      passed: this.eco.totalPassed,
      crashes: this.eco.totalCrashes,
      earned: this.eco.totalEarned,
      gen: TIERS[this.save.levels.school].gen,
      bestStreak: this.eco.bestStreak,
      nearMiss: this.eco.totalNearMiss,
    });
    s.onReset = () => this.doReset();
    this.openModal(s);
  }

  /** 진행 초기화. 리셋을 누른 순간부터 저장을 봉인해야 리로드 때 되살아나지 않는다 */
  private doReset(): void {
    this.resetting = true;
    cancelPendingSave();
    resetSave();
    window.location.reload();
  }

  private showOfflineIfAny(): void {
    const reward = computeOffline(this.bootLastSeen, this.save.incomePerSec);
    if (!reward) return;
    this.eco.money += reward.amount;
    this.eco.totalEarned += reward.amount;
    this.openModal(new OfflinePopup(reward, TIERS[this.save.levels.school], this.bootLastSeen));
    this.persist(true);
  }

  private toggleMute(): void {
    const next = !isMuted();
    setMuted(next);
    this.save.muted = next;
    this.game?.setMuteIcon(next);
    this.persist(false);
  }

  /* ---------------- 저장 ---------------- */

  private persist(immediate: boolean): void {
    if (this.resetting) return;
    this.save.money = this.eco.money;
    this.save.levels = this.eco.levels;
    this.save.totalPassed = this.eco.totalPassed;
    this.save.totalCrashes = this.eco.totalCrashes;
    this.save.totalEarned = this.eco.totalEarned;
    this.save.incomePerSec = this.eco.incomePerSec;
    this.save.bestCombo = this.eco.bestCombo;
    this.save.bestStreak = this.eco.bestStreak;
    this.save.maxChain = this.eco.maxChain;
    this.save.totalNearMiss = this.eco.totalNearMiss;
    this.save.stageEarned = this.eco.stageEarned;
    this.save.stagePassed = this.eco.stagePassed;
    this.save.stageCrashes = this.eco.stageCrashes;
    this.save.lastSeen = Date.now();
    if (immediate) flushSave(this.save);
    else scheduleSave(this.save);
  }

  /* ---------------- 루프 ---------------- */

  private saveTick = 0;

  private fixedUpdate(dt: number): void {
    if (this.paused) return;
    // 모달이 떠 있으면 시뮬은 멈춘다 (보상 화면 보는 동안 사고 나면 억울하다)
    if (this.modal) return;
    this.game?.fixedUpdate(dt);
    this.saveTick += dt;
    if (this.saveTick > 12) {
      this.saveTick = 0;
      this.persist(false);
    }
  }

  private render(dt: number): void {
    if (this.paused) return;
    const d = Math.min(dt, 0.1);
    const s = this.scene as (Container & { update?: (dt: number) => void }) | null;
    s?.update?.(d);
    if (this.modal) {
      this.modal.update(d);
      if (this.modal.done) {
        this.modal.removeFromParent();
        this.modal.destroy({ children: true });
        this.modal = null;
      }
    }
    this.app.render();
  }
}

const game = new Game();
game.start().catch((err) => {
  console.error(err);
  const boot = document.getElementById('boot');
  if (boot) {
    boot.classList.remove('gone');
    boot.innerHTML = '<div class="t">🚧 로드 실패</div><div class="s">새로고침해 주세요</div>';
  }
});
