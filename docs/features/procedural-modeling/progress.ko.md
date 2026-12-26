# 절차적 모델링 P0·P1 구현 기록

[개발 계획](development.ko.md) · [첫 구현 프롬프트](prompt.ko.md#첫-구현-03-ultra) · [사용 가이드](../../guides/presentation/modeling.ko.md#편집할-모델-원본) · [다음 실행 P0-04](prompt.ko.md#p0-04-persistent)

**2026-12-26 · 03 Ultra 구현 시험 통과.** 장갑판 두 장의 공통 폭을 8 m에서 10 m로 넓히고 왼쪽 돌출만 낮췄다가 되돌렸다. JSON과 YAML로 다시 읽어도 선택한 덮개의 키가 같았다. B01과 B02 예제까지 CPU에서 확인했다. 04의 실기 측정과 05의 독립 검증은 미실행이다.

- 기준은 `main`의 `86c6b757`이다. 새 워크트리 `.worktrees/modeling-03`의 `feat/modeling-03`에서 작업했다. 기준 브랜치에 커밋되지 않았던 모델링 문서와 입력만 선별해 `9d5a0916`에 담았다. 다른 작업의 변경은 가져오지 않았다.
- 환경은 macOS arm64, Darwin 25.2.0, Node.js 24.18.0, zsh다. 설치된 의존성은 원래 워크트리의 `node_modules`를 링크해 사용했다. 코어 빌드와 시험은 새 워크트리에서 실행했다.
- 최종 통합 명령으로 **575개 통과, 실패·건너뜀 0개**를 확인했다. 기존 372개, 추가 93개, 에디터 127개 묶음은 각각 따로도 통과했다. 묶음 사이에 같은 파일이 있어 단순 합산하지 않았다. WebGL 2와 WebGPU는 기록 장치로 확인했다.

## P0-03 원본과 조회

[축소 원본](../../../examples/procedural-modeling/armor.ts)은 `armorSource('query', 8)`로 만든다. [원본](armor.source.json)에서 `plate`, `port`, `starboard`, `roof`만 두고 `roof.input`은 `port`로 돌렸다. `workshop@1`의 실제 정의를 사용한다.

| 시험 | 입력과 기대 | 관측과 증거 |
| --- | --- | --- |
| P0-A | JSON·YAML 호출 순서를 뒤집고 ID로 공통 폭만 변경한다. | 폭의 원문 위치는 `program.compose[3].options.width`였다. 이전 원본은 8 m로 남고 두 배치가 10 m 원형 하나를 공유했다. 미등록 버전과 누락을 거절했다. `model.duplicateId`는 현재 경로와 `context.previousPath`를, 순환은 `trim → lift → border → trim`을 보고했다. [연결 시험](../../../tests/modeling-source.test.ts) |
| P0-B | 10 × 4 × 6 m 상자와 Z축 90° 회전에서 +Y 면 하나를 찾는다. | 정점 8·변 12·면 6·코너 24였다. 로컬 면적은 60 m²를 유지했고 월드 면적은 60 → 24 m²였다. UV가 다른 코너와 실제로 끊긴 변도 구별했다. [선택 시험](../../../tests/modeling-evaluation.test.ts) · [위상 시험](../../../tests/modeling-topology.test.ts) |
| P0-C | 바깥 반지름 1 m인 원판의 안쪽 반지름을 0 또는 1 m로 지정한다. 개방면과 퇴화면을 비교한다. | 0은 통과했다. 1은 SDK·CLI·에디터에서 `model.radius`와 `parts[0].innerRadius`의 숫자를 가리켰다. 열린 평면은 표면에서만 허용하고 퇴화면은 모두 거절했다. [CLI](../../../packages/cli/tests/modeling.test.ts) · [에디터](../../../packages/editor/tests/modeling.test.ts) · [품질 검사](../../../packages/engine/src/modeling/quality.ts) |
| P0-D | 1,000 cm를 변환한 뒤 Operation으로 계산한다. 포트와 면 키에 잘못된 입력을 준다. | 폭 10 m, 윗면 60 m²였다. 단위·공간·범위·주기 오류, 중복 키와 빈 필수 선택을 거절했다. [계산](../../../packages/engine/src/modeling/evaluate.ts) · [Collections 조회](../../../packages/engine/src/modeling/selection.ts) |
| P0-E | 같은 상자를 기존 장면과 실시간 렌더러에 전달하고 glTF와 GLB를 읽는다. | 반사·비균일 확대·전단·재질 경계에서 감기 순서와 법선·UV·면 출처를 대조했다. 두 기록 장치에서 그리기와 제출을 확인했다. Foxglove 시험도 통과했다. [장면](../../../packages/scene/src/modeling.ts) · [입력 어댑터](../../../packages/rendering/src/scene/model.ts) · [대조 시험](../../../packages/rendering/tests/model.test.ts) |

**공개 경로.** [원본 스키마](../../schemas/modelSource.schema.json)와 [표준 호출](../../../packages/engine/src/modeling/source.ts)은 원본·전개·계획을 분리한다. `everlight-engine/modeling`의 `compileModelSource`로 연결하고 `openModelSource`로 평가한다. `inspectModel`의 부품·선택 요약을 [검토기와 Inspector가 공유](../../../tests/modeling-inspection.test.ts)한다. [표시 메시](../../../packages/engine/src/modeling/artifact.ts)는 `modelScene` 또는 `modelWorld`에 전달한다. `pickModelFace`는 표시 버전과 인스턴스·삼각형을 함께 확인한다.

## P1-03 첫 편집 A~C

`armorSource('reference', W)`는 모따기를 생략한다. `armorSource('edited', W)`는 원본 여덟 호출을 모두 실행한다. 왼쪽만 12개 변을 0.2 m씩 한 단으로 깎고 삼각형으로 접합한 뒤 상단을 0.2 m 좁혀 안쪽 면만 0.5 m 올린다.

| P1-A 입력 | [독립식 기대값](verification-v2.ko.md#두-기준-형상)과 일치한 부피 | 최대 Y | 다각형 |
| --- | ---: | ---: | ---: |
| 폭 8 m 왼쪽 대조군 / 전체 | 213.28 / 209.322666… m³ | 2.5 m | 14 / 34 |
| 폭 10 m 왼쪽 대조군 / 전체 | 266.88 / 262.362666… m³ | 2.5 m | 14 / 34 |
| 폭 8 / 10 m 오른쪽 | 192 / 240 m³ | 2 m | 6 |

- **P1-A** [독립 기준 메시](../../../tests/modeling-reference.test.ts)는 Three.js 볼록 껍질과 별도로 만든 테두리·덮개를 사용한다. 제품의 [편집 커널](../../../packages/engine/src/modeling/edits.ts)과 좌표·면적·법선·부피를 비교했다. 길이 0.00001 m, 부피 0.0001 m³ 허용 범위 안이다. [닫힌 변, 속성, 자기 교차 검사](../../../tests/modeling-topology-edits.test.ts)를 통과했다.
- **P1-B** 양쪽 중심 X는 −6·+6 m였다. 돌출을 0.3 m로 줄이자 왼쪽만 Y 2.3 m, 부피 252.794666… m³로 바뀌었다. [Execution 세션](../../../packages/engine/src/modeling/session.ts)의 한 단계 취소로 버전 3에서 원래 돌출을 복구했다. `mechanical-part`는 왼쪽만 유지했다. 역순·저장·복원 후 덮개 키는 `["lift","cap",["border","inner",["plate","face","+Y"]]]`였다. 사용자 레시피에서도 로컬 이름을 구분하고 좌표와 코너 UV가 일치했다. [편집 시험](../../../tests/modeling-edit.test.ts) · [세션 시험](../../../tests/modeling-session.test.ts)
- **P1-C** 빈 선택, 윗면 분할 후 후보 5개, 고정 키 교체, 잘못된 배치·평가판, 2.8 m 테두리를 각각 `missing`, `ambiguous`, `retargeted`, `selectionOwner`, `collapsedFace`로 구별했다. 실패 후 정상 원본과 부품이 보존됐다. 네 면인 `border.rim`은 유효한 출력이다. [장갑판 조건](../../../examples/procedural-modeling/armor.ts)의 `checkArmorLift`는 `armor.innerOnly`로 제작 의도 위반을 지적한다. 단일 면 돌출 자체도 네 면을 거절한다.

## P1-03 B01과 B02

| 시험 | 검산과 결과 | 재현 자료 |
| --- | --- | --- |
| P1-D B01 | 4 × 2 × 2 m 상자와 1 × 4 × 1 m 공구의 합·교·차 부피는 예상한 18·2·14 m³였다. 실제 상자 본체는 844.8 m³이고 관통 구멍을 가로막는 면이 없었다. 양쪽 판을 분리해 폭 8·10 m의 독립 모델과 비교했다. | [B01 원본](../../../examples/procedural-modeling/crate.ts) · [불 연산](../../../tests/modeling-assembly-boolean.test.ts) · [관통 검사](../../../tests/modeling-crate.test.ts) |
| P1-D 게시 | 초기 10 m 뒤 8·10 m를 번갈아 30회 적용했다. 각 기록 장치에서 형상과 제출 버전을 확인했다. 두 Context 소비자는 같은 버퍼를 공유했다. 잘못된 교체는 거절됐고 마지막 참조 반환 후 한 번만 해제됐다. | [기록 장치](../../../examples/procedural-modeling/measure.test.ts) · [Context와 ResourceLease](../../../tests/modeling-context.test.ts) |
| P1-E B02 | 회전체·배관·받침과 체결부 8개를 조립했다. 총 11개 부품, 표시 메시 5개, 부착점 쌍 11개였다. Field의 위치·법선을 적용하고 36쌍의 최소 간극 약 0.395 m를 확인했다. `bolt3`만 높이면 7개의 키와 원형이 유지됐다. 누락·방향 오류·간섭을 거절하고 같은 모듈을 두 번 배치했다. | [B02 조립](../../../examples/procedural-modeling/engine.ts) · [형상](../../../examples/procedural-modeling/engine-shapes.ts) · [조립 검증](../../../tests/modeling-assembly.test.ts) |

## 실행 명령과 최초 차이

저장소 루트에서 실행했다. `npm run check`, 패키지별 타입 검사, 예제 strict 검사, 브라우저 번들 생성과 `npm run build:core`가 통과했다. CLI에서 가이드와 공개 API의 사용 예를 다시 찾았다. CLI로 내보낸 스키마와 저장된 JSON 스키마가 일치했다. 장갑판을 YAML 표준 입력으로 보내도 JSON과 같은 두 부품이 나왔다.

```sh
npm run build:core
npm run check
for area in cli rendering scene editor; do echo "Checking $area"; node_modules/.bin/tsc -p packages/$area/tsconfig.json --noEmit ; done
node_modules/.bin/tsc --ignoreConfig --noEmit --target es2023 --module esnext --moduleResolution bundler --types node,vite/client --skipLibCheck --strict --lib esnext,dom,dom.iterable --allowImportingTsExtensions --noUnusedLocals --noUnusedParameters --resolveJsonModule examples/procedural-modeling/*.ts
node --input-type=module -e "import { build } from 'esbuild'; await build({ entryPoints: ['examples/procedural-modeling/measure-page.ts'], bundle: true, write: false, format: 'esm', target: 'es2023' })"
node --import tsx packages/cli/src/main.ts find guide '편집할 모델 원본'
node --import tsx packages/cli/src/main.ts describe api compileModelSource,openModelSession,inspectModel --module modeling
node --import tsx packages/cli/src/main.ts export document-type modelSource --json
node --import tsx packages/cli/src/main.ts validate source -f docs/features/procedural-modeling/armor.source.json --json
node --import tsx packages/cli/src/main.ts diagnose source -f docs/features/procedural-modeling/armor.source.json --json
node --input-type=module -e "import {stringify} from 'yaml'; import {readFileSync} from 'node:fs'; process.stdout.write(stringify(JSON.parse(readFileSync('docs/features/procedural-modeling/armor.source.json','utf8'))))" | node --import tsx packages/cli/src/main.ts validate source --stdin --input-format yaml --json
node --import tsx examples/procedural-modeling/edit.ts
node --import tsx examples/procedural-modeling/engine.ts
```

다음 통합 시험은 모의 장치와 CPU만 사용한다. 이어지는 두 독립 실험은 시험 수에 포함하지 않았다.

```sh
node --import tsx --test --test-concurrency=4 \
  tests/{modeling,scene,execution-clock,multi-world-execution,composition-entity-language,testing-calculation,composition-units,composition-writing,composition-rig,composition-rig-review,composition-field-surface,composition-field-batch,composition-plugins,composition-semantics,composition-history,composition-inspector,composition-feature-source,context-transaction}.test.ts \
  tests/operation*.test.ts \
  packages/rendering/tests/{field,material,geometry,scene-pack,scene-gltf,scene-meshes,integration,source,source-contract,document}.test.ts \
  packages/editor/tests/*.test.ts \
  examples/foxglove/models.test.ts \
  packages/cli/tests/{language,schema-language}.test.ts \
  tests/modeling-*.test.ts \
  packages/cli/tests/modeling.test.ts \
  packages/rendering/tests/model.test.ts \
  examples/procedural-modeling/measure.test.ts \
  tests/composition-schema-set.test.ts \
  docs/features/procedural-modeling/{authoring,geometry,proposal-v2}.probe.mts
node --import tsx docs/features/procedural-modeling/operations.probe.mts
node --import tsx docs/features/procedural-modeling/rendering.probe.mts
```

| 최초 차이 | 처리와 현재 판정 |
| --- | --- |
| 원판의 형식 검사는 폭 0을 허용했고 문서 검토기는 게임의 `entities`를 요구했다. 새 연결에서 `kind`가 없는 `.model.json` 한 건이 게임 진단으로 돌아갔다. | [모델 검토기](../../../packages/engine/src/review.ts)와 [파일명 기반 언어 진단](../../../packages/engine/src/language/index.ts)을 연결했다. [기존 재현 시험](authoring.probe.mts)도 같은 코드·경로를 기대하도록 바꿨다. 기존 시험 371/372에서 수정 후 372/372가 됐다. |
| 첫 CLI 시험의 선택 요약이 선택적 필드였고, 예제의 소스 타입과 배포 타입이 서로 다른 런타임 클래스를 참조했다. | 요약의 존재를 확인하고 장갑판 조건에는 실제로 읽는 호출과 경로만 전달했다. CLI와 예제 strict 검사를 다시 통과했다. |
| [기존 혼합 입력 실험](operations.probe.mts)에서 18 ÷ 6의 기대값 3 대신 직전 값 2를 두 번 읽었다. | **기존 차이 재현.** 모델링은 치수와 면 표를 한 평가에 고정하고 매번 전체 계산한다. 기존 Operation 증분 경로는 수정하지 않았다. |
| API 색인 생성 중 `@everlight/compose#aggregation`을 찾지 못했다. | 기존 경고가 남아 있다. 빌드는 종료 코드 0이며 새 모델링 함수와 사용 예는 색인에서 조회했다. |

**지원 범위.** 한 단 상자 모따기, 볼록 평면 한 면의 안쪽 이동과 바깥 돌출, 축 정렬 상자 두 개의 불 연산을 제공한다. B02 간섭 검사는 평행한 외접 원기둥 쌍의 보수적 검사다. glTF·GLB는 파일 버전과 삼각형 출처를 보존한다. 원래 다각형과 제작 이력은 복원하지 못한다. 재질·텍스처·조명은 가져온 `world`를 사용하고 `artifact.losses`도 확인한다. 에디터의 모델 원본은 검사 전용이다.

## 다음 실행과 중단 조건

**03에서 사용한 실기 횟수는 0/6이다.** 실제 표시 지연, p95, 장치 간 화면 차이는 미측정이다. 기록 장치 시험은 제출과 형상 변경을 확인했다. 표시 판독기 시험에는 합성한 픽셀을 사용했다.

1. [P0-04 Persistent](prompt.ko.md#p0-04-persistent)에서 [장치 절차](development.ko.md#persistent-완료와-중단)를 확인하고, 아래 명령 중 **하나씩** 실행한다. 첫 회차부터 마지막까지 동일한 결과 폴더를 사용한다. 빌드·원본·장비·브라우저·카메라를 고정한다. [장면](../../../examples/procedural-modeling/measure-scene.ts)은 시드 42, 640 × 360, 카메라 [0, 8, 27], 목표 [0, 0, 0]이다.
2. [측정기](../../../examples/procedural-modeling/measure.ts)는 한 번에 한 실행을 기록한다. API별 3회, 합계 6회가 상한이다. 장치 확인 25초, 장면 시작 55초, 프레임 15초를 넘기거나 잠금 충돌·장치 손실·응답 중단·누락·불일치가 발생하면 즉시 중단한다. 실패한 폴더와 횟수를 그대로 보존하고 원인·재개 조건을 확인한다. 자동 재시도하거나 새 폴더로 횟수를 초기화하지 않는다.

```sh
# 04 전용. 기존 결과가 있으면 동일한 디렉터리로 이어간다.
results="$HOME/everlight-evidence/modeling/B01-P0-04"
node --import tsx examples/procedural-modeling/measure.ts "$results" webgl2
# 직전 기록과 장치 상태를 확인한 뒤 별도로 실행한다.
node --import tsx examples/procedural-modeling/measure.ts "$results" webgpu
```

- `webgl2-1/run.json`, `webgpu-1/run.json` 등에서 `config.initial`, `config.widths`, 빌드와 장치를 확인한다. `samples[0]`은 최초 표시다. 이후 30개에서 `revision`, `draw.geometry.edit`, `evaluated`, 양쪽 `width/y/volume/hit/selection`, `display.displayed`, `display.width`, `image`를 PNG와 함께 보존한다. 실패 시 `stage`, `lastConfirmed`, `error`, `resume`을 확인한다.
- [표시 판정](../../../examples/procedural-modeling/measure-evidence.ts)은 입력 수락부터 캡처한 화면의 버전과 양쪽 폭 확인까지 잰다. 캡처 비용을 포함한다. 30개 `elapsed`를 오름차순 정렬한 29번째 값이 해당 회차 p95다. `summary.json`에 API별 세 값과 중앙값·최솟값·최댓값을 남긴다. 180건이 모두 일치해야 완료다.
- [P1-04](prompt.ko.md#p1-04-persistent)는 같은 180건을 한 번만 오프라인으로 [폭별 기대값](development.ko.md#p1-형상-변경과-조립)과 대조한다. 추가 GPU 실행은 0회다. 양쪽 키·최대 Y·부피·버전과 p95 여섯 개, 폭별 최대 오차와 첫 차이를 기록한다. 누락·한도 소진은 미완료로 닫는다. 다음 순서는 [P0-05](prompt.ko.md#p0-05-ultra)와 [P1-05](prompt.ko.md#p1-05-ultra)다.
