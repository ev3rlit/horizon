# Everlight 렌더링

[피처 목록](../README.md) · [결정 이력](../../records/history.ko.md#렌더링) · [설계 헌법](../../../rules/constitution/README.md)

| 문서 | 읽을 때 |
| --- | --- |
| [Precomputed Lighting & Hybrid Rendering](precomputed-lighting.ko.md) | 수동 베이크 없이 첫 화면을 그리고 [실행 중 방향별 조도](precomputed-lighting.ko.md#runtime)를 재사용하는 제안이다. [선언과 합성](precomputed-lighting.ko.md#composition) · [편집과 무효화](precomputed-lighting.ko.md#changes) · [FHD 이상 60 fps 목표](precomputed-lighting.ko.md#acceptance) · [현행 API 검산](precomputed-lighting.ko.md#proof) |
| [하이브리드 조명 개발 계획](precomputed-lighting/development.ko.md) | [H0~H7과 단계별 시험](precomputed-lighting/development.ko.md#phases) · [다섯 구도와 판정표](precomputed-lighting/development.ko.md#matrix) · [모드별 프롬프트](precomputed-lighting/prompt.ko.md) · [01 분석과 실측](precomputed-lighting/analysis.ko.md) · [02 통합 설계](precomputed-lighting/contract.ko.md) · [03 통합본 B0와 실행 결과](precomputed-lighting/progress.ko.md) · [04 측정과 중단](precomputed-lighting/development.ko.md#measure) |
| [Everlight Unified Path Tracing](offline-path-tracing.ko.md) | [거대 구조물](offline-path-tracing.ko.md#structure)과 [검은 사막](offline-path-tracing.ko.md#desert)에 [같은 출력 선언](offline-path-tracing.ko.md#policies)을 합성한다. [5~7 fps 병목](offline-path-tracing.ko.md#bottlenecks) · [FHD 이상 고정](offline-path-tracing.ko.md#native-resolution) · [GPU 가속](offline-path-tracing/contract.ko.md#gpu) · [공통 디노이징](offline-path-tracing/contract.ko.md#denoise) · [선언 검산](offline-path-tracing.ko.md#probe) |
| [경로 추적 통합 계획](offline-path-tracing/development.ko.md) | [현재 진행](offline-path-tracing/progress.ko.md) · [P0~P4 CPU와 래스터 결과](offline-path-tracing/measurements.ko.md) · [통합 P0~P8](offline-path-tracing/development.ko.md#phases) · [성능 P0~P7](offline-path-tracing/development.ko.md#performance) · [R0~R7](offline-path-tracing/contract.ko.md#performance-tests) · [03 재개 프롬프트](offline-path-tracing/prompt.ko.md#implementation) · [인수 시험](offline-path-tracing/contract.ko.md#tests) · [측정과 중단](offline-path-tracing/development.ko.md#measure) |
| [공간 스캔 · 거대 구조물과 검은 사막](../examples/spatial-fui/scans/plan.ko.md) | [두 영상과 실행 방법](../examples/spatial-fui/scans/results.ko.md) · [고화질 정지 화면과 조명 비교](../examples/spatial-fui/scans/film.ko.md) · [Spatial FUI 표면 표현 실험](../examples/spatial-fui/results.ko.md) |
| [v1 · 기존 설계와 구현 기록](v1/README.md) | [제안서 원문](v1/proposal.ko.md), [기술 설계](v1/design.ko.md), [개발 중단 시점의 진행 상황](v1/progress.ko.md)을 확인한다. |
| [v2 · 개선 설계](v2/README.md) | 선언을 편집하고 검증하는 방법과 게임 규칙·렌더링이 같은 공간 값을 읽는 방법을 검토한다. |
| [v2 · Execution 연동](v2/execution.ko.md) | 월드와 프레임의 주기가 다를 때 입력을 고정하고 분할 결과를 게시하는 방법과 [공동 개발 계획](../execution/development.ko.md)을 검토한다. |
| [v3 · 검은 모래 지형과 실기 검증](v3/README.md) | [우선순위](v3/development.ko.md)와 [모드별 프롬프트](v3/prompt.ko.md)에 따라 Execution v2와 [병렬 개발](../execution/v2/integration-prompt.ko.md)한다. 개발 중인 기능이 모두 `main`에 반영된 뒤 [3D 주행 데모](../execution/v2/demo-prompt.ko.md)를 제작한다. |

2026-12-26에 [Execution과 v2의 공동 개발](../execution/progress.ko.md#ultra-03)을 재개했다. v1·v2·v3는 문서 구분이다. [공동 예제](../../guides/language/execution.ko.md)는 CPU와 기록 장치로 실행한다. [04 측정](../execution/progress.ko.md#persistent-04)에서 두 그래픽 API의 [낮 화면과 갱신 지연](../execution/measurements/quality.ko.md)을 비교했다. [05 독립 검증](../execution/progress.ko.md#ultra-05)에서 실행과 화면의 회귀를 확인했다. 실기 시험 전에는 [GPU 멈춤 기록](v1/progress.ko.md#gpu-멈춤)을 먼저 읽는다.
