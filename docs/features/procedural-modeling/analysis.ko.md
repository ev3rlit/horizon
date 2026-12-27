# 01 Ultra · 선언형 절차적 모델링 제안서 보강안

[02 Max 제안서 v2](proposal-v2.ko.md) · [제안서 원문](proposal.ko.md) · [작성과 수정](authoring.ko.md) · [면과 모서리](geometry.ko.md) · [연산과 갱신](operations.ko.md) · [렌더링](rendering.ko.md) · [재현 방법](#재현-방법)

**한 번 편집한 면을 다음 편집에서도 찾을 수 있어야 한다.** 장갑판 두 장이 같은 규격을 쓴다고 하자. 왼쪽 판의 윗면만 안쪽으로 좁혀 돌출한 뒤 공유 규격의 폭을 바꾼다. 두 장의 폭이 바뀌고 돌출은 왼쪽에만 남아야 한다. 저장 후 다시 열어도 같은 면을 가리켜야 한다.

기존 엔진에서 레시피 호출을 저장하고, 치수를 계산하고, 같은 형상을 여러 곳에 배치하고, 재질을 붙여 그리기 명령을 만드는 과정까지 각각 확인했다. **새로 설계할 핵심은 삼각형으로 나누기 전의 연결 관계, 요소별 속성, 편집 전후의 대응이다.** 이 세 가지가 있어야 위 작업을 끝까지 실행할 수 있다. 아래는 2026-12-26 현재의 분석과 권고이며 원문 39·44절의 API는 설계 예시다.

## 제안서에서 먼저 고칠 네 곳

| 우선순위와 원문 | 기존 엔진에서 확인한 사실 | 제안서에 넣을 규칙 |
| --- | --- | --- |
| 1. [6~9절](proposal.ko.md#L226-L516)과 [44절](proposal.ko.md#L3257-L3305) | 변을 공유한 두 삼각형과 서로 떨어진 인덱스로 같은 위치를 가리킨 두 삼각형이 [완전히 같은 최종 버퍼](geometry.ko.md)를 만들었다. | 편집 가능한 면·모서리·정점과 면의 각 꼭짓점에 있는 UV를 보존한다. 표시용 삼각형에서 원래 면으로 돌아갈 수 있게 대응을 남긴다. |
| 2. [14~16절](proposal.ko.md#L941-L1168)과 [23~24절](proposal.ko.md#L1639-L1804) | [장갑판 실험](authoring.ko.md)에서 펼친 장면만 저장하면 `width`가 사라졌다. 기존 `library`로 원래 호출을 저장하자 JSON·YAML 모두에서 폭을 8 m에서 10 m로 바꿀 수 있었다. | 원본에는 호출, 정의 버전, 입력 스키마 참조, 인수와 편집 범위를 둔다. 공유 원형의 변경과 한 배치에 덧붙이는 연산을 구분한다. |
| 3. [25~29절](proposal.ko.md#L1805-L2046) | [갱신 실험](operations.ko.md)에서 시험용 면 목록의 한 행을 바꾸면 선택 개수는 그 행만 보고 갱신했지만 배치 목록은 전체를 다시 계산했다. 길이와 면 목록이 따로 갱신되는 두 경우에는 이전 길이로 계산한 값이 남았다. | 첫 구현은 같은 시점의 모든 입력을 모아 전체 평가한다. 부분 계산은 동일한 입력으로 전체를 재계산한 결과와 비교해 허용한다. |
| 4. [30~34절](proposal.ko.md#L2047-L2438) | [CLI와 SDK 비교](authoring.ko.md)에서 폭이 0인 고리를 문서 스키마가 허용했고 `compileModelResult`가 `model.radius`로 거부했다. 유효한 인덱스로 만든 면적 0인 삼각형은 [메시 검사](geometry.ko.md)를 통과했다. | 형식, 모델 의미, 생성된 형상의 품질, 사용 목적별 검사를 각각 보고한다. CLI·에디터·AI가 같은 단계와 원본 위치를 받도록 한다. |

## 기존 기능을 연결하는 순서

[원문 5절](proposal.ko.md#L211-L225)의 아키텍처에 다음 경로를 추가하는 것을 권한다. 첫 두 단계는 현재 코드로 각각 실행했다. 편집용 형상을 거쳐 양쪽 렌더링 경로로 전달하는 통합은 후속 설계다.

1. **작성과 검색**. [`defineFeature`](../../../packages/engine/src/composition/dsl.ts)로 인수를 검증하고 [`library`](../../../packages/engine/src/composition/library.ts#L163)로 검색·호출·전개한다. [렌더링 원본 문서](../../../packages/rendering/src/ir/source.ts)가 이미 `program.compose`와 바인딩을 저장하고 전개 결과에 호출 경로를 붙인다. 이 방식을 모델에도 적용한다. 호스트가 등록한 함수와 스키마가 필요하므로 어떤 버전이 필요한지 명시한다. 원본 치수로 돌아가는 `sourcePath`는 실험에서 직접 지정했다.
2. **계산과 조립**. [Operation](operations.ko.md)으로 매개변수, 조건, 반복 배치와 모델 선언을 계산한다. `plan.document`와 입력 스키마를 함께 복원한다. [`model3d` v1](../../../packages/engine/src/modeling/schema.ts)에는 미터·라디안으로 환산한 값을 넘긴다. [`compileModel`과 `instancesFrom`](../../../packages/engine/src/modeling/compile.ts)의 변환과 같은 도형 공유를 그대로 쓴다. `box.size`에는 양수가 필요하고 `bevel` 노드나 임의의 `role` 필드는 현재 허용되지 않는다.
3. **요소 선택과 변경**. 기본 형상 표시에는 기존 경로를 유지한다. 면 편집이 필요할 때만 형상 생성 단계에서 다각형과 연결 관계를 제공한다. 면 ID·역할·법선·넓이를 행으로 만들면 [`collection`](../../../packages/engine/src/operation/collection.ts)으로 조건과 집계를 재사용할 수 있다. 인접 모서리 탐색, 영역 변경, 속성 전달, 생성·분할·삭제된 요소의 대응은 형상 연산이 맡는다. 결과를 같은 형식으로 돌려줘 다음 연산에서 다시 선택할 수 있게 한다.
4. **표시와 공유**. [`scene3d`와 Three.js](../../../packages/scene/src/scene.ts)는 기존 모델의 비교 기준으로 쓴다. [렌더링 연결 실험](rendering.ko.md)에서는 `RenderWorld`에 정점 24개인 로컬 메시 하나를 두 번 배치했다. 두 상자를 펼친 72개 꼭짓점의 위치·법선·UV와 일치했다. 한쪽 형상만 바뀌면 그쪽 메시를 분리하고 색·위치만 바뀌면 표면·배치를 바꾼다. 전단 변환, 반사, 면별 재질과 RGB→RGBA 변환을 어댑터의 필수 시험으로 둔다.
5. **검사와 수정**. [기존 API 검색](../../../packages/cli/src/api.ts)에 좌표계, 바꾸는 요소와 속성, 실패 조건을 연결한다. [진단](../../../packages/engine/src/diagnostics.ts)으로 원본 경로를 짚고, [Inspector](../../../packages/engine/src/inspection/index.ts)로 선택 수와 치수를 보여 준다. [에디터의 충돌·취소 시험](../../../packages/editor/tests/edit.test.ts)을 본떠 이전 버전에 대한 수정은 차단한다. 잘못된 입력과 후보 형상은 진단에 남기고 마지막 정상 미리보기를 유지한다.

이렇게 나누면 새 범용 연산 그래프, 레시피 검색기, 작업 스케줄러, 재질 언어를 먼저 만들 필요가 없다. 모델링 연산의 스키마에는 입력과 출력의 요소 종류, 좌표와 단위, 참조하는 속성, 연결 관계의 변화, 실패 조건을 넣는다. 파일 쓰기와 GPU 업로드 같은 부수 효과는 호스트에 둔다.

## 44절을 실행 가능한 판정 사례로 바꾸기

[원문의 첫 마일스톤](proposal.ko.md#L3257-L3305)을 다음 순서로 검증한다. **1번의 삼각형 계측만 현재 실행했다.** 편집용 다각형과 2~4번의 결과는 앞으로 구현할 때의 합격 기준이다.

1. **어느 윗면인가.** 가운데가 원점인 10 × 4 × 6 m 상자에서 로컬 단위 기하 법선과 +Y의 내적이 `1 − 10⁻⁶` 이상인 면을 고른다. 편집용 6면 중 1면이다. [회전 실험](authoring.ko.md)에서 Z축으로 90° 회전해도 모델 좌표의 윗면은 삼각형 2개였지만 넓이는 60 m²에서 24 m²로 바뀌었다. [계산 시험](../../../packages/engine/src/testing/calculation.ts)에 두 번째 기대값을 60으로 주자 그 경우만 실패했다. 로컬 지붕을 계속 가리킨다면 넓이는 60 m²여야 한다.
2. **어디를 돌출하는가.** [모따기를 생략한 대조군](geometry.ko.md)에서 윗면을 각 변으로부터 0.2 m 안쪽으로 좁힌 뒤 안쪽 면만 0.5 m 올린다. 최대 Y는 2.5 m, 부피는 `240 + 9.6 × 5.6 × 0.5 = 266.88 m³`다. [단위 목록](../../../packages/engine/src/units/catalog.ts)에 면적·부피를 더할지, 측정기가 차원과 허용 오차를 관리할지 정한다.
3. **무엇이 남는가.** 원래 순서대로 모따기를 추가한 사례에서는 적용 모서리·접합 방식과 경사면 포함 여부를 명시하고 기준 형상을 따로 둔다. 안쪽 면, 테두리, 측벽의 출처와 선택의 다음 대상을 기록한다. `mechanical-part`를 부품에 붙일지 면에 붙일지 정한다. 단일 대상이 사라지거나 여러 개로 갈라졌을 때 지정된 규칙이 없으면 편집을 거부한다.
4. **다시 찾을 수 있는가.** 왼쪽 배치에만 위 연산을 추가하고 공유 폭을 변경한다. 두 폭과 왼쪽 돌출, 오른쪽 원형, 재질과 배치 ID를 확인한다. 선언 순서를 바꾸고 JSON·YAML로 복원한 뒤 같은 검사를 반복한다. 슬롯 번호, `parts[0]` 같은 경로, 버퍼 오프셋은 해당 버전에서만 쓴다.

## 연결할 때 놓치기 쉬운 경계

| 원문 | 재사용할 기반과 추가로 정할 내용 |
| --- | --- |
| 10·17~21·35절 공간 값과 표면 | [공간 필드와 재질 실험](rendering.ko.md)에서 CPU로 계산한 마모 계수를 같은 선언으로 재질 슬롯에 연결했다. 물체를 따라가는 흠집은 로컬 좌표나 UV, 환경의 먼지는 월드 좌표, 면마다 다른 역할은 요소 속성으로 명시한다. [기존 기하 단순화](../../../packages/rendering/src/features/geometry/simplify.ts)와 볼트 생성을 생략하는 절차적 LOD의 선택·출처 보존을 따로 검사한다. |
| 12·13·16절 반복 부품 | [기존 배치](../../../packages/engine/src/modeling/placement.ts)의 좌표별 난수와 [구역 분할 시험](../../../tests/operation-domains.test.ts)을 쓴다. 곡면은 면적에 따른 분포와 방향 기준을 더한다. [단면 돌출·회전체·관 생성기](../../../packages/rendering/src/scene/shapes.ts)는 입력이 맞으면 연결한다. 2D 단면의 양 끝 모따기로 임의의 모서리 편집이나 솔리드 합집합을 대신할 수 없다. |
| 25~27·36절 평가와 캐시 | [렌더링 문서 키](../../../packages/rendering/src/ir/document.ts#L74-L93)처럼 진단 위치만 달라진 경우를 구분한다. 형상 키에는 생성식·정의와 커널 버전·입력·시드·실제로 읽은 속성·공간을 반영한다. 형상이 같아도 편집 대상의 출처는 따로 보존한다. 표가 같은 판인데 길이만 바뀌는 경우, 수량이 같은데 선택 면이 바뀌는 경우를 회귀 시험에 넣는다. |
| 28·29·42절 실행과 자원 | 일회성 생성은 월드 없이 실행한다. 반복 생성은 [Execution](../../../packages/engine/src/execution/types.ts)의 준비·확정·폐기, [Context 전환](../../../packages/engine/src/context/transitions.ts)과 [자원 대여·해제](../../../packages/engine/src/context/resources.ts)를 활용한다. [렌더링 편집기](../../../packages/rendering/src/ir/source.ts#L210)처럼 늦게 끝난 후보는 해제한다. 월드가 다르면 세대와 입력 버전을 따로 검사한다. 원문의 Asset Registry에서 필요한 모델 키·의존성·수명은 명시해야 한다. [현행 스트리밍](../../../packages/engine/src/streaming/session.ts#L93-L96)은 로드한 자료를 게임으로 컴파일한다. |
| 22·33·38절 외부 자료와 고급 형상 | [glTF 로더](../../../packages/rendering/src/scene/gltf.ts)의 미지원 항목 보고와 [리그](../../../packages/engine/src/animation/rig.ts)의 관절 자세 계산을 재사용한다. 스킨이 있는 메시를 기본 자세로 읽는 동작, 가중치에 따른 변형, GLB 출력은 별도 항목이다. SDF·볼륨은 공간 필드의 표본을 쓸 수 있으나 부호·거리 단위·표면 추출 오차 검사가 필요하다. |

### 39절 우주선 예제에서 빠진 연결

[통합 예제](proposal.ko.md#L2762-L2961)를 실제 검사에 쓰려면 다음 세 가지를 보완한다.

- **어디서 온 부품인가.** `engineAssembly`와 `radiatorAssembly` 등 외부 정의를 입력 목록에 넣는다. 현재 조립 목록에는 `cockpit`이 없다. 조종석을 추가하거나 제약 대상을 바꾸고, 누락한 버전은 참조 오류 시험으로 남긴다. `capital-ship.armor-panel` 같은 레시피 이름과 [장면 ID](../../../packages/engine/src/identifier.ts)는 허용 문자도 다르므로 대응을 명시한다.
- **어느 면에 무엇을 놓는가.** `primary-hull`이 부품과 면 중 어디에 붙고 모따기 뒤 어느 면에 전달되는지 정한다. `detail-zone`을 부여하는 단계와 예상 선택 수를 추가한다. 선택이 0건인 상태로 장식 생성에 성공했다고 판정하지 않는다.
- **게임이 무엇을 받는가.** [게임 장면 선언](../../../packages/engine/src/declaration/scene.ts)과 [3D 장면](../../../packages/engine/src/scene/schema.ts)을 잇는 부품 ID와 변환을 명시한다. `collision.fromModel`은 제안이다. [기존 구 충돌 질의](../../../packages/engine/src/domains/physics.ts)를 쓰려면 근사 형상과 허용 오차를 선언하고 정밀 간섭 검사를 구분한다.

## 로드맵과 검증 기준

[40절](proposal.ko.md#L2963-L3072)과 [43절](proposal.ko.md#L3229-L3256)에 같은 기준을 적용한다. 44절의 첫 마일스톤은 P0에서 선택을 확인하고 P1에서 편집까지 통합한다. 33.1절의 P0 glTF/GLB는 읽기 범위로, 40.4절의 P3는 출력으로 구분하는 안이다. 아래는 각 단계에서 기존 기능을 연결했음을 보여 줄 **대표 시험**이다.

| 단계 | 대표 합격 기준 제안 |
| --- | --- |
| P0 선언·조회 | 기존 상자의 변환과 출력이 유지된다. 원본 복원, 면·모서리·정점 선택, 선택 위치와 치수 조회가 가능하다. 잘못된 반지름은 SDK와 CLI가 같은 원본 위치에 보고한다. |
| P1 형상 편집 | 44절의 대조군과 전체 순서를 모두 검사한다. B01 산업용 상자와 B02 기계 엔진에서 반복 부품 한 개의 수정 범위를 확인한다. 기존 공간 필드의 표본을 선택 조건으로 읽는다. |
| P2 디테일·재질 | B03 복도에서 같은 시드의 분포와 재질을 재현한다. 움직이는 부품의 흠집이 미끄러지지 않고 UV 경계와 재질별 분리가 유지된다. CPU와 GPU의 필드 값을 같은 좌표와 정한 허용 오차로 비교한다. |
| P3 제작·배포 | B04 대형 구조물과 B05 우주선에서 부분 평가와 전체 평가가 일치한다. 늦은 결과 폐기, LOD 전환, GLB 재입력 후의 치수·배치·재질과 손실 보고를 확인한다. |
| P4 고급 형상 | 40절에 세부 판정표를 보탠다. 구의 거리장으로 내부·외부 부호와 표면 오차를, 관절 하나의 회전으로 가중치별 정점 위치와 경계 상자를 검사한다. |

[41절의 비교 실험](proposal.ko.md#L3136-L3165)에서는 같은 요구와 예산, 시드 목록, 장비와 카메라를 고정한다. [평가 과제](../../../evals/capability/tasks.ts)와 [벤치마크 기록 제안](../benchmark/verification.ko.md)을 참고해 **같은 제출본**에서 생성·복원·부분 수정·유효성을 판정한다. [Foxglove 메시 회귀 시험](../../../examples/foxglove/models.test.ts)은 같은 환경의 버퍼 변화, [캡처](../../../packages/rendering/tools/render.ts)와 [이미지 비교](../../../packages/rendering/tools/images.ts)는 화면 차이를 찾는 데 쓴다. 시각적 선호도는 별도로 평가한다. 생성 성공률 90%, 미리보기 p95 100 ms, AI 제작 시간 50% 단축은 원문의 목표이며 측정값은 없다.

## 01의 결론과 다음 결정

01 Ultra에서 제안서와 현행 코드를 대조하고 네 분야의 실행 사례와 반례를 확인했다. **02 Max에서는 편집 원본과 `model3d` v1의 관계부터 정하는 것을 권한다.** v1에 모든 연산을 넣으면 엄격한 스키마와 기존 도구를 함께 바꿔야 한다. 편집 원본을 별도로 보존하고 기존 모델로 표현되는 부분은 v1으로 펼치면 기존 도구를 유지할 수 있다. 이 방식을 우선 검토한다. 추가 연산이 필요한 형상만 편집용 표현에서 메시로 변환하고, 두 경로가 모두 지원하는 형상에서는 출력과 진단이 일치하는지 확인한다.

02의 완료 근거는 같은 장갑판 사례에 대한 저장 문서, 연산별 선택·속성 전달표, 변경 전후 ID 대응, 실패와 취소 시 기대 결과다. 03에서 이 예제를 원본 복원부터 화면과 진단까지 연결하고 05에서 두 그래픽 API와 기존 모델 회귀를 독립적으로 확인한다. 이번 분석에서 후속 구현과 최적화를 시작하지 않았다.

04 Persistent에 기준 측정을 맡길 경우 B01 한 장면에서 동일한 폭 편집 30건을 고정된 장비와 카메라로 WebGL 2·WebGPU 각각 3회 재생하는 안을 권한다. 입력 확정부터 해당 버전이 처음 표시될 때까지의 지연을 기록한다. 매회 형상·표시 버전이 맞고 백엔드별 p95 세 값과 변동 폭을 남기면 측정을 마친다. 총 6회에서 중단하며 누락·불일치가 있으면 미완료로 기록하고 마지막 결과와 재개 조건을 남긴다. 최적화 목표와 반복 한도는 이 기준값을 얻은 뒤 정한다.

## 재현 방법

2026-12-26 · 엔진 `91235e0b` · Node.js 22.16.0 · 저장소 루트에서 실행했다. 중괄호를 확장하는 zsh 또는 bash를 사용한다.

```sh
node --import tsx --test docs/features/procedural-modeling/{authoring,geometry}.probe.mts &&
node --import tsx docs/features/procedural-modeling/operations.probe.mts &&
node --import tsx docs/features/procedural-modeling/rendering.probe.mts

node --import tsx --test --test-concurrency=4 \
  tests/{modeling,scene,operation,operation-domains,execution-clock,multi-world-execution,composition-entity-language,testing-calculation,composition-units,composition-writing,composition-rig,composition-plugins,composition-history,composition-inspector,composition-feature-source,context-transaction}.test.ts \
  packages/rendering/tests/{field,material,geometry,scene-pack,scene-gltf,scene-meshes,integration,source,document}.test.ts \
  packages/editor/tests/edit.test.ts examples/foxglove/models.test.ts \
  packages/cli/tests/{language,schema-language}.test.ts

node_modules/.bin/tsc --ignoreConfig --noEmit --target ES2023 --module ESNext --moduleResolution bundler --skipLibCheck --strict --types node --lib ESNext,DOM,DOM.Iterable --allowImportingTsExtensions docs/features/procedural-modeling/*.probe.mts
node_modules/.bin/prettier --check docs/features/procedural-modeling/*.probe.mts
```

- 기존 관련 시험 **257개 통과**, 실패·건너뜀 0개. 작성·기하 재현 시험 **11개 통과**. 재현 코드 4개의 타입과 서식 검사도 통과했다. 전체 저장소 시험은 실행하지 않았다.
- [연산 실험](operations.probe.mts)은 `18 / 6`의 기대값 3 대신 2가 남은 `STALE`을 두 번 출력했다. 현재 동작을 재현했으며 문제는 남아 있다. [렌더링 실험](rendering.probe.mts)은 펼친 메시와 공유 메시 모두 GLSL·WGSL 기록 장치에서 그리기와 제출을 확인했다. 실제 GPU 화면·속도, 제안된 면 편집, AI의 에셋 제작은 검증 범위 밖이다.
