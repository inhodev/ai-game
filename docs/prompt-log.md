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
