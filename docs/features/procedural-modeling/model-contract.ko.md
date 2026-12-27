# 모델링 1회차 Max · P2~P4 공통 계약

[통합 아키텍처](architecture.ko.md) · [개발 계획](development.ko.md#시작-순서) · [설계 근거](proposal-v2.ko.md#선택한-아키텍처) · [P2-01 반례](p2-analysis.ko.md) · [재현 시험](verification/contract-identity.test.mts)

**결정 범위.** 2026-12-26, `2bf91548` 기준이다. 하나의 편집 원본에서 전체 계산을 재현하고, 같은 판의 결과에만 선택·표시·저장을 연결한다. P2는 코너와 장식의 출처, P3는 부분 계산과 파일, P4는 변환 뒤 남은 대응을 같은 규칙으로 검사한다. 아래에서 **현행**은 이 커밋의 코드, **결정**은 다음 회차 구현이 만족할 조건이다. 이 문서의 계약명과 예시는 출시된 API를 뜻하지 않는다.

## 재사용할 경계

| 단계 | 현행 경로 | 결정과 배제한 대안 |
| --- | --- | --- |
| 작성 | [원본 v1과 정의 묶음](../../../packages/engine/src/modeling/source.ts#L24), [library](../../../packages/engine/src/composition/library.ts#L163) | 기존 `program.compose`를 확장한다. 표시용 메시를 원본으로 저장하면 제작 인수와 부모 관계를 잃는다. |
| 규칙 | [Operation 계획](../../../packages/engine/src/operation/plan.ts), [Collection](../../../packages/engine/src/operation/collection.ts), [단위](../../../packages/engine/src/units/index.ts) | 필터·집합·정렬·변형은 기존 식으로 만든다. 식에는 데이터 행을 주고 형상 소유자 확인과 위상 변경은 모델링이 맡는다. 별도 범용 노드 언어를 두지 않는다. |
| 형상 | [기본 모델](../../../packages/engine/src/modeling/compile.ts#L134), [편집 형상](../../../packages/engine/src/modeling/solid.ts), [조립](../../../packages/engine/src/modeling/assembly.ts) | 원형·배치·속성을 분리한다. 편집 전에는 도형과 변환을 유지한다. 모든 입력을 삼각형으로 바꾸면 원래 면을 구별할 수 없다. |
| 실행 | [편집 세션](../../../packages/engine/src/modeling/session.ts#L7), [Execution](../../../packages/engine/src/execution/types.ts#L47), [Context](../../../packages/engine/src/context/transitions.ts) | 일회성 CPU 계산은 월드 없이 실행한다. 반복 실행은 같은 계획에 소유자별 세션을 열고 준비·확정·폐기를 연결한다. 작업 티켓과 편집의 최신 여부를 따로 판정한다. |
| 표시 | [materializeModel](../../../packages/engine/src/modeling/artifact.ts#L84), [modelWorld](../../../packages/rendering/src/scene/model.ts#L25) | 재질별 로컬 메시와 배치를 유지하고 같은 표시 판의 출처표를 함께 게시한다. 렌더 패킹 순번은 원본 키로 쓸 수 없다. |
| 도구 | [inspectModel](../../../packages/engine/src/modeling/inspect.ts), [ModelEdit](../../../packages/engine/src/modeling/evaluate.ts#L204), [결과·오류](../../../packages/engine/src/result.ts#L13) | Inspector·CLI·구조화 요청은 동일한 인수와 검사 결과를 사용한다. 파일·장치 변경은 호스트의 별도 효과다. |

## 원본과 대량 배치

**현행.** `modeling.source` v1은 `unit: "m"`, `angle: "rad"`, 안전한 정수 시드와 정확한 라이브러리 이름을 저장한다. 원본 호출 수, 전개 후 호출 수, 루트 출력 수에는 각각 1,024개 한도가 있다. `modelDefinitions`는 등록한 레시피를 기존 기본 호출로 전개한다. [연결기](../../../packages/engine/src/modeling/source.ts#L194)는 등록되지 않은 기본 호출을 거부한다. 예제 등록만으로 새 출력 종류가 생기지 않는다.

**결정.** 기존 `workshop@1`과 원본 v1을 그대로 읽는다. 새 호출이 필요한 원본은 v1의 `library`에서 `workshop@2`를 명시한다. 정의 묶음의 `contentId`와 의존 에셋의 버전을 프로젝트에서 고정하고 평가 기록에 남긴다. 이름만 일치하는 다른 구현으로 재생하지 않는다. 원본의 구조를 바꾸거나 이전 파일을 자동 변환하지 않는다. 새로운 묶음은 기존 호출을 포함하고 아래 두 연결을 [공개 정의 목록과 연결기](../../../packages/engine/src/modeling/source.ts#L94)에 추가한다.

| 구현할 연결 | 입력과 결과 | 필요한 이유와 재사용 사례 |
| --- | --- | --- |
| `faces.attribute@1` | `options`에 `id, input, faces, name, value`. `faces`는 `{from,output}` 또는 해당 입력에서 모두 찾아야 하는 `{keys: ElementKey[]}`다. `name`은 `role` 또는 `material`, `value`는 비어 있지 않은 문자열이다. 같은 입력의 비어 있지 않은 면 선택을 받아 새 부품과 새 소유자의 `faces`를 돌려준다. | `part.attribute@1`의 역할은 부품에만 남는다. 덮개·측벽 도장과 B05의 배치 허용 면을 같은 선택 규칙으로 구분한다. |
| `part.instances@1` | `id, input, operation, bindings`. 검증된 Operation 문서가 고유한 `site` 키와 로컬 `position`, 선택적인 `rotation, scale`을 가진 행을 낸다. 출력은 원형 참조와 순서 있는 배치 집합이다. | [instancesFrom](../../../packages/engine/src/modeling/compile.ts#L142)은 기본 도형의 배치를 공유한다. 편집한 패널과 조립체에도 배치별 선택·출처를 유지해야 한다. B03의 장식과 B04 반복 구조에 함께 쓴다. |

두 연결은 버전이 있는 모델링 호출이다. 새 숫자 연산이나 전역 실행기를 등록하지 않는다. `faces`는 [기존 출력 소유 검사](../../../packages/engine/src/modeling/source.ts#L253)를 거친다. 형제 출력은 이전 선택을 넘겨 쓰지 않고 현재 부품에서 조건이나 명시한 고정 키로 다시 고른다. 고정 목록은 중복·빈 목록·누락을 거부한다. `part.instances`는 루트로 출력하거나 같은 호출의 입력으로 다시 배치할 수 있다. 중첩 시 키 경로를 연장하고 바깥 행 순서 안에서 안쪽 순서를 유지한다. 한 부품을 요구하는 입력에는 집합 전체를 연결할 수 없다.

`operation`은 [현행 저장 문서](../../../packages/engine/src/operation/normal.ts), `bindings`는 정의가 승인한 이름별 JSON 입력이다. 배치 행의 `site`는 하나 이상의 문자열로 구성한 경로다. 격자 좌표는 부호 있는 정수의 십진 표기로 저장하고 수치로 정렬한다. 기본 도형에는 사용 시점에만 해당 경로를 JSON 문자열로 바꿔 `Placement.id`에 넣는다. 편집 형상은 동일한 `Solid` 참조와 합성 행렬을 가진 `SolidPart`로 전개한다. 중복·비유한 값·특이 변환·허용량 초과는 결과 전체를 거절한다. 행 수와 중첩 곱은 할당 전에 호스트의 명시된 배치 한도와 대조한다. 한도를 넘겨도 일부만 표시하지 않는다.

**B04 검산.** [기본 상자 하나](verification/contract-identity.test.mts)와 `[12i,0,8j]` m 배치 32 × 32개는 `instancesFrom`에서 도형 1개, 배치 1,024개, 마지막 위치 `[372,0,248]`가 된다. 상자 1호출에 `part.place@1` 1,024개를 더하면 `program.compose`에서 `too_big`이다. 레시피로 1,024번 전개해도 전개 후 한도에 걸린다. 격자 행을 만드는 호출 하나로 저장하고, 개별 수정은 장소 키로 찾아 해당 행만 원형의 파생 출력으로 교체한다.

**저장할 것.** 생성 호출과 참조, 출력 순서, 선택 조건·고정 키, 레이어·투영·예산을 결정하는 레시피의 입력, 에셋 참조를 보존한다. 완성 스타일과 재질 정의는 `examples/`의 버전 있는 프로젝트 묶음에 둔다. JSON·YAML로 재개방할 때 정의·버전과 입력을 다시 확인하고 동일한 키·값·손실을 재생한다. 표시용 ID, 함수, 실행 세션, 선택 객체, GPU 버퍼와 캐시는 저장하지 않는다. B01의 형상 기준과 P1 측정 파일은 별도로 보존한다.

## 무엇이 같은가

아래는 판정에 필요한 자료의 논리형이다. 기존 타입의 필드는 그대로 쓰고 빠진 정보는 호스트가 같은 판의 대응표로 소유한다. `ElementKey`는 [현행 중첩 문자열 배열](../../../packages/engine/src/modeling/solid.ts#L5), `Stamp`와 `Scope`는 [Execution 타입](../../../packages/engine/src/execution/types.ts#L47)이다.

```ts
type Address = {
  document: string
  calls: string[]              // 레시피와 생성 호출의 경로
  placements: string[][]       // 바깥 배치부터 각 장소의 경로
  domain: 'part' | 'vertex' | 'edge' | 'face' | 'corner' | 'anchor'
  key: ElementKey
}
type InputCut = {
  scope: Scope
  baseRevision: number
  request: number
  stamps: Stamp[]
  definition: string
  assets: { id: string, version: string }[]
}
type Mapping = {
  parents: Address[]
  children: Address[]
  kind: 'kept' | 'derived' | 'split' | 'merged' | 'removed' | 'created' | 'unknown'
  cause: string[]
}
```

- **원본 주소.** 호출 경로는 원래 요소를 생성한 호출에서 시작한다. 재질 설정이나 출력 래퍼가 바뀌어도 원래 주소를 유지한다. `outputs[0] = finish`, `part.id = port`, `lift.cap`은 서로 다른 이름이다. 부품의 소속은 배치 경로로, 상위 선택 출력은 별도 `(call, output)`으로 찾는다. 원본 배열 위치는 [modelOptionPath](../../../packages/engine/src/modeling/source.ts#L166)로 그때그때 계산한다.
- **코너 주소.** P1의 단일 고리에서 `[faceKey, vertexKey, nextVertexKey]`로 한 면의 방향 있는 코너를 가리킨다. 고리가 늘면 고리의 안정 키도 필요하다. 동일한 주소가 둘이면 고정 선택을 거부한다. 좌표·양자화 색·삼각형 순번으로 키를 복원하지 않는다.
- **입력 판.** 실행 범위는 호스트가 발급한 문서 열기 단위의 고유 ID와 세대다. 두 월드가 같은 원본을 열어도 세션은 독립이다. 한 요청의 입력을 생산자가 확정한 동일 관측 시점으로 묶고 실제 값·행·변환 및 시드·품질·정밀도를 불변 사본 또는 대여로 보유한다. `Stamp`만으로 과거 데이터를 재구성할 수 없다.
- **실행 선택.** 범위·세대, 확정한 평가 버전, 출력과 소유 부품, 요소 종류가 모두 맞아야 [selectedFace](../../../packages/engine/src/modeling/selection.ts#L80)를 호출한다. `lift.cap`과 `finish`는 같은 면 객체를 공유해도 소유자가 달라 `model.selectionOwner`가 난다. 편집 후에는 선택 조건을 새 출력에서 다시 평가한다. `one`은 1개, `nonempty`는 1개 이상, `many`만 0개를 허용한다. `pin`은 유일한 결과가 원래 키와 같아야 한다.
- **표시 선택.** 호스트가 화면마다 `(scope, generation, view, displayRevision, artifact, LOD)`를 붙인다. 화면·선택표가 아직 유효한지 확인하고 `pickModelFace`에 그 화면의 산출물만 넘긴다. [같은 7번 판의 draw0과 0번 삼각형](verification/contract-identity.test.mts)은 전체에서 `m0`, 오른쪽에서 `m4`가 된다. 판 번호만 맞아도 다른 화면이면 거부한다. 편집을 적용할 때 최신 정상 평가 판과도 대조한다.

## 변환과 손실

| 변환 결과 | 대응표에 남길 값 | 고정 선택·부착 판정 |
| --- | --- | --- |
| 키 보존 또는 일대일 파생 | 부모 1개, 자식 1개, 생성 호출과 출력 | 같은 키는 다시 확인한다. 새 키로 옮기려면 명시한 참조 이행을 검증한다. |
| 분할·병합 | 모든 부모와 자식, 역할 순서, 가능한 면 내부 좌표 | 기존 고정 선택을 자동으로 옮기지 않는다. 더 좁은 조건이나 명명한 출력으로 다시 선택한다. |
| 생성·삭제 | 각각 빈 부모 또는 빈 자식, 원인 호출 | 삭제된 선택은 실패한다. 필수 부착·충돌이 사라지는 후보는 거절한다. |
| 대응 불명 | 확인한 범위와 불명 사유 | 원래 요소로 고정할 수 없다. 부품까지 확인되면 그 범위만 제공한다. |

오른손 좌표와 미터·라디안을 유지한다. 배열은 [열 우선 Affine](../../../packages/engine/src/modeling/compile.ts#L6), 변환 순서는 로컬 크기 → 회전 → 이동 → 바깥 배치다. 방향은 평행 이동을 제외하고, 법선은 역전치 뒤 정규화한다. 반사 시 감기와 접선 부호의 보정을 한 번만 적용한다. 전단은 [modelWorld의 선형 변환 처리](../../../packages/rendering/src/scene/model.ts#L25)를 거친다. 단위·공간·관측 주기가 다른 값은 명시적으로 변환한 뒤 연결한다.

변환마다 `(용도, 원본 주소, 입력·출력 판, 방법과 버전, 오차와 단위, 대응, 손실 항목과 사유)`를 기록한다. `ModelArtifact.losses`의 문자열 요약과 구조화한 보고서를 연결한다. 필수 정보의 손실은 출력 거부, 허용한 손실은 항목별 보고, 무보고 손실은 시험 실패다. `role`처럼 표시 버퍼에 없는 값은 출처표가 원본으로 연결되는 동안 조회할 수 있어야 한다. 파일에 표가 없다면 그 손실을 따로 보고한다.

**P4에도 적용할 경계.** 원본 표현과 변환 결과, 영향을 읽는 범위와 다시 계산한 범위, 이전·이후 경계와 부착, 대응이 사라진 위치를 구분한다. 저장과 게시에서 암묵적으로 원본을 덮지 않는다. P4의 [거리 정확도와 표면 추출](p4-volume.ko.md), [조각·가중치·변형 후 선택 수명](p4-deform.ko.md)은 `workshop@3`에서만 추가한다. 기존 모델은 볼륨·리그 없이 계속 열린다.

## 독립 확인

```sh
node --import tsx --test docs/features/procedural-modeling/verification/contract-identity.test.mts tests/modeling-{session,context,reference}.test.ts
```

이 검사는 기존 SDK의 소유자·선택 차이, 기본 모델의 공유 한도, 동기 편집과 두 Context 소비자의 반납을 재현한다. `workshop@2` 호출은 [2회차에 구현](progress.ko.md#2회차-ultra)했다. 자동 출처표와 비동기 호스트는 [03 통합 구현](prompt.ko.md#03-ultra-통합-구현)에서 검증한다.
