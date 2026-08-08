# 프롬프트 로그

> AI 활용 기술 문서(제출물 4번)의 증빙. 주요 지시 원문을 그때그때 여기에 붙여둔다.

## 1. 게임 구현 (Claude Opus / Claude Code)

### 1-1. 최초 지시
```
@01_게임기획서.md @02_기술명세서_Opus용.md
md파일 꼼꼼히 읽고 구현시작해
```

### 1-2. 재미 설계 반영 지시
```
교통정리킹/05재미설계도파민훅리텐션.md 추가됐어. E섹션 우선순위대로 P0 전부 반영해줘
```

산출: `src/` 전체 (시뮬레이션 · 유전 알고리즘 훈련 · PixiJS 렌더 · UI · 배포 파이프라인).

## 2. 에셋 (GPT / gpt image 2)

`03_에셋제작지시서_GPT용.md` 참조. 실제 사용한 프롬프트 전문을 여기에 추가할 것.

```
(예시 — 실제 사용분으로 교체)
Top-down view of a cute rounded compact sedan car, bright red body, white roof detail,
simple dark windows.
Style: cute casual mobile game sprite, toy miniature look, flat cel shading with subtle top-light,
thick dark navy (#2B2D42) outline, vibrant saturated colors, clean vector-like finish.
Strict top-down view (camera looking straight down, 90 degrees, no perspective tilt).
Single object centered on a plain solid #00FF00 green background, no shadow, no text, no other objects.
```

## 3. 훈련 실행 기록

```
npm run train -- --pop 96 --gens 1000 --secs 45
```

- 개체수 96, 1000세대, 에피소드 45 sim-초, 시드 고정(20260808)
- 산출: `src/data/checkpoints/gen003.json … gen1000.json`, `train-log.csv`
- 체크포인트는 세대별로 다른 시드가 아니라 **공통 감사(audit) 시드 4개**로 재평가해 고른다
  (그래야 gen20 과 gen80 을 같은 자로 비교할 수 있다).

## 2-1. 08 리디자인 추가 에셋 (Codex built-in imagegen, 2026-08-08)

참조 문서: `08_게임성_리디자인_관전과수확.md`, 기존 `props25` 세트 및 `fx/teaser_airport.png`.
생성 결과는 내장 imagegen으로 만든 뒤 프로젝트에 복사했다. P0 소품은 가장자리 연결
`#00FF00` 영역을 4방향 flood-fill로 제거하고 512×512 RGBA로 다운스케일했다.

### P0 `props25/` 공통 프롬프트

```
Use case: stylized-concept. Asset type: production 2.5D fixed game prop sprite.
Image 1 is the canonical existing props25 camera/style reference. Preserve the high
three-quarter camera elevation, front-facing direction toward the lower-left/front,
right-side receding plane, upright vertical axis, dark navy #2B2D42 outline, saturated
casual mobile-game palette, cel-shaded toy-miniature finish, centered framing, and solid
#00FF00 chroma background. One isolated object only. No ground plane, contact shadow,
cast shadow, text, letters, logo, watermark, people, cars, road, or extra objects.
Style: cute casual mobile game prop, toy miniature look, flat cel shading with subtle
top-light, thick dark navy (#2B2D42) outline, vibrant saturated colors, clean vector-like finish.
Background must be solid pure #00FF00 edge to edge.
```

Subject prompts:

```
rotary_island.png: Create one premium centerpiece for the rotary stage: a compact circular
rotary island with a round stone flowerbed planter surrounding a small elegant tiered fountain.
The silhouette must remain clearly circular and compact because code places it in the exact center
of a circular road. Show the top of the basin/flowerbed and the front lower-left rim/facade.
Use bright red, yellow, and pink flowers, a turquoise water basin, clean water arcs, and no square base.

park_bench.png: Create exactly one charming park bench prop for the rotary perimeter: dark teal
painted frame, warm wooden slats for seat and back, compact curved silhouette, visible top surfaces
and front lower-left face, with both side supports readable. No pavement or grass.

flowerbed.png: Create exactly one small circular flowerbed prop: low round stone edging, compact
mound of bright red, yellow, and pink flowers with green leaves, visible top and front rim in the
same 3/4 view. Preserve a clearly circular footprint and keep it much smaller and simpler than
the rotary island; no fountain.
```

`rotary_island.png` was generated first from `props25/bld_house_red.png` and `props25/lamp25.png`
as camera/style references; `park_bench.png` and `flowerbed.png` then used the rotary result as
their canonical reference.

### P0 `fx/` locked-stage teasers

```
Use case: stylized-concept. Asset type: locked-stage vertical teaser art. Image 1 is the existing
teaser_airport.png reference. Preserve its portrait 9:16 mood: very dark navy background, layered
near-black road and neighborhood silhouettes, soft blue edge separation, restrained cinematic depth,
and sparse point-light hierarchy. This is a locked-stage teaser, not a bright gameplay screenshot.
Final asset: exactly 1080x1920. No text, letters, numbers, logos, UI panels, watermark, or people.
Style: polished casual mobile-game teaser illustration, clean vector-like cel shading, dark navy
#07152D / #0B2144 palette with controlled blue separation, no realistic texture.
```

```
teaser_railroad.png: Create one atmospheric locked-stage teaser for the future 오거리+철길 stage.
Show a five-way intersection from an elevated top-down/2.5D camera, a readable railroad crossing,
two striped crossing gates, a dark train silhouette, road islands, and compact block silhouettes.
Keep almost everything layered dark navy/desaturated blue. The only strong glow is a small set of
red railroad warning lights on the crossing gates. No blue/cyan/amber glowing lights, fire,
headlights, or readable signs.

teaser_highway.png: Create one atmospheric locked-stage teaser for a future elevated highway
interchange. Show multiple overlapping elevated ramps and looping on/off lanes in a clear layered
2.5D silhouette composition with bridge decks and support pillars. Use near-black silhouettes and
muted blue rim lines. The only glow is a sparse line of tiny warm amber streetlights tracing the
elevated ramps. No glowing buildings, cars, signs, or headlights.
```

### P1 `app_icon.png`

```
Use case: logo-brand. Asset type: production mobile app icon, exactly 1024x1024, fully opaque.
Image 1 is the exact existing textless traffic-light crown emblem. Preserve its recognizable crown,
three stacked red/yellow/green lenses, dark navy housing, bold white sticker-like outline, and
proportions. Create a polished square icon with the emblem large, centered, crisp, and readable.
Use a full-bleed dark navy (#07152D) to deep teal (#0B6670) gradient with a subtle teal halo.
Do not round the corners, draw an OS mask, add transparent margins, text, letters, numbers, title,
slogan, watermark, border, road scene, or extra symbols.
```

Final QA: `rotary_island.png`, `park_bench.png`, `flowerbed.png` are 512×512 RGBA with zero
edge alpha and zero opaque pure-green pixels; `teaser_railroad.png` and `teaser_highway.png`
are 1080×1920 RGB; `app_icon.png` is 1024×1024 RGB and fully opaque.
