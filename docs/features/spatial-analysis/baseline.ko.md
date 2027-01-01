# 02와 03의 작업본 차이

01·02를 검산한 원 작업 폴더의 아래 파일들은 03 기준 커밋 `b1eaeeae`에 없었다. 다른 피처의 미커밋 파일을 새 제품 의존성에 포함하지 않았다. 이전 분석의 해당 줄 번호는 원 작업 폴더 기준이다. 이 표는 과거 관측의 범위를 보존한다.

03에서는 [기존 Metrics 세션](../../../packages/engine/src/metrics/runtime.ts)과 [관측 권한](../../../packages/engine/src/observation/grant.ts)을 사용한다. 01의 `ir.probe.mjs`와 `domains.probe.mjs`는 원 작업본의 `measurementProcessor`가 있어야 실행된다. 원 작업본에서 여섯 검산과 기존 시험 283개를 재실행했다. 새 작업본에는 기존 선택 목록 중 세 시험 파일이 빠져 266개를 실행했다.

| 원 작업본 경로 | 03에서의 취급 |
| --- | --- |
| `packages/engine/src/metrics/expression.ts` | 기준 커밋의 공개 구현·시험과 구분 |
| `docs/features/procedural-landscape/analysis.ko.md` | 다른 피처의 개발 자료 |
| `docs/features/virtualized-radiance/contract.ko.md` | 다른 피처의 개발 자료 |
| `packages/engine/src/metrics/measurement-processor.ts` | 기준 커밋의 공개 구현·시험과 구분 |
| `packages/engine/src/metrics/measurement-access.ts` | 기준 커밋의 공개 구현·시험과 구분 |
| `packages/engine/src/metrics/expression-read.ts` | 기준 커밋의 공개 구현·시험과 구분 |
| `packages/engine/src/metrics/expression-plan.ts` | 기준 커밋의 공개 구현·시험과 구분 |
| `tests/metric-expression-projection.test.ts` | 기준 커밋의 공개 구현·시험과 구분 |
| `tests/metric-expression-publication.test.ts` | 기준 커밋의 공개 구현·시험과 구분 |
| `packages/engine/src/physics/program-motion.ts` | 기준 커밋의 공개 구현·시험과 구분 |
| `rules/api-naming/README.md` | 다른 피처의 개발 자료 |
| `docs/features/virtualized-field/contract.ko.md` | 다른 피처의 개발 자료 |
| `docs/features/virtualized-field/runtime.ko.md` | 다른 피처의 개발 자료 |
| `docs/features/composition-search/proposal.ko.md` | 다른 피처의 개발 자료 |
| `docs/features/composition-search/material-04b.ko.md` | 다른 피처의 개발 자료 |
| `docs/features/composition-search/material-04b.mjs` | 다른 피처의 개발 자료 |
| `docs/features/composable-metrics/README.md` | 다른 피처의 개발 자료 |
