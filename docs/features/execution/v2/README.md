# Execution v2 · 실시간 실행과 복원

[공동 05 판정과 통합 상태](integration-progress.ko.md#05-ultra) · [실행 05 검산](verification-05.ko.md) · [연결 검사 재현](integration-verification.ko.md) · [렌더링 05](../../rendering/v3/progress.ko.md#05-ultra)

[실행 04 측정과 채택](measurements.ko.md) · [공동 04 측정](integration-measurements.ko.md) · [렌더링 04 측정](../../rendering/v3/measurements.ko.md)

[실행 02 계약](contract.ko.md) · [공동 02 계약과 병렬 구현 경계](integration-contract.ko.md) · [고정 입력](integration-input.json) · [기대값](integration-expected.json) · [표시 02 계약](../../rendering/v3/contract.ko.md)

[실행 01 근거](evidence.ko.md) · [실행 진행 기록](progress.ko.md) · [공동 01 반례와 통합 대상](integration-evidence.ko.md) · [공동 진행 기록](integration-progress.ko.md)

[우선순위별 계획](development.ko.md) · [01~05 개발 프롬프트](prompt.ko.md) · [기준 실험](verification.ko.md) · [렌더링 v3](../../rendering/v3/README.md) · [3D 지형 주행 검증](integration.ko.md) · [엔진 공동 개발](integration-prompt.ko.md) · [통합 후 데모](demo-prompt.ko.md)

실시간 목표는 [검은 모래 지형](../../rendering/v3/black-sand.ko.md)을 주행할 때 바퀴와 수면 반응은 제때 보이고 하늘·구름의 느린 갱신이 조작을 끊지 않는 것이다.

**같은 우선순위의 두 월드가 실행 예산을 어떻게 나눠야 할까?** 1초 동안 두 월드가 각각 120번 갱신되어야 할 때 총 180번만 실행할 수 있으면 이전에는 120회와 60회로 갈렸다. [실행 03](progress.ko.md#03-ultra)에서 같은 우선순위라면 90회씩 처리하고, 남은 30회씩을 이어서 처리하는 것을 확인했다. 입력 마감과 중간 저장 뒤의 다음 순번도 함께 검증했다.

| 순서 | 이번에 확인할 결과 |
| --- | --- |
| P0 | 동등한 월드가 남는 순번을 나눠 갖는다. 처리하지 못한 시간과 입력을 추적하고 과부하에서도 확정 순서를 보존한다. |
| P1 | 실행 도중 입력을 받고 스케줄러 전체를 복원한다. 헤드리스와 기록 장치에서 같은 명령의 결과가 같다. |
| P2 | 도메인별 연결, 통합 시간 기록과 장시간 부하를 검증한다. |
| P3 | 병렬 실행기와 비용 예측을 검토한다. |

## 시작 방법

[공동 03](integration-progress.ko.md#03-ultra)에서 실제 125개 확정본, 15개 표시 요청과 저장·실패 분기 7개를 독립 기대값과 대조했다. [공동 04](integration-measurements.ko.md)에서는 두 월드 배분의 p50을 8쌍 모두 개선한 실행 변경을 채택했다. 쌍별 개선율 중앙값은 12.20%다. [공동 05](integration-progress.ko.md#05-ultra)에서 입력 순서와 두 뷰의 제출을 대조하고, 접촉 사건 누락과 환경광의 이전 구름 판 사용을 바로잡았다. WebGL 2 장치 시간과 통합 주행 성능은 보류한다.

**기술 데모는 구현 대기다.** 개발 중인 기능이 모두 `main`에 반영되면 [착수 조건](integration.ko.md#데모-착수-조건)을 확인하고 [데모 01~05](demo-prompt.ko.md)에서 새 레벨의 품질과 합성 가능성을 검증한다.

기준은 [기존 E0~E4와 렌더링 0~D의 05 판정](../progress.ko.md#ultra-05)이다. v2는 문서와 후속 과제의 구분이다. 기존 [실행 계약](../contract.ko.md), [공개 API 사용법](../../../guides/language/execution.ko.md), `version: 1`의 의미를 유지한다. 구체적인 레벨 구성과 주행 기준은 데모 02에서 검토할 제안이다. 새 단계의 통과 여부는 실행하면서 기록한다.
