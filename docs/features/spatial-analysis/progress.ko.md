# Spatial Analysis · 02 Max 진행 기록

2027-01-01 · **02 설계·검산 완료** · [다음 작업은 03 Ultra 한 번으로 통합 구현](contract.ko.md#implementation)

[설계 지침](prompt.ko.md#design) · [계약과 대안](contract.ko.md#decision) · [개발 순서](development.ko.md) · [항목별 경로](coverage.ko.md) · [인수 시험](acceptance.ko.md)

## 1. 완료한 범위

| 단계 | 이번에 정한 범위 | 구현 상태 |
| --- | --- | --- |
| Phase 0 · 01 | [기존 근거](analysis.ko.md)를 유지했다. 변경한 관찰은 아래 대조와 별도로 기록한다 | 기존 경로를 선별 재검산했다 |
| P0 | 판이 고정된 창과 기존 Operation, 측도·동률·결측, 원계수·위상·기본 연결, 채널 관계, 상세 결과·요약·캐시·질의 | 설계 완료. 03의 A01~11 미실행 |
| P1 | 형태·방향·이웃·스케일·점진 판단, 지형·식생·PBR | 설계 완료. A12~16 미실행 |
| P2 | 분할·공유·갱신·작업자·실장치, 기하·필드·복사휘도 | 설계 완료. A17~23 미실행 |
| P3 | 시간·지각·위상·표현 전환·월드·물리·게임플레이·편집기 | 설계 완료. A24~30 미실행 |
| 04·05 | [같은 실험 원장과 판정식](acceptance.ko.md#pilot), [독립 검증](acceptance.ko.md#final) | 미실행. 이번 검산은 04 후보 평가에 포함하지 않는다 |

제품 모듈, 배포 진입점, 실제 생성 선언과 에셋을 변경하지 않았다. 03은 [0.1 선언](development.ko.md#p0)부터 시작한다. 현재 작업본에는 다른 변경이 있으므로 HEAD만으로 원본·시료·공개 API의 판을 대신할 수 없다.

## 2. 01 권고에서 구체화한 부분

- 동일 위치 채널 관계와 기본 연결 검사를 P0에 두는 권고를 유지했다. 01의 재질 대조에서 호스트가 정하던 **순위 경계까지 기존 IR에 넣어** 실행했다. 따라서 상·하위 평균 전용 코어 연산은 추가하지 않는다. 창 준비와 공동 판 검사가 남는다.
- 개별 표가 유효해도 동일 관측 시점이 보장되지 않았다. 입력별 판 목록, 공동 확정 또는 명시적 정적 대응표와 게시 전 권한 확인을 계약에 포함했다.
- 검색 요약과 내용 동일성을 분리했다. 추출·비교·최종 평가의 키와 결과 수명도 나눴다. 일반 고차 위상과 선호 예측 모델은 P3의 평면 위상 및 독립 지각 대조보다 더 많은 근거가 필요하다.
- 04의 최대 162실행과 1,620평가를 [공유 제안](../composable-learning/texture-analysis/proposal.ko.md#pilot)에서 채택했다. 04 이전의 품질 하한과 실패 처리도 명시했다. 01의 측정값으로 절감 효과나 사람의 선호를 단정하지 않는다.

## 3. 실제 실행과 반례

작업본 기준 HEAD `24a12e1f`, macOS arm64, Node 22.16.0, tsx에서 확인했다. [공식 검색](../../../rules/engine-usage/README.md)에서 `sampleTerrainGrid`, `statistics.spatial`, `processRaster`와 `groupBy`를 조회하고 실제 경로를 대조했다. `--module operation`은 모듈을 특정하지 못해 전체 이름으로 재조회했다.

| 확인한 내용 | 판정과 근거 |
| --- | --- |
| 01의 여섯 검산 | 기존 공개 경로·필드·도메인·반례·실제 재질·목록 대조 모두 종료 코드 0. 기존 실패를 재현하는 단언도 포함한다 |
| [02 교차 실행](contract.probe.mjs) | 4,750바이트 JSON을 재컴파일한 하나의 계획에 입력 15건을 적용했다. 호스트의 독립 정렬·직접 합과 일치했다. [저장 결과](contract-results.json)를 다시 생성해 파싱한 값 전체가 일치했다 |
| 실제 재질과 비이미지 | PH04 `concrete_debris` 네 원본 파일의 고정 지문과 기존 128² 평가 표본을 확인했다. 거칠기 D −0.004961, 거칠기만 1 m 이동하면 +0.000950. 지형 10²·20² D −0.8, 서쪽 −0.4, 유효 95칸은 −0.75다. 지형은 통제 함수에서 표본화했다 |
| 실현되지 않는 조건 | 빈 영역·4칸·평탄 지형의 현행 조합은 모두 null이다. 03에서 각각 별도 이유를 내야 한다. 같은 틱 4의 읽기 표는 서로 다른 판 5와 6에도 각각 유효했고, 복제본과 철회 뒤의 표는 무효였다 |
| 비교식 대체 | 두 D만 직렬화해 부호·절대차·허용량 초과를 평가했다. 추가 추출 0회다. 자동 캐시나 변경 영역 재실행을 증명하는 시험은 A07·18이다 |
| 기존 회귀 | 선택한 기존 시험 **283 통과, 실패·취소·건너뜀·TODO 각 0**. 01의 기존 기록 225건과 합산하지 않는다 |
| 문서 대조 | [독립 검사](contract.check.mjs)가 01 표 305항목·보충 12항목·재질 47개, 수학 113개 중 합성 71개, D1~7·A01~30 연결과 직렬화 예시 3건을 확인했다. 제품 스키마 검증은 03에서 실행한다 |

<a id="commands"></a>

## 4. 재현 명령

루트의 zsh 또는 bash에서 실행한다. [PH04 준비 조건](analysis-material.ko.md#replay)을 먼저 확인한다. 기본 위치는 `.worktrees/procedural-material-03/artifacts/catalog/04`다. 다른 경우 `PH04`로 같은 목록을 가리킨다. 원본이 없으면 실제 재질 검사를 합성 자료로 대체하지 않는다.

```sh
node --import tsx packages/cli/src/main.ts find api groupBy --module everlight-engine/operation --limit 1
set -e
for f in probe ir.probe domains.probe controls.probe material.probe inventory.check; do
  node --import tsx "docs/features/spatial-analysis/$f.mjs" >/dev/null
  echo "$f OK"
done
node docs/features/spatial-analysis/contract.check.mjs
set -o pipefail
node --import tsx docs/features/spatial-analysis/contract.probe.mjs | node --input-type=module -e '
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
const out = JSON.parse(readFileSync(0, "utf8"))
assert.deepEqual(out, JSON.parse(readFileSync("docs/features/spatial-analysis/contract-results.json", "utf8")))
console.log(out.profileBytes, out.extractions, out.additionalExtractions, "OK")
'
```

아래는 이번에 실행한 관련 회귀 시험의 전체 선택 목록이다.

```sh
node --import tsx --test --test-concurrency=3 tests/{composition-observation,composition-field-review,operation-pair-edits,operation-distribution,operation-linked,metric-expressions,operation-execution,operation-multi,operation-multi-edits,operation-domains,multi-world-clock,multi-world-manager,progressive,metrics-query,metrics-window,analysis,operation-analysis,operation-analysis-geometry,composition-field-batch,composition-field-surface,modeling-distance-volume,modeling-surface-volume,metric-expression-projection,metric-expression-publication,composition-observation-rate,composition-streaming,composition-projection,progressive-material,metrics-worlds,context-observation}.test.ts tests/execution-batch.test.mjs packages/editor/tests/material.test.ts packages/rendering/tests/{representation-contract,representation-residency,representation-session,hybrid-lighting/h4-layers,virtualized-gi/p3,material-displacement,procedural-research-quality,procedural-research-evidence,procedural-research-benchmark,representation-domains-spatial,representation-domains-statistics,representation-domains-points,representation-domains-voxel,representation-stream,representation-planner,procedural-runtime-fields,lighting,device-recording,representation-device}.test.ts docs/features/procedural-material/catalog/improvement/measurement.test.mjs
```

## 5. 미검증 범위와 재개

- 이번 원본 대조에는 기존 평가 격자를 사용했다. 고해상도 원본을 새로 디코딩하거나 생성 결과를 원본 없는 별도 실행 환경에서 검증하지 않았다. A06·11에서 원본 사용 경계와 독립 재생을 확인한다.
- 전체 빌드·전체 테스트·실장치 GPU 분석·에디터 통합·지속 캐시와 동시 입력 원자성은 확인하지 않았다. [01의 독립 장치 수치](analysis-evidence.ko.md#gpu)는 제품 가속 증거로 쓰지 않는다. 계측에 따라 자동 가속 가능한 범위가 달라진다.
- 개발 및 미사용 여섯 계열의 실제 표본 ID·접근 기록, 장치·모델의 고정 판과 단가, 관찰자 명단은 04·05 시작 전에 확보한다. 누락 시 비용·지각·일반화 판정을 유보한다. 확정한 03 구현 순서를 바꾸는 차단 사항은 없다.
- 본격적인 재질 최적화와 A/B/C, 05 교차 판정은 진행하지 않았다. 03 진행 시 [복구 규칙](development.ko.md#resume)에 따라 증거·남은 항목을 추가한다.
