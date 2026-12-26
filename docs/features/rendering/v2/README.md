# 렌더링 v2 개선 설계

[Execution과 공동 개발하는 5단계 프롬프트](../../execution/prompt.ko.md) · [Ultra 병렬 구현 지침](../../execution/prompt.ko.md#ultra-implementation)

[버전 안내](../README.md) · [기존 설계](../v1/design.ko.md) · [결정 이력](../../../records/history.ko.md#렌더링) · [설계 헌법](../../../../rules/constitution/README.md)

**05 Ultra 최종 교차 검증 · 2026-12-26**. [공통 실행 계약](../../execution/contract.ko.md#render)에 따라 입력 고정, 그룹별 공유 진행, 제출 후 채택을 구현했다. [실행 가이드](../../../guides/language/execution.ko.md)와 [03 공동 구현](../../execution/progress.ko.md#ultra-03)에 이어 한 장치의 WebGPU와 WebGL 2에서 [제출 비용](../../execution/measurements/results.ko.md)과 [낮 화면·갱신 지연](../../execution/measurements/quality.ko.md)을 확인했다. [05 회귀 수정](../../execution/progress.ko.md#ultra-05)과 [장치별 검증 결과](../../execution/measurements/verification.ko.md)를 함께 본다. 아래는 `650648b0`에서 작성한 제안이다.

목표는 월드의 값을 한 번 선언하고, 게임 규칙과 화면이 같은 시점의 값을 같은 뜻으로 읽게 하는 것이다. 예를 들어 비가 내려 땅의 습도가 0.2에서 0.8로 바뀌면 같은 위치에서 미끄러짐 판정과 재질의 어두워짐이 함께 바뀌어야 한다. 저장 후 다른 프로세스에서 불러와도 성립해야 한다.

| 리뷰에서 확인한 문제 | 제안 | 첫 합격 조건 |
| --- | --- | --- |
| [1. 편집과 실행이 어긋난다](proposal.ko.md) | `library.use` 호출을 저장하고 `expand` 결과로 Render IR을 다시 만든다. | Bloom 강도만 0.8로 고치면 직접 선언과 두 경로의 유니폼이 일치한다. |
| [2. 의미와 제약이 소실된다](contracts.ko.md) | 기존 포트 검사와 단위 변환을 사용하고 자원 및 구현에 필요한 조건만 추가 검사한다. | 켈빈 직결, 다른 공간, 누락된 장치 요구, 잘못된 객체 종류를 거부한다. |
| [3. 게임과 화면이 각자 계산한다](integration.ko.md) | 월드에서 한 번 계산한 결과를 기존 렌더링 입력과 격자에 전달한다. | 같은 계획을 쓰는 두 월드가 격리되고 두 뷰의 렌더 순서가 월드 결과를 바꾸지 않는다. |

[현재 API로 실행한 네 실험](verification.ko.md) · [단계별 구현 계획과 회귀 검사](development.ko.md)

## 서로 다른 실행 주기를 연결하는 방법

[Execution](../../execution/README.md)은 월드와 독립적으로 실행 조건·시각·의존성과 생명주기를 합성한다. [렌더링 연동 제안](execution.ko.md)은 위 세 문제에 공통으로 적용한다. 작성 문서의 주기 선언을 유지하고, 값의 시계와 표시 시각을 연결하고, 여러 뷰가 같은 완성본을 읽도록 한다.

첫 사례는 8 Hz로 갱신하는 하늘이다. 네 부분을 그리는 동안 사용할 입력과 새 완성본을 공개할 프레임을 정한다. [기존 동작을 재현한 표](../../execution/verification.ko.md)와 [공동 개발 계획](../../execution/development.ko.md)에서 단계별 비교 기준을 확인할 수 있다.

## 어느 계층이 무엇을 소유하는가

```text
작성한 장면 ── library.expand ── render.define ── Render IR ── compilePlan(장치 역량)
      │                               │                             │
      └─ 월드 출력과 입력의 연결 ── 의미 검사 ── 출처와 읽기 목록      │
                                      │                             ▼
월드의 확정된 상태 ── Operation 세션 / FieldPlan ── 값과 격자 ── scheduleFrame ── Device
                          │
                          └─ 게임 규칙, 배치, 도구
```

- **공통 엔진**은 수치, 단위, 좌표, 시간, 자료 조회와 계산의 의미를 소유한다. 렌더링이 없는 월드도 이 계산을 실행한다.
- **렌더링 패키지**는 표면과 빛의 표현, 셰이더, 패스 순서, 자원 수명, 장치별 구현과 갱신 비용을 소유한다. GPU용 실행 계획은 유지한다.
- **두 도메인을 조합하는 호스트**가 특정 월드 출력과 렌더 입력을 연결한다. 세계의 규칙은 장치 손실, 카메라 수, 해상도에 영향을 받지 않는다.
- **예제**가 바위의 색, 습도 임계값, 바람이 게임에 주는 효과를 선택한다. 내장 기능과 외부 확장은 같은 등록·편집·검증 경로를 쓴다.

## 범위

기존 [연산과 실행 계획](../../composable-operation/v1/README.md), [렌더링 제안서](../v1/proposal.ko.md)의 P0–P2 중 리뷰 1~3에 집중한다. 별도 범용 수식 언어, 모든 연산의 GPU 변환, P3·P4 구현, 에디터 교체는 이번 범위에서 제외한다. [GPU 멈춤](../v1/progress.ko.md#gpu-멈춤)의 원인은 여전히 미확인이다. 밤 장면은 실행하지 않았고 [05 교차 검증](../../execution/progress.ko.md#persistent-04)이 남아 있다.
