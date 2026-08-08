/**
 * 고정 타임스텝 루프.
 * sim 은 항상 STEP(1/60초) 단위로만 전진한다 → 프레임레이트와 무관한 결정론.
 * 렌더는 rAF 마다 alpha 보간값을 받는다.
 */
export const STEP = 1 / 60;
const MAX_STEPS_PER_FRAME = 5; // 탭 복귀 등으로 dt 가 튈 때 스파이럴 방지

export class FixedLoop {
  private acc = 0;
  private last = 0;
  private raf = 0;
  private running = false;

  constructor(
    private readonly onStep: (dt: number) => void,
    private readonly onRender: (alpha: number, frameDt: number) => void,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.acc = 0;
    const frame = (now: number) => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(frame);
      let dt = (now - this.last) / 1000;
      this.last = now;
      if (dt > 0.25) dt = 0.25; // 백그라운드 복귀 시 점프 컷
      this.acc += dt;
      let steps = 0;
      while (this.acc >= STEP && steps < MAX_STEPS_PER_FRAME) {
        this.onStep(STEP);
        this.acc -= STEP;
        steps++;
      }
      if (steps === MAX_STEPS_PER_FRAME) this.acc = 0;
      this.onRender(this.acc / STEP, dt);
    };
    this.raf = requestAnimationFrame(frame);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }
}
