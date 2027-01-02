# Spatial Analysis · 진행 기록

2027-01-01 · **휴리스틱 제작 검증 종료** · [최종 판재 IR](../../../libraries/materials/reconstructions/edits/brown_planks_03.json) · [세로선 제거 전후](evidence-conditional/planks.png)

사용자 피드백에 따라 판재의 반복 홈을 제거하고 판 표면의 나뭇결을 이어 붙였다. 시드 101에서 기존 13칸 주기가 사라졌고 확산광의 세로선 지지율은 0.320에서 0.016으로 줄었다. 비교 그림은 왼쪽이 수정 전, 오른쪽이 최종 결과다. 위부터 확산광·사광·합성 스튜디오 조명이다. `node --import tsx tests/spatial-analysis/conditional/view.mjs --planks`로 재생할 수 있다. 기존 실험 원장과 점수는 보존하고 추가 탐색은 여기서 마쳤다.

2027-01-01 · **조건부 관측과 직접 편집** · [관측 결과와 재현 방법](conditional.ko.md) · [벽돌 전후 비교](evidence-conditional/brick.png) · [별도 제작 기록](evidence-conditional/ledger.jsonl)

- 기존 선언형 계획에 물리 구간 조건을 적용하고, 경계 거리·미세 기울기·조건별 색과 거칠기를 합성했다. 같은 조명에서 렌더링한 결과를 제작 세션에서 확인할 수 있다.
- 동결 자료 108개 값을 대조했다. 벽돌 3안은 높이와 주 오차를 유지하고 사광 오차를 71.0% 줄였다. 완만한 면의 채널 관계와 가로 줄눈에는 차이가 남았다. 사용자가 현재 수준으로 충분하다고 판단해 풍화 흔적을 추가하지 않고 세 시안을 보존했다.
- 별도 1실행·3평가로 공유 잔량은 131실행·1,469평가다. 기존 원장과 선택은 유지했다. 새 검산 11건, 관련 회귀 141건, P0~P3 114건과 통합 실행, 코어 빌드·타입 검사를 통과했다. CPU로 실행했으며 실제 GPU 실행은 확인하지 않았다.

2027-01-01 · **별도 Poly Haven 6종 재합성 종료** · [분석과 한계](reconstruction.ko.md) · [시편 비교](evidence-reconstruction/comparison.html) · [이번 실험의 원장](evidence-reconstruction/ledger.jsonl)

- 시드 101에서 기존 B의 주 오차를 4종에서 줄이고 2종에서 유지했다. 추가 시드 두 개까지 포함해 구조 18/18건, 구조와 주 오차 보존·질감과 채널 관계 개선을 모두 충족한 경우는 17/18건이다. 암석 827에서 방향 오차가 커졌다. 법선 분포와 사광에서의 외관은 별도 과제로 남았다.
- 이번 6실행·57평가를 공유 예산에서 차감하면 132실행·1,472평가가 남는다. 기존 04 기록과 종료 판정은 유지한다. 원본 없는 재생 6건, 관련 회귀 43건과 타입 검사를 통과했다.

2027-01-01 · **다중 스케일 잔차와 구조 보존형 재합성** · [원인 검토와 사용법](refinement.ko.md) · [독립 합성 표본 결과](evidence-refinement/synthetic.json) · [원본 없는 IR](evidence-refinement/material.json)

- **구현**　기존 Haar와 분석 IR로 세 크기의 표준편차를 측정하고 참조 오차와 골격 변화를 구분한다. 확인한 골격 위에 변위·색·거칠기 함수를 다시 합성하고 채널 관계를 재검사한다.
- **검산**　합성 입력에서 반복 간격을 유지하고 돌출부의 미세 기복을 강화해 기울기·거칠기 상관을 목표에 가깝게 만들었다. 평균 법선 기울기와 분포에는 오차가 남았다. P0~P3 114건, 기존 대조 20건, 새 검산 19건과 변위 회귀 4건을 통과했다.
- **실험 범위**　기존 6종은 동결한 결과의 수치를 대조했다. 추가 04 실행이나 교체는 없으며 정식 비교 및 05는 진행하지 않았다.

2027-01-01 · **구조 우선 개발 검산 종료** · [관측·합성·결과](structure.ko.md) · [시편과 선택 근거](evidence-structure/comparison.html) · [제작 도구 사용법](structure.ko.md#usage) · [누적 판정](evidence-structure/verdict.json)

- **관측과 합성**　공통 직선 지지율과 방향·자기상관을 합성했다. 원본의 구조 집계를 먼저 본 AI가 직접 생성 함수를 골랐다. 판재의 세로 홈과 벽돌의 행 이동을 포함한 6종이 다른 시드에서 구조 검사를 통과했다. 여섯 IR이 원본 없이 재생됐다. P0~P3 114건과 추가·기존 대조 20건이 통과했다.
- **교체 보류**　기존 B보다 보조 오차는 5종에서 줄었고 주 오차는 6종에서 커졌다. 실제 표면에서 필수 특성을 별도로 측정하도록 제작 도구를 보강했다. 기존 IR과 04A 판정은 유지한다.
- **누적 상한**　[04A 이후 별도 요청으로 추가한 원장](evidence-structure/ledger.jsonl)의 6실행·19평가를 합치면 개발 **24/24실행·91/96평가**다. 실행 상한이 먼저 닫혔다. 평가 잔량 5회는 사용하지 않는다. 무효 요청은 0건이고 공유 잔량은 138실행·1,529평가다. 금액과 토큰은 미측정이다.

2027-01-01 · **04 개발 검증 완료** · [18실행 비교와 근거](improvement.ko.md) · [시편 비교](evidence-04/comparison.html) · [공유 원장](evidence-04/ledger.jsonl) · [완료 판정](evidence-04/verdict.json) · [판정 기준](acceptance.ko.md#development04)

- **04A**　B가 이미지 없이 사전에 정한 공간 오차를 6종 모두에서 5% 이상 줄였다. 선택·동결한 IR 18개가 원본 없이 재생됐다. P0~P3 114건, 재질·지형 공통 분석식 및 추가 장치·편집기 회귀가 통과했다. C 4건 기각과 B 보조 오차 3건 악화를 기록했다.
- **04A 종료 당시**　개발 18/24실행·72/96평가, 당시 공유 잔량 144실행·1,548평가. 04A에서 목표를 충족했으므로 04B는 열지 않았다. [실행 지침](prompt.ko.md#persistent)을 다시 읽어도 같은 실험을 재집행하지 않는다. 정식 품질·비용 비교와 05는 미실행이다.

2027-01-01 · **03 Ultra** · [구현과 사용 예](implementation.ko.md) · [장치·비용 검증](execution-03.ko.md) · [기준 커밋과 원 작업본의 차이](baseline.ko.md) · [03 실행 기록](#run03)

[설계 지침](prompt.ko.md#design) · [계약과 대안](contract.ko.md#decision) · [개발 순서](development.ko.md) · [항목별 경로](coverage.ko.md) · [인수 시험](acceptance.ko.md)

## 1. 02 Max 종료 시점의 기록

아래 §1~5의 상태와 명령은 02 시점의 기록이다. 03 통합 결과는 [§6](#run03), 04 결과는 [개발 검증](improvement.ko.md)을 따른다.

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

<a id="run03"></a>

## 6. 03 Ultra 통합 구현 및 인수

2027-01-01 · 설계 기준 `b1eaeeae`에서 분리한 `.worktrees/spatial-analysis-03`의 소스·시험·자료로 검증했다. 02 당시의 미커밋 파일과 [기준 커밋의 차이](baseline.ko.md)를 분리해 기록했다. [사용 예와 구현](implementation.ko.md) · [실행 비용과 수명](execution-03.ko.md) · [정량 단언 원장](evidence-03/trace.json)

| 순서 | 착수 조건과 실제 검증 | 마지막 정상 결과 |
| --- | --- | --- |
| P0 · A01~11 | 02의 15개 대조값을 고정했다. 프로파일 재합성, 권한, 계측, 창·물리 좌표·쌍, 실제 재질과 지형, 격리 재생을 실행했다. | 최초 22건과 기존 266건이 통과했다. [원본 차단 재생](evidence-03/replay.json) 별도 통과. 최종 23건 |
| P1 · A12~16 | P0 후 구조·형태·방향·스케일·지형·식생·PBR을 연결했다. 상수 신호의 부동소수점 잔차를 가짜 주기로 읽던 경우와 유효 셀 개수를 수정했다. | P0 포함 38건 통과 후 P2로 진행. 최종 16건 |
| P2 · A17~23 | P1 후 분할·순서·증분·Worker 복구와 장치 판독, 기하·볼륨·복사휘도를 대조했다. 통합 중 [영역 외 이웃과 FFT 예산](../../../tests/spatial-analysis/p2/halo.test.ts)을 보강했다. | 최초 누적 53건과 [실장치 시험](execution-03.ko.md) 통과 후 P3 통합. 최종 21건 |
| P3 · A24~30 | 시간·지각·평면 위상·표현 손실·물리·게임플레이·편집기와 세 진입점을 연결했다. 별도 11×11 SSIM, 8×8 패치, 구간 목표와 1만 후보 시계열도 대조했다. | 최종 54건 및 [Chrome](evidence-03/editor.json)·[배포 통합](../../../tests/spatial-analysis/integration.mjs) 통과 |

최종 합계는 **114건 통과, 실패·취소·생략 0건**이다. [추적 검사](../../../tests/spatial-analysis/trace.mjs)가 각 페이즈의 TAP에서 A01~30과 원문 절·이름 364개를 수집했다. 163묶음의 단언에 입력별 기대·실측·단위와 원문 행을 보존했다. 같은 합성에 여러 이름이 대응할 수 있다. 별칭·명시적 지원 불능·기존 경로 재사용도 포함한다. 미등록 연산 거부를 그 연산의 구현으로 세지 않는다. A11·20·29의 TAP 단언은 저장한 외부 실행 기록을 검산하므로 세 생산 명령을 별도로 실행했다.

### 실행 환경과 명령

macOS arm64, Apple M1 Max. 최종 타입·배포·루트 회귀와 아래 통합은 Node 24.18.0, 장치 및 CPU 비용 계측은 각 [환경 기록](execution-03.ko.md)의 Node·Chrome 판이다. 저장소 의존성은 워크트리 안에 준비한다. 부모 폴더 모듈을 따라가면 예제 검사기가 관측 범위 바깥의 소스를 거부했다. Node 22.16.0의 전체 예제 검사에서는 기존 Meadow가 사용하는 `Float16Array`가 없었다. HTTP·브라우저·격리 실행에는 로컬 포트, Chrome, macOS 격리 실행 권한이 필요하다.

```sh
set -eu
export PH04="../procedural-material-03/artifacts/catalog/04"
logs=$(mktemp -d)
npm run check
npm run build:core
node packages/cli/build.mjs
for ws in cli rendering editor; do
  node_modules/.bin/tsc -p "packages/$ws/tsconfig.json" --noEmit
done
npm --prefix packages/editor run build
node --import tsx packages/cli/src/main.ts find api profile --module everlight-engine/observation/analysis --limit 50 --json
node --import tsx tests/spatial-analysis/replay.mjs > "$logs/replay.json"
node --import tsx tests/spatial-analysis/cost.mjs --output "$logs/cost.json"
node --import tsx tests/spatial-analysis/device.mjs webgpu --output "$logs/webgpu.json"
node --import tsx tests/spatial-analysis/device.mjs webgl2 --output "$logs/webgl2.json"
node --import tsx tests/spatial-analysis/editor.mjs
node --import tsx tests/spatial-analysis/integration.mjs
node --import tsx tests/spatial-analysis/pilot.mjs
for phase in p0 p1 p2 p3; do
  node --import tsx --test --test-reporter=tap --test-concurrency=3 tests/spatial-analysis/"$phase"/*.test.ts > "$logs/$phase.tap"
done
node --import tsx tests/spatial-analysis/trace.mjs "$logs"/p?.tap > "$logs/trace.json"
node docs/features/spatial-analysis/contract.check.mjs
node --import tsx docs/features/spatial-analysis/inventory.check.mjs
```

신규 장치 수치를 보관하려면 [출력 경로](execution-03.ko.md)를 선택한다. `editor.mjs --record`는 선택 로그·화면을 갱신한다. [원문 대응표](coverage.ko.md)를 바꾸면 실제 단언의 절·행·이름도 다시 확인한다. 실수 오차는 [원소별 절대·상대 한도](acceptance.ko.md#commands)를 적용한다.

### 회귀와 제외 범위

- `npm run check`, core 및 CLI 번들, CLI·렌더링·편집기 개별 타입 검사, Vite 편집기 빌드와 변경 경로의 포맷 검사를 통과했다. 기존 TS 경로 중복과 Vite 청크 크기 등의 경고가 있었다. 실제 공개 모듈의 `profile`을 인덱스에서 확인했다. 검색 첫 결과는 동명의 멤버일 수 있어 ID까지 대조했다.
- §4의 선별 회귀 중 기준 커밋에 존재하는 266건과 CLI의 명령·스키마·요청 처리 33건이 통과했다. 02의 4,750바이트 계획을 다시 실행해 [저장 결과](contract-results.json)와 구조적으로 일치했고 비교식 교체 시 추가 추출 0회였다. 실측 수준의 GPU 범용 가속, 원격·SIMD·WASM 실행은 주장하지 않는다.
- 아래 루트 대상 중 문서 시험은 마지막에 따로 실행했다. 나머지 5,456건에서 5,454건 통과, 실패 0건, 생략 2건이었다. 생략 사유는 기준 커밋에 없는 `examples/the-proving-ground/viewport.ts`다. 해당 데모가 있는 원 작업 폴더에서 `SEMANTIC_INPUT_BROWSER=1 node --import tsx --test tests/semantic-ui-browser.test.ts`를 실행해 해당 2건을 포함한 6건 전부 통과했다. 이 결과는 새 워크트리 집계에 더하지 않았다. 기존 문서가 참조하는 무시된 `docs/features/virtualized-gi/v1/evidence/04/tests/C6-interfaces/docs.log`는 원 작업 폴더의 기록을 동일 경로로 복사해 링크를 검사했다.
- 04의 [고정 입력](../../../tests/spatial-analysis/pilot.json)과 원본 6종을 대조했다. `neutral` 초기 IR은 `0e5jgr61hs20topqftj0l8`이다. 03 종료 시점의 [04·05](implementation.ko.md)는 미실행이었다. 시각적 선호, AI 비용 감소 및 미사용 자료로의 일반화는 아직 판정할 수 없다.
문서 링크·색인 3건도 통과했다. 루트 합계는 **5,457건 통과, 실패 0건, 생략 2건**이다. 별도 266건의 관련 회귀에는 루트와 겹치는 파일이 있어 합산하지 않는다. 아래는 동일한 검사 대상이다. 배포 빌드를 끝낸 뒤 실행하고, 검사 도중 입력 소스를 수정하면 예제 색인을 다시 만든다.

```sh
set -eu
logs=$(mktemp -d)
export EVERLIGHT_CHECKS="$logs/checks.json"
export EVERLIGHT_CHECKED_INDEX="$logs/index.json"
node --import tsx scripts/check-api-examples.mjs --output "$EVERLIGHT_CHECKS"
node --import tsx packages/capability/src/main.ts --checks "$EVERLIGHT_CHECKS" --output "$EVERLIGHT_CHECKED_INDEX"
SEMANTIC_INPUT_BROWSER=1 node --import tsx --test --test-concurrency=4 tests/*.test.ts tests/*.test.tsx tests/*.test.mjs tests/gameplay/*.test.ts
node --import tsx --test --test-concurrency=3 packages/cli/tests/{command-schema,registry-batch,registry,request-locations,request-output,requests,schema-authoring,schema-language,schema-sets}.test.ts
```
