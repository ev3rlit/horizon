# 캐릭터와 애니메이션에서 참조한 공동 설계

[통합 설계](contract.ko.md) · [모션·리깅·형상 변형](../motion-deformation/contract.ko.md)

이 문서는 다른 피처의 작업본 없이도 애니메이션 쪽의 계약과 검증 방법을 찾을 수 있도록 정리했다. 원자료 경로는 저장소 루트를 기준으로 적었다. 줄 번호는 분석 당시의 위치다.

<a id="modeling"></a>

## 절차적 모델링

[모델링 계획](../procedural-modeling/development.ko.md#p4-고급-형상)과 [형상 계약](contract-geometry.ko.md#transfer)을 함께 읽는다. 모델링 결과에서 원형과 요소 키, 속성, 선택과 출처를 넘긴다. 요소가 달라지면 전송 규칙으로 바인딩을 다시 결정한다. [원본](contract-source.ko.md#data)과 [검산 입력](contract-verification.ko.md#d)을 분리해 두었다.

원자료는 `docs/features/procedural-modeling/proposal-v2.ko.md`의 저장 형식, 계획과 결과의 경계, 형상과 선택의 계약, 식별자와 수명, 부분 재평가를 허용하는 조건이다.

<a id="scene"></a>

## 장면 추출과 표면

[장면 추출](contract-rendering.ko.md#publication)에서 확정된 자세와 형상 버전을 묶는다. [본체](../../../packages/rendering/src/features/geometry/character.ts)와 [그림자](../../../packages/rendering/src/features/shadow/casters.ts)는 같은 변형을 읽는다.

원자료는 `docs/features/graphics/v1/`의 `analysis-domains.ko.md`, `contract.ko.md#ports`, `contract-frame.ko.md#surface`와 61행이다.

<a id="history"></a>

## 뷰별 이력

[이전 표면](contract-rendering.ko.md#history)은 뷰가 마지막으로 수락한 자세로 계산한다. [분할 그림자 시험](../../../packages/rendering/tests/character-shadow-history.test.ts)에서 오래 유지한 자료를 확인할 수 있다.

원자료는 `docs/features/graphics/v1/contract-temporal.ko.md#history`다.

<a id="contact"></a>

## 접지와 환경

[이동 요청과 자세 보정](contract-execution.ko.md#root)에서 지면의 판과 원점을 함께 다룬다. [접촉 시험](../../../tests/motion-contact-journey.test.ts)은 접촉이 유지되고 풀리는 과정을 다룬다.

원자료는 `docs/features/graphics/v1/contract-terrain.ko.md` 66행과 `docs/features/environment-interaction/proposal.ko.md` 17행이다.

<a id="execution"></a>

## 입력과 복원

[틱의 입력과 확정](contract-execution.ko.md#time), [상태와 복원](contract-execution.ko.md#effects), [실행 검증](../execution/v2/verification.ko.md)을 함께 본다. 원자료는 `docs/features/execution/v2/contract.ko.md`의 EX-03 접수와 소비다.

<a id="passage"></a>

## Passage 사례

승차 동작과 목도리의 바람은 분석에 사용한 사례다. 이 피처에서 재현할 수 있는 [최소 스킨 입력](import-analysis.ko.md)과 [정적 로더 시험](../../../packages/rendering/tests/scene-gltf.test.ts)을 함께 남겼다.

원자료는 `examples/passage/mount.wgsl` 44·48·72행과 `examples/passage/docs/features/graphics/`의 `priorities.ko.md` 75행, `verification.ko.md`의 캐릭터 가져오기다.

<a id="measure"></a>

## 실기 보호와 시간 신뢰도

[실기 순서와 중단 조건](contract-verification.ko.md#measure), [프로세스 잠금](../../../packages/rendering/tools/gpu-guard.ts), [04의 시간 판정](../motion-deformation/performance.ko.md#clock)을 함께 적용한다. 화면 확인과 시간 표본의 유효성은 따로 기록한다.

원자료는 `docs/features/graphics/v1/contract-verification.ko.md#measure`와 `docs/features/rendering/v3/contract.ko.md`의 RD-01 허용 경로와 중단, RD-02 시간 신뢰도 판정(75행)이다.
