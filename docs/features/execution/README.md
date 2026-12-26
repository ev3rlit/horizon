# Execution — 실행 단위의 합성과 여러 실행 주기

**후속 작업** · [Execution v2 우선순위](v2/README.md) · [실행 모드별 프롬프트](v2/prompt.ko.md) · [렌더링 v3](../rendering/v3/README.md) · [엔진 공동 개발](v2/integration-prompt.ko.md) · [통합 후 3D 데모](v2/demo-prompt.ko.md)

[이전 공동 개발 프롬프트 · Execution E0~E4와 렌더링 v2 0~D](prompt.ko.md)

[설계 헌법 제14.2절](../../../rules/constitution/README.md#142-실행의-독립성과-합성-composable-execution) · [구현 제안](proposal.ko.md) · [공동 개발 계획](development.ko.md) · [현재 동작 재현](verification.ko.md) · [렌더링 v2](../rendering/v2/execution.ko.md)

**2026-12-26 · 05 Ultra 최종 교차 검증**. [실행 가이드](../../guides/language/execution.ko.md)에서 `npm run sample:execution`으로 시작한다. [공통 실행 계약](contract.ko.md)에 따라 월드는 한 시각의 상태를 확정하고 렌더러는 게시된 입력으로 프레임을 만든다. [03 구현](progress.ko.md#ultra-03)과 같은 입력으로 [실행 비용과 보존량](measurements/results.ko.md), [두 API의 화면과 지연](measurements/quality.ko.md)을 비교했다. [최종 판정](progress.ko.md#ultra-05)과 [수정본의 재현 방법과 한계](measurements/verification.ko.md)를 함께 본다.

한 전투에서 물리는 초당 120번, 전투 판정은 60번, AI는 10번 실행한다. 퀘스트는 적이 쓰러졌을 때만 반응한다. 같은 전투를 화면 없이 진행할 수 있고, 일시정지 중에도 카메라를 돌릴 수 있다. 이때 **어떤 결과를 언제 읽는가**가 달라지면 전투 결과까지 달라질 수 있다. 이 규칙을 데이터로 선언하고 실행 전에 검사한다.

| 피처 | 소유하는 결정 | 공통 검증에 제공하는 것 |
| --- | --- | --- |
| Execution | 시계, 실행 조건, 의존성, 생명주기, 지연 처리, 실행기 연결 | 실행 이유와 논리 시각, 읽은 판, 완료·보류 기록 |
| [멀티 월드](../multi-world-runtime/README.md) | 세계 상태, 입력, 확정과 복원, 월드별 정책 | 확정 이벤트와 상태, 실행 인스턴스와 세대 |
| [Composable Operation](../composable-operation/README.md) | 계산식, 입력, 실행 계획과 세션 | 특정 입력 판에서 계산한 값 |
| [렌더링 v2](../rendering/v2/README.md) | 패스·자원 의존성, 분할, 보간, 장치 실행 | 같은 프레임의 뷰들이 읽은 판과 완성된 출력 |

첫 목표는 수동 시계로 100 ms를 진행해 물리 12회, 판정 6회, AI 1회를 재현하고 같은 기록을 24·60·144 fps와 헤드리스에서 비교하는 것이다. 렌더링은 8 Hz 대기 갱신을 네 부분으로 나누어 이전 완성본을 언제까지 읽는지 검사한다. 두 피처는 별도로 구현할 수 있으며 [같은 인수 시험](development.ko.md)으로 연결을 검증한다.
