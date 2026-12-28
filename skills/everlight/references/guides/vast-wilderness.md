---
id: guides/vast-wilderness
kind: guide
parent: guides
title: VAST WILDERNESS에서 다른 월드로
summary: 초원·설원·군중 등의 배치부터 프레임 비용까지 문제에 맞는 경로를 고른다.
keywords: [VAST WILDERNESS, D21, large world rendering, dense vegetation, forest, snow forest, meadow, wilderness, 대규모 월드, 초원, 설원, 식생]
related: [fundamentals/spatial-fields, patterns/ecological-distribution, patterns/large-scale-instancing, patterns/distance-representation, patterns/visibility-culling, patterns/cache-invalidation, guides/photorealistic-vegetation, verification/vegetation-regression, verification/gpu-frames]
guideRefs: [rendering/wilderness#instances, rendering/wilderness#habitat, rendering/wilderness#lod, rendering/wilderness#visibility, rendering/wilderness#residency, rendering/wilderness#appearance, rendering/wilderness#stability, rendering/wilderness#measurement]
exampleRefs: [vast-wilderness]
tests: [tests/everlight-skill-ridge.test.ts, examples/rendering/meadow/meadow.test.ts, examples/rendering/meadow/ribbons.test.ts, examples/rendering/meadow/commands.test.ts]
---

과제에서 반드시 보존할 밀도, 시야, 시간, 기기, 원본 해상도를 적는다. 대규모 장면의 일부만 필요하면 아래에서 해당 행만 고른다. 먼저 영어로 `find guide`를 실행한다. `describe guide`의 `links`로 공개 심벌과 예제를 확인한다.

| 질문 | 영어 검색어 | 판단할 메모 |
|---|---|---|
| 무엇이 어디서 자라는가 | `vegetation placement` | [좌표와 시드](../fundamentals/spatial-fields.md), [군락 배치](../patterns/ecological-distribution.md) |
| 무엇을 저장하고 복원하는가 | `large scale instancing` | [셀과 공간 인덱스](../patterns/large-scale-instancing.md) |
| 어디까지 개별 형태가 필요한가 | `LOD transition` | [피복 보존](../patterns/distance-representation.md) |
| 무엇을 안 그려도 되는가 | `GPU culling` | [가시성과 광원](../patterns/visibility-culling.md) |
| 매 프레임 같은 값을 올리는가 | `incremental upload` | [캐시와 무효화](../patterns/cache-invalidation.md) |
| 왜 밋밋하거나 흔들리는가 | `photorealistic vegetation`, `tree shimmer` | [빛과 잎](photorealistic-vegetation.md), [회귀 검사](../verification/vegetation-regression.md) |
| 선별한 뒤 더 느려졌는가 | `GPU profiling` | [시간과 제출](../verification/gpu-frames.md) |

`describe example vast-wilderness@default,vast-wilderness@extreme --json --read-only`로 같은 초원의 표현 거리만 대조한다. 숲길과 고속 이동은 별도 사례다. D21의 전용 셀 선택이나 잎 셰이더를 다른 게임에서 예제 경로로 가져오지 않는다. 공개 심벌, 프로젝트에서 새로 선언할 규칙, 공용화할 후보를 나누고 작은 입력으로 먼저 실행한다.

[능선의 고정 슬롯 실험](../../../../tests/everlight-skill-ridge.test.ts)은 월드 배치를 보존하고 시야를 돌릴 때 달라지는 전송 범위를 확인한다. `node --import tsx --test tests/everlight-skill-ridge.test.ts`로 실행한다. 고정 슬롯은 변경을 국소화하지만, 가시 목록을 조밀하게 압축하는 쪽이 그리기 비용을 줄이는 경우도 있다. 둘의 전송량과 실제 제출량을 같은 시점에서 대조한다.

네 슬롯 실험을 넘어 보이는 개체 수까지 달라지면 [D22의 슬롯 재사용](../patterns/stable-instance-slots.md)을 본다. [BASALT REACH](basalt-reach.md)에서는 같은 지형과 배치를 유지한 채 패스별 선별과 바람 변형을 따로 바꾼다.

예를 들어 설원에서는 안정된 수목 ID와 타일 범위 제출을 재사용할 수 있다. 적설에 따른 가지 처짐, 눈의 반사, 그에 따른 그림자 경계 확대는 새 규칙이다. 눈을 늘린 전후에 같은 나무가 남는지, 가시 영역과 광원 경계에서 가지가 잘리지 않는지 먼저 검증한다.
