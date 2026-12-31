# Everlight IR-driven Tree Shaking · 01 Ultra 전체 시스템 분석

2026-12-30 · [기획안](proposal.ko.md) · [판과 실측](baseline.ko.md) · [43개 패키지 조사표](baseline.ko.md#packages) · [시험별 근거](#cases) · [02 Max에서 결정할 항목](#next)

**기존 함수로 선언을 만들고, 기존 컴파일러가 호출을 연결하는 지점에서 배포에 필요한 근거를 얻을 수 있다.** 이번에 확인한 공백은 두 곳이다. 연결한 구현을 원본 사용처까지 추적할 정보가 일부 사라진다. 또 필요한 구현을 정확히 알아도 현재의 공개 모듈 하나가 여러 구현을 한꺼번에 불러온다. 이 두 문제를 따로 측정해야 패키지 분리와 IR 분석의 효과를 구별할 수 있다.

| 관찰한 결과 | 원인 | 02에서 먼저 비교할 것 |
| --- | --- | --- |
| 설치본에서 같은 궤적 예측이 루트 469,084 B, `/predict` 513 B다. | 독립 진입점에는 좌표 검사와 예측만 남는다. | 이미 독립적인 함수는 같은 구현을 직접 공개하는 방법으로 충분한가. |
| 보행에서 한 발의 접지만 노출해도 소스 번들이 1,133,323 B다. `time.loop` 단독도 870,148 B다. | 접촉과 궤적 외에 시간대 자료와 곡선 구현이 들어온다. | 보행 위상에 필요한 주기 연산까지 어디서 분리해야 하는가. |
| `2 × sin(t)`의 설치본은 880,334 B다. 공간 수학 한 파일이 250,361 B를 기여한다. | 저작용 재공개와 실행용 기본 등록소 양쪽에서 공간 구현에 닿는다. | 검증과 실행기를 유지하고 선택한 구현만 정적으로 연결할 수 있는가. |
| 벡터 길이는 5인데 `ports=[]`다. 초기 게임 그래프에 호출이 없어도 이후 편집에서 연산을 요구한다. | 읽는 자원, 현재 바인딩, 미래에 허용한 선언은 서로 다른 정보다. | 누락 없이 분석할 범위와, 정보가 없을 때 보존할 실행 경로는 어디까지인가. |

01은 원인과 반례를 재현하는 단계다. 아래 판단은 [헌법 3·8·12·14·15장](../../../rules/constitution/README.md)과 [기존 연산·실행 계획 결정](../../records/history.ko.md#연산과-실행-계획)에 비추어 본 설계 후보이다. 새 공개 경로, 배포 계약, 목표 수치를 확정하지 않았다. 엔진과 예제, 입력 장치·매핑은 변경하지 않았다.

<a id="flow"></a>

## 1. 무엇을 따라가야 하는가

한 가지 출력에서 시작해 세 종류의 근거를 대조했다. 왼쪽에서 선택한 항목이 오른쪽에서 하나씩 대응한다고 가정하면 안 된다.

| 선언과 관찰 | 검증·연결된 실행 | 배포 파일 |
| --- | --- | --- |
| 출력 식, 입력 스키마, 함수 본문·인수, 공유 뷰와 사용 위치 | 기본 명령, 버전 있는 수치 호출, 이름으로 바인딩한 질의, 검증과 오류 재평가 | 실행 구현을 실제로 제공하는 모듈, 초기화 코드, 같은 구현의 다른 공개 경로 |
| 게임의 초기 상태와 외부 사건, 관찰·저장·복원, 추가할 수 있는 선언 | 조건, 상태 접근, 구독, 시간, 효과, 실패 처리, 호스트가 연결한 송수신과 실행 인스턴스 | 정적 참조, 지연 청크, 워커, 등록 모듈, 외부 제공자 |
| JS가 직접 가져온 함수, 모델·셰이더의 소비자 | 선언 밖의 호출, 빌드용 평가, 생성된 코드와 데이터 | 번들 입력, 실제 기여 바이트, 로드 조건, 설치 의존성과 에셋 |

예를 들어 `trajectory.predict`에는 게임 IR의 호출 노드가 없어도 [브라우저 호스트](../../../examples/giraffe-spin/athletics.js#L74)가 필요하다. 반대로 기린의 `ability`는 빌드할 때 엔진에서 실행되고, 배포 HTML에서는 결과표를 읽는다. 패키지 의존성 목록이나 실행 중 한 번 찍은 호출 목록 중 어느 한쪽만 사용하면 이 두 경우를 구분할 수 없다.

### 공개 API를 찾는 경로와 그 한계

- [CLI로 조회한 공개 이름과 실제 설치본](baseline.ko.md#discovery)을 먼저 대조했다. [워크스페이스 수집기](../../../packages/capability/src/workspace.ts#L19)는 `types → import → default` 순서로 TS 계열 경로를 찾고 출력 선언을 원본으로 역매핑한다. JS 문자열 경로, 수집되지 않은 예제, 실제 로드 조건을 모두 설명하지는 않는다. 궤적의 두 이름은 동일 함수로 색인되지만 기린 호출은 예제 검색에서 빠졌다.
- [패키지 목록](baseline.ko.md#packages)은 가능한 공개 경로를, 링커는 실제 식과 규칙이 요구하는 구현을, esbuild는 최종 파일에 포함된 코드를 보여 준다. 같은 이름이 여러 모듈에 있을 때는 해석한 패키지와 진입 파일까지 확인해야 한다. `@everlight/game-ui/canvas`는 이름이 같아도 소스와 설치본의 공개 함수가 달랐다.
- [모션 검사기](../../../packages/motion-inspect/src/index.ts#L9)의 `inspect.dependencies`와 `inspect.provenance`는 한 출력의 선행 노드와 라이브러리 판을 되짚는 기존 사례다. 이미 정렬된 비순환 계획에 적합하다. 이벤트 왕복, 지연, 새 구독은 한 번의 역순 순회로 끝난다는 근거가 없다.

<a id="operation"></a>

## 2. 같은 함수 합성이 어디까지 보존되는가

[계산 검산](probes/operation.mjs)에서 숫자 스키마를 공유하고 다음 다섯 입력을 각각 컴파일했다. 파이프와 부분 적용을 따로 시험했고, 복원 시 스키마를 다시 연결했다.

```js
import * as operation from 'everlight-engine/operation'
import { z } from 'zod'

const inputs = { t: z.number() }
const { t } = operation.inputs(inputs)
const wave = operation.math.sin(t)
const direct = operation.math.multiply(2, wave)
const piped = operation.pipe(wave, x => operation.math.multiply(2, x))
const twice = operation.partial(operation.math.multiply, 2)
const partial = twice(wave)
const curried = operation.curry(operation.math.multiply, 2)(2)(wave)
const result = operation.compile(direct, { inputs })
if (!result.ok) throw Error(result.error.code)
const restored = JSON.parse(JSON.stringify(result.value.document))
const lifted = operation.math.add(restored.value, 1)
```

다섯 정규 문서가 일치했다. `π/2`에서 모두 2이고 각 문서의 값에 1을 더해 다시 컴파일하면 3이다. 문자열 입력은 모두 `validation / schema.invalid / inputs.t`다. [부분 적용과 커링](../../../packages/engine/src/composition/functional.ts#L253)은 선두 인수를 고정하고 왼쪽부터 모은다. [수치 저작 함수](../../../packages/engine/src/operation/math.ts#L9)의 가변 인수 래퍼에는 커링 인수 수 2를 명시했다. JS 빌더를 직렬화할 필요 없이 생성된 식을 분석할 수 있다.

```json
{"kind":"operation","version":1,"value":{"op":"mul","args":[2,{"kind":"call","id":"math.sin","version":1,"options":null,"args":[{"read":"input.t"}]}]},"views":{}}
```

**함수 자체를 저장할 때도 기존 표현을 쓸 수 있다.** 위 다섯 경로에 더해 마지막 인수를 받기 전의 함수를 JSON으로 왕복했다. [lambda와 invoke](../../../packages/engine/src/composition/functional.ts#L185)는 작성 콜백을 한 번 실행해 매개변수·본문·고정한 인수를 데이터로 보존한다.

```js
const scaleSine = operation.lambda(['k', 'x'], ({ k, x }) =>
  operation.math.multiply(k, operation.math.sin(x))
)
const byTwo = JSON.parse(JSON.stringify(operation.partial(scaleSine, 2)))
const applied = operation.invoke(byTwo, t)
const fromCurry = operation.curry(scaleSine)(2)(t)
```

소스와 설치본에서 `byTwo.parameters`는 `["x"]`, `bound`는 `{"k":2}`였다. 두 적용 결과 모두 위 정규 문서와 같고, 재합성·입력 거부까지 같았다. 이 순수 식에서 호출 전 정보는 적용 뒤 사라진다. 반면 행이나 주체 바인딩이 필요한 식은 분석 당시 작업 트리의 `authoredCall`이 인수 순서와 고정 개수를 남기고, [expandCalls](../../../packages/engine/src/composition/operation-calls.ts)가 범위에 맞춰 전개한다. 따라서 **함수 사용 이유는 전개 전, 실행 구현은 바인딩 후**에 대조할 수 있다. 최종 문서만 받은 경우에는 그 문서에서 확인되는 위치까지만 설명할 수 있다.

| 지점 | 현재 확보되는 정보 | 배포 분석에서 놓치기 쉬운 것 |
| --- | --- | --- |
| [정규화](../../../packages/engine/src/operation/normal.ts#L213)와 [자식 순회](../../../packages/engine/src/composition/record-tree.ts#L24) | 문서 판, 입력 슬롯, 자유 변수와 범위, 뷰 전개·순환 검사, 정규 이름, `origins`와 `uses`. 작업본은 [메트릭 호출](../../../packages/engine/src/composition/operation-calls.ts)도 전개한다. | 정규화된 결과만으로 원본의 함수 이름이나 다섯 작성법을 복원할 수 없다. `mapChildren`은 인수와 바인더를 안다. 옵션·문자열 전체를 재귀 검색하면 `"model_vector_vec2"`라는 라벨까지 호출로 오인한다. |
| [계획](../../../packages/engine/src/operation/plan.ts#L145) → [질의](../../../packages/engine/src/composition/record-query.ts#L17) → [레코드 컴파일](../../../packages/engine/src/composition/record-plan.ts#L582) | `value`의 `mul`은 내장 이항 명령이다. `value.args[1]`의 `math.sin@1`은 [bindCall](../../../packages/engine/src/composition/algebra.ts#L452)에서 ID·판·인수·옵션을 검증한다. `input.t`는 슬롯 읽기다. | 모든 호출이 `kind: call`을 쓰지 않는다. 내장 명령은 이름과 피연산자 수, 수치 호출은 선택된 algebra와 바인딩, 포트는 종류·인수 수·제공자까지 알아야 한다. |
| [벡터 정의](../../../packages/engine/src/operation/vector.ts#L5) → [등록](../../../packages/engine/src/operation/kernel.ts#L57) → [external](../../../packages/engine/src/composition/record-plan.ts#L253) | `model_vector_vec2(t,4)`와 `model_vector_length(…)`가 각각 인수 2개·1개의 query로 연결된다. 둘 다 자원 의존성은 `{}`다. 로컬 `links`는 포트 객체를 보관한다. | [설명](../../../packages/engine/src/operation/plan.ts#L280)의 `ports`는 `main.dependencies.reads`다. `reads=["input.t"]`, `ports=[]`이면서 결과는 5다. `links`를 열 때 만든 호출 배열과 호출 위치는 공개 설명에 없다. |
| [세션](../../../packages/engine/src/operation/session.ts#L90) | 계획 하나를 여러 번 열 수 있다. `operation.execute`는 열고 읽은 뒤 정리한다. 같은 나눗셈 계획의 좌측 실행은 0.5 → 실패 후 0.5 → 0.2, 우측은 0.25 그대로다. | 재사용할 계획과 `open`이 소유하는 입력, 검증, 타이머·구독 및 카운터를 분리해야 한다. 정규 식이 같아도 입력 스키마와 호스트가 다를 수 있다. |

### 이미 제거하는 것과 아직 남는 것

1. [레코드 상수 접기](../../../packages/engine/src/composition/record-plan.ts#L179)는 리터럴로 계산 가능한 내부 연산을 접고, 실패하면 평가 시점을 보존한다. `choose(true, 2×3, vector)`는 두 번 접혀 6이 된다. 두 분기를 먼저 연결하므로 선택되지 않는 곳의 `math.sin@2`는 여전히 `compile / operation.version / args[2]`로 거부된다. 접힌 뒤에도 문서에는 원래 식이 남는다.
2. [공유](../../../packages/engine/src/operation/normal.ts#L155)는 반복되는 닫힌 컬렉션 선택을 뷰로 올리고 사용 위치를 보존한다. [계획 변환](../../../packages/engine/src/operation/plan.ts#L201)은 결합 집계, 투영, 시퀀스, 증분 인덱스 후보를 따로 다룬다. [두 사용 위치 대조](../../../tests/operation-analysis.test.ts#L40)처럼 물리 계획에서 뷰가 없어져도 원본 사용처가 둘일 수 있다. 임의의 스칼라 함수 동치 판정이나 배포 모듈 제거는 여기서 수행하지 않는다.
3. [게임 계산기](../../../packages/engine/src/composition/calculation.ts#L195)는 [기본 설정](../../../packages/engine/src/composition/optimization.ts#L4)에서 상수 접기와 조건 가지치기를 켠다. 피연산자 재사용, 산술 융합, 브로드캐스트 배치는 기본으로 꺼져 있다. [16가지 조합 시험](../../../tests/composition-optimization.test.ts)은 상태·난수·실패 순서를 비교한다. 게임의 정적으로 잘못된 나눗셈과 Operation의 런타임 0 나눗셈을 같은 단계로 옮길 수 없다.
4. [순서 보존 평가기](../../../packages/engine/src/operation/plan.ts#L184)는 순수한 빠른 경로에서 오류가 나면 [원래 순서로 다시 평가](../../../packages/engine/src/operation/session.ts#L158)한다. `t=0`에서 `1/t`는 `runtime / operation.failed`이며 원본 식은 `[]`, 저장 문서는 `["value"]`다. `2 + 1/t`는 각각 `["args",1]`과 `["value","args",1]`이다. 같은 정규 문서를 공유해도 오류 위치는 입력 표현에 따라 달라진다.
5. 호스트 포트가 있으면 순서를 보존한 경로를 처음부터 쓴다. 참인 조건의 반대쪽에 넣은 `probe(t)`의 **본문 호출은 0회**였다. 그러나 컴파일과 설명 뒤 0이던 포트 열기·스키마 검사 횟수는 정상 입력 뒤 각 1회, 거부 입력 뒤 각 2회였다. [열기](../../../packages/engine/src/composition/record-plan.ts#L742), [입력 검사](../../../packages/engine/src/operation/session.ts#L114), 본문 실행을 한 가지 사용 표시로 합치면 틀린다.

<a id="packages"></a>

## 3. 패키지 경로에서 실제 비용이 생기는 지점

[동일한 여섯 소비자의 네 판 비교](baseline.ko.md#bundles)와 [패키지별 전체 공개값 비교](baseline.ko.md#packages)는 실험 단위가 다르다. 다음은 한 함수 또는 한 로더만 노출한 첫 실험의 해석이다.

43개 중 **현 경로 유지 32개, 분리 검토 6개, 이번 배포 대상 외 5개**로 분류했다. 분리 후보도 근거의 강도가 다르다.

| 후보 | 현재 근거 | 02에서 효과를 구별할 비교 |
| --- | --- | --- |
| `everlight-engine`, `@everlight/locomotion` | 고정 사인과 접지 단독 소비자에서 불필요해 보이는 구현의 기여량까지 측정했다. | 수치 호출과 질의 등록을 분리한 경우, 주기 계산과 접지를 독립시킨 경우에 같은 결과·거부·세션 수명을 유지하는가. |
| `@everlight/contact`, `@everlight/motion` | 설치본의 [발판 잠금](../../../packages/contact/src/index.ts#L13)은 궤적 루트를 포함해 727,289 B다. 이름과 시각을 담는 [클립 마커](../../../packages/motion/src/index.ts#L378)에도 전환과 시간대 자료가 남아 1,217,430 B다. | 잠금 소비자에서 거리·예측 함수까지 가져오는 객체 초기화를 분리할 수 있는가. 클립 선언만 쓰는 경우 [재생기 초기화](../../../packages/motion/src/index.ts#L578)를 피할 수 있는가. |
| `@everlight/motion-inspect`, `@everlight/motion-policy` | [정적 의존성 조회](../../../packages/motion-inspect/src/index.ts#L9)는 motion-runtime을 포함해 1,159,978 B다. [숫자를 허용 범위로 제한하는 호출](../../../packages/motion-policy/src/index.ts#L65)도 월드 어댑터를 포함해 926,580 B다. | 분리한 정적 조회와 수치 처리에서 실행기를 불러오지 않아도 같은 순서와 결과를 얻는가. 기존 루트의 실행 기능과 오류도 유지되는가. |

크기는 변경 전의 전체 소비자 비용이다. 각 경로의 실제 절감량은 분리 전후를 같은 소비자로 비교해야 알 수 있다. 기존 `@everlight/trajectory/predict`는 유지 그룹에 있는 비교 기준이다.

**궤적.** [루트](../../../packages/trajectory/src/index.ts#L1)는 `trajectory` 객체에 경로 생성·속도·보간과 예측을 함께 담고 곡선을 가져온다. [독립 진입점](../../../packages/trajectory/src/predict.ts)은 같은 예측 함수를 내보낸다. 설치한 소비자의 함수 동일성, 높이 1, 음수 시간 거부, 양의 기여 파일 2개를 확인했다. `Vec3`는 타입 전용이다. 설치 시 엔진 peer 요구는 그대로다. **전송량, 타입 의존성, 설치량을 독립적으로 기록할 이유**다.

**보행.** [한 파일](../../../packages/locomotion/src/index.ts#L24) 안에서 `stance → phase → time.loop`가 실행된다. 동시에 `gait.footTrajectory`가 `xyz`를 쓰며, `locomotion.steer`와 `land`의 초기화가 각각 `trajectory.limitAcceleration`과 `contact.lock`을 읽는다. [시간 진입점](../../../packages/engine/src/chrono/index.ts)은 날짜와 시간대까지 다시 공개한다. [샘플링](../../../packages/engine/src/chrono/sampling.ts#L1) 자체도 곡선을 가져온다. 소스에서 시간대 JSON 322,582 B만으로도 기획상 25% 한도 283,330.75 B를 넘는다. 시간의 내부 파일에서 `time.loop`만 노출해도 470,964 B다. `/gait` 후보에는 독립적인 주기 계산, 음수 시간·주기 경계·오류 의미, 같은 `gait` 객체의 공개 범위를 함께 검토할 근거가 있다. 내부 파일을 소비자에게 직접 공개하는 실험은 하지 않았다.

**고정 사인.** [저작 진입점](../../../packages/engine/src/operation/index.ts#L13)의 도메인 재공개와 `plan → kernels → geometry`가 모두 [공간 수학](../../../packages/engine/src/spatial/math.ts)에 연결된다. [기본 일곱 묶음](../../../packages/engine/src/operation/kernels.ts)은 질의 포트 125개를 만들고 [표준 수치 집합](../../../packages/engine/src/composition/algebra.ts#L424)에는 25개 연산이 있다. `options.ports`는 기본 묶음에 더해지며 같은 이름의 다른 구현은 거부된다. `options.algebra`로 수치 구현을 바꿔도 이 포트 연결은 남는다. `compileIndex`도 기본 묶음을 받는다. 패키징하면 [코어 빌드](../../../scripts/core-package.mjs#L34)가 Three.js의 CPU 수학을 한 파일로 묶는다. 설치 후 `three` 패키지 이름으로 찾을 수 없어도 그 코드는 남는다. 등록소 파일 자체는 66 B에 불과해 파일 한 개의 크기로 우선순위를 매길 수도 없다.

**다른 패키지.** [deformation](../../../packages/deformation/src/morph.ts)은 내부 `morph`만 가져와도 같은 측정에서 약 1.05 MB다. [foundation/tools](../../../packages/foundation/src/tools.ts)와 [examples](../../../packages/foundation/src/examples.ts)는 루트의 `components`를 읽는다. [렌더링 필드](../../../packages/rendering/src/features/field/evaluate.ts#L13)는 `import './operators'`로 [연산을 등록](../../../packages/rendering/src/features/field/node.ts#L67)한다. 이 모듈만 부수 효과가 없다고 가정한 대조군에서 7,154 B가 빠지는 대신 상수 2가 `render.unknownOperator`로 실패했다. 분석 당시 작업 트리의 Rapier(`packages/physics-rapier/src/index.ts`)는 동적 청크로 약 2 MB를 옮긴 뒤에도 그 청크가 도달 가능했다. 신규 경로 후보는 독립 소비자, 초기화와 역참조, 설치본 크기, 오류 보존을 함께 대조해야 한다.

<a id="game"></a>

## 4. 게임에서는 언제 구현이 뒤늦게 필요해지는가

[게임 검산](probes/game.mjs)을 소스와 설치본에서 각각 실행했다. [compileGame](../../../packages/engine/src/composition/simulation.ts#L265)에서 검증한 게임은 [함수 전개](../../../packages/engine/src/composition/function-link.ts), [링커의 범위별 수집](../../../packages/engine/src/composition/plan.ts#L665), [프로세서 연결](../../../packages/engine/src/composition/processor.ts#L108)을 거쳐 실행 계획이 된다. 규칙의 읽기·이전 값·쓰기·감시·관계·발행·실패·처리기·바인딩과 수치 호출의 ID·판·위치를 재사용할 수 있다. 이전 값 읽기를 곧바로 자기 반응으로 보거나 모든 `emit`을 같은 이름의 `event`로 보내면 실제 실행과 달라진다.

| 현재 보이는 것만 남기는 가정 | 최소 반례와 관찰 | 보존 판단에 더 필요한 사실 |
| --- | --- | --- |
| 설명 첫 페이지에 없는 수신자는 필요 없다. | 51규칙에 시간과 상태를 더한 설명은 54개다. `Responder#last`는 51번째다. [기본 50, 최대 200](../../../packages/engine/src/composition/explanation.ts#L11)이고 읽기·쓰기 예시도 제한된다. | 전체 링크 자료와 외부에 허용한 진입 이벤트. 페이지 조회는 화면 표시용이다. |
| 같은 이름의 출력은 즉시 수신자를 실행한다. | `start → ask(3)` 직후 대기 0건. 호스트가 `ask`를 보내면 1건. 1,000 µs 뒤 공용 상태 4를 더해 `reply(7)`을 내도 `seen=0`이다. 호스트가 응답을 보내면 `seen=7`, 늦게 붙인 구독은 1회 통지된다. | 단일 게임의 명시적 재전달, [월드 연결과 수신 큐](../../../packages/engine/src/worlds/routes.ts#L87), [GAS 출력과 태그 연결](../../../packages/engine/src/gameplay/abilities/runtime.ts#L904)을 구별한다. 월드 순환은 호스트의 advance/step 한 번에 한 간선만 진행한다. |
| 아직 실행되지 않은 대기나 복구는 제거할 수 있다. | 위 대기 중 저장한 JSON을 복원하면 응답과 최종 스냅샷이 같다. 같은 계획의 다른 세션은 0이다. [원자적 실패](../../../tests/composition-error.test.ts#L218)는 파생값과 출력을 되돌리고, [병렬 복구](../../../tests/composition-parallel-time.test.ts#L89)는 남은 일을 취소한다. [작업 정리](../../../tests/composition-tasks.test.ts#L42)는 성공·실패·취소·시간 초과에 걸친다. | 대기·취소·정리, 복구 후 이어질 명령, 난수 소비 순서와 저장된 진행 위치. [seed 98765 복원](../../../tests/composition-snapshot.test.ts#L84)처럼 미래 관찰까지 비교한다. |
| 초기 `graph.operations`가 비면 사용자 연산은 제거해도 된다. | [빈 선택을 허용한 동적 시스템](../../../packages/engine/src/composition/plan.ts#L1780)은 최초 규칙·호출이 모두 0이다. `weight=4`인 Box를 생성한 뒤 제공자가 있으면 8, 없으면 **생성 편집 단계**에서 `operation.missing`이다. 오류 뒤 기존 실행의 호출 수는 0이다. | 현재 행에 연결되지 않은 원래 시스템, 앞으로 허용할 구조 변경과 [재연결](../../../packages/engine/src/composition/structure.ts). |
| 게임이 쓰지 않는 식은 아무도 못 읽는다. | 게임 그래프 호출 0개인 상태에 [관찰식](../../../packages/engine/src/composition/observation.ts#L47)을 붙이면 `Origin.seen`과 `probe.extra@1`을 요구한다. 입력 4에서 결과 8이다. | 읽기 전용 출력, 관찰 도구, 외부 수식과 구독의 허용 범위. |
| 컴파일은 사용자 코드를 실행하지 않는다. | `probe.extra@1`의 게임 연결에서 `bind` 1회·평가 0회, `go(4)` 후 평가 1회다. [옵션 검사와 bind](../../../packages/engine/src/composition/algebra.ts#L127), 사용자 `Processor.link`가 실제 실행될 수 있다. | 신뢰된 저작·검증 실행과 이미 생성된 선언·연결 자료를 읽는 분석의 경계. 제공자 정보를 얻기 위해 임의 코드를 실행해도 된다고 볼 수 없다. |
| 같은 ID와 판이면 같은 구현이다. | 동일 식에 같은 ID·판의 다른 시험 구현을 A→A→B→A로 주입하면 결과 8→8→12→8, 재컴파일 사유 `new/host/registry/registry`다. | [메모리 내 재사용 기준](../../../packages/engine/src/composition/incremental.ts#L84)과 설치 패키지 출처·옵션·잠금·타깃을 구분한다. |

**열린 입력도 소유자별로 다르다.** [Live 게임](../../../packages/engine/src/live/game.ts#L46)은 허용된 기존 이름의 `body` 또는 기존 `bound` 값을 `test/replace`한다. 미사용 `reserve(n)=n/2`를 `normal(n)=2n`의 새 본문에서 호출하도록 바꾸면 입력 8이 16→4→실행 취소 후 16이다. 새 이름의 `add`와 허용 밖 `replace`는 거부됐다. [진행 중 지급](../../../tests/live-runtime/functions.test.ts)은 변경 거부와 이전 결과 유지를 따로 검사한다. [Progressive 모델 시험](../../../tests/progressive-model.test.ts#L386)에서는 `carrier`가 아직 없는 `rack`을 참조하면 미리보기 없이 보류된다. 잘못된 추가는 판을 바꾸지 않고 나중에 `rack`이 도착하면 검증 후 확정한다. 이 동작은 [모델 바인딩](../../../packages/engine/src/modeling/assembly-binding.ts#L23)이 허용한 범위다. T07의 ‘새 함수 추가’를 모든 Live 소유자의 현행 기능으로 간주할 수 없다.

<a id="giraffe"></a>

## 5. 기린에서 실제로 사라진 것은 무엇인가

[재빌드·전이표·브라우저 검산](baseline.ko.md#giraffe)에서 네 경로를 분리했다.

| 경로 | 확인한 실행 경계 | 범용화할 때의 반례 |
| --- | --- | --- |
| [동기 행동](../../../examples/giraffe-spin/abilities.ts#L56) | `mode, meals, adult`와 서로 다른 외부 사건 9개로 도달 상태를 늘린다. 매 칸은 `withInitial`로 별도 실행하고 `ability.busy`만 거부로 기록한다. [초기 상태부터 사건 재생](../../../examples/giraffe-spin/abilities.test.mjs#L6)으로 459개 모두 대조했다. | 수치 입력을 바꾸는 실험에서 증가량 1을 `composition.payload()`로 바꿔도 표가 같았다. `trySend(name)`이 [기본값 1](../../../packages/engine/src/composition/simulation.ts#L2652)을 쓰기 때문이다. 변경한 원본에 `bite(2)`를 보내면 2/8, 표는 1/8이다. 현재 게임의 상수 1은 정상이다. 표 생성에는 상태 열 외에도 가능한 사건 값의 증명이 필요하다. |
| [바람](../../../examples/giraffe-spin/wind.ts#L21) | 세 식을 컴파일해 숫자·입력·add·mul·`math.sin@1`만 JS와 GLSL로 내린다. [입 접촉](../../../examples/giraffe-spin/feeding.js#L47)과 [정점 셰이더](../../../examples/giraffe-spin/shaders.js#L47)가 소비한다. | JS에서 `sway`만 남길 수 있지만 `windGLSL`은 세 함수가 한 문자열이다. 지원하지 않는 cos를 넣으면 생성이 거부된다. 생성 전의 출력 선택과 생성 후의 JS 제거는 단위가 다르다. |
| [직접 궤적 참조](../../../examples/giraffe-spin/athletics.js#L1) | `main → motion → athletics → trajectory/predict → vector`가 실제 번들에 남는다. 게임이 발사·착지·접촉 시점을 결정한다. | 게임 선언에 궤적 노드가 없다는 이유로 호스트의 공개 경로를 제거하면 점프 계산을 잃는다. |
| [모델 부호화](../../../examples/giraffe-spin/bake.ts#L184) | 부모 판과 기획 판의 HTML 차이는 −19,697 B, 모델 base64 차이는 −24,868 B, 나머지는 +5,171 B다. 역변환한 차분 데이터는 같다. | 이 차이를 IR에 의한 JS 절감으로 합산할 수 없다. 같은 모델·압축·카메라를 고정한 비교가 필요하다. |

<a id="cases"></a>

## 6. T01~T12에서 무엇까지 확인했는가

[인수 시험 원문](development.ko.md#cases)을 01의 증거와 연결했다. **모든 행은 기존 동작에 대한 조사다.** 아직 새 선택기가 없으므로 최적화 인수 통과로 세지 않는다.

| ID | 원본에서 재사용할 근거 | 남은 공백 또는 실패 대조군 |
| --- | --- | --- |
| T01 | [다섯 작성법과 재합성](probes/operation.mjs), 같은 문서·값과 입력 거부 | 구현 목록의 동등성, 표현별 원본 위치를 보존한 배포 |
| T02 | 같은 JSON 로더에서 사인 → 벡터 추가 → 제거. 호출명 라벨은 문자열, 길이는 5 | 현재 고정 사인·벡터 모두 179개 소스 파일 기여. 실제 선택·복원과 산출물 동일성 미지원 |
| T03 | [설치본](baseline.ko.md#install) 함수 동일성·타입·높이·오류·비공개 경로 거부, 하위 번들 2파일 | 새 처리 과정에서도 루트 호환·독립성을 유지하는 회귀 필요 |
| T04 | 루트 지지·들기·지지와 잘못된 위상·시각 오류, 시간·접촉·궤적 경로 실측 | `/gait`는 미공개. 시간 모듈까지 포함해 새 소비자와 비교해야 함 |
| T05 | [51규칙·명시적 왕복·복원과 구독](probes/game.mjs), [월드 메시지](../../../tests/multi-world-messages.test.ts#L83) | 순환 분석의 종료, 재합성 뒤 새 연결과 마지막 소비자 제거 |
| T06 | 선택되지 않은 잘못된 판, 순서 보존 오류, [원자성·정리·난수 회귀](baseline.ko.md#tests) | 선택본에도 같은 검증 단계와 오류·호스트 호출 순서가 남는지 대조 |
| T07 | 기존 미사용 함수 호출과 undo, 미지원 추가 거부, Progressive의 늦은 정의 | 소유자별 허용 변화·제한 배포·확정본 내보내기와 마지막 정상 상태 |
| T08 | 바인더·검사·포트 열기 횟수, 중복 포트·누락·판 불일치, [필드 등록 누락](probes/bundles.mjs) | 외부 패키지가 같은 등록 계약으로 참여하고 부수 효과가 정확히 한 번 실행되는지 검증 |
| T09 | 직접 JS 참조, CLI 별칭과 실제 이름 차이, 타입 전용 `Vec3`, [Rapier 청크](baseline.ko.md#controls) | 임의 동명 패키지·조건별 제공자 충돌과 배포 보고서 대조 |
| T10 | 두 세션 독립 실행, 실패 후 직전 값 보존, A/A/B/A 바인딩 교체 | 입력 스키마·플랫폼·허용 집합 변경에 따른 배포 캐시 무효화와 재현성 |
| T11 | [8→4→8, 459칸·279칸, 접촉·브라우저·바람](baseline.ko.md#giraffe) | 기존 엔진과 표, 향후 선택본의 3자 대조 및 같은 조건의 시각적 회귀 |
| T12 | 빈 algebra의 `operation.missing`, 초기화 누락 실패, 같은 예측을 루트로 되돌리면 파일 2→101 | 새 공급자 목록에서 필수 구현을 빼거나 전체 등록소를 다시 넣어 자동 적발하는 시험 |

<a id="next"></a>

## 7. 02 Max 재개점

1. **먼저 같은 행위를 비교할 수 있게 한다.** [기존 실패](baseline.ko.md#checks)를 분리하고 P0에서 사용할 소스 판·설치본·색인을 동결한다. 기존 공개 API 분류, Compose 빌드와 cinematic 선언 타입 문제 중 무엇을 선행 수정해야 하는지 구분한다. `/canvas`처럼 입력이 달라지는 비교는 제외한다.
2. **공개 단위와 실행 선택을 교차 비교한다.** P1에서 기존 궤적과 보행·시간의 물리 경계 후보를, P2~P4에서 기존 실행기 전체 연결과 선택 연결을 비교한다. 전용 생성은 같은 오류·수치 의미를 지킬 수 있는 범위에서 별도 비교한다. [04의 A/B/C](development.ko.md#measure)에서 패키지 분리·사전 계산·데이터 압축의 차이를 IR 이득에 넣지 않는다.
3. **기존 선언 위에서 합성이 닫히는지 정한다.** 식의 원본과 바인더, 포트, 게임 프로그램, 호스트 연결에서 요구사항과 출처를 각각 모으고 합칠 수 있는지 검토한다. A의 발행과 B의 수신을 합칠 때 연결 자체를 다시 확인한다. 구현 집합의 중복 제거가 호출 횟수·효과 순서를 바꾸지 않아야 한다. 현재 반례들은 추가 연결 정보의 필요성을 보인다. 새 저작 DSL이나 범용 실행기의 필요성까지 입증하지는 않는다.
4. **제거할 수 없는 이유를 먼저 분류한다.** 고정 문서에도 입력값과 거부 경로가 남는다. 유한 교체는 허용 후보를, 열린 세션은 소유자가 받을 수 있는 선언과 저장 복원을 포함해야 한다. 미확인 제공자·부수 효과를 어디까지 보존할지, 필수 구현 누락과 엄격 모드 거부를 어떻게 구분할지 정한다. 신뢰된 컴파일과 분석 전용 자료 사이의 경계도 필요하다.
5. **P5~P6에서 독립 검증자가 읽을 증거를 정한다.** 원본 위치 → 연결된 연산·효과·제공자 → 조건별 공개 경로 → 설치 파일·실제 기여 청크가 이어지는지 확인한다. 동작 대조와 크기 대조를 분리하고, 04 수치와 중단 한도는 02에서 검토한다. 이번 단계에서 개선 반복이나 최종 합격 판정을 시작하지 않았다.
