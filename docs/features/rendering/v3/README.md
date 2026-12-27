# 렌더링 v3 · 실기 계측과 게임 화면

[렌더링 05 판정](progress.ko.md#05-ultra) · [시간과 비용](timing-05.ko.md) · [픽셀과 주기](pixels-05.ko.md) · [공동 05](../../execution/v2/integration-progress.ko.md#05-ultra)

[렌더링 04 측정](measurements.ko.md) · [공동 04 측정](../../execution/v2/integration-measurements.ko.md) · [실행 04 측정과 채택](../../execution/v2/measurements.ko.md)

[표시 02 계약](contract.ko.md) · [공동 02 계약과 병렬 구현 경계](../../execution/v2/integration-contract.ko.md) · [고정 입력](../../execution/v2/integration-input.json) · [기대값](../../execution/v2/integration-expected.json) · [실행 02 계약](../../execution/v2/contract.ko.md)

[렌더링 01 근거](evidence.ko.md) · [렌더링 진행 기록](progress.ko.md) · [공동 01 반례와 통합 대상](../../execution/v2/integration-evidence.ko.md) · [공동 진행 기록](../../execution/v2/integration-progress.ko.md)

[검은 모래 지형과 갱신 실험](black-sand.ko.md) · [우선순위별 계획](development.ko.md) · [01~05 개발 프롬프트](prompt.ko.md) · [Execution v2](../../execution/v2/README.md) · [엔진 공동 개발](../../execution/v2/integration-prompt.ko.md) · [통합 후 데모](../../execution/v2/demo-prompt.ko.md)

검은 모래 평원에서 멀리 보이던 물길을 직접 건너며 지형과 수면이 일치하는지 확인한다. 바퀴가 물에 닿는 순간에는 물보라가 바로 보여야 한다. 하늘과 구름을 나눠 갱신할 때는 주기적인 끊김과 물에 비친 빛의 불일치를 검사한다. 새 3D 레벨에서 게임이 확정한 판, 렌더러가 채택한 입력, 장치에 제출한 프레임과 실제로 읽은 픽셀을 연결한다. 두 그래픽 API를 각각 검증한다.

| 순서 | 이번에 확인할 결과 |
| --- | --- |
| P0 | 지형 높이와 분할 예산을 검증한다. 장치 멈춤 위험을 격리하고 WebGL 2의 유효 시간과 결측 사유를 구분한다. |
| P1 | WebGPU와 WebGL 2의 화면 차이를 좁혀 조사한다. 720p·1080p의 비용과 갱신 지연을 재고 고정 입력과 기존 장면으로 지면 접촉·수면·가림을 검증한다. |
| P2 | Operation·Field 공유 범위, 프레임 추적과 장시간 안정성을 확장한다. |
| P3 | 대형 장면의 스트리밍·가시성, 고급 스케줄링과 편집 도구를 별도 범위로 진행한다. |

## 시작 방법

[렌더링 03](progress.ko.md#03-ultra)에서 CPU·기록 장치 검사를 마치고 [실제 실행 결과를 두 뷰에 연결](../../execution/v2/integration-progress.ko.md#03-ultra)했다. [공동 04](../../execution/v2/integration-measurements.ko.md)에서 네 해상도와 두 API의 기준 측정을 마쳤다. [WebGL 2의 장치 시간과 세 후보의 미달 사유](measurements.ko.md#판정과-재개-조건)를 남기고 03 설정을 유지했다. [05 교차 검증](progress.ko.md#05-ultra)에서 30 fps·예산 5의 환경광이 같은 기한의 구름 판을 읽도록 수정했다. 선택 설정인 `dependency`에 적용된다. **실기 실행은 전 작업을 통틀어 한 번에 하나**다. [GPU 멈춤 기록](../v1/progress.ko.md#gpu-멈춤)을 먼저 읽는다.

[v2 설계와 기존 구현](../v2/README.md) 및 [이전 05 실측](../../execution/measurements/verification.ko.md)을 보존한다. v3는 후속 문서의 구분이다. 기존 렌더링 문서 형식과 기본 품질 설정을 자동으로 바꾸지 않는다.

**기술 데모는 구현 대기다.** 개발 중인 기능이 모두 `main`에 반영된 뒤 [착수 조건](../../execution/v2/integration.ko.md#데모-착수-조건)을 확인한다. 새 3D 레벨의 화면 품질과 실시간 성능은 [데모 01~05](../../execution/v2/demo-prompt.ko.md)에서 따로 판정한다.
