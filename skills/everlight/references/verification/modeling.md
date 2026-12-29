---
id: verification/modeling
kind: verification
parent: verification
title: 모델의 선언·외관·움직임 확인하기
summary: 미리보기와 확정, 형상과 조명, 접지와 변형을 분리해서 같은 조건으로 비교한다.
keywords: [model verification, assembly history, silhouette, seams, foot contact, gait, fur, 조립 이력, 이음새, 반사광, 접지, 보행, 잔털, 무늬, 카메라, 스크린샷]
related: [guides/live-canvas, patterns/parametric-modeling, verification/camera-path]
guideRefs: [tools/live-runtime#giraffe, tools/live-runtime#motorcycle, presentation/modeling#parts]
exampleRefs: [modeling/giraffe, modeling/motorcycle]
tests: [tests/progressive-modeling-parts.test.ts, tests/progressive-castella-stride.test.ts, tests/live-runtime/castella-motion.mjs, tests/live-runtime/progressive-saddle.mjs]
---

먼저 사용자가 지적한 부분을 가까이 잡고, 전체 실루엣도 같은 각도에서 남긴다. 관람자가 보는 창의 카메라와 시간을 강제로 바꾸지 않는다. 재현용 창에서 고정 구도와 같은 동작 시점을 쓴다.

| 관찰 | 반복할 확인 |
| --- | --- |
| 수정이 사라지거나 두 번 들어감 | `status`로 판·그룹·치수를 읽는다. 미리보기에서 한 치수를 바꾸고 확정한 뒤 `undo`로 그 치수가 유지되는지 본다. `redo`와 새 세션의 내보낸 원본도 비교한다. |
| 부품 사이 틈과 무늬 미끄러짐 | 정지·최대 굽힘·접지 시점에 경계의 중복, 열린 변과 법선 방향을 확인한다. 기린은 목·어깨·엉덩이에서 피부와 털이 같이 움직이고 무늬가 원래 피부 좌표를 따르는지 본다. |
| 걸음이 어색함 | 참고 영상의 시점과 속도를 기록한다. 같은 쪽 앞뒤 발의 착지 순서, 접지 중 발굽의 바닥 상대 변위, 골반·어깨·머리의 위상차를 비교한다. [기린 보행 기록](../../../../docs/features/progressive-composition/progress.ko.md#castella-walk)에서 관찰과 조정값을 구분한다. |
| 재질이 따로 노는 느낌 | 카메라와 노출을 고정한다. 기본색·거칠기·금속성·광원 중 하나씩 바꿔 반사광이 달라지는 지점을 찾는다. 모터사이클 시트는 실밥과 가죽의 경계가 확대·축소 때 유지되는지 본다. |

저장소 루트에서 `npm run test:progressive`로 조립·편집·형상 검사를 실행한다. [기린 동작](../../../../tests/live-runtime/castella-motion.mjs)과 [시트 재편집](../../../../tests/live-runtime/progressive-saddle.mjs)은 실제 브라우저에서 각각 `node --import tsx <파일> webgpu` 또는 `webgl2`로 확인한다. 실행한 백엔드와 관찰한 범위를 적는다.

공통 함수로 옮길 때는 변경 전후의 같은 단계·치수·시드로 선언 JSON과 미리보기·완성 메시를 각각 비교한다. 화면 검증은 별도로 남긴다. 사용자가 캡처나 영상을 원하면 변화가 보이는 구간을 채팅에 공유하고 접속 정보는 가린다.
