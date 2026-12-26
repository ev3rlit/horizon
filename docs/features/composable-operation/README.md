# Composable Operation

한 번 선언한 계산을 AI, HUD, 밸런스 도구에서 공유한다. 각 월드는 같은 계획을 열어 자신의 입력과 구독을 관리한다.

| 찾는 내용 | 문서 | 상태 |
| --- | --- | --- |
| 지금 함선의 체력을 집계하고 변경을 구독하려면 | [v1 사용법과 구현 기록](v1/README.md) · [최초 RFC](v1/proposal.ko.md) | M0–M5 구현, M6 측정 |
| 같은 계산을 다르게 작성하면 왜 비용이 달라지는가 | [v2 비교 실험과 재현 절차](v2/baseline.ko.md) | v1에서 관측한 결과 |
| 어느 연산을 합치고 언제 순회를 멈출 수 있는가 | [v2 기술 제안서](v2/proposal.ko.md) | 안전성 조건과 설계 근거 |
| 어떤 최적화를 적용했고 무엇을 실험으로 남겼는가 | [v2 단계별 구현 계획](v2/development.ko.md) · [구현 기록](v2/progress.ko.md) | M0–M4 적용, M5·M6 실험 완료 |
| 변경 표에서 첫 집계가 준비될 때까지 무엇이 오래 걸리는가 | [v3 M8 설계](v3/initial-open.ko.md) · [기준 측정](v3/initial-open-baseline.ko.md) | [M8.0–M8.4 구현과 전후 비교](v3/m8-results.ko.md) |
| 프로젝션·조건·집합 연산을 쓰고 독립 집계를 통합하려면 | [v3 사용 예](v3/README.md) · [기술 제안서](v3/proposal.ko.md) · [단계별 구현 계획](v3/development.ko.md) | [M0–M7 구현](v3/progress.ko.md) · [실측](v3/measurements.ko.md) |
| M8 이후 어떤 지연을 다시 측정하고 어떤 최적화를 검토할 것인가 | [Collections v4 후속 개선 사항](v4/README.md) | 우선순위와 검증 기준 검토안 |

[v2](v2/README.md)와 [v3](v3/README.md)는 `everlight-engine/operation`의 `collection`과 기존 레코드 실행기를 다룬다. 저장할 배열과 맵의 타입을 정의할 때는 [`everlight-engine/collections`](../../../packages/engine/src/collections.ts)를 사용한다. 문서 폴더의 버전은 패키지나 저장 문서의 버전과 독립적이다.

[피처 목록](../README.md) · [선언형 집계](../aggregation/README.md) · [결정 이력](../../records/history.ko.md#연산과-실행-계획) · [설계 헌법](../../../rules/constitution/README.md)
