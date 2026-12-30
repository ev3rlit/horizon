---
id: guides/live-canvas
kind: guide
parent: guides
title: 기린과 모터사이클을 Live Canvas에서 조립하기
summary: 전체 화면을 유지하며 외부 대화의 수정을 별도 이력에 남기고 같은 실행에서 계속 조립한다.
keywords: [Live Canvas, Live Runtime, Progressive Composition, live authoring, giraffe, motorcycle, 기린, 모터사이클, 오토바이, 라이브 캔버스, 실시간 모델링, 미리보기, 조립, 되돌리기]
related: [patterns/parametric-modeling, patterns/continuous-skin, verification/modeling]
guideRefs: [tools/live-runtime#giraffe, tools/live-runtime#motorcycle]
exampleRefs: [modeling/giraffe, modeling/motorcycle]
tests: [tests/live-runtime/progressive.test.ts, tests/live-runtime/castella-camera.mjs, tests/live-runtime/castella-growth.mjs, tests/live-runtime/progressive-saddle.mjs]
---

먼저 사용자가 바꾸고 싶은 순간을 정한다. 기린은 머리까지 보이면 귀 너비를, 모터사이클은 차체가 잡히면 시트 높이를 바꿀 수 있다. 다른 대상을 만들 때도 사용자가 판단할 만한 변화에서 조립을 끊는다.

| 대상 | 시작 | 자세한 명령과 입력 범위 |
| --- | --- | --- |
| 기린 | `npm run live:giraffe` | [몸통부터 꼬리까지](../../../../docs/guides/tools/live-runtime.ko.md#giraffe) |
| 완성한 기린의 성장과 보행 | `npm run live:giraffe -- --assembled`로 시작하고 출력된 관람 주소에 `&motion=grow`를 붙인다. | [체형·시선·피부 연결](../patterns/continuous-skin.md) |
| 모터사이클 | `npm run live:moto` | [바퀴부터 마감까지](../../../../docs/guides/tools/live-runtime.ko.md#motorcycle) |

1. 사용자가 실시간 관람을 요청하면 같은 모델의 열린 세션부터 확인한다. 새로 열 때는 실행기가 출력한 주소를 쓰고 접속 파일과 토큰은 노출하지 않는다. 전체 화면에는 모델을 두고 대화는 기존 채팅에서 받는다. 사용자가 카메라를 직접 돌릴 수 있게 현재 시점과 확대율을 유지한다.
2. [작성기](../../../../examples/procedural-modeling/author.mts)의 `status`로 판, 입력값, 진행 상태를 확인한다. 명령 한 번에 관찰할 변화 하나를 보낸다. 먼저 실루엣과 비율, 그다음 접합과 세부 형상, 재질·조명, 움직임을 본다. 피드백이 오면 기존 판에 이어 적용한다.
3. 조립 순서와 되돌리기 단위를 별도로 고른다. 예를 들어 모터사이클의 `+lamp --more`는 미리보기다. `pending`을 확인하고 시트 높이를 840 mm로 수정한 뒤 `+handlebar --more`, `+mudguards`로 마감을 묶는다. `undo` 한 번에 마감만 사라지고 시트는 840 mm로 남는지 확인한다.
4. 기린에서 수치만 바꿀 때는 `earSpan 166`처럼 해당 입력을 보낸다. 형상 함수를 고쳤을 때는 `refresh`로 이미 보이는 그룹을 갱신하고 입력이 유지됐는지 확인한다. `refreshAll`은 남은 부품도 함께 보이므로 완성본을 원할 때 쓴다.
5. 입력 대기는 열린 상태다. 되돌린 뒤에는 상태에 따라 `resume`으로 잇는다. `finish`는 마지막 모델 구간이고 `end`가 입력을 닫는다. `ready`가 남았으면 `next`로 진행한다. 내보낸 패키지를 별도 세션에서 열어 [원본과 화면](../verification/modeling.md)을 검증한다.

새 대상을 만들 때는 [부품과 곡면 합성](../patterns/parametric-modeling.md)에서 시작한다. 조립 중에는 [단계별 명령](../../../../docs/features/progressive-composition/usage.ko.md)을 확인한다.
