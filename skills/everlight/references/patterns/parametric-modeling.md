---
id: patterns/parametric-modeling
kind: pattern
parent: patterns
title: 공개 모델링 함수로 부품과 곡면 합성하기
summary: 설계 치수와 조립 단위는 선언에 남기고 반복·단면·표면 연산을 기존 엔진에서 찾는다.
keywords: [procedural modeling, parametric modeling, modeling, 부품 합성, 모델링, 함수 합성, 곡면, 단면, 잔털, 표면 연결, surface sampling, bridge loops, sweep, ellipsoid, tube, repeatRadial]
related: [patterns/continuous-skin, guides/live-canvas, verification/modeling]
guideRefs: [presentation/modeling#parts]
exampleRefs: [modeling/giraffe, modeling/motorcycle]
tests: [tests/progressive-modeling-parts.test.ts, tests/progressive-castella-limbs.test.ts, tests/progressive-castella-groom.test.ts]
---

`node --import tsx packages/cli/src/main.ts describe guide 'presentation/modeling#parts' --json`에서 시작한다. 각 예제의 이름과 관계없이 [공개 모델링 API](../../../../docs/guides/presentation/modeling.ko.md#parts)를 `import * as modeling from 'everlight-engine/modeling'`으로 불러 쓴다.

- 먼저 사진·치수·영상·사용자 피드백에서 확인한 특징과 추정한 값을 나눈다. 길이 단위, 위쪽 축, 대칭면, 관절과 접지점, 바꿀 값을 정한다. 예를 들어 기린의 목 길이를 바꾸면 머리와 갈기도 함께 이동해야 한다.
- **한 파일에서 모델을 읽게 한다.** [기린](../../../../examples/procedural-modeling/castella/design.ts)처럼 입력, 그룹과 조립 순서를 한곳에서 찾을 수 있게 한다. [모터사이클](../../../../examples/procedural-modeling/motorcycle/design.ts)처럼 큰 부품을 나눌 때도 진입점에서 전체 조립 순서를 보여 준다. 다른 예제의 전용 함수나 엔진 내부 소스를 직접 가져오지 않는다.

| 결정할 것 | 공개 연산 | 주의할 점 |
| --- | --- | --- |
| 나중에 수정할 치수 | `modeling.millimetres`, `modeling.add`, `modeling.multiply` | 프레임과 마감이 같은 입력을 읽도록 변수 참조를 남긴다. |
| 다시 쓸 부품 | `modeling.group`, `modeling.parts`, `modeling.site` | 그룹 ID와 배치 이름을 안정적으로 유지한다. 동일 형상은 여러 위치에 배치한다. |
| 좌우 차이와 원형 반복 | `modeling.mirrors`, `modeling.repeatRadial`, `modeling.radial` | 좌우 부호와 앞뒷면 방향, 첫 점의 중복을 확인한다. |
| 몸통·귀·시트 | `modeling.ellipsoid`, `modeling.sweep`, `modeling.sheet` | 단면의 중심과 반지름부터 잡는다. 홈이나 접힘에는 곡면 식을 쓴다. |
| 호스·바퀴·덮개 | `modeling.curvePath`, `modeling.tube`, `modeling.spin`, `modeling.ring`, `modeling.pad` | 경로 양끝과 회전축, 안지름과 바깥지름의 관계를 확인한다. |
| 피부 연결과 표면 분포 | `modeling.bridgeLoops`, `modeling.surfaceSampler` | 표시용 메시의 경계 순서, 면적과 밀도를 확인한다. 털의 방향과 길이는 대상이 정한다. |

작성 함수가 만든 데이터는 `modeling.modelAssemblySource`로 조립하고 `progressive.assembly`로 보이는 순서를 정한다. 실제 이동, 카메라, 보행, 시간에 따른 표정은 표시 단계에서 다룬다. 생물은 [성장과 피부 연결](continuous-skin.md)에서 움직임에 맞는 연결 방식을 고른 뒤 [검증할 경계](../verification/modeling.md)를 정한다.

새 공통 연산은 입력과 출력, 단위와 실패 조건을 예제 이름 없이 설명할 수 있을 때 추린다. 다른 대상에서도 사용할 수 있는지 확인하고, 기존 함수로 합성되면 그 식을 우선한다. 반복되는 계산만 공개하고 품종별 비율, 보행 주기, 부품별 재질 같은 선택은 예제에 둔다.
