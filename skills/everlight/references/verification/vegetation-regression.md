---
id: verification/vegetation-regression
kind: verification
parent: verification
title: 식생 품질 회귀 검사
summary: 무풍 떨림, 걷는 중의 높이 변화, 이음매와 가려진 그림자를 분리한다.
keywords: [tree shimmer, distant flicker, foliage flicker, LOD popping, grass popping, LOD stability, vegetation coverage, rendering regression, 떨림, 눕는 잔디, 팝인]
related: [patterns/visibility-culling, patterns/distance-representation, verification/gpu-frames]
guideRefs: [rendering/wilderness#stability, rendering/wilderness#measurement]
tests: [examples/rendering/meadow/ribbons.test.ts, examples/rendering/meadow/receivers.test.ts, examples/rendering/meadow/optics.test.ts, examples/rendering/meadow/commands.test.ts]
---

밀도와 내부 해상도를 고정한다. 움직이는 피사체와 카메라를 한꺼번에 바꾸지 않는다.

| 증상 | 분리할 실험 | 판정 근거 |
|---|---|---|
| 수관이 떨린다 | 카메라와 바람 고정, 시계와 제출은 계속 | [밝기 변화와 공간 대비](../../../../examples/rendering/meadow/stability.mjs)를 함께 비교한다. 흐리게 해서 변화량만 낮추면 실패다. |
| 풀이 눕거나 따라온다 | 무풍으로 전환 거리를 왕복 | [뿌리와 끝점](../../../../examples/rendering/meadow/stems.probe.ts)이 고정이면 폭·가림·이력, 위치가 변하면 월드 좌표·시드·성장식을 본다. |
| 먼 숲이 비거나 격자가 보인다 | 같은 곳을 낮게, 위에서, 경계 양쪽에서 본다 | [피복 마스크](../../../../examples/rendering/meadow/coverage.mjs)와 RGB를 겹쳐 지면색으로 빈 곳을 숨겼는지 확인한다. |
| 나무가 화면 밖에 나가며 그림자가 사라진다 | 눈만 회전하고 광원 고정 | 그림자 수신자가 보이면 그늘을 유지한다. 이동에 따라 튀면 광원 텍셀 정렬과 편향을 확인한다. |
| 편집 원복 후 잔상이 남는다 | 같은 시각과 구도에서 한 항목만 변경·원복 | [편집 검사](../../../../examples/rendering/meadow/verify-editor.mjs)로 시간축 초기화와 수렴 뒤 픽셀을 본다. |

기록 장치의 제출, 실기 화면, 계측, 첫 관객 반응은 별도 판정한다. 검증을 못 한 항목은 미실행으로 남긴다.
