# Everlight 렌더링

[피처 목록](../README.md) · [결정 이력](../../records/history.ko.md#렌더링) · [설계 헌법](../../../rules/constitution/README.md)

| 문서 | 읽을 때 |
| --- | --- |
| [v1 · 기존 설계와 구현 기록](v1/README.md) | [제안서 원문](v1/proposal.ko.md), [기술 설계](v1/design.ko.md), [개발 중단 시점의 진행 상황](v1/progress.ko.md)을 확인한다. |
| [v2 · 개선 설계](v2/README.md) | 선언을 편집하고 검증하는 방법과 게임 규칙·렌더링이 같은 공간 값을 읽는 방법을 검토한다. |
| [v2 · Execution 연동](v2/execution.ko.md) | 월드와 프레임의 주기가 다를 때 입력을 고정하고 분할 결과를 게시하는 방법과 [공동 개발 계획](../execution/development.ko.md)을 검토한다. |

2026-12-26에 [Execution과 v2의 공동 개발](../execution/progress.ko.md#ultra-03)을 재개했다. v1과 v2는 문서 구분이다. [공동 예제](../../guides/language/execution.ko.md)는 CPU와 기록 장치로 실행한다. [04 측정](../execution/progress.ko.md#persistent-04)에서 두 그래픽 API의 [낮 화면과 갱신 지연](../execution/measurements/quality.ko.md)을 비교했다. [05 독립 검증](../execution/progress.ko.md#ultra-05)에서 실행과 화면의 회귀를 확인했다. 실기 시험 전에는 [GPU 멈춤 기록](v1/progress.ko.md#gpu-멈춤)을 먼저 읽는다.
