import { Application, Container, Graphics, Rectangle, Text } from 'pixi.js';
import gen003 from './data/checkpoints/gen003.json';
import gen020 from './data/checkpoints/gen020.json';
import gen080 from './data/checkpoints/gen080.json';
import gen300 from './data/checkpoints/gen300.json';
import { FixedLoop, STEP } from './core/loop';
import { Economy, computeOffline, wonShort } from './game/economy';
import { preloadAssets } from './game/assets';
import { CarView } from './game/render/CarView';
import {
  UPGRADE_BY_ID,
  UPGRADES,
  defaultLevels,
  towTime,
  trafficMult,
  type UpgradeId,
  type UpgradeLevels,
} from './game/upgrades';
import { flushSave, loadSave, scheduleSave, type SaveData } from './game/save';
import {
  initAudio,
  setMuted,
  sfxBuy,
  sfxCoin,
  sfxCrash,
  sfxDenied,
  sfxLevelUp,
  sfxTap,
  sfxTow,
} from './game/sound';
import { genomeFromCheckpoint, type CheckpointFile, type Genome } from './sim/brain';
import { poseAt, type Dir } from './sim/lane';
import { TIERS } from './sim/driver';
import { VEHICLE_BY_KIND } from './sim/car';
import { World } from './sim/world';
import { stageById, type StageDef } from './data/stages';

const LOGICAL_WIDTH = 540;
const LOGICAL_HEIGHT = 960;
const BOARD_TOP = 142;
const BOARD_BOTTOM = 744;
const CENTER_X = LOGICAL_WIDTH / 2;
const CENTER_Y = 470;
const PX_PER_METER = 11;
const FONT = "-apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', Pretendard, 'Noto Sans KR', sans-serif";

const NAVY = 0x2b2d42;
const DARK = 0x171a28;
const PAPER = 0xfff8e9;
const RED = 0xff5252;
const YELLOW = 0xffd740;
const GREEN = 0x69f0ae;
const BLUE = 0x448aff;
const ORANGE = 0xff9e45;

const CHECKPOINTS: CheckpointFile[] = [gen003, gen020, gen080, gen300];

interface FloatFx {
  node: Container;
  worldX: number;
  worldY: number;
  life: number;
  maxLife: number;
}

interface UpgradeCardView {
  id: UpgradeId;
  background: Graphics;
  level: Text;
  price: Text;
  effect: Text;
}

function label(value: string, size: number, color: number, weight = 700): Text {
  const text = new Text({
    text: value,
    style: {
      fontFamily: FONT,
      fontSize: size,
      fontWeight: weight >= 700 ? 'bold' : 'normal',
      fill: color,
      align: 'center',
    },
  });
  text.anchor.set(0.5);
  return text;
}

function leftLabel(value: string, size: number, color: number, weight = 700): Text {
  const text = label(value, size, color, weight);
  text.anchor.set(0, 0.5);
  return text;
}

function checkpointFor(level: number): Genome {
  return genomeFromCheckpoint(CHECKPOINTS[Math.min(level, CHECKPOINTS.length - 1)]);
}

function tierFor(level: number) {
  return TIERS[Math.min(level, TIERS.length - 1)];
}

class GameScene extends Container {
  private readonly stageDef: StageDef;
  private readonly save: SaveData;
  private readonly levels: UpgradeLevels;
  private readonly economy: Economy;
  private readonly world: World;

  private readonly gameField = new Container();
  private readonly mapLayer = new Container();
  private readonly carLayer = new Container();
  private readonly effectLayer = new Container();
  private readonly hudLayer = new Container();
  private readonly upgradeLayer = new Container();
  private readonly carViews = new Map<number, CarView>();
  private readonly floatFx: FloatFx[] = [];
  private readonly upgradeCards: UpgradeCardView[] = [];

  private readonly moneyText: Text;
  private readonly comboText: Text;
  private readonly progressText: Text;
  private readonly aiText: Text;
  private readonly queueText: Text;
  private readonly signalStatus: Text;
  private readonly hintText: Text;
  private readonly toastText: Text;
  private readonly toastBackground: Graphics;
  private readonly signalLamps: Graphics[] = [];
  private readonly signalButton = new Container();
  private readonly muteButton: Text;

  private toastLife = 0;
  private shakeLife = 0;
  private firstSignalTap = false;
  private saveTimer = 0;

  constructor(save: SaveData) {
    super();
    this.save = save;
    this.levels = save.levels ?? defaultLevels();
    this.stageDef = stageById(save.stageId === 2 ? 2 : 1);
    this.economy = new Economy(this.levels);
    this.economy.money = save.money;
    this.economy.totalPassed = save.totalPassed;
    this.economy.totalCrashes = save.totalCrashes;
    this.economy.totalEarned = save.totalEarned;
    this.economy.incomePerSec = save.incomePerSec;

    this.world = new World({
      stage: this.stageDef,
      seed: 20260808,
      tier: tierFor(this.levels.school),
      genomes: [checkpointFor(this.levels.school)],
      spawnMult: trafficMult(this.levels.traffic),
      unlockLevel: Math.max(this.levels.vehicles, this.stageDef.minUnlock),
      towTime: towTime(this.levels.tow),
      autoLevel: this.levels.autoSignal,
      maxCars: this.stageDef.id === 1 ? 32 : 48,
    });

    this.gameField.addChild(this.mapLayer, this.carLayer, this.effectLayer);
    this.addChild(this.gameField, this.hudLayer, this.upgradeLayer);
    this.carLayer.sortableChildren = true;

    this.moneyText = leftLabel('', 27, NAVY, 900);
    this.comboText = label('', 13, NAVY, 800);
    this.progressText = label('', 11, NAVY, 800);
    this.aiText = label('', 12, PAPER, 800);
    this.queueText = label('', 12, NAVY, 700);
    this.signalStatus = label('', 12, NAVY, 800);
    this.hintText = label('신호등을 탭해서 교통을 지휘하세요', 14, NAVY, 800);
    this.toastText = label('', 15, PAPER, 900);
    this.toastBackground = new Graphics();
    this.muteButton = label('', 18, NAVY, 800);

    this.buildMap();
    this.buildSignal();
    this.buildHud();
    this.buildUpgradeBar();
    this.buildToast();
    this.seedOpeningTraffic();

    const offline = computeOffline(save.lastSeen, save.incomePerSec);
    if (offline) {
      this.economy.money += offline.amount;
      this.showToast(`복귀 수익 ${wonShort(offline.amount)}`, GREEN);
    }
    setMuted(save.muted);
    this.applyUpgradeEffects();
  }

  step(dt: number): void {
    this.world.tick(dt);
    this.economy.update(dt);
    this.saveTimer += dt;

    for (const event of this.world.drainEvents()) {
      if (event.type === 'pass') {
        const amount = this.economy.onPass(event.car.spec);
        this.addFloat(event.x, event.y, `+${wonShort(amount)}`, YELLOW);
        sfxCoin(Math.floor(this.economy.streak / 10));
      } else if (event.type === 'crash') {
        const count = Math.max(2, event.chain);
        const fee = this.economy.onCrash(count);
        this.addCrashFx(event.x, event.y, event.chain);
        this.addFloat(event.x, event.y, `쾅! -${wonShort(fee)}`, RED);
        this.shakeLife = 0.34;
        sfxCrash(event.chain);
      } else if (event.type === 'tow') {
        if (event.forced) {
          const fee = this.economy.onForceTow();
          this.addFloat(event.x, event.y, `견인 -${wonShort(fee)}`, BLUE);
          sfxTow();
        }
      }
    }

    if (this.saveTimer >= 5) {
      this.saveTimer = 0;
      this.syncSave();
      scheduleSave(this.save);
    }
  }

  render(frameDt: number): void {
    this.syncCars();
    this.updateSignal();
    this.updateHud();
    this.updateUpgradeCards();
    this.updateFloatFx(frameDt);

    if (this.shakeLife > 0) {
      this.shakeLife = Math.max(0, this.shakeLife - frameDt);
      const power = this.shakeLife * 16;
      this.gameField.x = Math.sin(this.world.time * 83) * power;
      this.gameField.y = Math.cos(this.world.time * 71) * power * 0.55;
    } else {
      this.gameField.x = 0;
      this.gameField.y = 0;
    }

    if (this.toastLife > 0) {
      this.toastLife = Math.max(0, this.toastLife - frameDt);
      const fade = Math.min(1, this.toastLife * 4);
      this.toastText.alpha = fade;
      this.toastBackground.alpha = fade;
    }
  }

  stop(): void {
    this.syncSave();
    flushSave(this.save);
  }

  private buildMap(): void {
    const theme = this.stageDef.theme;
    const roadHalf = this.world.intersection.halfW * PX_PER_METER;
    const g = new Graphics();

    g.rect(0, BOARD_TOP, LOGICAL_WIDTH, BOARD_BOTTOM - BOARD_TOP).fill(theme.ground);
    g.rect(0, BOARD_TOP, LOGICAL_WIDTH, 12).fill(theme.groundAlt);

    g.rect(CENTER_X - roadHalf, BOARD_TOP, roadHalf * 2, BOARD_BOTTOM - BOARD_TOP).fill(theme.asphalt);
    g.rect(0, CENTER_Y - roadHalf, LOGICAL_WIDTH, roadHalf * 2).fill(theme.asphalt);

    const sidewalk = 13;
    g.rect(CENTER_X - roadHalf - sidewalk, BOARD_TOP, sidewalk, BOARD_BOTTOM - BOARD_TOP).fill(theme.sidewalk);
    g.rect(CENTER_X + roadHalf, BOARD_TOP, sidewalk, BOARD_BOTTOM - BOARD_TOP).fill(theme.sidewalk);
    g.rect(0, CENTER_Y - roadHalf - sidewalk, LOGICAL_WIDTH, sidewalk).fill(theme.sidewalk);
    g.rect(0, CENTER_Y + roadHalf, LOGICAL_WIDTH, sidewalk).fill(theme.sidewalk);

    g.rect(CENTER_X - roadHalf, CENTER_Y - roadHalf, roadHalf * 2, roadHalf * 2)
      .fill(theme.asphaltDark)
      .stroke({ width: 2, color: theme.asphalt });

    for (let y = BOARD_TOP + 18; y < CENTER_Y - roadHalf - 18; y += 37) {
      g.roundRect(CENTER_X - 2, y, 4, 19, 2).fill(theme.line);
    }
    for (let y = CENTER_Y + roadHalf + 18; y < BOARD_BOTTOM - 14; y += 37) {
      g.roundRect(CENTER_X - 2, y, 4, 19, 2).fill(theme.line);
    }
    for (let x = 18; x < CENTER_X - roadHalf - 18; x += 37) {
      g.roundRect(x, CENTER_Y - 2, 19, 4, 2).fill(theme.line);
    }
    for (let x = CENTER_X + roadHalf + 18; x < LOGICAL_WIDTH - 14; x += 37) {
      g.roundRect(x, CENTER_Y - 2, 19, 4, 2).fill(theme.line);
    }

    this.drawCrosswalk(g, CENTER_X, CENTER_Y - roadHalf - 16, roadHalf * 1.55, false, theme.line);
    this.drawCrosswalk(g, CENTER_X, CENTER_Y + roadHalf + 16, roadHalf * 1.55, false, theme.line);
    this.drawCrosswalk(g, CENTER_X - roadHalf - 16, CENTER_Y, roadHalf * 1.55, true, theme.line);
    this.drawCrosswalk(g, CENTER_X + roadHalf + 16, CENTER_Y, roadHalf * 1.55, true, theme.line);

    this.mapLayer.addChild(g);
    this.drawNeighborhood(theme.prop);

    this.mapLayer.eventMode = 'static';
    this.mapLayer.hitArea = new Rectangle(0, BOARD_TOP, LOGICAL_WIDTH, BOARD_BOTTOM - BOARD_TOP);
    this.mapLayer.on('pointertap', (event) => {
      const point = event.getLocalPosition(this.mapLayer);
      const worldX = (point.x - CENTER_X) / PX_PER_METER;
      const worldY = (CENTER_Y - point.y) / PX_PER_METER;
      const car = this.world.crashedCarNear(worldX, worldY, 3.4);
      if (car) {
        this.world.forceTow(car);
        this.showToast('견인 출동!', BLUE);
      }
    });
  }

  private drawCrosswalk(g: Graphics, x: number, y: number, length: number, vertical: boolean, color: number): void {
    for (let i = -4; i <= 4; i++) {
      if (vertical) g.rect(x - 5, y + i * 9, 10, 5).fill(color);
      else g.rect(x + i * 9, y - 5, 5, 10).fill(color);
    }
    if (length < 0) return;
  }

  private drawNeighborhood(colors: number[]): void {
    const decor = new Graphics();
    this.drawHouse(decor, 54, 196, 0xfff3d7, colors[0] ?? ORANGE);
    this.drawHouse(decor, 448, 196, 0xffe4ef, colors[1] ?? BLUE);
    this.drawHouse(decor, 58, 650, 0xfff7e8cf, colors[2] ?? YELLOW);
    this.drawHouse(decor, 446, 650, 0xffdff5ee, colors[3] ?? GREEN);
    this.drawTree(decor, 173, 196, 1.15);
    this.drawTree(decor, 381, 197, 0.9);
    this.drawTree(decor, 168, 673, 0.9);
    this.drawTree(decor, 385, 666, 1.2);
    this.mapLayer.addChild(decor);
  }

  private drawHouse(g: Graphics, x: number, y: number, wall: number, roof: number): void {
    g.roundRect(x - 48, y - 32, 96, 64, 12).fill(wall).stroke({ width: 3, color: NAVY });
    g.moveTo(x - 56, y - 30).lineTo(x, y - 68).lineTo(x + 56, y - 30).closePath().fill(roof).stroke({ width: 3, color: NAVY });
    g.rect(x - 12, y - 3, 24, 35).fill(0x8d6e63).stroke({ width: 2, color: NAVY });
    g.rect(x - 36, y - 10, 18, 18).fill(0x9bd7ff).stroke({ width: 2, color: NAVY });
    g.rect(x + 18, y - 10, 18, 18).fill(0x9bd7ff).stroke({ width: 2, color: NAVY });
  }

  private drawTree(g: Graphics, x: number, y: number, scale: number): void {
    g.roundRect(x - 5 * scale, y + 10 * scale, 10 * scale, 25 * scale, 4 * scale).fill(0x8d6e63);
    g.circle(x, y, 23 * scale).fill(0x2f8f3a).stroke({ width: 3, color: NAVY });
    g.circle(x - 12 * scale, y - 5 * scale, 15 * scale).fill(0x69b84f);
    g.circle(x + 11 * scale, y - 8 * scale, 14 * scale).fill(0x7ed957);
  }

  private buildSignal(): void {
    this.signalButton.position.set(CENTER_X, CENTER_Y);
    this.signalButton.eventMode = 'static';
    this.signalButton.cursor = 'pointer';
    this.signalButton.hitArea = new Rectangle(-68, -94, 136, 188);
    this.signalButton.on('pointertap', () => this.handleSignalTap());

    const shadow = new Graphics().ellipse(0, 72, 48, 11).fill({ color: 0x000000, alpha: 0.22 });
    this.signalButton.addChild(shadow);
    const pole = new Graphics()
      .roundRect(-8, 55, 16, 35, 5)
      .fill(NAVY)
      .roundRect(-40, 76, 80, 12, 6)
      .fill(NAVY);
    this.signalButton.addChild(pole);

    const body = new Graphics()
      .roundRect(-50, -84, 100, 160, 22)
      .fill(NAVY)
      .stroke({ width: 4, color: 0x111421 });
    this.signalButton.addChild(body);

    const colors = [RED, YELLOW, GREEN];
    for (let i = 0; i < colors.length; i++) {
      const lamp = new Graphics();
      lamp.circle(0, -52 + i * 52, 24).fill({ color: colors[i], alpha: 0.28 });
      lamp.circle(0, -52 + i * 52, 17).fill(colors[i]);
      lamp.circle(-6, -58 + i * 52, 5).fill({ color: 0xffffff, alpha: 0.5 });
      this.signalLamps.push(lamp);
      this.signalButton.addChild(lamp);
    }

    this.signalStatus.position.set(0, 105);
    this.signalButton.addChild(this.signalStatus);
    this.gameField.addChild(this.signalButton);
    this.hintText.position.set(CENTER_X, 714);
    this.mapLayer.addChild(this.hintText);
  }

  private buildHud(): void {
    const background = new Graphics()
      .roundRect(10, 12, 520, 118, 26)
      .fill(PAPER)
      .stroke({ width: 3, color: NAVY, alpha: 0.14 });
    this.hudLayer.addChild(background);

    const eyebrow = leftLabel('TRAFFIC KING  ·  LIVE INTERSECTION', 11, 0x72758a, 900);
    eyebrow.position.set(28, 31);
    this.hudLayer.addChild(eyebrow);

    const stageText = leftLabel(`${this.stageDef.emoji} ${this.stageDef.name}`, 16, NAVY, 900);
    stageText.position.set(28, 55);
    this.hudLayer.addChild(stageText);

    this.moneyText.position.set(28, 93);
    this.hudLayer.addChild(this.moneyText);

    const comboCard = new Graphics().roundRect(354, 25, 142, 48, 15).fill({ color: YELLOW, alpha: 0.38 });
    this.hudLayer.addChild(comboCard);
    this.comboText.position.set(425, 43);
    this.hudLayer.addChild(this.comboText);

    const goalCard = new Graphics().roundRect(354, 79, 142, 33, 12).fill({ color: 0xe7ecf3, alpha: 0.9 });
    this.hudLayer.addChild(goalCard);
    this.progressText.position.set(425, 95);
    this.hudLayer.addChild(this.progressText);

    this.aiText.position.set(28, 122);
    this.hudLayer.addChild(this.aiText);
    this.queueText.position.set(420, 122);
    this.hudLayer.addChild(this.queueText);

    this.muteButton.position.set(502, 31);
    this.muteButton.eventMode = 'static';
    this.muteButton.cursor = 'pointer';
    this.muteButton.hitArea = new Rectangle(-18, -18, 36, 36);
    this.muteButton.on('pointertap', () => {
      initAudio();
      this.save.muted = !this.save.muted;
      setMuted(this.save.muted);
      this.showToast(this.save.muted ? '사운드 끔' : '사운드 켬', BLUE);
    });
    this.hudLayer.addChild(this.muteButton);
  }

  private buildUpgradeBar(): void {
    const background = new Graphics()
      .roundRect(10, 752, 520, 198, 25)
      .fill(DARK)
      .stroke({ width: 3, color: 0x39405b });
    this.upgradeLayer.addChild(background);

    const title = leftLabel('업그레이드', 16, PAPER, 900);
    title.position.set(25, 777);
    this.upgradeLayer.addChild(title);
    const subtitle = leftLabel('혼돈을 수입으로 바꾸세요', 11, 0xb7bdd2, 600);
    subtitle.position.set(112, 777);
    this.upgradeLayer.addChild(subtitle);

    const cardWidth = 80;
    const gap = 6;
    for (const [index, def] of UPGRADES.entries()) {
      const card = new Container();
      card.position.set(16 + index * (cardWidth + gap), 798);
      card.eventMode = 'static';
      card.cursor = 'pointer';
      card.hitArea = new Rectangle(0, 0, cardWidth, 132);
      card.on('pointertap', () => this.buyUpgrade(def.id));

      const cardBackground = new Graphics();
      card.addChild(cardBackground);
      const icon = label(def.emoji, 22, PAPER, 800);
      icon.position.set(cardWidth / 2, 824 - 798);
      card.addChild(icon);
      const name = label(def.name, 10, PAPER, 800);
      name.position.set(cardWidth / 2, 860 - 798);
      card.addChild(name);
      const level = label('', 10, 0xc4c9db, 700);
      level.position.set(cardWidth / 2, 878 - 798);
      card.addChild(level);
      const effect = label('', 8, 0xe0e4f1, 600);
      effect.position.set(cardWidth / 2, 899 - 798);
      card.addChild(effect);
      const price = label('', 10, YELLOW, 900);
      price.position.set(cardWidth / 2, 918 - 798);
      card.addChild(price);

      this.upgradeCards.push({ id: def.id, background: cardBackground, level, price, effect });
      this.upgradeLayer.addChild(card);
    }
  }

  private buildToast(): void {
    this.toastBackground.roundRect(110, 158, 320, 44, 18).fill({ color: NAVY, alpha: 0.94 });
    this.toastText.position.set(CENTER_X, 180);
    this.hudLayer.addChild(this.toastBackground, this.toastText);
    this.toastBackground.alpha = 0;
    this.toastText.alpha = 0;
  }

  private seedOpeningTraffic(): void {
    const lanes: Dir[] = ['N', 'E', 'S', 'W'];
    const sedan = VEHICLE_BY_KIND.sedan;
    for (const dir of lanes) {
      const lane = this.world.intersection.byDir[dir][0];
      if (lane) this.world.addCar(lane.id, sedan);
    }
  }

  private handleSignalTap(): void {
    initAudio();
    if (this.world.tapSignal()) {
      sfxTap();
      this.firstSignalTap = true;
      this.hintText.alpha = 0;
      this.showToast('황색 전환 · 다음 흐름 준비', YELLOW);
    } else {
      sfxDenied();
      this.showToast('잠깐만요 · 신호가 아직 잠겼어요', RED);
    }
  }

  private buyUpgrade(id: UpgradeId): void {
    initAudio();
    const def = UPGRADE_BY_ID[id];
    const level = this.levels[id];
    if (level >= def.maxLevel) {
      sfxDenied();
      this.showToast('이미 최고 레벨입니다', YELLOW);
      return;
    }
    const price = def.price(level);
    if (!this.economy.spend(price)) {
      sfxDenied();
      this.showToast(`${wonShort(price)}가 필요합니다`, RED);
      return;
    }
    this.levels[id] += 1;
    this.applyUpgradeEffects();
    this.syncSave();
    scheduleSave(this.save, 50);
    sfxBuy();
    if (id === 'school') sfxLevelUp();
    this.showToast(`${def.name} Lv.${this.levels[id]} 적용!`, GREEN);
  }

  private applyUpgradeEffects(): void {
    this.world.spawnMult = trafficMult(this.levels.traffic);
    this.world.unlockLevel = Math.max(this.levels.vehicles, this.stageDef.minUnlock);
    this.world.towTime = towTime(this.levels.tow);
    this.world.autoLevel = this.levels.autoSignal;
    this.world.tier = tierFor(this.levels.school);
    this.world.genomes = [checkpointFor(this.levels.school)];
    this.save.seenGenerations = Array.from(new Set([...this.save.seenGenerations, this.world.tier.gen]));
  }

  private syncSave(): void {
    this.save.money = Math.max(0, Math.floor(this.economy.money));
    this.save.levels = this.levels;
    this.save.stageId = this.stageDef.id;
    this.save.incomePerSec = this.economy.incomePerSec;
    this.save.totalPassed = this.economy.totalPassed;
    this.save.totalCrashes = this.economy.totalCrashes;
    this.save.totalEarned = this.economy.totalEarned;
  }

  private syncCars(): void {
    const live = new Set<number>();
    for (const car of this.world.cars) {
      let view = this.carViews.get(car.id);
      if (!view) {
        view = new CarView(car.spec);
        view.scale.set(PX_PER_METER);
        this.carViews.set(car.id, view);
        this.carLayer.addChild(view);
      }
      const lane = this.world.lanes[car.laneId];
      const pose = poseAt(lane, car.s);
      view.sync(car, CENTER_X + pose.x * PX_PER_METER, CENTER_Y - pose.y * PX_PER_METER, pose.heading);
      view.scale.set(PX_PER_METER);
      view.zIndex = view.y;
      live.add(car.id);
    }

    for (const [id, view] of this.carViews) {
      if (live.has(id)) continue;
      this.carViews.delete(id);
      view.destroy({ children: true });
    }
  }

  private updateSignal(): void {
    const phase = this.world.signals.phases[this.world.signals.phase];
    const lane = phase ? this.world.intersection.byDir[phase.dirs[0]][0] : undefined;
    const light = lane ? this.world.signals.lightForLane(lane.id) : 'red';
    const active = light === 'green' ? 2 : light === 'yellow' ? 1 : 0;
    for (let i = 0; i < this.signalLamps.length; i++) {
      this.signalLamps[i].alpha = i === active ? 1 : 0.35;
      this.signalLamps[i].scale.set(i === active ? 1.14 : 1);
    }
    this.signalStatus.text = this.world.signals.inYellow
      ? '황색 전환 중'
      : `${phase?.name ?? '신호'} · ${light === 'green' ? '통행 허용' : '정지'}`;
  }

  private updateHud(): void {
    const combo = this.economy.comboMult;
    this.moneyText.text = wonShort(this.economy.money);
    this.comboText.text = combo >= 2 ? `🔥 콤보 ×${combo.toFixed(1)}` : `다음 콤보까지 ${this.economy.toNextCombo}대`;
    this.progressText.text = `${wonShort(this.economy.money)} / ${wonShort(this.stageDef.goal)}`;
    this.aiText.text = `운전자 AI  ·  GEN ${this.world.tier.gen} ${this.world.tier.name}`;
    this.queueText.text = `차량 ${this.world.cars.length}  ·  통과 ${this.economy.totalPassed}`;
    this.muteButton.text = this.save.muted ? '🔇' : '🔊';
    this.hintText.alpha = this.firstSignalTap ? 0 : 1;
  }

  private updateUpgradeCards(): void {
    for (const card of this.upgradeCards) {
      const def = UPGRADE_BY_ID[card.id];
      const level = this.levels[card.id];
      const maxed = level >= def.maxLevel;
      const price = maxed ? 0 : def.price(level);
      const affordable = !maxed && this.economy.money >= price;
      card.background.clear();
      card.background
        .roundRect(0, 0, 80, 132, 15)
        .fill({ color: affordable ? 0x3c496a : 0x272b40, alpha: 1 })
        .stroke({ width: affordable ? 2 : 1, color: affordable ? def.color : 0x4b5169 });
      card.level.text = maxed ? 'MAX' : `Lv.${level}`;
      card.effect.text = maxed ? '최고 레벨' : def.next(level);
      card.price.text = maxed ? '완료' : wonShort(price);
      card.price.style.fill = affordable ? YELLOW : 0xaeb4c7;
    }
  }

  private addFloat(worldX: number, worldY: number, value: string, color: number): void {
    const root = new Container();
    const coin = new Graphics().circle(0, 0, 10).fill({ color, alpha: 0.92 }).stroke({ width: 2, color: PAPER });
    const text = label(value, 14, NAVY, 900);
    text.x = 0;
    text.y = -24;
    root.addChild(coin, text);
    root.position.set(CENTER_X + worldX * PX_PER_METER, CENTER_Y - worldY * PX_PER_METER);
    this.effectLayer.addChild(root);
    this.floatFx.push({ node: root, worldX, worldY, life: 1.2, maxLife: 1.2 });
  }

  private addCrashFx(worldX: number, worldY: number, chain: number): void {
    const root = new Container();
    const burst = new Graphics()
      .star(0, 0, 8, chain >= 3 ? 30 : 24, chain >= 3 ? 12 : 10)
      .fill({ color: chain >= 3 ? ORANGE : YELLOW, alpha: 0.94 })
      .stroke({ width: 3, color: NAVY });
    const text = label(chain >= 3 ? '연쇄추돌!' : '쾅!', 16, NAVY, 900);
    text.y = -4;
    root.addChild(burst, text);
    root.position.set(CENTER_X + worldX * PX_PER_METER, CENTER_Y - worldY * PX_PER_METER);
    this.effectLayer.addChild(root);
    this.floatFx.push({ node: root, worldX, worldY, life: 0.8, maxLife: 0.8 });
  }

  private updateFloatFx(dt: number): void {
    for (let i = this.floatFx.length - 1; i >= 0; i--) {
      const fx = this.floatFx[i];
      fx.life -= dt;
      if (fx.life <= 0) {
        fx.node.destroy({ children: true });
        this.floatFx.splice(i, 1);
        continue;
      }
      const progress = 1 - fx.life / fx.maxLife;
      fx.node.y = CENTER_Y - fx.worldY * PX_PER_METER - progress * 42;
      fx.node.x = CENTER_X + fx.worldX * PX_PER_METER;
      fx.node.alpha = Math.min(1, fx.life * 4);
      fx.node.scale.set(1 + progress * 0.12);
    }
  }

  private showToast(message: string, color: number): void {
    this.toastText.text = message;
    this.toastText.style.fill = color === RED ? PAPER : color;
    this.toastLife = 2.2;
    this.toastBackground.alpha = 1;
    this.toastText.alpha = 1;
  }
}

async function boot(): Promise<void> {
  const app = new Application();
  await app.init({
    width: LOGICAL_WIDTH,
    height: LOGICAL_HEIGHT,
    antialias: true,
    background: 0x11131f,
    resolution: Math.min(window.devicePixelRatio || 1, 2),
    autoDensity: true,
  });

  const canvas = app.canvas as HTMLCanvasElement;
  canvas.setAttribute('aria-label', '교통정리 킹 게임 화면');
  canvas.tabIndex = 0;
  canvas.style.display = 'block';
  canvas.style.touchAction = 'manipulation';
  canvas.style.borderRadius = '18px';
  document.querySelector('#app')?.appendChild(canvas);

  const fit = (): void => {
    const scale = Math.min(window.innerWidth / LOGICAL_WIDTH, window.innerHeight / LOGICAL_HEIGHT);
    canvas.style.width = `${Math.floor(LOGICAL_WIDTH * scale)}px`;
    canvas.style.height = `${Math.floor(LOGICAL_HEIGHT * scale)}px`;
  };
  window.addEventListener('resize', fit);
  fit();

  void preloadAssets().catch(() => undefined);
  const scene = new GameScene(loadSave());
  app.stage.addChild(scene);
  document.querySelector('#boot')?.classList.add('gone');

  const loop = new FixedLoop(
    () => scene.step(STEP),
    (_, frameDt) => scene.render(frameDt),
  );
  loop.start();
  window.addEventListener('pagehide', () => {
    loop.stop();
    scene.stop();
  });
}

void boot();
