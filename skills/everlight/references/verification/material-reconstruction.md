---
id: verification/material-reconstruction
kind: verification
parent: verification
title: 원본 없는 재생과 재질 외관 검증
summary: 저장한 선언의 재생, 공간 구조와 PBR 관계, 렌더 관측과 사람의 판정, 실제 비용을 구분한다.
keywords: [원본 없는 재생, 재현 검증, 재질 검증, material verification, source-free replay, materialPerception, reviewMaterialAppearance, 시각 검증, 렌더링 기반 관측]
related: [guides/procedural-material, guides/spatial-analysis, guides/composable-learning, patterns/material-gpu-compute]
guideRefs: [rendering/material#graph, rendering/material#iterate, rendering/material#compute]
tests: [tests/everlight-skill-material.test.mjs, tests/spatial-analysis/refinement/pbr.test.mjs, packages/rendering/tests/material-compute.test.ts]
---

## 저장한 선언을 새 프로세스에서 재생하기

[재생 예제](../../../../docs/guides/rendering/material.ko.md#graph)의 세 명령으로 합성 시편을 직렬화하고 새 프로세스에서 읽는다. [실행 파일](../../scripts/material.mjs)의 `replay`는 이 시편의 기본 호스트와 높이·거칠기 관측을 사용한다. 실제 과제에서는 제출 시점의 `bundle.digest`와 렌더 조건을 따로 보관한다. 원본 없이 `restoreMaterialGraph(bundle, host, expectedDigest)`로 복원하고 현재 판의 표면을 다시 굽는다. 같은 시드·면적·해상도에서 저장 전 결과와 대조한다.

원본을 분석과 평가에만 쓰기로 했다면 생성 과정에서는 원본 파일, 잘라낸 패치, 변환한 맵, 픽셀을 내장한 배열도 제외한다. `bindings`, `steps[].reads`, `imageMask`를 점검하고 번들의 미사용 호출과 정의, 호스트와 상수도 검토한다. 이 시편의 검사는 단순한 외부 의존과 마스크를 거르는 용도다. 번들 판이 맞는 것만으로 데이터 출처가 입증되지는 않는다.

## 무엇을 검증했는지 구분하기

| 질문 | 근거 |
|---|---|
| 구조를 유지했는가 | 같은 면적에서 큰 형태, 방향, 간격과 연결을 본다. 반복 타일은 여러 장 이어 붙여 이음매도 확인한다. 위치가 다른 자연물과 정렬이 필요한 규칙 문양의 판정 기준을 구분한다. |
| 질감과 채널 관계가 맞는가 | [공간 관측](../guides/spatial-analysis.md)으로 대역별 편차, 경계 안팎의 표본 수, 높이·기울기와 거칠기·색의 관계를 비교한다. 다른 시드와 해상도에서도 물리 간격을 고려해 재확인한다. |
| 실제 조명에서 같은 물질로 보이는가 | 면적, 카메라, 노출, 색 처리와 조명을 맞춘다. 정면과 비스듬한 시선, 확산광과 방향광에서 표면 음영과 실제 변위·윤곽·가림을 구분한다. 사용자가 요청한 수정과 남겨 둔 차이를 기록한다. |
| 얼마나 드는가 | 편집 파일·번들 JSON의 UTF-8 바이트, 실제 생성 경로와 시간, 임시·상주·전송 메모리를 분리한다. [GPU 검산](../patterns/material-gpu-compute.md)에서 계획상 출력 크기와 메모리 실측을 구분한다. |

`materialPerception(reference, candidate)`에는 이미 렌더한 `width`, `height`와 `diffuse`, `directional`, `hdri`의 선형 RGB 배열을 준다. 각 배열 길이는 `3 × width × height`, 유효 값은 0~1이다. 같은 마스크와 `light`를 지정해 조명별로 호출한다. 기본은 `diffuse`다. 16·32 크기 패치가 부족하면 `need`를 기록한다. 통계가 좋아져도 구조나 인상이 나빠진 사례는 따로 남긴다.

정식 독립 판정이 필요하면 `reviewMaterialAppearance(evidence, votes)`에서 블라인드 평가의 출처와 변위·실루엣·가림·사광 근거를 확인한다. 합성 투표와 미완전한 관측은 독립 평가를 충족하지 못한다. 일반 작업의 사용자 피드백은 그대로 기록한다.

제출할 때 재생 가능한 IR과 실행 조건, 비교 근거, 개선·악화한 항목, 미확인 사항을 묶는다. 원본이 없는 과제는 목표 조건을 명시한다. 산출물이 충분하다는 피드백을 받으면 거기서 마친다.
