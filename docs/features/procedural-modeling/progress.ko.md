# 절차적 모델링 개발과 검증 기록

[개발 계획](development.ko.md) · [첫 구현 프롬프트](prompt.ko.md#첫-구현-03-ultra) · [사용 가이드](../../guides/presentation/modeling.ko.md#편집할-모델-원본) · [P0-04 실기 측정](#p0-04-실기-기준-측정) · [P1-04 오프라인 대조](#p1-04-오프라인-대조) · [P0-05 교차 검증](#p0-05-교차-검증) · [P1-05 교차 검증](#p1-05-교차-검증)

**2026-12-27 · 모델링 v3 Rally 07 · [03 Ultra 도면과 실기 재검증](rally-verification-v3.ko.md).** 제품 판 `8403d266`에서 네 방향 윤곽을 모두 허용치 안으로 줄였다. WebGL 2와 WebGPU 각각 1,359장과 편집 전송, 자원 반납, 원본 저장과 배포를 재검증했다. [999건 회귀](verification/v3/rally-03/regression.txt)가 통과했다. [화면 검수](verification/v3/rally-03/inspection.ko.md)에서 앞 코너 반사선과 몰딩 접점, 시트의 조립과 소재, 램프 커버가 남아 아트 승인을 보류한다. 04는 0/18회, 05는 미진입이다.

**2026-12-27 · 모델링 v3 Rally 07 · [03 Ultra 구현과 검증](implementation-v3.ko.md) · 승인 보류.** 기존 모델링 워크트리에서 V0~V4의 공용 연산과 예제, 편집·배포·검증 경로를 연결했다. 제품 판 `b7b43aa5`에서 [도면과 선택](verification/v3/implementation/prepare.json), [재검산](verification/v3/implementation/replay.json), [전체 회귀 979건](verification/v3/implementation/regression.txt)을 남겼다. 기본형·변경형 모두 342자세에서 금지 간섭이 없고 왼쪽 앞 펜더 +12mm를 확인했다.

- V2.1의 도면 A가 네 방향 모두 미달했다. GPU 동시 사용을 검출해 브라우저를 열기 전에 중단했다. [실기 공통 조건](development-v3.ko.md#실기-공통-조건)으로 단독 사용 가능 여부를 확인한 뒤 03에서 재개한다. 실제 API별 화질·전송·할당과 독립 아트 검수가 남았다. 04는 0/18회, 05는 미진입이다.
- 신규 공개 항목 19개를 분류했다. 기존 공개 목록 51건과 `aggregation` 색인 경고가 남아 있다. [뷰어와 편집 원본](../../guides/presentation/modeling.ko.md#rally-07을-조작하고-다시-열기)을 같은 구현 판에서 재현한다.

**2026-12-27 · 모델링 v3 Rally 07 · 02 Max 통합 설계 완료.** 당시 다음 단계는 [03 Ultra 통합 구현](prompt-v3.ko.md#03-ultra-통합-구현)이다. [개발 계획](development-v3.ko.md)에 V0~V4의 의존성·인수 항목 20개와 측정·중단 조건을 정했다. 첫 미구현 항목은 V0.1이다.

- `b8a4f0ae`에서 [차량 도면·시안·촬영표](reference-v3.ko.md), `a9da6919`에서 [공유 곡면·편집·게시](architecture-v3.ko.md), `837e8e19`에서 [조립·재질·투명 합성과 GLB](appearance-v3.ko.md), `2f578a83`에서 [측정 조건과 검증 절차](development-v3.ko.md#04-persistent-측정과-개선)를 정했다.
- [변경 전 검사](development-v3.ko.md#변경-전-검사)에서 01 JSON과 도면을 재생한 결과가 원본과 일치했다. Node.js 24.18.0에서 기존 회귀 190건과 도면 4건·곡면 및 판정 5건·광학과 GLB 4건·한도 4건, **합계 207건 통과, 실패·취소·건너뜀 0건**이다. 설계 시험의 TypeScript 타입과 스크립트 형식을 확인했다.
- 제품 기준은 01과 같다. [시험 원본](verification/v3/design/joint.source.json)은 새 호출의 입력과 독립 기댓값을 제공한다. GLB 검산은 별도로 만든 시험 파일을 판독했다. 시안 두 장은 내장 ImageGen으로 만든 제작 참고 자료다. 새 차량·엔진 구현과 실제 차량 GLB, 두 API의 기능 화면, 성능과 독립 아트 승인은 미검증이다. v3의 04 사용량은 0/18회다. 기존 P0~P4의 04 기록과 별도 05 범위는 그대로 둔다.

**2026-12-27 · [자동차 모델링 v3 제안](proposal-v3.ko.md) · 01 Ultra 분석 완료.** 제품 기준 `5754c234`에서 [기존 차량과 엔진](analysis-v3.ko.md)을 대조했다. 표시 삼각형 14,020개 모두에서 세 코너 법선이 같고 160개는 UV 면적이 0이었다. 조향 변경 시 원형 참조를 유지한 대조군은 새 메시를 만들지 않고 전체 재계산과 같은 결과를 냈다. [CPU 검사](verification/v3/audit.mts)의 재실행 결과가 [기준 JSON](verification/v3/baseline.json)과 일치했다. 검사 코드 타입 확인, 기존 모델링·갤러리·GLB 회귀 183건, 관절 시험 7건이 각각 통과했다.

이번 범위는 현행 분석과 기술 제안이다. 새 차량과 엔진 기능 구현, 두 API의 실기 촬영·성능 측정, 독립 아트 검수는 실행하지 않았다. [02에서 결정할 쟁점](proposal-v3.ko.md#02에서-결정할-쟁점)에 외판 표현, 코너 속성·편집 주소, 유리·재질 보존 범위, 기준차와 예산을 모았다. 기존 P0~P4의 04·05 사용량과 판정은 유지한다.

**2026-12-27 · [모델링 실험 02](gallery-02.ko.md).** 자동차·로봇·서재·나무·붉은여우를 제작했다. 29개 입력 설정과 GLB 10개, 회귀 검사 183건이 통과했다. [기본형](verification/gallery-02/gallery.png) · [변경형](verification/gallery-02/gallery-edited.png) · [편집과 재현](gallery-02.ko.md#편집과-재현).

**2026-12-27 · [여섯 가지 모델링 실험](gallery.ko.md).** 등대·수상비행기·카메라·관절식 스탠드·주전자·선인장의 기본형과 변경형을 저장하고 다시 열었다. 조립 설정 58개와 GLB 12개를 확인했다. [미리보기](verification/gallery/gallery.png) · [직접 수정하기](gallery.ko.md#결과를-직접-열고-수정하기). 이 실험은 05의 최종 교차 검증과 구분한다.

**2026-12-27 · [04 Persistent 통합 측정 완료](#04-persistent-통합-측정).** P3 실기 120쌍과 P4 단위 구 6회가 통과했다. [원자료 검산](p34-replay.ko.md#04-원자료-검산) · [다음 05 Ultra](prompt.ko.md#05-ultra-최종-교차-검증).

**2026-12-27 · [03 Ultra 통합 구현 완료](#03-ultra-통합-구현).** 기능 24항목과 회귀 856건을 확인했다. [실기 화면과 재생](p34-replay.ko.md). 아래의 과거 재개 지점은 해당 회차의 기록이다.

**2026-12-27 · [3회차 Persistent 실기 통과](#3회차-persistent).** [두 API의 표본 256개와 원본 화면 8장](#p2-04-실기-결과)을 보존했다. 실기는 4/4회 사용했다.

**2026-12-26 · [2회차 Ultra 구현 완료](#2회차-ultra).** [B03 복도와 CPU 기준](p2-replay.ko.md), [P3 전체 계산 비교기](p3-replay.ko.md)를 준비했다.

**2026-12-26 · [1회차 Max 설계 완료](#1회차-max).** [P2 설계와 P3·P4 공통 계약](development.ko.md#1회차-결정)을 정하고 기존 엔진의 동작과 기대값을 대조했다.

**2026-12-26 · [P2-01 Ultra 분석 완료](#p2-01-ultra).** [구역 배치·마모·코너 UV·디테일 예산](p2-analysis.ko.md)의 재현 시험 14건과 관련 회귀 139건이 통과했다.

**2026-12-26 · 05 Ultra 첫 회차 통과.** P0-A~E와 P1-A~E를 새 프로세스에서 검증했다. 실기 30쌍 중 28쌍이 RGB8 기준으로 일치했고 UV 검사 화면 2쌍은 각각 한 픽셀의 한 채널이 1만큼 달랐다. [장갑판](verification/p1/webgpu/armor-still.png) · [산업용 상자](verification/p1/webgpu/crate-orbit.png) · [기계 엔진](verification/p1/webgpu/engine-still.png)

**2026-12-26 · 04 Persistent 완료.** B01 편집 180건의 형상·선택·화면 버전이 일치했다. 화면 확인 지연의 회차별 p95 중앙값은 WebGL 2가 50.907 ms, WebGPU가 50.030 ms였다. 두 값 모두 화면 캡처와 판독 시간을 포함한다.

**2026-12-26 · 03 Ultra 구현 시험 통과.** 장갑판 두 장의 공통 폭을 8 m에서 10 m로 넓히고 왼쪽 돌출만 낮췄다가 되돌렸다. JSON과 YAML로 다시 읽어도 선택한 덮개의 키가 같았다. B01과 B02 예제까지 CPU에서 확인했다. 03 종료 시점에 실기 측정과 독립 검증은 남겨 두었다.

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

## P0-04 실기 기준 측정

**2026-12-26 · 완료.** [B01](../../../examples/procedural-modeling/crate.ts)에서 편집 180건 모두 입력 폭, 양쪽 면 선택과 화면에 표시된 버전이 일치했다. 결측과 불일치는 없었다. 마지막 정상 표본은 [WebGPU 3회차](measurements/b01/webgpu-3.json)의 30번 편집이다. **실기 6/6회를 사용했고 남은 횟수는 0회다.**

| API | 1회 p95 | 2회 p95 | 3회 p95 | 중앙값 | 최솟값~최댓값 | 유효 편집 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| WebGL 2 | [54.738](measurements/b01/webgl2-1.json) | [50.127](measurements/b01/webgl2-2.json) | [50.907](measurements/b01/webgl2-3.json) | **50.907 ms** | 50.127~54.738 ms | 90/90 |
| WebGPU | [50.025](measurements/b01/webgpu-1.json) | [50.859](measurements/b01/webgpu-2.json) | [50.030](measurements/b01/webgpu-3.json) | **50.030 ms** | 50.025~50.859 ms | 90/90 |

각 값의 단위는 ms다. [측정기](../../../examples/procedural-modeling/measure.ts)는 입력을 받는 호스트 시각부터 브라우저 합성 화면을 캡처하고 [버전과 실루엣을 판독](../../../examples/procedural-modeling/measure-evidence.ts)한 시각까지 잰다. 통신·PNG 캡처·판독 비용을 포함하므로 이 수치로 GPU 실행 시간이나 모니터 표시 주기를 추정하지 않는다. 최초 장면을 제외한 30건의 `elapsed`를 정렬해 29번째를 취하고 API별 세 값의 중앙값과 범위를 구했다. [반올림 전 수치](measurements/b01/summary.json)를 보존했다. 이번 결과는 기준 측정이며 두 API의 속도 우열이나 최적화 효과는 판정하지 않았다.

| 첫 편집 · 8 m | 두 번째 편집 · 10 m |
| --- | --- |
| ![8 m 장갑판과 화면 버전 1](measurements/b01/frames/1.png) | ![10 m 장갑판과 화면 버전 2](measurements/b01/frames/2.png) |

왼쪽의 세로 줄에는 두 기준 칸과 버전 다섯 비트가 들어 있다. 장갑판과 같은 조명 패스에서 그렸다. 중앙 가로선에서 양쪽 판 중심, 사이 틈과 바깥 두 지점을 검사했다. 캡처에서 확인한 버전과 폭이 현재 결과와 맞아야 다음 입력을 보냈다.

### 장비와 재현 근거

- `feat/modeling-03`의 `1bd9422ebc4b1aa8df82e9dc0a4ba3e773b73b14`에서 시작했다. 미커밋 변경이 없었고 실기 도중 코드나 설정을 바꾸지 않았다. 위 [통합 명령](#실행-명령과-최초-차이)으로 CPU·기록 장치 575개를 다시 통과했다. 브라우저 번들 생성과 B01의 WGSL 프로그램 11개에 대한 Naga 29.0.0 검사도 통과했다.
- MacBook Pro, Apple M1 Max, 메모리 32 GB, macOS 26.2, Node.js 24.18.0, Chrome 159.0.8154.113, Playwright 1.66.0이다. WebGL 2는 ANGLE Metal, WebGPU는 Apple metal-3였다. 두 경로 모두 하드웨어 어댑터였다.
- [공통 입력](measurements/b01/config.json)은 시드 42, 640 × 360, 카메라 위치 [0, 8, 27], 목표 [0, 0, 0], 수직 시야각 0.9 rad다. [장면 선언](../../../examples/procedural-modeling/measure-scene.ts)은 지터와 가림을 끄고 프레임당 1/60초를 적용한다. 첫 표시 폭은 10 m다. `plate.width`만 8·10 m 순으로 15쌍 바꿨다.
- [장치 절차](development.ko.md#persistent-완료와-중단)에 따라 실행 전 기존 프로세스와 공유 잠금을 확인했다. 최초 폴더에 기존 회차가 없었다. 11:20:31~11:21:49 UTC에 순서대로 여섯 회차를 시작했다. 회차마다 브라우저 하나로 API 하나만 사용했고 종료와 잠금 반납을 확인했다. 장치 25초, 최초 표시 55초, 각 편집 15초 한도 안에 끝났다. 충돌·장치 손실·재시도는 없었다.

다음은 실행 이력이다. WebGL 2와 WebGPU를 한 회씩 번갈아 총 세 쌍 실행했다. 이 배치에는 추가 실기를 배정하지 않는다.

```sh
results="$HOME/everlight-evidence/modeling/B01-P0-04"
node --import tsx examples/procedural-modeling/measure.ts "$results" webgl2
node --import tsx examples/procedural-modeling/measure.ts "$results" webgpu
```

원본 폴더에 회차별 `run.json`과 PNG 31장, 전체 `summary.json`을 남겼다. 각 회차의 `samples[0]`은 초기 표시이며 `samples[1..30]`은 편집이다. 입력은 `draw.geometry.edit`, 평가 버전은 `evaluated`, 각 판의 선택과 수치는 `port`와 `starboard`, 제출은 `draw.frame`과 `draw.submitted`, 표시 결과는 `display`와 `image`에서 찾는다. `accepted`와 `confirmed`는 같은 회차의 단조 시계 값이다.

[보관 도구](measurements/archive.mjs)는 공통 설정을 분리하고 호스트명에 `B01-host-1`이라는 별칭을 썼다. PNG 186장 중 바이트가 같은 것만 공유해 실제 파일 31장으로 보관했다. 6개 보고서의 모든 필드와 PNG 186장의 원본 대응을 확인했다. [순서와 SHA-256 목록](measurements/b01/manifest.json)은 원본 보고서와 저장소 사본의 해시를 따로 제공한다. 다음 명령은 저장된 원본으로 보관본을 만든다. 대상은 새 디렉터리여야 한다.

```sh
node docs/features/procedural-modeling/measurements/archive.mjs "$results" docs/features/procedural-modeling/measurements/b01
```

## P1-04 오프라인 대조

**2026-12-26 · 완료.** P0-04 보관본 `1a3349bd`를 입력으로 [독립 대조 도구](measurements/compare.mjs)를 `e03b664e`에 먼저 고정했다. [원래 실행 순서](measurements/b01/manifest.json)를 따라 **1/1회, 편집 180/180건** 대조했다. 추가 실기는 0회다. [전체 결과](measurements/p1-04.json)에서 최초 불일치는 없고 마지막 정상 입력은 `webgpu-3`의 버전 30이다.

| 폭 | 편집 수 | 같은 순번의 API 쌍 | 왼쪽 기준 부피 | 왼쪽 최대 부피 오차 | 오른쪽 기준 부피 | 오른쪽 최대 부피 오차 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 8 m | 90 | 45 | 209.322666… m³ | 2.84 × 10⁻¹⁴ m³ | 192 m³ | 0 m³ |
| 10 m | 90 | 45 | 262.362666… m³ | 5.68 × 10⁻¹⁴ m³ | 240 m³ | 0 m³ |

- **형상.** [독립 계산식](verification-v2.ko.md#두-기준-형상)에 폭만 바꿔 대입했다. 데시미터 단위로 몸체와 덮개 부피의 세 배를 정수로 합산하고 마지막에 3,000으로 나눠 m³로 환산했다. 왼쪽 최대 Y는 2.5 m, 오른쪽은 2 m였다. 두 폭에서 양쪽 모두 폭·최대 Y 오차 0 m로 길이 0.00001 m와 부피 0.0001 m³의 허용 범위를 지켰다. 같은 회차와 순번의 API 90쌍 사이에서도 폭·최대 Y·부피 차이가 모두 0이었다.
- **선택과 화면.** 편집 180건에서 양쪽 부품과 면 키 360개가 일치했다. 왼쪽은 `port`의 `["lift","cap",["border","inner",["plate","face","+Y"]]]`, 오른쪽은 `starboard`의 `["plate","face","+Y"]`였다. 요청의 기준 버전, 평가판, 삼각형 선택판, 프레임, 제출 수와 표시판을 연결했다. 시작 화면 6건도 별도로 확인했다. 각 PNG의 기준 칸과 다섯 비트, 두 판 중심·틈·가장자리에서 3 × 3 픽셀의 다수결로 버전과 폭을 판독했다.
- **지연.** 최초 표시를 제외하고 매 편집의 `confirmed − accepted`를 구했다. 실행별 29번째 값이 여섯 번 모두 기록된 p95와 반올림 전까지 같았다. 아래 번호는 시간순 편집 번호다. [요약 파일](measurements/b01/summary.json)의 최솟값·중앙값·최댓값도 일치했다.

| 회차 | WebGL 2 편집 번호 | 재계산 p95 | WebGPU 편집 번호 | 재계산 p95 | 두 API 각각의 기록 대비 오차 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 25 | 54.738333 ms | 20 | 50.025250 ms | 0 ms |
| 2 | 5 | 50.127083 ms | 27 | 50.859250 ms | 0 ms |
| 3 | 3 | 50.907084 ms | 15 | 50.030375 ms | 0 ms |

[합성 입력 시험](measurements/compare.test.mjs) 네 개를 먼저 통과했다. 잘못된 수치, 이전 버전의 화면과 선택, 바뀐 면, 한쪽만 바뀐 폭, 누락된 지연 표본을 거절했다. 아래는 저장소 루트에서 실행한 명령이다. 대조 도구가 제품 코드나 측정기를 호출하지 않으며 `set -C`로 기존 결과 파일의 덮어쓰기를 막았다.

```sh
d=docs/features/procedural-modeling/measurements
node --test "$d/compare.test.mjs"
set -C
node "$d/compare.mjs" "$d/b01" > "$d/p1-04.json"
```

### 05 인계

04의 측정과 대조 한도를 모두 사용했다. [P0-05](prompt.ko.md#p0-05-ultra)는 새 프로세스의 공개 SDK·CLI와 glTF·GLB·양쪽 장면 검증을, [P1-05](prompt.ko.md#p1-05-ultra)는 독립 기준 메시, 편집·복원·조립 및 실제 자원 반납 검증을 맡는다. 04의 지연은 보관본으로 재계산한다. 05의 정지·회전·이동 화면 비교와 장치 자원 수명 검사는 이번 실행 범위에 포함하지 않았다.

## P0-05 교차 검증

**2026-12-26 · P0-A~E 통과.** `feat/modeling-03`의 깨끗한 `ac4c2542`에서 시작했다. Node 24.18.0에서 `npm run build:core`로 공개 SDK를 다시 만들고 03에 기재한 CLI 가이드·API 조회와 장갑판 검증을 실행했다. 기존 `@everlight/compose#aggregation` 색인 경고가 남았다. 아래 CPU 시험 60건과 기록 장치 시험 9건을 통과했다. [독립 시험](verification/p0.test.mjs)에는 예전 probe의 등록부를 쓰지 않았다.

| ID | 입력과 판정 기준 | 관측과 최초 차이 |
| --- | --- | --- |
| P0-A | 축소 원본의 호출을 역순으로 쓰고 JSON·YAML의 폭 8을 10으로 편집한다. | 두 배치가 원형을 공유했다. `compose[3].options.width`를 바꾸자 윗면이 48 → 60 m²가 됐고 이전 계획은 8 m였다. 미등록 버전·중복·누락·순환의 SDK와 CLI 진단 위치가 일치했다. |
| P0-B | 모서리와 코너를 구분하고 Z축 90° 회전 전후 +Y를 고른다. | 정점 8, 변 12, 면 6, 코너 24개였다. 로컬 60 m²가 유지됐고 월드는 60 → 24 m²였다. 공유 변과 좌표만 겹치는 변의 경계 수는 4·6이었다. |
| P0-C | 안쪽 반지름 0·1 m와 열린 평면·퇴화면을 대조한다. | 0은 통과했다. 1은 스키마 통과 뒤 `model.radius`가 숫자 1을 가리켰다. 열린 평면은 표면만 통과했고 퇴화면은 두 용도에서 거부됐다. |
| P0-D | 길이 식과 포트에 변환한 1,000 cm, 잘못된 단위·공간·범위·주기, 빈 선택과 중복 키를 준다. | 변환 후 10 m였다. 잘못된 연결과 필수 선택의 누락·중복이 각각 거부됐다. |
| P0-E | [공통 입력 4종](../../../examples/procedural-modeling/verify-inputs.ts)을 기존 장면과 새 표시 경로에 보낸다. | [CPU 검사](verification/inputs.test.ts)에서 삼각형 96개와 코너 288개의 위치·감기·법선·UV·선택 출처를 대조했다. 가져온 파일의 추가 UV와 편집 이력 등 손실을 확인했다. Foxglove도 통과했다. 첫 실기 설정 오류는 아래와 같이 수정했다. |

**보존한 지연.** [검증 시험](verification/timing.test.mjs)은 보관본의 SHA-256, 화면 186건과 각 회차의 편집 30건을 확인했다. 첫 화면을 빼고 `confirmed − accepted`의 29번째 값을 구했다. 6회의 p95와 해당 편집 번호가 P1-04와 일치했고 중앙값은 WebGL 2 50.907 ms, WebGPU 50.030 ms였다. 호스트 원본의 재수집 없이 04 측정 6회와 대조 1회의 한도를 유지했다.

**실기와 첫 오류.** Chrome 159.0.8154.113과 Apple M1 Max에서 API를 한 번에 하나씩 열었다. [첫 WebGL 2 실행](verification/p0-setup-failure/webgl2/report.json)은 버퍼를 쓸 때 검사 코드가 장치 객체의 동일성을 깨뜨려 첫 장면 설정에서 실패했다. 표시한 프레임은 0건이었다. 장치 손실·시간 초과는 없었다. CPU에서 재현한 뒤 [실제 소유자에 메서드를 바인딩](../../../examples/procedural-modeling/verify-view.ts)하고 회귀 시험을 추가했다. 엔진의 소유권 검사는 그대로 유지했다.

**수정 후 실기 `37f6c805`.** [WebGL 2](verification/p0/webgl2/report.json)와 [WebGPU](verification/p0/webgpu/report.json)는 1280 × 720, 시드 42, 표시 버전 5, 지터 해제, 같은 [카메라 경로와 검사 조명](../../../examples/procedural-modeling/verify-scene.ts)을 사용했다. 두 뷰의 정점·인덱스 버퍼가 첫 뷰를 닫은 뒤에도 동일했고 마지막 뷰를 닫자 해제됐다. 장면당 할당·반납은 각각 43·43개와 58·58개이며 중복과 잔여는 0개였다.

[화면 대조](verification/p0/differences.json)에서 API 간 12쌍과 같은 API 내 원본 대 가져오기 12쌍의 RGB8 평균·p99·최대 차이는 모두 0이었다. [회전한 상자](verification/p0/webgl2/box-orbit.png), [이동한 GLB](verification/p0/webgpu/glb-move.png), [반사와 전단](verification/p0/webgpu/transform-still.png)을 직접 확인했다. 주황색 UV 원점은 반사된 오른쪽 상자에서 반대쪽에 있었고 분리한 +Y 재질은 왼쪽의 월드 +X와 오른쪽의 윗면에 나타났다. 이 입력에서 추가로 발견한 제품 호환성 문제나 미실행 항목은 없다. P1은 같은 장갑판 원본과 화면 검사 경로를 이어 쓴다.

### P0-05 재현

아래 명령은 저장소 루트에서 실행한다. 실기는 별도 빈 폴더로 분리하고 각 명령의 성공과 장치 상태를 확인한 뒤 다음 명령을 실행한다. 공유 잠금 충돌, 시간 초과, 장치 손실이나 응답 중단이 있으면 남은 실기를 중단한다.

```sh
npm run build:core
node --import tsx --test --test-concurrency=3 tests/modeling{,-source,-topology,-evaluation,-inspection}.test.ts tests/scene.test.ts packages/cli/tests/modeling.test.ts packages/editor/tests/modeling.test.ts packages/rendering/tests/model.test.ts examples/foxglove/models.test.ts docs/features/procedural-modeling/verification/{timing.test.mjs,p0.test.mjs,inputs.test.ts}
node --import tsx --test examples/procedural-modeling/verify.test.ts
out=$(mktemp -d)
node --import tsx examples/procedural-modeling/verify.ts "$out" p0 webgl2
node --import tsx examples/procedural-modeling/verify.ts "$out" p0 webgpu
node --import tsx docs/features/procedural-modeling/verification/screens.ts "$out/p0"
```

## P1-05 교차 검증

**2026-12-26 · P1-A~E 통과.** P0 판정 `f21e5997`에 이어 준비한 [공개 SDK 시험](verification/p1.test.mjs)을 새 프로세스에서 실행했다. 모델링·장면·렌더링·에디터·CLI·연산·기존 예제와 P0 재검사를 포함한 통합 시험 592건, 별도 [기록 장치 시험](../../../examples/procedural-modeling/verify.test.ts) 21건이 통과했다. 두 명령 모두 건너뛴 시험은 없었다. 루트와 관련 패키지 타입 검사, 예제·검증 파일의 strict 검사, 브라우저 번들, Prettier 검사도 통과했다.

| ID | 기준과 독립 검사 | 결과 |
| --- | --- | --- |
| P1-A | [볼록 껍질과 덮개 고리로 만든 기준](../../../tests/modeling-reference.test.ts)과 원본의 좌표·외향 법선·경계·면적·부피, 표시 삼각형의 부피를 비교했다. | 폭 8·10 m에서 대조군 213.28·266.88 m³, 전체 209.322666…·262.362666… m³였다. 다각형 14·34개, 최대 Y 2.5 m였다. 길이 0.00001 m, 부피 0.0001 m³ 이내였다. 열린 변·감기·자기 교차 등 품질 검사를 통과했다. |
| P1-B | [원본 편집](../../../tests/modeling-edit.test.ts)과 B01에서 8 → 10 m, 돌출 0.5 → 0.3 m, 되돌리기와 재개방을 확인했다. | 양쪽 중심 X는 −6·+6 m이고 왼쪽에만 역할과 돌출이 남았다. 덮개 삼각형 2개의 키와 코너 UV를 위치로 역산했다. 잘못된 편집 이후에도 직전 형상이 유지되고 되돌리면 새 버전에서 이전 표시 메시가 복원됐다. |
| P1-C | 소유자·버전이 다른 선택, 사라진 면·5개로 분할된 면·다른 한 면, `rim`, 2.8 m 테두리를 넣었다. | 누락·모호함·대상 교체·소유자 오류·오래된 버전·붕괴 진단을 구별했다. `rim`은 유효한 출력이다. 프로젝트의 덮개 조건은 `armor.innerOnly`로 거절하고 단일 면 돌출도 4면을 한 면으로 처리하지 않았다. |
| P1-D | 합·교·차집합의 X 방향 면적분과 B01의 표시 삼각형·관통 광선을 검사했다. | 검산 부피는 18·2·14 m³, 본체는 844.8 m³였다. 구멍 안 9개 광선은 통과했고 네 가장자리 바로 밖에서 Y = −6·−2 m를 만났다. 04의 두 폭과 덮개 키, P0-05의 지연 재계산이 모두 일치했다. |
| P1-E | [조립 시험](../../../tests/modeling-assembly.test.ts)과 별도로 위치를 바꾸고 반지름 0.8 m, `bolt6` 교체, 역순 배치로 36쌍의 간극을 원주 현 길이와 비교했다. | 36쌍 모두 최소 0.1 m를 충족했다. 기본 반지름 0.9 m에서 `bolt3`만 바꾼 실기 원본은 11부품, 5메시, 부착 11쌍, 최소 간극 약 0.395 m였다. 다른 7개 원형은 유지됐다. |

### 화면과 자원 수명

실기 기준은 `de7a1df1`이다. P0와 같은 장비에서 [WebGL 2](verification/p1/webgl2/report.json)와 [WebGPU](verification/p1/webgpu/report.json)를 분리해 장면 6개에 대해 정지·회전·평행 이동을 순서대로 캡처했다. 36장 모두 프레임 제출과 캡처를 확인했다. 각 장면의 두 뷰에서 정점·인덱스 버퍼를 공유했다. 첫 뷰를 닫은 뒤에도 두 프레임을 더 그렸고 마지막 뷰에서 두 버퍼를 해제했다. 렌더러 종료까지 WebGL 2는 258개, WebGPU는 348개의 자원을 각각 한 번씩 반납했다. 장치 손실과 중복·미반납은 없었다.

- [폭 8 m](verification/p1/webgpu/armor8-still.png)와 [폭 10 m](verification/p1/webgpu/armor-still.png)에서 판 두 장의 간격이 달라졌다. 왼쪽에만 모따기·테두리·돌출이 보인다. [B01 정면](verification/p1/webgl2/crate-still.png)과 [위에서 본 화면](verification/p1/webgpu/crate-orbit.png)에서 두 판과 관통부를 대조했다.
- [B02 변경 전](verification/p1/webgpu/engineBefore-still.png)과 [변경 후](verification/p1/webgpu/engine-still.png)의 차이는 왼쪽 체결부 주변에 한정됐다. [회전 뒤](verification/p1/webgl2/engine-orbit.png)에도 배관과 여덟 체결부의 위치를 확인했다.
- [화면 대조 결과](verification/p1/differences.json)에서 변경 전후 12쌍은 모두 차이가 있었다. API 간 18쌍 중 16쌍의 RGB8 평균·p99·최댓값은 모두 0이다. 나머지 2쌍은 각각 평균 0.000000362, p99 0, 최대 1이다. 왼쪽 위를 (0, 0)으로 두면 [UV 정지](verification/p1/webgpu/uv-still.png)는 (755, 273)의 녹색이 226 → 227, [UV 회전](verification/p1/webgl2/uv-orbit.png)은 (708, 223)의 빨강이 122 → 121이었다. 각 화면에서 채널 한 개만 달랐다. 실루엣·코너 방향·덮개와 측벽의 대응에는 차이가 없었다. 색 차이의 원인은 특정하지 않았다.

### P1-05 재현과 P2 인계

아래 실기는 P0와 같은 중단 조건을 따른다. 이미 보관한 PNG만 재검토하려면 `out=docs/features/procedural-modeling/verification`으로 설정한 뒤 마지막 명령만 실행한다. 이 명령은 대조 결과 JSON을 다시 쓴다.

```sh
node --import tsx --test docs/features/procedural-modeling/verification/p1.test.mjs
node --import tsx --test --test-concurrency=4 tests/{modeling,scene,execution-clock,multi-world-execution,composition-entity-language,testing-calculation,composition-units,composition-writing,composition-rig,composition-rig-review,composition-field-surface,composition-field-batch,composition-plugins,composition-semantics,composition-history,composition-inspector,composition-feature-source,context-transaction}.test.ts tests/operation*.test.ts packages/rendering/tests/{field,material,geometry,scene-pack,scene-gltf,scene-meshes,integration,source,source-contract,document}.test.ts packages/editor/tests/*.test.ts examples/foxglove/models.test.ts packages/cli/tests/{language,schema-language}.test.ts tests/modeling-*.test.ts packages/cli/tests/modeling.test.ts packages/rendering/tests/model.test.ts examples/procedural-modeling/measure.test.ts tests/composition-schema-set.test.ts docs/features/procedural-modeling/{authoring,geometry,proposal-v2}.probe.mts docs/features/procedural-modeling/verification/{timing.test.mjs,p0.test.mjs,inputs.test.ts,p1.test.mjs}
node --import tsx --test examples/procedural-modeling/verify.test.ts
node --import tsx examples/procedural-modeling/engine.ts
npm run check
for area in cli rendering scene editor; do echo "Checking $area"; node_modules/.bin/tsc -p packages/$area/tsconfig.json --noEmit ; done
node_modules/.bin/tsc --ignoreConfig --noEmit --target es2023 --module esnext --moduleResolution bundler --types node,vite/client --skipLibCheck --strict --lib esnext,dom,dom.iterable --allowImportingTsExtensions --noUnusedLocals --noUnusedParameters --resolveJsonModule examples/procedural-modeling/*.ts docs/features/procedural-modeling/verification/*.ts
node --input-type=module -e "import { build } from 'esbuild'; await build({ entryPoints: ['examples/procedural-modeling/verify-page.ts'], bundle: true, write: false, format: 'esm', target: 'es2023' })"
node_modules/.bin/prettier --check examples/procedural-modeling/verify*.ts docs/features/procedural-modeling/verification/*.{ts,mjs}
out=$(mktemp -d)
node --import tsx examples/procedural-modeling/verify.ts "$out" p1 webgl2
node --import tsx examples/procedural-modeling/verify.ts "$out" p1 webgpu
node --import tsx docs/features/procedural-modeling/verification/screens.ts "$out/p1"
```

첫 회차의 필수 미실행과 남은 실패는 없다. [P2-01](prompt.ko.md#p2-01-ultra)은 시드 42의 [장갑판 원본](armor.source.json), [`crateSource(10)`](../../../examples/procedural-modeling/crate.ts), [`engineSource({ tallBolt: 'bolt3' })`와 `engineShapes()`](../../../examples/procedural-modeling/engine.ts)를 다시 생성할 수 있다. 장갑판 원본에는 8개 호출을 유지한다. 왼쪽 덮개의 출처는 `lift.cap → border.inner → plate.face.+Y`다. 검사 화면의 부품 구분색·UV 격자·조명은 [화면 검사 예제](../../../examples/procedural-modeling/verify-scene.ts)에만 둔다. 도색·마모와 LOD 전환은 이후 단계의 검증 범위다.

## P2-01 Ultra

**2026-12-26 · 분석 완료.** [P2-A~D](development.ko.md#p2-디테일과-표면)의 [재사용 경로와 최소 반례](p2-analysis.ko.md)를 정리했다. `.worktrees/modeling-03`의 `feat/modeling-03`에서 시작했다. 기준 `a17a7963`에 미커밋 변경은 없었다. Darwin 25.2.0 arm64, Node.js 24.18.0, zsh에서 기존 의존성과 P1 코어 빌드를 사용했다. 분석 문서와 재현 입력·시험, 문서 안내만 변경했다. P1의 원본·보관 화면과 04의 원자료는 그대로다.

| ID | 입력과 확인할 조건 | 실제 결과와 첫 차이 |
| --- | --- | --- |
| P2-A | [B03 바닥 8장](p2-input.mts), 시드 42·43, X = 40 m에서 양방향 분할. [전체와 구역 후보](p2-distribution.probe.mts)의 키·위치·변형과 최소 간격을 비교한다. | 같은 시드에서 후보 6개가 일치하고 금지·중복은 0건이었다. 구역 내부에서는 놓친 `3:0`과 `4:0`의 거리 0.25 m를 합친 뒤 검출했다. 같은 `m4`도 오른쪽만 표시하면 [인스턴스 난수](p2-detail.probe.mts#L75)가 달라졌다. |
| P2-B | [B01 덮개 정점](p2-field.probe.mts)을 0.5 m 올리고 X축으로 −90° 돌린다. 월드 마모가 자세를 따르고 로컬 흠집이 남아야 한다. | 마모는 0.625 → 0.750 → 0.775, 흠집은 1 → 1 → 1이었다. 첫 이동 때 XZ 지표는 3.475 m로 같고 월드에 고정해 둔 흠집은 0으로 바뀌었다. |
| P2-C | [같은 정점의 두 코너](p2-corners.probe.mts)와 기준판 UV 두 점에서 역할·UV·접선과 대응을 추적한다. | 두 재질의 UV와 접선은 달랐다. 전개 시 역할만 바꾼 결과는 구분되지 않았다. UV 한 개 제거 시 `model.uv`가 났다. 유효한 기준판 표본 중 `(0.98, 1/30)` 한 점은 B01 덮개 범위를 벗어났다. |
| P2-D | [예산·배치 순서와 메시 축소](p2-detail.probe.mts) 전후에 선택·개구부·부착 관계를 비교한다. | 동점에서 먼저 온 후보가 남았다. B01 본체가 64개에서 26개 삼각형으로 줄자 중심 광선이 막혔다. B02 부착이 11개에서 10개로 줄어도 표시 산출물은 같았다. |
| P2-B·C·D 판독 | [CPU 투영·합성 표본·보관 화면](p2-observation.probe.mts)으로 좌표와 채널이 맞는지 본다. | 역방향 깊이가 다른 두 점이 같은 픽셀에 들어갔다. 네 번째 성분의 0.125 차이는 기본 RGB 비교에서 0이었다. P1 UV 정지 화면의 RGB8 최대 차이는 1이었다. |

### P2 분석 실행 명령

CLI로 재질 가이드 43건을 찾고 모듈별 공개 서명과 소스·시험을 대조했다. [도장 예제](../../../examples/rendering/materials/paint.ts)도 직렬화하고 다시 읽어 `sample [ 'opaque', 'solid' ] [ 'material.surface' ]`를 확인했다.

```sh
node --import tsx packages/cli/src/main.ts find guide '재질'
node --import tsx packages/cli/src/main.ts describe api collection.partition,collection.sortBy,math.keyedRandom --module operation
node --import tsx packages/cli/src/main.ts describe api field.slot,surface.layers,layer,defineMaterial,mapping.uv --module @everlight/rendering/material
node --import tsx packages/cli/src/main.ts describe api modelWorld,deriveTangents,inspectRender,RenderView.capture --module @everlight/rendering/host
node --import tsx packages/cli/src/main.ts describe api withLevels,declareField,evaluateField,fields.cells --module @everlight/rendering/features
node --import tsx packages/cli/src/main.ts describe api inspectModel,combineAssembly,jitteredGrid,materializeModel --module modeling
node --import tsx packages/cli/src/main.ts describe api surfacePort,readSurface,compileField --module field
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx --input-type=module <<'JS'
import {paint} from './examples/rendering/materials/paint.ts'
import {point,defineMaterial} from '@everlight/rendering/material'
import {parseMaterial} from '@everlight/rendering'
const at=point.object({shared:true})
const m=defineMaterial('sample',paint({at,wear:0.25,seed:42}))
const copy=parseMaterial(JSON.stringify(m))
console.log(copy.id,copy.sets,copy.modules.map(x=>x.fills))
JS
```

분석만 실행하면 **14건 통과**다. 아래 두 번째 명령은 같은 14건을 포함해 **153건 통과, 실패·건너뜀 0건**이다. 분석 파일의 엄격 타입 검사와 서식 검사도 통과했다.

```sh
node --import tsx --test docs/features/procedural-modeling/p2-*.probe.mts
node --import tsx --test --test-concurrency=3 \
  docs/features/procedural-modeling/p2-*.probe.mts \
  docs/features/procedural-modeling/verification/p1.test.mjs \
  tests/{operation-domains,operation-partition,operation-execution,composition-field-surface,composition-field-batch,modeling-reference,modeling-crate,modeling-topology-edits,modeling-assembly,modeling-inspection}.test.ts \
  packages/rendering/tests/{field,material,geometry,scene-pack,scene-meshes,integration,model,source-contract}.test.ts
node_modules/.bin/tsc --ignoreConfig --noEmit --target es2023 --module esnext --moduleResolution bundler \
  --types node,vite/client --skipLibCheck --strict --lib esnext,dom,dom.iterable \
  --allowImportingTsExtensions --noUnusedLocals --noUnusedParameters --resolveJsonModule docs/features/procedural-modeling/p2-*.mts
node_modules/.bin/prettier --check docs/features/procedural-modeling/p2-*.mts
```

### P2 다음 실행

아래는 P2-01을 마친 시점에 작성한 종전 8회차 기준의 인계 자료다. 현재 순서는 [통합 계획](development.ko.md#시작-순서)을 따른다.

- **[1회차 Max](prompt.ko.md#1회차-max)**에서 위 반례를 입력으로 장소 키·시드·간격·동점, 코너 속성 전파와 측벽 UV·접선, 투영 누락, 예산별 필수 형상·충돌·부착을 결정한다. 같은 효과의 형상·재질·텍스처 대안을 비교하고 B01과 B03 정상·불량의 기대값, 자세·프레임·표본 좌표와 선형 판독법을 정하면 완료다. 0.5 m 간격과 키순 정렬은 분석용 조건이다. P3·P4가 공유할 원본 키와 입력 시점, 게시·소유권·손실 계약도 함께 정한다.
- **[2회차 Ultra](prompt.ko.md#2회차-ultra)**에서 B03 전체 복도에 연결하고 B01과 스타일을 공유한다. 자동 시험, CPU 기준, 두 API의 판독기, 카메라와 이동 재생 명령, P3용 전체 결과와 비교기까지 남긴다. P2-01에서는 기록 장치의 명령 제출까지만 확인했다. 일반 투영, 충돌 보존과 실제 장치 출력의 성공 여부는 아직 판정하지 않았다.
- **[3회차 Persistent](prompt.ko.md#3회차-persistent)**는 실기 **0/4회 사용, 4회 남음**이다. 고정 카메라에서 시드 42·43과 WebGL 2·WebGPU 조합을 한 번씩 직렬 실행한다. 매회 같은 로컬 표본 8 × 4개를 이동 전후에 읽는다. 총 256개의 조명 전 마모와 CPU `clamp(월드 Y / 4 m, 0, 1)`의 최대 절대 오차가 1/255 이내이고, 같은 코너 UV의 흠집 이동·필수 UV 누락·분할 차이가 모두 0건이어야 한다. API·시드별 평균·최대 오차, 최악 위치와 화면을 남긴다.
- **[중단과 재개](development.ko.md#persistent-완료와-중단)**는 소형 검사 25초, 장면 시작 55초, 프레임 15초 상한을 따른다. 총 4회 또는 잠금 충돌·시간 초과·장치 손실·응답 중단 시 즉시 멈춘다. 장치 이상은 자동 재시도하지 않는다. 결측·불일치·장치 이상은 미완료로 기록하고 마지막 정상 결과, 미달 조건, 재개 조건, 사용 횟수와 원자료를 보존한다.
- **당시 계획의 4회차 Ultra**에서 새 프로세스로 분할 순서와 불량 입력을 바꿔 다시 판정한다. 두 API의 정지·이동 화면, 3회차 오차 재계산, P1 회귀를 확인하고 최초 차이와 P3 기준 장면을 남긴다. 이어서 P3 구현과 P4 사전 분석을 진행한다.

## 1회차 Max

**2026-12-26 · 설계 완료.** [1회차 프롬프트](prompt.ko.md#1회차-max)에 따라 [설계와 실행 가능한 기대값](development.ko.md#1회차-결정)을 정했다. `feat/modeling-03`의 `2bf91548`에서 시작했고 미커밋 변경은 없었다. `a17a7963` 이후 `packages, examples, tests, package.json`의 차이가 없어 P1 정상 원본과 [P2-01 반례](p2-analysis.ko.md)를 유지했다. Node.js 24.18.0에서 CPU·기록 장치·기존 화면 파일을 사용했다.

### 결정과 검산 결과

| 대상 | 입력과 기대 | 기존 엔진에서 관측한 결과와 남은 검증 |
| --- | --- | --- |
| [P2~P4 공통](model-contract.ko.md) | 원본 v1을 유지하고 원형과 배치를 분리한다. 현재 소유자·세대·화면이 맞아야 편집을 허용한다. | [같은 판의 draw0](verification/contract-identity.test.mts)이 전체에서는 m0, 오른쪽에서는 m4다. 기본 원형 1개로 1,024개 배치가 되며 원본 1,025호출은 거부된다. 새 정의 묶음의 두 연결은 설계 단계다. |
| [P2-A](p2-design.ko.md#p2-a-구역에서-같은-장소를-고르는-법) | 시드 42·43에서 전체·좌우·우좌 모두 `0,2,3,5,7`이며 4는 3과 0.25 m 차이로 탈락한다. | [기존 Collection 식](verification/p2-selection.test.mts)과 일치한다. 좌우가 독립적으로 확정하면 4까지 남는다. 연쇄 충돌은 여섯 순서가 모두 `2,10`이다. |
| [P2-B](p2-sampling.ko.md) | 각 바닥의 네 점에서 마모가 모두 0.5였다가 `0.75, 0.8625, 0.3, 0.1875`로 바뀐다. A의 흠집은 유지한다. | [키·가중치·변환·CPU 식과 중심 광선](verification/p2-samples.test.mts)이 고정표와 일치한다. 두 API × 두 시드의 기대값 256행을 생성했다. 실제 셰이더 값과 장면 가림은 미측정이다. |
| [P2-C](p2-design.ko.md#p2-c-경계-양쪽의-속성과-투영) | 같은 위치의 두 코너에서 서로 다른 UV·접선을 유지한다. 정상 투영의 누락은 0/4, 불량은 1/2이다. | [이음새](p2-corners.probe.mts)와 [광선 검산](verification/p2-transfer.test.mts)이 일치한다. 불량 덮개 XZ `(4.8,2.8)`에는 대응이 없다. |
| P2-D | 낮은 예산에서 장식 `0,2`만 재질로 바꾼다. 관통부와 게임 부착점은 두 예산 모두 유지한다. | [상자 네 개](verification/p2-transfer.test.mts)로 관통부 안팎을 구별했다. [기존 축소](p2-detail.probe.mts)에서 중심을 막는 결과와 부착 하나가 누락된 결과는 거부 대상으로 정했다. |
| [P3-A·C·D](p3-publication.ko.md) | 입력 두 종류 모두 2 → 3이다. 고정 +Y는 다른 한 면으로 옮겨갈 수 없다. 무효 요청과 취소 이후의 오래된 게시를 허용하지 않는다. | [혼합 경로](operations.probe.mts)는 두 번 모두 2를 반환했다. [전체 입력](verification/p3-publication.test.mts)은 3이며 `model.retargeted`, 동기 편집 충돌·복원과 두 세대 격리를 확인했다. [게시 9건](p3-publication.ko.md#아홉-가지-판정)의 비동기 통합은 남아 있다. |
| [P3-B·E](p3-comparison.ko.md) | 에셋별 30건 뒤 원래 판의 형상으로 돌아온다. 조종석의 간극 0.25 m는 허용하고 누락·간극 미달·간섭을 구별한다. | [최소 입력](verification/p3-comparison.test.mts)에서 위치·돌출과 이웃 유지, 간섭 네 사례가 일치했다. 60행은 실기 입력이다. 실제 부분 계산·LOD·GLB 출력과 비용을 검증하지 않았다. |

### 1회차 재현

```sh
git diff --stat a17a7963..2bf91548 -- packages examples tests package.json
node --import tsx packages/cli/src/main.ts find guide '모델링'
node --import tsx packages/cli/src/main.ts describe guide 'presentation/modeling#2'
node --import tsx packages/cli/src/main.ts describe api openModelSession,editModelSource,jitteredGrid,materializeModel,pickModelFace --module modeling
node --import tsx docs/features/procedural-modeling/operations.probe.mts
node --import tsx docs/features/procedural-modeling/verification/p2-reference.mts | wc -l
node --import tsx docs/features/procedural-modeling/verification/p3-reference.mts | wc -l
node --import tsx --test docs/features/procedural-modeling/verification/*.test.mts
node --import tsx --test --test-concurrency=3 \
  docs/features/procedural-modeling/verification/{*.test.mts,p1.test.mjs} \
  docs/features/procedural-modeling/p2-*.probe.mts \
  tests/modeling-*.test.ts tests/{operation-domains,operation-partition,operation-execution,execution-clock,multi-world-execution,composition-field-surface,composition-field-batch}.test.ts \
  packages/rendering/tests/{field,material,geometry,scene-pack,scene-meshes,integration,model,source-contract,scene-gltf}.test.ts packages/editor/tests/edit.test.ts
node_modules/.bin/tsc --ignoreConfig --noEmit --target es2023 --module esnext --moduleResolution bundler --types node,vite/client --skipLibCheck --strict --lib esnext,dom,dom.iterable --allowImportingTsExtensions --noUnusedLocals --noUnusedParameters --resolveJsonModule docs/features/procedural-modeling/verification/*.mts docs/features/procedural-modeling/p2-*.mts
node_modules/.bin/prettier --check docs/features/procedural-modeling/verification/*.mts
```

**새 검산 14건 통과.** 이를 포함한 관련 시험 **230건 통과, 실패·건너뜀 0건**이다. 엄격 타입 검사와 서식 검사도 통과했다. `operations.probe.mts`의 `STALE` 두 건은 기존 혼합 경로의 반례다. 2회차 비교기가 이 오답을 받아들이면 실패다.

### 2회차 인계

- **[2회차 Ultra](prompt.ko.md#2회차-ultra).** [B01](../../../examples/procedural-modeling/crate.ts)과 [B03 바닥](p2-input.mts)에서 시작한다. P2-A~D를 제품에 연결하고 B03 복도 전체와 카메라·CPU 값·두 판독기를 준비한다. 새 원본 호출은 공개 정의와 연결기에서 함께 검증한다. P3은 전체 계산과 비교기, 최소 입력을 만든다. 부분 경로 채택과 도구 통합은 4회차에 판정한다.
- **측정 한도.** 3회차 [P2 실기](development.ko.md#p2-측정) 0/4회, 7회차 [P3 실기](development.ko.md#p3-측정) 0/8회, [P4 CPU](development.ko.md#p4-측정) 0/6회다. 제품 구현과 새 실기 측정은 이번 회차에서 진행하지 않았다. [장치 중단 조건](development.ko.md#persistent-완료와-중단)을 유지한다.
- **P4.** 원본·변환·선택·손실·게시 계약만 적용한다. 거리장·추출·조각·변형의 고유 결정은 4회차 사전 분석 뒤 5회차 Max로 계획했다. 이 결정은 [통합 설계](architecture.ko.md)에서 마쳤다.

## 2회차 Ultra

**2026-12-26 · [2회차 구현](prompt.ko.md#2회차-ultra) 통과.** `feat/modeling-03`의 깨끗한 `d093cdfd`에서 시작했다. `23fc88e2`까지의 코드와 자료를 Node.js 24.18.0, CPU, 렌더링 기록 장치에서 확인했다. 관련 자동 시험 **653건 통과, 실패·건너뜀 0건**이다. P2 실기는 **0/4회**, P3 성능 측정은 **0/120쌍**이다.

### P2 구현과 판정

[공개 모델링 API](../../../packages/engine/src/modeling/index.ts)와 [사용 예](../../guides/presentation/modeling.ko.md#한-면을-칠하고-같은-부품을-반복-배치하기)를 갱신했다. `modeling.source` v1과 `workshop@1`을 유지한다. `workshop@2`에서 `faces.attribute@1`은 선택한 면에 역할과 재질을 붙이고 `part.instances@1`은 기존 Operation 문서의 결과를 안정된 장소 경로로 배치한다. [소유자·역할 시험](../../../tests/modeling-authoring2-faces.test.ts)과 [직렬화·중첩·상한 시험](../../../tests/modeling-authoring2-instances.test.ts)에서 다른 원본의 선택, 중복 주소와 잘못된 변환을 거부했다.

| 시험 | 입력과 기대 | 관측과 첫 차이 |
| --- | --- | --- |
| P2-A | [복도 8모듈](../../../examples/procedural-modeling/corridor.ts)에서 시드 42·43 각각 전체와 두 분할 순서를 비교했다. | [기존 Collection 식으로 전체 후보를 판정](../../../packages/engine/src/modeling/distribution.ts)했다. 두 시드 모두 `m0, m2, m3, m5, m7`이 남았다. `m1`은 허용 밖, `m6`은 금지, `m4`는 `m3`과 0.25 m여서 최소 0.50 m에 미달했다. [같은 시드의 배치·표현·원본·표시 차이](../../../tests/modeling-corridor.test.ts)는 0건이다. [불완전한 구역과 중복](../../../tests/modeling-distribution.test.ts)을 거부했다. |
| P2-B | [공간 필드와 도장·금속·먼지](../../../examples/procedural-modeling/p2-style.ts)를 B01과 B03에 적용했다. 월드 마모와 로컬 흠집을 서로 다른 좌표로 계산했다. | [제품 CPU 표본 128개](verification/p2/cpu.jsonl)를 [두 API의 기대값 256행](verification/p2-reference.mts)과 대조했다. 불일치가 없다. `m0/A`의 마모는 0.5 → 0.75, 흠집은 1 → 1이다. [가림·차트 누락·UV 변경](../../../tests/modeling-p2-samples.test.ts)과 [빈 기록 장치·잘못된 깊이·다른 판](../../../tests/modeling-p2-render-reader.test.ts)을 검출했다. |
| P2-C | [덮개와 측벽](p2-corners.probe.mts)이 공유하는 정점 한 개에서 두 코너를 확인했다. [법선 투영](../../../packages/engine/src/modeling/transfer.ts)은 허용한 면·재질·방향과 거리로 제한했다. | 첫 통합에서 이전 분석의 기대값 두 건이 달랐다. `pickModelFace`에 역할이 추가됐고 `cover`를 `replacement`로 바꾸면 같은 면의 역할도 바뀌었다. 면 키·재질 유지까지 검증하도록 갱신했다. [투영 회귀](../../../tests/modeling-transfer.test.ts)는 4개 지점과 32 × 16 표본 512개가 모두 맞았다. 넓은 판의 `(0.98, 1/30)`은 두 개 중 유일한 누락으로 필수 투영을 거부했다. |
| P2-D | [예산 전환과 개구부 검사](../../../examples/procedural-modeling/p2-preservation.ts)를 실행했다. | B03은 높은 예산에서 체결부 5개를 더해 37개를 배치했다. 낮은 예산에서는 `m0, m2`에 재질 자국을 남기고 3개는 예산으로 생략했다. 두 자세 모두 충돌체 8개와 부착 7쌍이 같다. B01의 64 → 26 삼각형 후보는 중심 광선에 접촉 높이 −6, −2 m가 생겨 거부했다. 원래 개구부와 충돌체는 13개 광선에서 일치한다. [B02 부착 11쌍·간극 36건](../../../tests/modeling-p2-preservation.test.ts) 중 모터 연결을 뺀 입력도 거부했다. |

[저장한 여덟 원본과 그리기 데이터](verification/p2/frames.jsonl)를 [빌드한 SDK](verification/p2-sdk.test.mjs)로 다시 열었다. CLI는 B03 높은 예산에서 배치 37개·원형 4개, B01에서 배치 3개·원형 3개를 보고했다. 복도 체결부의 회전 단면과 표면은 예제에서 적용한다. [양쪽 기록 장치](../../../tests/modeling-p2-render.test.ts)에서 8 × 4 선형 표본과 1280 × 720 면 ID·깊이 읽기 명령을 검사했다. 두 브라우저 진입점은 esbuild로 번들만 확인했다.

### P3 비교 기반과 판정

- **P3-A** · [혼합 입력의 두 갱신 순서](../../../examples/procedural-modeling/p3-updates.ts) 모두 면 6개와 길이 12 → 18에서 승인한 전체 입력은 2 → 3이었다. 단일 표의 역할 집계는 6 → 6과 6 → 5로 맞았다. 기존 혼합 경로는 두 번 모두 2를 유지했다. [비교기](../../../packages/engine/src/modeling/comparison.ts)가 `facts.width[0]`에서 기대 3 m와 실제 2 m를 구분했다. 전체 입력이 없으면 보류하며, 같은 개수의 다른 면은 고정 선택에서 거부하고 조건 선택에서 다시 찾는다.
- **P3-B·E** · [B04·B05 편집](p3-replay.ko.md#같은-입력으로-60건-비교하기)을 독립 프로세스 두 개로 전체 계산해 60건 모두 일치했다. B04는 공유 원형 하나에 1,024개를 배치하고 하나만 돌출할 때 원형이 둘이 됐다. B05는 조종석 누락과 빈 필수 장식 영역을 구분했다. 상세 메시 외의 직접 선택은 거부했다. 기존 GLB의 원본 키와 손실을 확인했다.
- **P3-C·D** · [게시 9건의 범위와 결과](p3-replay.ko.md#게시-9건의-관측-범위)에 현재 연결한 실행·자원·장면 패킹·파일 경로를 기록했다. [회귀 시험](../../../tests/modeling-p3-publication.test.ts)에서 9번이 먼저 완료되면 8번은 한 번 폐기됐다. 두 소유자의 편집, 저장 충돌, 취소·재개방과 최종 반납을 확인했다. 장치 실패는 주입했고 화면 판은 CPU에서 준비한 후보까지만 추적했다.

### 2회차 재현

[복도 원본·두 자세·표본 비교 명령](p2-replay.ko.md#브라우저-없이-재생하기)과 [P3 비교 명령](p3-replay.ko.md#같은-입력으로-60건-비교하기)을 실행했다. 두 JSONL은 새 프로세스의 출력과 바이트 단위로 일치했다. 다음은 같은 워크트리 루트에서 실행한 통합 검사다.

```sh
npm run build:core
npm run check
for area in packages/{cli,rendering,scene,editor} examples/procedural-modeling; do
  echo $area
  node_modules/.bin/tsc -p "$area/tsconfig.json" --noEmit || exit
done
node --import tsx packages/cli/src/main.ts find guide '한 면을 칠하고'
node --import tsx packages/cli/src/main.ts describe api workshopV2,resolveModelSites,projectModelSurface,readModelInputs,observeModel,compareModelEvaluations --module modeling
node --import tsx packages/cli/src/main.ts export document-type modelSource --json
node --import tsx docs/features/procedural-modeling/operations.probe.mts
node --import tsx --test --test-concurrency=4 \
  tests/{modeling,scene,execution-clock,multi-world-execution,composition-entity-language,testing-calculation,composition-units,composition-writing,composition-rig,composition-rig-review,composition-field-surface,composition-field-batch,composition-plugins,composition-semantics,composition-history,composition-inspector,composition-feature-source,context-transaction}.test.ts \
  tests/operation*.test.ts tests/modeling-*.test.ts tests/composition-schema-set.test.ts \
  packages/rendering/tests/{field,material,geometry,scene-pack,scene-gltf,scene-meshes,integration,source,source-contract,document,model}.test.ts \
  packages/editor/tests/*.test.ts packages/cli/tests/{language,schema-language,modeling}.test.ts \
  examples/foxglove/models.test.ts examples/procedural-modeling/measure.test.ts \
  docs/features/procedural-modeling/{authoring,geometry,proposal-v2,p2-*}.probe.mts \
  docs/features/procedural-modeling/verification/{*.test.mts,p1.test.mjs,p2-sdk.test.mjs}
```

**통과한 검사.** 코어 빌드, 루트 및 위 다섯 경로의 타입 검사, CLI의 가이드·여섯 API 조회와 [기존 스키마](../../schemas/modelSource.schema.json) 일치, 자동 시험 653건이 통과했다. `operations.probe.mts`가 출력한 `STALE` 두 건은 P3-A의 오답 검출 입력이다.

**별도 검사 실패.** `npm run --silent check:public-api`에서 기준 커밋은 119건, [공개 항목 분류](../declaration-api/public-api.json) 갱신 뒤에는 51건이 남았다. 남은 행은 모두 `d093cdfd`의 목록에 있었고 모델링 항목과 신규 오류는 0건이다. 첫 행은 `everlight-engine/execution` 진입점 미분류다. 코어 빌드의 기존 `@everlight/compose#aggregation` 색인 경고도 남는다.

### 3회차와 4회차 인계

[3회차 Persistent](prompt.ko.md#3회차-persistent)는 [실기 명령과 장부](p2-replay.ko.md#3회차에만-실기-실행하기)를 사용한다. 2회차 종료 시점에는 실기 빌드와 출력 루트를 정하기 전이었고 네 조합 모두 남아 있었다. 중복 평가가 재현될 때만 첫 시도 전에 개선안 하나를 한 번 대조한다. 같은 빌드와 장부에서 한 장치씩 실행한다. 4회 소진 또는 장치 이상·잠금 충돌·시간 초과·응답 중단 시 즉시 중단하고 자동 재시도하지 않는다. 실기 오차와 화면은 [3회차 결과](#p2-04-실기-결과)에 남겼다.

당시 예정한 4회차 Ultra는 실기 원자료를 독립 검산하고 [전체 계산과 후보 비교](p3-replay.ko.md)에 부분 계산을 연결한다. 실제 편집기·도구 간 게시, 업로드 바이트, LOD 상세 재선택과 B04·B05 GLB 내보내기·재입력은 이 회차의 후속 작업이다.

## 3회차 Persistent

**2026-12-26 · 시작 조건.** `feat/modeling-03`의 `c0e034bb`에서 시작했다. `git status --short --untracked-files=all`은 비어 있었다. [3회차 프롬프트](prompt.ko.md#3회차-persistent)와 [장치 지침](development.ko.md#persistent-완료와-중단)을 따른다. 2회차에서 사용한 실기는 0/4회다. 고정 출력 루트는 `/Users/danghamo/.codex/visualizations/2026/12/26/01a2b170-e142-70d0-9967-1b8b3be5daa6/modeling-round-3`이며 기존 장부가 없다. 실행 폴더는 그 아래 `p2/<api>-<seed>`다.

### P2-04 측정 전 대조 조건

- Node.js 24.18.0에서 [사전 검사](p2-replay.ko.md#브라우저-없이-재생하기)를 실행했다. 코어 빌드가 끝났고 기존 `@everlight/compose#aggregation` 경고가 남았다. SDK 1건과 CPU·기록 장치 21건이 통과했다. `--frames`와 `--cpu` 출력이 각각 저장한 8개 구성과 128개 표본에 바이트 단위로 일치했다. B01 개구부와 B02 부착 손실 후보를 거부했고 B03 충돌체·부착은 네 입력에서 유지됐다.
- `node --import tsx docs/features/procedural-modeling/verification/p2-profile.mts`로 V8의 함수 호출 수를 세었다. [기준 원자료](verification/p2/before.jsonl)의 각 행은 두 시드와 두 자세를 포함한 네 장면이다. 높은 예산의 CPU와 GLSL·WGSL 기록 장치에서 각각 `placePart` 276회, `basePart` 28회, `boxSolid` 20회였다. 한 장면의 배치는 37개인데 69회 계산한다. [복도 생성](../../../examples/procedural-modeling/corridor.ts)에서 장식할 면을 구한 뒤 바닥·프레임·조명 배치 32개를 다시 열기 때문이다. 낮은 예산에서도 32개를 64회 계산한다.
- **한 가지 후보만 한 번 대조한다.** 첫 평가의 복도 본체를 재사용하고 독립된 체결부 선언만 따로 평가한다. 같은 과정의 `placePart`가 한 건 이상 줄고 CPU의 원본·배치·형상·충돌·표면·카메라·선택·표본과 기록 장치의 입력·명령·업로드 바이트·판독 결과가 모두 같아야 채택한다. 계측값은 호출 수다. 벽시계 시간이나 실제 GPU 가속률은 이 대조에서 측정하지 않는다.

### P2-04 개선안 채택

[기준](verification/p2/before.jsonl)과 [후보](verification/p2/after.jsonl)를 같은 계측 명령으로 각각 한 번 실행했다. 시드 42·43에 자세 0·1을 적용한 합계다. `placePart`는 배치 객체 생성, `basePart`는 원형 선언 평가, `boxSolid`는 상자 위상 생성 횟수다.

| 경로 | 배치 | 원형 | 상자 위상 | 표시 메시 전개 |
| --- | --- | --- | --- | --- |
| CPU 높은 예산 | 276 → 148 | 28 → 16 | 20 → 16 | 4 → 4 |
| CPU 낮은 예산 | 256 → 128 | 24 → 12 | 16 → 12 | 4 → 4 |
| GLSL 기록 장치 | 276 → 148 | 28 → 16 | 20 → 16 | 4 → 4 |
| WGSL 기록 장치 | 276 → 148 | 28 → 16 | 20 → 16 | 4 → 4 |

네 행의 `output`이 각각 일치했다. 기록 장치의 시드별 두 자세 쓰기 합계도 GLSL 49,092바이트, WGSL 48,576바이트로 같았다. 높은 예산에서 장면당 배치가 69회에서 37회로, 낮은 예산에서 64회에서 32회로 줄었다. **본체 재사용을 채택했다.** 첫 평가에 쓴 바닥을 충돌체와 장식에 함께 넘기고, 체결부에 의존하는 별도 입력은 모두 해당 선언 안에 둔다. 저장할 때는 다시 한 원본으로 합친다. [회귀 시험](../../../tests/modeling-corridor.test.ts)에서 여덟 원본 전체를 다시 열어 배치·형상과 원형 공유를 확인했다.

```sh
node --test docs/features/procedural-modeling/verification/p2-sdk.test.mjs
node --import tsx --test --test-concurrency=2 tests/modeling-*.test.ts tests/modeling.test.ts examples/procedural-modeling/measure.test.ts docs/features/procedural-modeling/{p2-*.probe.mts,verification/p2-*.test.mts}
npm run check
node_modules/.bin/tsc -p examples/procedural-modeling/tsconfig.json --noEmit
```

SDK 1건과 관련 시험 120건이 모두 통과했고 두 저장 파일도 다시 일치했다. 루트와 예제 타입 검사, 두 브라우저 진입점 번들 검사도 통과했다. 기록 장치에서 얻은 WGSL 19개는 Naga 29.0.0에서 검증했다. 실제 장치의 출력은 아래 실기에서 판정한다.

**사전 점검.** 13:41 UTC에 다른 측정 작업 `paired-v2.mjs`가 공유 잠금을 보유하고 있었다. 소유자 PID 98478, 잠금 시작 시각 13:38:13 UTC다. 실행 폴더 예약·잠금 획득·브라우저 시작 전이라 B03 시도 횟수는 0회다. 다른 작업이 직접 잠금을 반납하고 프로세스가 종료된 것을 확인할 때까지 실기를 시작하지 않는다.

### P2-04 실기 결과

**2026-12-27 KST · 4회 모두 완료, 256/256개 통과, 남은 횟수 0회.** 측정 빌드는 `88f86f7698759392c019aadd1dd7e24265f187d4`로 고정했다. Apple M1 Max 32 GB, macOS 26.2, Node.js 24.18.0, Playwright 1.66.0, Chrome 159.0.8154.113에서 실행했다. WebGL 2는 ANGLE Metal Renderer Apple M1 Max, WebGPU는 `apple metal-3`를 보고했다. [높은 예산의 고정 카메라](p2-sampling.ko.md#표본값과-가림을-따로-확인한다)는 월드 (40, 52, 3) m에서 아래를 보고 1280 × 720으로 출력했다.

앞선 두 작업(PID 98478, 62192)이 종료되고 공유 잠금이 사라진 뒤 시작했다. [측정 명령](p2-replay.ko.md#3회차에만-실기-실행하기)에 아래 순서로 API와 시드를 넣었다. 매번 기존 프로세스와 잠금을 확인하고 배타 잠금 안에서 한 조합만 실행했다. 소형 검사 25초, 장면 시작 55초, 프레임 15초의 상한을 지켰다. 잠금 충돌·시간 초과·장치 손실·응답 중단·재시도는 없었다. 마지막 보고서 저장과 잠금 반납 뒤 프로세스 검사에서 한 차례 보인 PID 66925는 즉시 조회했을 때 이미 종료됐고 잠금과 실행 중인 작업이 없었다.

| 원자료 | 시작 시각(12월 26일 UTC) | 표본 | 자세 0 · 프레임 0 · 표시 0 | 자세 1 · 프레임 1 · 표시 1 | 남은 횟수 |
| --- | --- | --- | --- | --- | --- |
| [WebGL 2 · 42](measurements/b03/webgl2-42/report.json) | 15:33:12.309 | 64/64 | [이동 전](measurements/b03/webgl2-42/pose-0.png) | [이동 후](measurements/b03/webgl2-42/pose-1.png) | 3 |
| [WebGL 2 · 43](measurements/b03/webgl2-43/report.json) | 15:33:43.628 | 64/64 | [이동 전](measurements/b03/webgl2-43/pose-0.png) | [이동 후](measurements/b03/webgl2-43/pose-1.png) | 2 |
| [WebGPU · 42](measurements/b03/webgpu-42/report.json) | 15:34:06.426 | 64/64 | [이동 전](measurements/b03/webgpu-42/pose-0.png) | [이동 후](measurements/b03/webgpu-42/pose-1.png) | 1 |
| [WebGPU · 43](measurements/b03/webgpu-43/report.json) | 15:34:45.457 | 64/64 | [이동 전](measurements/b03/webgpu-43/pose-0.png) | [이동 후](measurements/b03/webgpu-43/pose-1.png) | 0 |

**선형 값과 가림.** 시드별 8모듈 × 4점 × 2자세를 두 API에서 읽었다. 각 보고서의 `stats`(64개)와 마지막 보고서의 `overall`(256개)에서 성분별 평균·최대 절대 오차가 각각 같았다. 아래 첫 최악 키 앞에 해당 `API/시드/`를 붙인다. 전체의 첫 키는 `webgl2/42/`로 시작한다. 동점은 기록 순서대로 골랐다. 픽셀은 좌상단이 원점이다.

| 조명 전 성분 | CPU 대비 평균 | 최대 | 한도 | 첫 최악 키 · 픽셀 | CPU → GPU |
| --- | --- | --- | --- | --- | --- |
| 월드 마모 | 2.9802322346 × 10⁻⁹ | 1.1920928911 × 10⁻⁸ | 1/255 | `1/m0/B` · (150, 368) | 0.8625 → 0.862500011920929 |
| 로컬 흠집 | 0 | 0 | 1/255 | `0/m0/A` · (92, 381) | 1 → 1 |
| U | 9.6857547538 × 10⁻⁹ | 1.1920928966 × 10⁻⁸ | 10⁻⁵ | `0/m0/D` · (107, 327) | 0.3 → 0.30000001192092896 |
| V | 0 | 0 | 10⁻⁵ | `0/m0/A` · (92, 381) | 0.25 → 0.25 |

- **P2-A.** [전체·왼쪽 우선·오른쪽 우선](../../../tests/modeling-corridor.test.ts)에서 같은 시드의 배치·원본·표시 차이가 0건이었다. 경계의 `m4`는 `m3`에서 0.25 m 떨어져 최소 간격 0.50 m에 미달하므로 제외됐다.
- **P2-B.** `m0/A`의 월드 위치가 (2, 2, 4.5) m에서 (2, 3, 3) m로 바뀌면서 마모가 0.5에서 0.75로 변했다. `["plate","face","+Y"]`의 같은 세 코너와 가중치에서 UV는 (0.2, 0.25), 흠집은 1로 유지됐다. 모든 모듈에서 두 자세 모두 A만 0.5 이상이었다. 흠집 이동과 소유자 불일치는 0건이었다. 표시 삼각형과 픽셀 중심 광선의 역깊이 최대 오차는 3.42961122 × 10⁻⁹로 한도 10⁻⁶ 이내였다.
- **P2-C.** 실기 256개와 [정상 투영 32 × 16개](../../../tests/modeling-transfer.test.ts)에서 필수 UV 누락이 없었다. 넓은 판의 반례는 (0.98, 1/30) 한 곳이 누락돼 예상대로 거부됐다.
- **P2-D.** [CPU 예산 전환](../../../tests/modeling-p2-preservation.test.ts)에서 두 시드·두 자세의 B03 충돌체 8개와 부착 7쌍을 보존했다. B01의 구멍을 막거나 B02의 모터 부착을 잃는 후보는 거부했다. 낮은 예산과 B01·B02에는 이번 실기 수치를 적용하지 않는다.

**표시 화면 비교.** 같은 시드·자세의 두 API 사이에서 네 선형 성분이 다른 표본은 0개였다. [렌더링 도구](../../../packages/rendering/tools/images.ts#L47)로 최종 PNG의 RGB 8비트 값도 따로 비교했다. 시드 42와 43 모두 아래와 같았다. 한 픽셀의 여러 성분이 달라도 한 번만 센다. 이 비교는 참고용이며 선형 표본의 합격 기준에 영향을 주지 않는다.

| 자세 | 다른 픽셀 / 전체 | 채널 평균 절대 차이 | p99 / 최대 | 첫 최대 위치 · 채널 | WebGL 2 → WebGPU |
| --- | --- | --- | --- | --- | --- |
| 이동 전 | 5 / 921,600 | 0.00000180845 | 0 / 1 | (715, 317) · B | 116 → 115 |
| 이동 후 | 9 / 921,600 | 0.00000397859 | 0 / 1 | (231, 304) · B | 61 → 62 |

### 통합 구현에 넘길 실기 자료

매회 [검사기](measurements/b03-check.mjs)로 완료된 1·2·3·4회분을 누적 확인했다. 보고서 4개와 원본 PNG 8개를 `b7db87b3`에 보존하고 외부 출력과 바이트 단위로 대조했다. `0a1deda7`에서 PNG 간 비교를 추가했다. [오프라인 시험](measurements/b03-check.test.mjs) 두 건이 통과했다. 복사본에 넣은 표시 버전 오류, 표본 누락, 다른 소유자, 깊이 불일치, 화면 해시 교체를 모두 검출했다.

[03 Ultra](prompt.ko.md#03-ultra-통합-구현)는 [저장 자료 확인법](p2-replay.ko.md#실기-원자료-확인하기)과 [표본 정의](p2-sampling.ko.md)를 사용한다. `inputs`, `frames[].rows`의 원본 키·코너·가중치와 측정값에서 새 프로세스로 독립 판정한다. **P2-04는 4/4회 소진했으므로 추가 측정하지 않는다.** P2-05의 독립 화면 확인과 P3 기준 확정은 통합 구현에서 진행한다. 추가 최적화와 시간 성능 측정은 이번 회차에서 진행하지 않는다.

## 통합 설계와 재개 지점

**2026-12-27 · 설계 완료, 제품 통합은 미실행.** `feat/modeling-03`의 `17338257`에서 시작했다. `main`의 `8368ed77`에 있던 피처 단위 개발 규칙과 해당 이력을 `13258d67`로 동기화했다. [P3와 P4 통합 설계](architecture.ko.md), [거리장·표면](p4-volume.ko.md), [조각·변형](p4-deform.ko.md)과 [기대값 검산](verification/p4-reference.test.mts)은 `5197cf50`에 있다. 기존 정의와 실제 지원 경계는 CLI의 모델링 목록과 원본·평가·리그·장면 코드를 대조했다.

| 검산 | 결과와 적용 범위 |
| --- | --- |
| 기존 편집·형상·비교 시험 | 32건 통과. 별도 프로세스의 전체 계산끼리 B04·B05 60건 일치. 실제 부분 계산, 장치 업로드와 GLB 출력은 03에 남았다. |
| P4 사전 검산 | 6건 통과. 평면 입력과 높이 질의의 차이, 열린 면, 거리 부호와 실제 거리, 조각 변위, 정점과 경계, 현행 리그와 잎 중심의 투영을 확인했다. 첫 실행에서 오류 객체의 전체 필드를 비교해 실패한 시험을 오류 종류·코드·경로를 확인하도록 바로잡았다. |
| 이번 변경 범위 | 설계 문서와 검산 자료다. 제품 코드·이전 원자료는 변경하지 않았다. 새 표면 추출·스키닝 구현과 장치 성능을 검증한 결과는 없다. |

기존 워크트리 루트, Node.js 24.18.0에서 실행했다.

```sh
node --import tsx --test --test-concurrency=3 tests/modeling-p3-*.test.ts tests/modeling-{session,context,reference}.test.ts docs/features/procedural-modeling/verification/{p3-*.test,contract-identity.test}.mts packages/editor/tests/edit.test.ts
node --import tsx examples/procedural-modeling/p3-replay.ts --full | node --import tsx examples/procedural-modeling/p3-replay.ts --compare /dev/stdin
node --import tsx --test docs/features/procedural-modeling/verification/p4-reference.test.mts
```

**재개.** [03 Ultra](prompt.ko.md#03-ultra-통합-구현)는 B03 저장 자료의 독립 검산과 병행해 P3의 첫 부분 계산 및 P4의 두 형상 경로를 시작한다. 24개 인수 항목을 통합하고 [04 Persistent](prompt.ko.md#04-persistent-측정과-개선)에 같은 빌드로 실행할 계측 명령을 넘긴다. B01 6/6회, B03 4/4회, P3 0/8회, P4 0/6회다. 이번 설계에서 실기·격자 성능 측정·개선 시도는 0회다.

## 03 Ultra 통합 구현

2026-12-27, `feat/modeling-03`의 기준은 `75fdb2d7`이다. 시작 시 변경 파일은 없었다. 제품과 실기 기준은 `fce68694`, 장치 증거와 검산기는 `d959e645`, 가이드·재생 자료는 `f5d2cfe6`에 있다. Apple M1 Max, macOS 26.2 arm64, Darwin 25.2.0, Node.js 24.18.0에서 확인했다. [정확한 입력과 재생 명령](p34-replay.ko.md) · [최초 실패](verification/p34/stopped/split/report.json) · [WebGL 2](verification/p34/webgl2/report.json) · [WebGPU](verification/p34/webgpu/report.json)

### 기능 판정 24항목

아래 표는 [개발 계획](development.ko.md)의 기능 판정이다. P0·P1은 앞선 실기와 교차 검증을 재사용하고 공통 경로 회귀를 다시 실행했다. P2는 저장된 장치 자료를 독립 검산했다. P3·P4의 비용과 성능 채택 판정은 04에 남아 있다.

| 시험 | 입력과 통과 근거 |
| --- | --- |
| P0-A | JSON·YAML, 호출 순서 변경, 공통 폭 8 → 10 m, 중복·누락·순환과 이전 판 유지. [SDK·선언 시험](../../../tests/modeling-source.test.ts) |
| P0-B | 상자 8점·12변·6면, 로컬·월드 윗면과 회전 후 면적 60 → 24 m². [P0 검산](verification/p0.test.mjs) |
| P0-C | 정상 원판과 폭 0을 구분해 `innerRadius`에서 거절한다. 퇴화면·열린 면과 문서 형식 검사를 구분한다. [CLI 대조](authoring.probe.mts) |
| P0-D | 1,000 cm → 10 m, 단위·공간·주기와 중복 키, 빈 필수 선택을 검사했다. [입력 기준](verification/inputs.test.ts) |
| P0-E | 기존 모델·glTF·GLB·변환의 24개 삼각형과 선택, 반사·비균일 확대·전단, 손실을 대조했다. [기존 화면과 판정](#p0-05-교차-검증) |
| P1-A | 좁힘 0.2 m·돌출 0.5 m, 최대 Y 2.5 m, 부피 266.88과 262.362666… m³. [형상 시험](verification/p1.test.mjs) |
| P1-B | 공통 폭과 왼쪽만의 돌출을 분리하고 되돌리기·저장·복원 후 부모 키와 코너 UV를 확인했다. [에디터 화면](verification/p34/editor.png) |
| P1-C | 사라진 면, 여러 면, 같은 개수의 다른 면, 소유자·판 불일치, 붕괴를 거절하고 정상 판을 유지했다. [원본 편집](../../../tests/modeling-edit.test.ts) |
| P1-D | B01 관통 구멍, 합·교·차집합 부피 18·2·14 m³와 부착을 재검산했다. [조립 시험](../../../tests/modeling-assembly-boolean.test.ts) |
| P1-E | B02 회전체·배관·체결부 8개, 지지면과 부착·간극 및 국소 변경의 키를 대조했다. [P1 대조](#p1-05-교차-검증) |
| P2-A | 8개 모듈의 전체·구역별 실행과 순서 변경, 금지 위치·중복·간격 위반 및 누락을 검사했다. [배치 시험](../../../tests/modeling-distribution.test.ts) |
| P2-B | 시드 42·43, 정지·이동에서 월드 마모와 로컬 흠집을 계산했다. [장치 4회분](measurements/b03)의 256개 표본과 8장 해시를 별도 프로세스에서 확인했다. |
| P2-C | UV 이음새·누락·접선, 삼각형 키·보간·깊이와 선형 성분을 대조했다. B01 정지·이동·이음새 6쌍은 RGB8 최대 오차 1 이내였다. [독립 검산기](verification/p2-independent.test.mjs) |
| P2-D | 높은 예산 37개와 낮은 예산 32개에서 개구부·부착·충돌 유지 및 생략 원인을 검사했다. [복도](../../../tests/modeling-corridor.test.ts) · [빌드 SDK](verification/p2-sdk.test.mjs) |
| P3-A | 면 6개와 길이 12 → 18에서 폭 2 → 3. 승인된 시점에 2를 재제출하면 `model.inputValue`로 거절했다. 선택 수가 5로 같아도 바뀐 키를 구별했다. [세 이력](verification/p34/inputs.jsonl) |
| P3-B | 1,024개 배치와 우주선의 [편집 60건](verification/p34/partial.json) 전체·부분 일치. 상세 재선택과 생략된 부품을 분리했다. 색·이동은 기하 쓰기 0, 개별 돌출은 6,480바이트였다. [두 장치 검산](verification/p34-frames.test.mts) |
| P3-C | [9가지 경우](p3-replay.ko.md#게시-9건의-관측-범위), 두 월드·역순 완료·취소·장치 실패·파일 충돌·재개방·마지막 반납을 대조했다. [문서 시험](../../../tests/modeling-document.test.ts) · [비동기 재생 5건](verification/p34/publication.jsonl) |
| P3-D | [브라우저](verification/p34/editor.png)에서 오른쪽 +Y 면을 선택해 폭 10 → 8 → 10 m, 부피 240 → 192 → 240 m³를 확인했다. CLI와 구조화 요청은 같은 인수·영향 범위와 충돌 조건을 쓴다. [CLI](../../../packages/cli/tests/modeling-edit.test.ts) |
| P3-E | 조종석 누락·간섭·빈 장식 구역을 거절했다. [GLB 4개](verification/p34/glb.jsonl)의 좌표·방향·UV·재질 최대 성분 오차 0. JSON·YAML 프로젝트 8개를 다시 열어 4번 편집까지 확인했다. |
| P4-A | 단위 구 X 0·1·2 m에서 −1·0·+1 m, 합집합과 차집합은 부호 보장으로 구분했다. [거리장](../../../tests/modeling-distance-volume.test.ts) · [CPU 화면](verification/p34/volume.png) |
| P4-B | 25³·49³ 격자에서 각각 3,500점·6,996면, 14,264점·28,524면. 부피 4.155810 → 4.180620 m³로 오차가 줄었다. 양쪽 모두 닫혔고 여섯 축 교점과 대응이 사라진 선택의 거절을 확인했다. [표면 시험](../../../tests/modeling-surface-volume.test.ts) |
| P4-C | 국소 조각과 이웃 법선, 범위 밖 속성과 부착 보존, 취소·재적용을 검증했다. 모따기로 고정 정점이 사라지면 `model.attachment`다. [조각 시험](../../../tests/modeling-deform-sculpt.test.ts) |
| P4-D | 자식 관절 +90°와 가중치 0·0.5·1에서 (1,0,0)·(0.5,0.5,0)·(0,1,0)이었다. 합 오류·없는 관절·비유한 값의 위치를 확인했다. [변형 시험](../../../tests/modeling-deform-skin.test.ts) |
| P4-E | [세 자세](verification/p34/plant.jsonl) 모두 2,166개 삼각형, 두 부착 간극 0, 바인드와 가중치 각각 3개 유지. [식물](../../../tests/modeling-plant.test.ts)의 JSON·YAML 복원·다른 장면 재편집, 두 장치의 동일한 잎 선택, 오래된 자세 거절을 확인했다. [CPU 화면](verification/p34/wind.png) · [WebGPU](verification/p34/webgpu/plant-2.png) |

### 실패에서 수정까지

- [첫 시도](verification/p34/stopped/lock.json)는 별도 그래픽 작업의 잠금으로 브라우저를 열기 전에 중단했다. 사용자 승인 뒤 기존 잠금 반납과 소유 프로세스 종료, 경쟁 프로세스 부재를 확인했다. 타인의 잠금을 변경하지 않았다.
- `156fe63f`에서 WebGL 2 B04 편집 3번, 픽셀 (626,350)의 깊이와 표시 ID가 모두 0이었다. 공유 메시를 분리한 첫 프레임에 `ScenePack`이 기존 배치 1개를 제외했다. CPU에서도 1,023/1,024를 재현했다. `fce68694`부터 기존에 표시하던 슬롯의 교체 형상은 즉시 올리고, 새 물체의 지연 전송은 유지한다. 저장소 교체로 쓰기가 바로 끝나는 경우에도 다음 배치를 갱신한다.
- 수정 빌드에서 Chromium 159.0.8154.113, WebGL 2 ANGLE Metal과 WebGPU Apple Metal을 순서대로 실행했다. 1,280 × 720 이미지 11쌍 모두 SHA-256이 일치했다. RGB8 성분의 평균·p99·최대 차이는 0이다. 장면별 추적 자원은 WebGL 2에서 40·32·32개, WebGPU에서 51·43·43개를 할당했고 모두 반납했다. [수정 직후 화면](verification/p34/webgl2/B04-3.png) · [우주선](verification/p34/webgpu/B05-3.png)
- B03의 손상 사본을 검사하는 자식 프로세스가 한 번 멈췄다. 해당 자식만 종료하고 30초 제한을 적용한 뒤 정상·불량 시험 모두 통과했다. CLI에 `model`이 생겨 `validate model`의 오류가 `resource.unknown`에서 `command.unsupported`로 바뀌었다. `inspect model`의 실제 인수와 기존 `validate source`의 오류 위치를 함께 확인했다. 언어 서비스도 기존 문서 검토기의 등록 버전 선택을 사용한다.

### 최종 회귀와 인계

빌드한 SDK에서 원본·에셋과 세 자세를 읽었다. CLI의 `inspect model`은 식물 부품 3개와 인수 27개를 반환했다. 공개 `modelSource` 스키마는 저장본과 일치한다. 엔진과 CLI 빌드, 여섯 경로의 타입 검사 및 아래 통합 시험 **856건 통과, 실패·취소·건너뜀 0건**을 확인했다. Foxglove, 호스트와 장면 배치, 편집기, CLI, Operation, 모델링, 저장된 실기 자료의 오프라인 판정을 포함한다.

```sh
npm run build
npm --prefix packages/cli run build
for area in packages/{cli,rendering,scene,editor} examples/{procedural-modeling,foxglove}; do
  node_modules/.bin/tsc -p "$area/tsconfig.json" --noEmit || exit 1
done
node --import tsx --test --test-concurrency=3 --test-timeout=120000 \
 tests/{scene,execution-clock,multi-world-execution,composition-entity-language,testing-calculation,composition-units,composition-writing,composition-local-model,composition-combat-model,composition-rig,composition-rig-review,composition-field-surface,composition-field-batch,composition-plugins,composition-semantics,composition-history,composition-inspector,composition-feature-source,context-transaction,composition-schema-set}.test.ts \
 tests/operation*.test.ts tests/modeling*.test.ts \
 packages/rendering/tests/{field,material,geometry,scene-pack,scene-gltf,scene-meshes,host,integration,source,source-contract,document,model*}.test.ts \
 packages/editor/tests/*.test.ts packages/cli/tests/{language,schema-language,model*}.test.ts \
 examples/foxglove/*.test.ts examples/procedural-modeling/*.test.ts \
 docs/features/procedural-modeling/{authoring,geometry,proposal-v2,p2-*}.probe.mts \
 docs/features/procedural-modeling/verification/*.test.{mjs,mts,ts} \
 docs/features/procedural-modeling/measurements/b03-check.test.mjs
```

별도 `npm run check:public-api`는 기존 51건으로 실패했다. 미분류 50건과 공개 목록에만 있는 `@everlight/compose#aggregation` 1건이다. 모델링과 GLB의 신규 누락은 0건이다. 동일한 aggregation 색인 경고도 남아 있다.

**03 종료 시점의 인계.** [계측 순서와 중단 조건](p34-replay.ko.md#04-전용-측정)에 따라 03 종료 커밋에서 변경 전 기준을 남긴다. 현재 기본 경로는 전체 계산이다. 부분 계산은 비교용이다. B01 6/6회·B03 4/4회는 재실행하지 않는다. P3 0/8회·P4 0/6회, 04A 기준과 개선안 측정은 미실행이다. 03에서 수행한 기능 검사는 성능 표본에서 제외한다. AI 제작 성공률과 제작 시간도 측정하지 않았다.

## 04 Persistent 통합 측정

**2026-12-27 KST · 통과.** `feat/modeling-03`의 깨끗한 `4f1d64158e4c14587a48b86e6f5b5400b8e66ac9`에서 04A 기준과 본측정을 마쳤다. P3-B의 120쌍, P4-B의 단위 구 6회와 P4-E의 바람 재사용 기준을 충족했다. 첫 불일치와 중단은 없었다. [원자료 검산](p34-replay.ko.md#04-원자료-검산) · [실행별 기록](measurements/04/runs.json) · [편집 240행](measurements/04/edits.csv) · [편집별 비용 차이](measurements/04/p3-summary.json)

### 선행 자료와 04A 기준

- **P0·P1.** [B01 장부](measurements/b01/manifest.json)의 설정·요약·6개 보고서와 [P1 대조](measurements/p1-04.json)를 확인했다. `1bd9422e`의 초기 화면 6장과 편집 180건에 대한 판정이다. B01 실기 6/6회와 P1 대조 1/1회를 그대로 유지했다.
- **P2.** [B03](#p2-04-실기-결과)의 `88f86f76`에서 시드 42·43, API 2종의 4개 보고서와 PNG 8장을 대조했다. 선형 표본 256개의 최대 절대 오차는 1.193 × 10⁻⁸ 미만이다. 4/4회 사용 상태를 유지했다.
- **유효 범위.** B01 상자와 B03 복도의 원본 입력은 유지됐다. 이후 모델링 평가와 공용 장면 변환과 GPU 버퍼 구성, B03의 화면 검사 경로가 바뀌었다. 당시 빌드의 정합성 근거로 보존하고 04의 성능 표본에서는 제외했다. 03의 장치 검사 빌드 `fce68694`부터 04 빌드까지 엔진·렌더링·모델링 예제 변경은 없다.
- **04A·04B.** 시드 42, CPU Float64, 전체 품질에서 [정해진 60개 편집](p3-comparison.ko.md#편집-순서와-비용)과 식물 세 자세를 CPU·GLSL·WGSL 기록 장치로 각각 한 번 재생했다. 색 편집의 기하 생성 0건과 업로드 0바이트, 돌출의 이웃 생성 0건, 초기 준비 뒤 바람 두 틱의 바인드 재생성·재표본화·재추출 각 0건이었다. 바인드와 가중치는 각각 세 개를 유지했다. 세 자세 모두 같은 잎을 선택했고 잎과 열매의 부착 간극은 0이었다. 두 기록 장치의 변형 기하 쓰기 233,928바이트는 틱마다 유지했다.
- **결정.** 변경 전 기준에서 여섯 지표가 목표에 도달해 개선안은 0/2개로 종료했다. 코드·시드·카메라·품질을 고정했고 엔진과 예제의 기본 동작은 변경하지 않았다. [부분 계산](../../../examples/procedural-modeling/p3-project.ts#L149)은 이 입력에서 비용과 일치 기준을 통과했다. [패널 편집 예제](../../../examples/procedural-modeling/p3-project.ts#L171)의 기본값은 여전히 전체 계산이다.

### P3 실기 120쌍

Apple M1 Max 32 GB, macOS 26.2 arm64, Node.js 24.18.0, Chrome 159.0.8154.113. 다른 그래픽 작업의 잠금 반납과 종료를 확인하고 프로세스 검사 뒤에만 시작했다. WebGL 2는 ANGLE Metal, WebGPU는 Apple Metal 3이었다. 배타 잠금 아래 브라우저·장면·API를 하나씩 실행했다. 장치 검사 25초, 장면 준비 55초, 프레임 15초를 넘긴 시도는 없었다.

[고정 카메라](p3-comparison.ko.md#편집-순서와-비용)에서 1280 × 720으로 색 → X 이동 → 개별 돌출을 10주기 실행했다. 각 경로의 초기 화면 1장씩은 판정에만 쓰고 통계에서 뺐다. [접수부터 확인까지](../../../examples/procedural-modeling/integrated-scene.ts#L178)는 같은 프레임의 가시성·깊이를 읽고 장치 완료를 기다린 구간이다. 후속 표본 검산과 PNG 저장은 제외한다. 30개 중 작은 값부터 29번째가 p95다. 아래 단위는 ms이며 괄호는 최솟값~최댓값이다.

| 실행 순서 | 에셋과 API | 전체 p95 (범위) | 부분 p95 (범위) | 부분 − 전체 |
| --- | --- | ---: | ---: | ---: |
| 1 → 2 | [B04](measurements/04/frames/B04-3.png) WebGL 2 | 153.230 (119.260–153.615) | 141.535 (110.275–153.795) | −11.695 |
| 3 → 4 | B04 WebGPU | 102.300 (78.745–102.960) | 92.870 (71.905–100.925) | −9.430 |
| 5 → 6 | [B05](measurements/04/frames/B05-3.png) WebGL 2 | 100.320 (75.225–100.350) | 96.205 (64.140–96.710) | −4.115 |
| 7 → 8 | B05 WebGPU | 49.150 (33.995–49.235) | 43.160 (28.390–44.090) | −5.990 |

**동등성.** 120/120쌍의 형상·원본 키·진단·표시 버전과 선택 픽셀·면이 일치했다. 에셋·편집 번호를 고정하면 두 API와 두 경로에서 PNG 해시도 같았다. 두 초기 상태를 합쳐 62개 상태 × 4개 경로다. 실기 자원은 404개 생성, 404개 반납, 잔여 0개였다.

**계산과 업로드.** API당 30건 합계다. 색만 바꾼 부분 계산 40건과 이동 40건에서 기하 생성·업로드가 모두 0이었다. 돌출 40건의 이웃 재생성도 0이었다. 편집 종류별 10건의 평가·재사용·생성 정점·삼각형과 버퍼별 실제 쓰기 차이는 [원본 집계](measurements/04/p3-summary.json)에 있다.

| 에셋 | 평가 횟수 전체 → 부분 | 기하 바이트 전체 → 부분 | WebGL 2 전체 쓰기 바이트 | WebGPU 전체 쓰기 바이트 |
| --- | ---: | ---: | ---: | ---: |
| B04 | 315 → 35 | 291,600 → 32,400 | 3,908,000 → 3,646,880 | 3,784,040 → 3,522,920 |
| B05 | 360 → 20 | 414,720 → 64,800 | 447,240 → 92,040 | 445,560 → 90,360 |

**해석 범위.** 각 조합을 한 번씩 실행했다. 네 조합의 p95가 낮아졌으나 B04 WebGL 2의 부분 계산은 장기 목표 100 ms를 넘었다. [화면 검사 표식](../../../examples/procedural-modeling/integrated-scene.ts#L154)이 매 틱 모든 표면의 `extra`를 바꾼다. B04의 `scene.surfaces` 쓰기는 API·경로별 1,024 × 112 × 30 = 3,440,640바이트다. 표식 비용이 포함된 수치다. 일반 편집기의 지연이나 병목 원인은 별도 확인이 필요하다.

### P4 단위 구 6회

[구의 입력과 추출 구간](p4-volume.ko.md#시험과-측정-한도)을 유지했다. 원점 중심 반지름 1 m, 각 축 −1.5–1.5 m, Float64, 단일 JS 스레드다. 거친 격자와 미세 격자를 교대로 새 프로세스에서 3쌍 실행했다. 시간은 표본 배열 준비 직후부터 닫힌 입체 검사까지다. 최대 RSS는 자식 프로세스 전체에 대한 값이다. 여섯 번 모두 30초·1 GiB 한도 안에 있었다.

| 순서와 간격 | 정점 / 삼각형 | 최대 반지름 오차와 정점 번호 | 부피 / 4π⁄3 대비 절대 오차 (m³) | 시간 중앙값 (범위, ms) | 최대 RSS 중앙값 (범위, MiB) |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1·3·5, 25³, h = 0.125 m | 3,500 / 6,996 | 5.4333 mm, 369 | 4.155810 / 0.032980 | 168.089 (159.111–233.093) | 280.000 (277.766–280.297) |
| 2·4·6, 49³, h = 0.0625 m | 14,264 / 28,524 | 1.4081 mm, 1215 | 4.180620 / 0.008171 | 695.598 (665.068–908.987) | 407.359 (405.953–407.906) |

두 격자의 표면은 닫혀 있었고 ±X·±Y·±Z의 교점은 모두 원점에서 1 m였다. 최대 반지름 오차는 각각 h 이내였고 세 쌍 모두 미세 격자의 부피 오차가 작았다. 동일 간격의 세 표면은 좌표·삼각형·출처 키를 포함해 파일 전체가 같았다. 선택한 면도 재현됐다. [실행별 해시와 전체 키](measurements/04/runs.json)의 `p4.grids[].pin`에서 두 격자의 셀 번호는 각각 10133, 20111이다.

![25³과 49³ 단위 구의 삼각형별 반지름 오차](measurements/04/radius.png)

[CPU 참조 렌더러로 그린 비교도](measurements/surface-04.mts)다. 왼쪽은 25³, 오른쪽은 49³이다. 각 삼각형의 세 꼭짓점 중 최대 절대 반지름 오차를 색으로 구분했다. 0.5 mm 미만은 파랑이다. 0.5, 1.5, 3, 4.5 mm에 도달할 때마다 청록, 노랑, 주황, 빨강으로 바뀐다. 1.5 mm 이상인 삼각형은 각각 5,210/6,996개와 0/28,524개였다. 개수는 모든 삼각형을 기준으로 삼았다. 화면에 보이는 면적 비율과는 다르다.

### 04 재현과 05 인계

작업 루트에서 `D=docs/features/procedural-modeling`, `E=examples/procedural-modeling`으로 실행했다. 원래 출력 루트는 `/private/tmp/everlight-modeling-04-4f1d6415`였다. [당시 명령](p34-replay.ko.md#04-전용-측정)에서 `--baseline` → `--freeze` → P3 `--measure` → P3 `--verify` → P4 `--measure` 순으로 실행했다. 모든 실행이 종료된 뒤 [보관과 복원](measurements/archive-04.mjs), [비용·표면 검산](measurements/report-04.mts)과 이 문서를 추가했다.

- [복원 명령](p34-replay.ko.md#04-원자료-검산)으로 새 경로에서 P3 판정과 편집 240행, P4 통계를 동일하게 재생했다. 실기·CPU 관측과 표면 등 779개 파일은 원자료와 바이트 단위로 같았다. 환경을 기록한 16개 JSON은 컴퓨터 이름과 출력 루트만 치환했다. 원본 PNG 248장은 고유한 12장과 각 시점의 해시로 복원한다. 두 격자의 오차 비교도 역시 원자료와 복원본에서 그린 파일이 일치했다.
- 아래 21개 시험, 루트 `npm run check`, 모델링 예제의 설정을 적용한 보고 도구 타입 검사와 서식 검사가 통과했다. 복사본에서 시도 누락, 화면 교체, 편집 관측 변경, 비용 변경, 면 누락과 구 이동을 각각 거부했다. 별도 `npm run check:public-api`는 03과 동일하게 분류 누락 50건과 공개 목록에만 있는 `@everlight/compose`의 `aggregation` 1건으로 실패했다. 이번 변경에는 패키지·공개 API 목록 수정이 없고 모델링·GLB 신규 누락은 0건이다.

```sh
npm run check
node_modules/.bin/tsc --noEmit -p "$D/measurements/tsconfig.json"
node_modules/.bin/prettier --check "$D"/measurements/*-04*.m* "$D/measurements/tsconfig.json"
node --import tsx --test --test-concurrency=2 \
  "$E"/{p3-measure,p4-volume-measure,verify-processes}.test.ts \
  "$D"/verification/p34-frames.test.mts \
  "$D"/measurements/{archive-04.test.mjs,report-04.test.mts,compare.test.mjs,b03-check.test.mjs}
```

**다음은 [05 Ultra 최종 교차 검증](prompt.ko.md#05-ultra-최종-교차-검증)이다.** P3 8/8회와 P4 6/6회를 모두 사용했다. 새 프로세스에서 원자료를 독립 계산하고 24개 기능 항목과 대표 장면·손실·자원 수명을 재판정한다. 별도 기능 화면은 성능 표본에서 제외한다. 도구 연결과 분리해 평가할 실제 AI 제작 성공률과 제작 시간 단축은 아직 측정하지 않았다.
