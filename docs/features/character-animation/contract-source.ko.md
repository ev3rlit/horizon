# 02 · 선언과 연결

[통합 설계](contract.ko.md) · [식물 원본](reed.source.json) · [01의 연결 반례](analysis.ko.md#composition) · [모델링 원본 규약](references.ko.md#modeling) · [시험 A](contract-verification.ko.md#a)

**하나의 조각은 값을 받아 다음 함수가 읽을 선언을 만든다.** 저장할 때는 그 조각을 어떤 이름과 인수로 호출했는지 남긴다. 실행 계획을 다시 열 때는 실제로 사용한 정의와 에셋도 대조한다. 아래 새 함수와 형식은 03 구현 계약이다.

<a id="author"></a>

## 함수 호출을 저장하는 규칙

`pipe`는 왼쪽 결과를 다음 함수에 넘기고 `partial`은 앞 인수를 고정한다. [기존 함수](../../../packages/engine/src/composition/functional.ts)와 [compose](../../../packages/engine/src/composition/dsl.ts#L54)의 의미를 유지한다. 각 작성 함수는 **호출 ID를 처음에, 앞 단계의 결과를 마지막에** 받는다. 이는 v2의 짧은 예시에 편집 가능한 호출 위치를 보충한 것이다. 고정한 ID는 한 합성 안에서 한 번만 쓴다. 두 팔에 반복할 때는 각각 다른 레시피 범위에 둔다.

```ts
// 03에서 제공할 작성 인터페이스. plant와 angle은 문서 입력을 가리킨다.
const axis = plantChain('axis', 2)
const local = pose.drive('bent', { bend: angle }, axis)
const solved = pose.forward('placed', local)
const binding = bindSkin('binding', axis, 'stemWeights', 'rest', plant)

const flex = partial(deform.skin, 'flex', binding, solved)
const stem = pipe(plant, flex)
const same = deform.skin('flex', binding, solved, plant)  // 별도로 만든 동등한 선언
const outputs = { stem, sockets: solved }
```

- 작성 결과는 `{program, outputs}`를 만들 수 있는 불변 조각이다. 각 출력은 생산 호출과 출력 이름, 앞선 선언 조각을 보유한다. 동일한 조각을 두 갈래에서 참조하면 **한 번만 선언**한다. 수집기는 같은 작성 조각의 재방문만 생략하고, 별개 호출 둘이 같은 ID를 선언하면 인수가 같아도 거절한다. 저장 문서에서 공유는 언제나 참조로 쓴다. 호스트 객체 동일성을 실행 중의 키로 쓰지 않는다.
- 작성 함수는 해당 정의의 `library.use`로 만든 호출과 정적 출력 정보를 조립한다. `defineFeature`의 실제 전개는 연결할 때 한 번 수행한다. `compose`는 목록만 펼친다. `pipe(plant, flex)`와 `flex(plant)`, 위 `same`, 같은 레시피의 전개 결과를 **각각** 비교한다. 세 결과를 한 문서에 중복 선언하지 않는다.
- 정의를 묶어 배포하는 쪽은 내부 호출·매개변수·공개 출력·원본 경로를 함께 제공한다. 조합을 다시 `defineFeature`로 등록하면 기존과 같은 호출 형태를 갖는다. 전개 결과의 `scope` 아래에 내부 ID를 두고 레시피 경계를 넘을 때 지정된 공개 출력으로 재매핑한다. 예를 들어 `left.arm.wrist`라는 연결 문자열을 파싱하지 않는다. 바깥에서는 `{from:"left",output:"grip"}`만 참조하고 내부 경로 `["left","arm","wrist"]`는 검사 도구에서 추적한다.
- 파생본은 원본을 보존하고 선택한 정의·호출만 명시적으로 바꾼 새 원본이다. `flex` 뒤에 `ripple`을 추가하면 `outputs.stem`만 새 호출로 돌리고 `sockets`와 원래 `flex`를 보존한다. 합성 결과를 화면에 굽거나 특정 시각에 고정하는 작업은 [새 산출물 생성](contract-geometry.ko.md#transfer)이다.

<a id="data"></a>

## 원본 버전 1

[reed.source.json](reed.source.json)은 [v2의 다섯 호출](proposal-v2.ko.md#source)과 같은 데이터다. 아래 표기에서 `Id`는 [현행 단일 토큰](../../../packages/engine/src/identifier.ts), `Nat`는 0 이상 안전한 정수다. `Key`는 비어 있지 않은 구조화 경로다. 음수·실수 인덱스, 비유한 수, 중복 매핑 키와 알려지지 않은 필드를 거절한다. JSON과 YAML의 중복 키는 객체로 합쳐지기 전에 원문 읽기에서 검사한다. 단위는 [기존 단위 목록](../../../packages/engine/src/units/index.ts)을 쓴다.

```ts
type Asset = { asset: Id, revision: Nat, output: Id }
type SignalSource = { source: Id, unit: Unit, clock: Id }
type InputRef = { input: Id }
type OutputRef = { from: Id, output: Id }
type Ref = InputRef | OutputRef
type Call = { use: string, options: { id: Id, [name: string]: unknown } }
type AnimationSource = {
  kind: 'animation.source', version: 1, id: Id, library: string,
  inputs: Record<Id, Asset | SignalSource | { source: Id, contract: Id, clock: Id }>,
  program: { version: 1, compose: Call[] },
  outputs: Record<Id, OutputRef>
}
```

1. `library`와 `use`는 호스트 목록의 정확한 버전 이름이다. `garden@1`을 `garden@2`로 자동 대체하지 않는다. 실제 정의의 식별자·내용 판, 인수 스키마·결과 계약·커널 판, 에셋과 입력 계약의 판을 묶은 **해석 기록**을 계획과 함께 돌려준다. 원본 판은 프로젝트가 공급한다. 동일 ID·판에 서로 다른 본문이 있으면 거절한다. 이행은 원본과 새 사본, 구·신 키 대응, 손실을 함께 반환한다.
2. `inputs`는 빈 표도 허용한다. 에셋은 고정된 공개 출력만, 스칼라는 호스트가 공개한 실제 `PortContract`와 일치하는 단위·시계만 가리킨다. 세 번째 형식은 공간 변환, 지면, 자세 등 버전 있는 구조 입력이다. `contract`는 설치한 스키마와 의미 정보의 ID다. 입력 선언이 임의의 호스트 포트를 만들거나 권한을 얻을 수 없다.
3. [공통 라이브러리](../../../packages/engine/src/composition/library.ts#L163)에 전달하는 것은 `program`뿐이다. 각 목록은 1~1,024개다. `options`는 `use`별 엄격한 스키마를 적용한다. `outputs`는 공개 이름을 하나 이상 요구한다. 참조는 같은 범위의 호출 또는 명시한 입력에만 연결한다. 외부 입력을 그대로 재공개하려면 의미가 있는 원래 생산자의 출력을 레시피 경계에서 전달한다. 비공개 내부 경로로 우회할 수 없다.
4. 재귀 전개는 정의 스택을 검사한다. 03 기준 중첩 16단계, 전개 후 원시 호출 4,096개까지 허용하고 초과를 원인 호출에서 거절한다. [공통 자료 한도](../../../packages/engine/src/declarations.ts)도 적용한다. 대량 정점과 키 표본은 개별 호출로 늘리지 않고 판을 가진 자산의 배열로 전달한다. 원본에는 실행 함수, Zod 객체, 장치 핸들, 변경 가능한 상태를 저장하지 않는다.

### 식물의 전개 계약

각 행의 인수에는 공통 `id`가 있다. 표의 `S`, `K`, `F`는 임의 문자열을 맞추는 자리가 아니다. 생산자가 제공한 아래 식별 자료와 좌표 기준을 그대로 전달한다.

| 설치 정의 | 나머지 인수 | 공개 출력과 의존 |
| --- | --- | --- |
| `plant.chain@1` | `segments: 2` | 프로젝트 정의다. `skeleton`은 식물 공간의 Root와 Stem, 구동값 `bend: deg`를 가진 S다. 둘 다 원점이며 Stem의 부모는 Root다. |
| `pose.drive@1` | `skeleton: Ref, channels: Record<Id, Ref>` | `local: LocalPose<S>`. `bend` 공급자가 하나여야 한다. |
| `pose.forward@1` | `pose: Ref` | `resolved: ResolvedPose<S>`. 부모 누적을 한 번 한다. |
| `skin.bind@1` | `geometry: Ref, skeleton: Ref, weights: Id, bindPose: 'rest'` 또는 같은 세 인수와 `inverseBind: Ref` | `binding: SkinBinding<K,S>`. 형상·가중치·골격의 기준을 고정한다. 두 바인드 방식 중 정확히 하나를 쓴다. |
| `deform.skin@1` | `geometry: Ref, binding: Ref, pose: Ref` | `geometry: Geometry<K,SpaceOf<S>>`. `binding`이 요구한 K와 해결된 S를 검사한다. |

이 예에서 `S = ["reed", ["axis","skeleton"], 1, 1]`이다. `SpaceOf<S>`는 S의 골격 공간을 뜻한다. `reedModel` 7판 `stem`에는 [D의 형상과 점 속성](contract-verification.ko.md#d)이 있다. `angle`은 `windBend`가 `growth` 시계로 제공하는 0~90° 스칼라다. 입력 예시의 2는 두 관절을 만드는 프로젝트 인수다. 범용 엔진에서 마디 수와 관절 수의 관계를 정하지 않는다. `sockets`는 해결된 자세를 공개하는 이름이고 `stem`은 다른 형상 연산에 다시 넣을 수 있다.

### 여행자에게도 같은 원본을 쓴다

식물의 다섯 호출 이외에 [여행자 예](contract.ko.md#1-한-자세를-여러-결과로-나눈다)를 저장할 때는 아래 형식을 쓴다. 정의 이름에는 모두 `@1`을 붙인다. 표에서 생략한 `id`는 공통 필수 인수다. 별도로 적은 키와 정책 외의 값은 `Ref`다. 마스크·사슬·타깃처럼 큰 정적 자료는 판이 있는 자산의 출력으로 연결한다. `base`는 작성 함수의 마지막 인수다.

| 정의 | 원본 `options`의 필드 | 출력 |
| --- | --- | --- |
| `pose.sample` | `clip, time` | `patch`와 도형별 `coefficients`. 클립의 관절·도형 키를 연결한 결과를 쓴다. |
| `pose.fill` / `pose.mix` | `patch, base` / `weight, target, base` | 완전한 `local` |
| `pose.layer` / `pose.delta` / `pose.add` | `mask, patch, weight, base` / `reference, pose` / `delta, weight, base` | `local` / `delta` / `local` |
| `pose.reach` | `chain, goal, policy, base`. `policy`는 `clamp` 또는 `reject`다. | `local`과 `contact`. 목표가 바뀔 때 잔차도 재평가한다. |
| `pose.when` | `condition, then, base` | `condition`은 참·거짓, 두 가지는 같은 S의 `local`이다. 선택한 쪽의 접촉만 전달한다. |
| `pose.at` | `joint, pose`. `joint`는 해당 골격의 키다. | 해결된 자세에서 읽은 `transform` |
| `deform.morph` / `deform.displace` | `targets, coefficients, geometry` / `field, geometry` | `geometry`. 후속 변위는 장의 공간·방향 계산과 경계 계약이 필요하다. |

`pose.when('holding', onBike, grip)`의 마지막 인수인 함수는 **작성 단계에서만** 쓰인다. `wave`를 받으면 `grip(wave)`를 한 번 선언한 뒤 아래와 같이 두 출력을 가리킨다. 조건이 거짓이면 `grip`만을 위한 표본 계산은 0회다. 다른 공개 출력에서 `grip.contact`를 직접 요구하면 그 요청 때문에 평가할 수 있다. 조건부 결과의 접촉을 소비하는 쪽은 선택되지 않았을 때의 부재도 처리해야 한다.

```json
{
  "use": "pose.when@1",
  "options": {
    "id": "holding",
    "condition": { "input": "onBike" },
    "then": { "from": "grip", "output": "local" },
    "base": { "from": "wave", "output": "local" }
  }
}
```

시계 이름은 설치한 시계의 참조다. 스칼라를 연결하기 전에 양쪽의 이름을 실제 `cadence`로 풀고 방향·범위·공간을 포함한 서명을 검사한다. [01의 2 Hz와 1 Hz 대조](composition.probe.mts#L164)는 원본 이름이 같아도 실패한다. [실행 시험](contract-execution.ko.md#time)에서는 느린 바람을 먼저 선택한 뒤 각도 값을 소비 시점으로 전달한다. 선택 전의 원본 시각은 유효 기한을 판단할 때까지 보존한다.

<a id="link"></a>

## 연결과 진단의 순서

| 단계 | 공통 경로와 여기서 추가하는 검사 | 실패 시의 증거 |
| --- | --- | --- |
| 원본 읽기 | [declarationSource·Writer](../../../packages/engine/src/authoring.ts), 자료 검사와 루트 스키마를 적용한다. `library.search/catalog`에 [symbols](../../../packages/engine/src/composition/symbols.ts)로 ID 선언과 참조 역할을 보인다. | 원문 형식·문서 판·정의·인수 오류와 원본 경로 |
| 전개 | [defineFeature 또는 defineFeatureResult](../../../packages/engine/src/composition/library.ts)로 같은 정의를 한 번 실행한다. `expand(program, record)`의 콜백은 인덱스·부분 번호·`sourcePath`만 수집한다. | 기존 `feature.*` 원인의 경로 앞에 `program`을 붙인다. 콜백 안에서 도메인 검사를 던지지 않는다. |
| 색인 | 범위별 호출 명부를 만든 뒤 간선을 모은다. 중복 검사를 `Map.set`보다 먼저 한다. 참조 위치는 정의의 인수 스키마가 명시한다. 임의 객체의 `from` 속성을 검색하지 않는다. | `animation.duplicateCall`에 최초 위치와 두 번째 위치, `animation.unknownCall`, `animation.privateOutput`, `animation.output` |
| 순서 | 모든 호출과 출력의 연결을 검사한다. [executionOrder](../../../packages/engine/src/composition/graph.ts)에 키 경로순으로 정리한 생산자 관계를 넘긴다. 순환의 각 간선에서 소비자의 원본 위치를 찾는다. | `animation.dependencyCycle`과 순환 경로. 지연은 실행 계약에서만 허용한다. |
| 의미 | 생산자의 실제 결과로 형식 변수를 통일한다. 값은 [checkConnection](../../../packages/engine/src/composition/ports.ts#L46), 나머지는 종류·공간·단위·시계·S·K·바인드 판·속성·위상 조건을 검사한다. `pose.when`의 양쪽도 검사한다. | `signal.*`, `animation.portKind`, `animation.skeletonMismatch`, `animation.geometryMismatch`, `animation.attribute` 등 |
| 계획과 조회 | 유효한 전체 그래프에서 요청한 공개 출력과 명시한 필수 검사의 선행 작업만 실행한다. 계산식은 [Operation](../../../packages/engine/src/operation/plan.ts)의 `plan.document`, 입력 스키마 ID와 바인딩으로 보존한다. | 권한·커널·값 범위·판·수명 오류를 소유 호출로 역추적한다. 원본에 없는 실행 주소를 영구 ID로 반환하지 않는다. |

**예를 들어 `flex.pose`가 `bent.local`을 읽으면** 01의 정렬은 성공한다. 03은 `animation.portKind`, `phase=compile`, `path=["program","compose",4,"options","pose","output"]`을 반환한다. `context`에 기대 `resolved`, 실제 `local`, 소비자 `flex`와 생산자 `bent`의 호출 경로와 판을 넣는다. 호출을 뒤집으면 4가 0이 된다. 같은 범위의 잘못된 공개 출력도 그 `outputs` 위치를 가리킨다.

[EngineIssue와 Result](../../../packages/engine/src/result.ts)를 그대로 쓴다. 입력 거절은 `rejection`, 외부 실패는 `failure`, 취소는 `cancelled`, 계약을 어긴 내부 결과는 `invariant`다. 기존 에러 코드는 `cause`로 보존한다. 한 단계에서 여럿이면 원본 위치순 첫 오류를 반환하고 검사 도구는 나머지를 페이지로 제공한다. 형식 검사가 끝나지 않은 조각에서 후속 오류를 추측하지 않는다.

<a id="plan"></a>

## 새로 공개할 경계

```ts
compileAnimationSource(source, definitions, contracts) → Result<AnimationPlan>
bindAnimation(plan, assets, kernels)                   → Result<BoundAnimation>
evaluateAnimation(bound, sample, requestedOutputs)    → Result<AnimationSample>
inspectAnimation(plan, callPath)                      → Result<Description>
```

- **계획**은 원본과 해석 기록, 키별 의존 관계, 읽기·쓰기·효과, 값 계획과 필요한 도메인 연산, 출처를 묶는다. 실행 가능한 중간 표현을 하나 더 저장하지 않는다. 선언과 의미가 같아도 현재 원본 인덱스 표는 각 문서에서 다시 만든다.
- **연결본**은 에셋의 실제 판·형상·영향 목록을 검사하고 관절 대응, 역바인드, 정점 구간과 실행별 작업 공간을 만드는 방법을 보관한다. 실행기·재생 시계·GPU 자원은 공유하지 않는다. 동일 형상의 재바인딩도 후보를 따로 만들고 전부 통과한 뒤 교체한다.
- **표본**은 입력과 같은 시점·판을 가진 요청별 출력 표, 경계, 제약 잔차·출처와 손실 보고를 갖는다. 상태가 필요한 연산에는 직전 상태도 명시적으로 주고 다음 상태 후보를 돌려받는다. 조회 자체로 상태나 사건을 게시하지 않는다. [실행 소유자](contract-execution.ko.md)가 확정한다.
- **도구**는 정의별 입력 스키마·출력 이름·의미·필수 속성·자원과 효과, 전개 조각과 원본 경로, 선택된 실행 방법을 조회한다. [스키마 등록](../../../packages/engine/src/schemas/index.ts#L148), CLI와 편집기는 같은 연결기를 쓴다. `Pose<C>` 등 기존 문서의 읽기 의미는 유지한다. `animation.source`를 기존 `rig`의 추가 필드로 끼워 넣지 않는다.

기본 제공 기능과 사용자 기능은 같은 등록 표를 사용한다. 조합은 공개 호출로 확장한다. 새 계산이 꼭 필요하면 정의에 `{id, version, inputs, outputs, reads, writes, effects, topology, bounds, implementations}`를 공개하고 호스트가 허용한 구현만 연결한다. 순수 계산의 `effects`는 비어 있어야 한다. 코드 실행 권한을 문서에서 얻지 않는다. 어떤 경로도 지원하지 않으면 `animation.unsupported`로 실패한다. 캐릭터 이름과 GPU API 분기를 공통 합성 계층에 넣지 않는다.
