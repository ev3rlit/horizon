# Everlight IR-driven Tree Shaking · 02 Max 통합 설계

2026-12-31 · [04 측정과 개선](results.ko.md) · [03 구현과 검증](progress.ko.md) · [사용 가이드](usage.ko.md) · [02 근거와 재현](design-evidence.ko.md) · [01 분석](analysis.ko.md) · [43개 패키지 결정](baseline.ko.md#packages) · [개발 계획](development.ko.md)

**기존 컴파일러가 확인한 호출을 기존 실행기에 정적 ESM으로 공급한다.** 이를 위해 독립적으로 가져올 가치가 있는 공개 경로를 먼저 나눈다. 저자는 지금처럼 함수와 게임을 합성하고 빌드에는 배포할 선언과 허용할 변경 범위를 건넨다. 연산 이름 목록을 따로 관리하지 않는다. 이 문서는 P0~P6의 설계 계약이다. 새 공개 경로, 명령과 합격 조건의 구현·통과는 03부터 기록한다.

[선택 근거](#choice) · [함수와 데이터](#api) · [수집과 합성](#collect) · [대상과 수명](#scope) · [패키지와 연결](#exports) · [오류와 보고서](#report) · [페이즈](#phases) · [인수 시험](#tests) · [측정과 종료](#budget)

<a id="choice"></a>

## 1. 무엇을 선택하는가

[헌법 14장](../../../rules/constitution/README.md)과 [결정 이력](../../records/history.ko.md#ir-driven-tree-shaking)을 적용한다. 제거 단위는 **배포 대상의 구현과 그 모듈**이다. 기존 선언의 유효성, 권위 상태, 상태 전이와 관찰 계약은 고정한다. 예를 들어 헤드리스 실행이 장면 표현을 요청하지 않아도 바람의 시각과 입·잎의 접촉 판정은 남는다. 보이지 않는 상태, 화면 밖 실행, 나중에 읽을 값도 같은 규칙을 따른다.

| 동일 원본과 관찰 | 공개 경로만 분리 | 기존 실행기 + 선택 연결 | 전용 코드 생성 |
| --- | --- | --- | --- |
| `2 × sin(t)`, 같은 입력 검사 | 저작용 재공개를 끊어도 전체 등록이 남는다. | `mul`과 `math.sin@1`, 검증·실패 경로를 보존한다. 수치 외 커널을 뺀다. | 직접 계산은 작아질 수 있다. 비유한 값, 위치와 평가 순서, 버전별 오류를 재현할 별도 코드가 든다. |
| `length(vec2(t,4))` | 문서에 숨은 두 호출을 JS 로더만으로 구별할 수 없다. | 자원 읽기 0건이어도 벡터 두 호출과 구현 묶음을 잇는다. | 스칼라로 바꾸려면 차원, 중간 값, 검증과 큰 수의 동등성까지 입증해야 한다. |
| 단일 발 `stance` | 시간 계산과 검증만 연결하면 충분하다. 이 경로를 채택한다. | 직접 JS 호출도 보존 근거에 넣는다. 선언 변환은 필요 없다. | 음수 순환, 경계와 오버플로 처리를 중복 구현할 이유가 없다. |
| 기린의 같은 규칙·바람·모델·조작 | `/predict`만으로도 직접 참조를 격리한다. | 전체와 선택 실행기에서 각각 같은 표를 굽고 같은 호스트에 넣는다. 표 없는 실행도 별도 대조한다. | 기존 바람 JS·GLSL 변환의 지원 집합만 인정한다. 새 범용 생성기는 기각한다. |
| Origin과 Responder, 같은 타이머·호스트 | 게임 진입점 분리만으로 후속 사건과 복원 범위를 알 수 없다. | 같은 링크와 시간 처리에 선택한 구현을 공급한다. 직접 전달·늦은 구독·복원을 포함한다. | 일반화하려면 스케줄러, 중단·복구와 저장 호환을 재구현해야 한다. |

**01 이후의 판단.** [격리 실험](design-evidence.ko.md#factor)에서 사인 문서의 등록소만 바꾸면 879,334 → 879,293 B, 저작 경계를 함께 끊으면 549,951 B였다. 벡터에서도 두 경계가 필요했다. 따라서 등록표만 줄이는 방식과 경로만 늘리는 방식을 각각 단독 해법에서 제외한다. 보행은 공용 오류와 Zod 경계까지 다루고 접촉 잠금은 보류한다. 01에서 막힌 공개 API 검사는 새 사본에서 통과했다. 설치 타입과 별도 패키지 빌드 실패는 [현재 증거](design-evidence.ko.md#install)대로 분리한다.

트리 셰이킹은 정적 참조의 제거, 사전 계산은 열거 가능한 상태 전이의 표 변환, 코드 생성은 식을 다른 실행 표현으로 낮추는 작업, 압축은 같은 데이터를 다른 바이트로 담는 작업이다. ESM 배선 파일에는 import, 데이터와 기존 함수 호출만 둔다. 새 공통 명령어·VM, 텍스트 검색으로 사용 판단, 실행 표본으로 미사용 판정, 임의 함수 직렬화, 전역 부수 효과 무시는 채택하지 않는다. 아래의 근거 자료에는 식을 계산하거나 규칙을 실행하는 기능이 없다.

<a id="api"></a>

## 2. 함수 합성과 데이터 계약

[기존 함수 합성](../../../packages/engine/src/composition/functional.ts)으로 원본을 만든다. 빌드 전용 `everlight-engine/bundle`의 별칭은 `bundle`이다. 다음은 03에서 지원할 예다. `target`과 `catalog`는 빌드 도구가 전달하는 인수다. `inputs`는 실제 소비자도 가져올 동일한 모듈 값이다. `catalog`는 패키지 설치와 등록에서 빌드 도구가 만든다.

```ts
import * as operation from 'everlight-engine/operation'
import * as bundle from 'everlight-engine/bundle'
import * as result from 'everlight-engine/result'
import { inputs } from './inputs.js'

declare const target: bundle.Target
declare const catalog: bundle.Catalog
const { t } = operation.inputs(inputs)
const twice = operation.partial(operation.math.multiply, 2)
const wave = operation.pipe(operation.math.sin(t), twice)
const source = { inputs, from: { module: './inputs.js', name: 'inputs' } } as const
const field = bundle.operation('wind', wave, source)
const height = bundle.operation('height', operation.math.add(wave, 1), source)
const outputs = bundle.combine(field, height)
const files = result.pipe(
  outputs,
  result.flatMap((part: bundle.Part) => bundle.plan(part, target, catalog)),
  result.flatMap((plan: bundle.Plan) => bundle.emit(plan)),
)
```

```ts
// 패키지의 .d.ts 핵심 서명이다. 실제 공개 타입은 Readonly와 readonly 배열을 사용한다.
export type Ref = { module: string, name: string }
export type Location = { part: string, revision: string, path: (string | number)[],
  document: (string | number)[], calls: (string | number)[][], span?: [number, number] }
export type Route = { emitter: string, output: string, receiver: string, input: string,
  delivery: 'host' | 'sameTick' | 'nextTick' }
export type Observation = { part: string, kind: 'read' | 'subscribe' | 'snapshot' |
  'restore' | 'effect' | 'representation' | 'export', subject: string, clock: string }
export type Scope = { kind: 'fixed' } | { kind: 'finite', alternatives: Part[] } | { kind: 'open' }
export type Target = { scope: Scope, strict: boolean, mode: 'selected' | 'full',
  platform: 'node' | 'browser' | 'worker', conditions: string[], host: Ref,
  interface: 'public' | 'sealed', events: { part: string, name: string }[],
  routes: Route[], observations: Observation[] }
export type Provider = { family: string, id: string, version: number, contract: string,
  package: string, release: string, integrity: string, entry: Ref,
  conditions: string[], group: string, init: 'pure' | 'ordered' | 'unknown' }
export type Site = { at: Location, phase: 'link' | 'open' | 'run' | 'replay' | 'host',
  family: string, id: string, version: number, binding: string }
export type Edge = { from: string, to: string, reason: string, at: Location, order?: number }
export declare function operation(id: string, value: unknown, source: OperationSource): Result<Part>
export declare function game(id: string, value: unknown, source: GameSource): Result<Part>
export declare function combine(...parts: Result<Part>[]): Result<Part>
export declare function plan(part: Part, target: Target, catalog: Catalog): Result<Plan>
export declare function emit(plan: Plan): Result<{ entries: Entry[], report: Report }>
export declare function verify(plan: Plan, actual: Evidence): Result<Report>
```

- `OperationSource`에는 기존 compile 옵션의 입력 스키마와 `from`, 사용자 algebra·ports의 공개 바인딩이 있을 때 그 실제 값과 `Ref`를 둔다. `GameSource`도 기존 CompileOptions·플러그인·호스트 값과 그 출처를 받는다. 기본값은 기존 엔진의 등록에서 자동 생성한다. 외부 값은 호스트가 이미 불러온 같은 참조인지 확인한다. `Ref`는 패키지의 공개 ESM 이름 또는 프로젝트 루트 안에서 허용된 상대 모듈의 명명된 export다. 건넨 스키마를 JSON Schema로 바꿔 복원하지 않는다. 출처가 없으면 원래 호스트를 통째로 연결할 수 있을 때만 보존한다.
- `Part`는 빈 조합을 포함하는, ID별 원본·정규 문서·판·위치 대응·검증된 연결 근거의 불변 묶음이다. 게임을 조립할 때는 `composition.game`으로 먼저 합친다. 개별로 성립하지 않는 조각을 미리 컴파일하지 않는다. `combine`은 독립 실행 단위의 합집합이다. 같은 ID와 같은 원본·바인딩은 한 번만 둔다. 같은 ID에 다른 내용은 충돌이다. 다른 ID의 같은 식은 위치와 호출 횟수를 보존한다. 빈 묶음은 항등원이며 괄호를 바꿔 다시 합성할 수 있다. `bundle.combine`은 `Result<Part>`를 그대로 받고 돌려준다. 인수 중 처음 실패한 결과를 순서대로 전파한다. 인수를 만들 때 실행되는 기존 컴파일의 동작은 바꾸지 않는다.
- `events`는 봉인된 호스트가 외부에 노출하는 실제 입력 사건이다. `Route`는 호스트가 실제 사용하는 발행자·발행명·수신자·입력명·전달 시점의 연결이다. `Observation`은 ID·종류·대상·시점으로 나타낸 기존 읽기, 구독, 저장, 내보내기, 표현 또는 효과다. 호스트의 기존 등록 데이터에서 추출한다. 코드 안에만 있는 전달 범위는 열어 둔다. 같은 이름만으로 자동 전달을 추가하지 않는다.
- `Catalog`는 조건별 공개 경로, 실제 등록 ID→제공자, 초기화 순서, 선택된 잠금과 설치 해석의 불변 사본이다. `Plan`은 원본 참조·대상·시작점·간선·선택·보존·제외·불확실성·지문을 가진 **빌드 계획**이다. `Entry`는 대상별 상대 이름과 정적 ESM 텍스트다. `Evidence`는 빌드 지문, 해석된 import, 번들러 입력·출력·청크·외부 파일, 바이트·해시와 실행 대조 결과다. `Report`는 같은 지문의 결정과 검증 상태를 결합한다. 파일 I/O와 번들러 실행은 바깥 어댑터가 맡는다.
- `operation`·`game`은 신뢰된 기존 컴파일의 한 번의 링크에서만 근거를 받는다. 기존 검증·바인딩이 사용자 코드를 실행할 수 있다. 재사용 가능한 이미 완료된 컴파일은 같은 판의 내부 근거를 그대로 전달한다. `combine` 이후의 분석·계획·출력·검증은 순수 데이터 함수다. 임의 파일 import, getter, Proxy 접근, 스키마 실행, `bind`·`open`·평가, 사용자 플러그인 실행으로 간선을 찾지 않는다. 신뢰 밖 입력은 JSON 바이트만 받고 [기존 트리 제약](../../../packages/engine/src/declarations.ts)과 버전·크기·경로를 검사한다. 출처를 검증할 수 없는 연결 자료는 삭제 근거로 쓰지 않는다. 검증된 전체 호스트로 보존하거나 진단한다. 신뢰된 빌드와 실행은 별도 단계다.

게임도 같은 방식으로 더한다. 예를 들어 [독립 게임](probes/game.mjs)의 두 선언을 다음처럼 조립한다. `gameSource`는 호스트가 이미 쓰는 컴파일 옵션과 바인딩이다. 게임과 수식 사이에 실제 호스트 연결이 없는 경우 같은 파일에 담더라도 상태나 사건을 공유하지 않는다.

```ts
const simulation = composition.game(request, responder)
const rules = bundle.game('exchange', simulation, gameSource)
const preview = bundle.combine(field, rules)
const release = bundle.combine(outputs, rules)
```

`bundle.combine(bundle.combine(field, height), rules)`와 `bundle.combine(field, bundle.combine(height, rules))`는 같은 결과를 낸다. 독립 단위의 순서를 바꾸면 필요 집합은 같아야 한다. 정해진 초기화·효과 순서와 첫 실패의 선택까지 교환 가능하다고 가정하지 않는다. 변경 후 `bundle.plan`을 다시 호출하면 같은 원본 묶음으로 대상별 배포를 만들 수 있다.

<a id="collect"></a>

## 3. 기존 링크에서 얻을 근거

### 3.1 계산

1. [정규화](../../../packages/engine/src/operation/normal.ts) 전 원본 형태를 구별한다. 직접 값, `Document.value`, 뷰 선언, 파라미터, 람다 본문, 호출·전개 위치를 다대다로 잇는다. 공유 계산에 모든 사용처를 단다. [기존 정규화 결과](../../../packages/engine/src/operation/normal.ts)의 `origins`와 `uses`를 이어 쓰고 [호출 전개](../../../packages/engine/src/composition/operation-calls.ts)에서 맥락이 사라지기 전에 호출 사슬을 수집한다. `Location.path`는 해당 판의 실제 원본, `document`는 정규 위치, `calls`는 바깥부터 들어온 호출 경로다. 파일 범위는 실제 파서가 줄 때만 기록한다. 복원본에서 사라진 저작 이력은 복원본의 위치까지만 보장한다.
2. 시작점은 선택한 독립 문서의 모든 결과, 검증, 실행 준비, 세션과 실패 재평가다. 하나의 레코드에 묶인 필드 하나만 숨겨도 원래 문서가 전부 실행되면 전체를 남긴다. 독립 출력 제거는 해당 `Part`를 빼고 다시 합성한다. 기존 투영이 정당하게 좁힌 실행만 그 계획을 따른다.
3. [기록식 링크](../../../packages/engine/src/composition/record-plan.ts)에서 연산자 분기마다 실제 분류를 기록한다. `mul` 같은 직접 명령은 기존 평가기의 필수 부분, `kind: call`은 [bindCall](../../../packages/engine/src/composition/algebra.ts)의 ID·버전·옵션·매개변수·바인딩, 포트는 이름·종류·인수 수·실제 제공자다. 읽는 자원과 호출 관계를 별도 저장한다. 필드 문자열·라벨·설정에 등장한 이름에는 간선을 만들지 않는다.
4. [컴파일](../../../packages/engine/src/operation/plan.ts)의 원본 검증·연결과 최적화 이후 실행을 구분한다. 상수 조건의 비선택 가지도 원래 링크가 검사하면 `link`에 남긴다. 전개·공유·접기 전의 연결 근거와 [세션](../../../packages/engine/src/operation/session.ts)의 `open`, 빠른 실행, 순서 보존 재평가, 지연 생성되는 참조 계획의 합집합을 쓴다. 사용자 입력 검사, 사용되지 않아도 열리는 포트, 실패한 바인딩의 위치가 포함된다. 실행 가지 제거만으로 재링크 의존성을 지우지 않는다.
5. [구체화한 질의](../../../packages/engine/src/composition/materialized.ts), 단건·결합·투영·열·시퀀스·지연 인덱스가 동일한 공급자와 근거 수집 문맥을 이어받는다. 외부 변경 원천과 같은 판의 스냅샷이 필요한 경로는 원래 조건을 유지한다. 미지의 질의나 사용자 포트를 읽어 값을 추측하지 않는다.

### 3.2 게임과 외부 관찰

[compileGameResult](../../../packages/engine/src/composition/simulation.ts)와 [linkGame](../../../packages/engine/src/composition/plan.ts)의 실제 선언·링크 목록에서 수집한다. [설명 페이지](../../../packages/engine/src/composition/explanation.ts)는 결과 표시용이다. 페이지 크기, 현재 매칭되는 행, 오늘까지의 호출 수로 수집 범위를 정하지 않는다.

| 시작점·간선 | 포함하는 의미 |
| --- | --- |
| 생성·시작·초기값·파생식·규칙·함수·제약 | 실제로 검증·연결하는 전체 문서, 모든 허용 입력, 처리기와 순서, 시간·수명·종료·정리까지 포함한다. 공개 게임은 선언 사건 전부와 공개 읽기·관찰을 연다. |
| 값·상태·질의·컨텍스트 | 읽기에서 생산자로, 활성 쓰기에서 영향을 받는 파생값·관찰자로 잇는다. 이전 틱과 현재 틱, 슬롯·행·관계·발생 세대·권한을 구별한다. 범위를 확정할 수 없으면 가능한 행·처리기를 모두 남긴다. |
| 사건·명령·효과 | 조건과 payload, 순차·병렬·원자적 경계, emit과 외부 효과 수신, 호스트 재전달, 다음 수신 사건을 잇는다. 라우팅은 기존 어댑터가 소유한다. [처리기](../../../packages/engine/src/composition/processor.ts)의 읽기·쓰기·발행, GAS 포트와 월드 간 전달도 실제 연결이 있을 때 그 계약으로 잇는다. |
| 시간·실패·재생 | 대기 및 재개 시각, 예약·취소·마감, 난수 소비와 순서, 롤백·복구·정리·실패 관찰·효과 오류, 저장 중인 작업과 복원 후의 수행을 포함한다. 같은 ID의 두 효과를 한 번으로 줄이지 않는다. |
| 런타임 확장 | 늦은 구독, `formula` 추가, 함수 교체, 동적 시스템과 미래 spawn, [구조 재연결](../../../packages/engine/src/composition/structure.ts), `withInitial`, 저장·복원과 외부 선언의 허용 범위를 시작점에 합친다. |
| 표현과 직접 코드 | 표현별 필요한 상태·시간·오차와 관찰자를 역추적한다. 같은 계산을 공유하는 CPU·GPU·판정·표현은 소비자별로 기록한다. 호스트의 ESM import·재공개·동적 청크·초기화는 문서와 별개의 시작점이다. |

예를 들어 [독립 게임](probes/game.mjs)에서 `start`는 `ask(3)`을 발행한다. 호스트가 이를 전달하면 1,000 µs 뒤 `3 + Origin.balance`가 `reply(7)`로 발행된다. 재전달 전까지 `seen`은 0이다. 그 사이에 생긴 구독도 재전달 뒤 7을 본다. `Responder#last`는 설명 두 번째 페이지에 있다. 사건명이 같아도 전달 전에는 대기 작업이 생기지 않는다. 이 게임과 별개로 실제 순환 경로를 가진 T05 대조군을 둔다.

### 3.3 합성, 제거와 종료성

1. 각 판의 완전한 원본에서 검증·링크 근거를 모은다. 독립 묶음을 평탄화하고 게임 안의 함수·엔티티 조합은 신뢰된 컴파일 단계에서 원래 조합 순서로 다시 연결한다. `combine` 자체는 새로운 사용자 바인딩을 실행하지 않는다. 호스트 라우팅과 외부 관찰을 합친 뒤에 공급자를 해석한다. 잘린 계획·번들·이전의 선택 목록을 다음 분석 입력으로 쓰지 않는다.
2. 상태 키는 `(part, revision, site, phase, binding, target, representation)`이다. 입력 값, 실행 횟수와 재귀 호출 이력은 키를 늘리지 않는다. 시작점을 작업 큐에 넣고 각 키의 필요 여부가 새로 참이 될 때만 그 출구를 방문한다. 동일 키의 모든 부모·원본 위치는 별도로 모은다. 동적 이름 집합을 닫을 수 없으면 해당 소유자의 전체 범위를 나타내는 한 노드로 확장한다.
3. 유한한 사이트와 허용된 판의 각 간선을 한 번씩 처리하므로 순환에서도 종료한다. 정렬·출력 비용을 제외한 순회는 `O(V + E)`다. 순환 묶음의 설명은 한 번만 펴고 최단 경로가 여럿이면 안정적인 ID와 원본 순서로 고른다. 실행 순서와 상태 전이 자체는 정렬하지 않는다.
4. 추가·제거·복구 때마다 변경된 원본을 다시 연결하고 시작점부터 새로 표시한다. 외부에서 들어오는 마지막 경로를 잃은 순환은 스스로를 살리지 못한다. 다른 사용처, 링크·오류·초기화, 직접 JS 또는 동적 범위가 하나라도 남으면 보존한다. 의미상 제외한 연산이 같은 파일에 남는 비용은 별도 표시한다.

<a id="scope"></a>

## 4. 배포 범위, 캐시와 수명

| 계약 | 허용되는 것 | 보존과 거부 |
| --- | --- | --- |
| `fixed` | 고정한 문서에 대한 모든 정상·경계·거부 입력과 기존 세션 동작 | 공개한 문서와 호스트의 전체 연결을 보존한다. 다른 판을 요청하면 실행 전에 거부한다. |
| `finite` | 현재 판과 명시한 완성 대안들의 판 전이·되돌리기 | 모든 대안을 미리 원래 방식으로 검증하고 필요 집합을 합친다. 판별 공급자·오류 위치는 분리한다. 독립 교체 조합도 허용하려면 그 조합 자체를 검증한 대안에 넣는다. 토막별 합집합으로 새 조합을 허용하지 않는다. |
| `open` | 기존 소유자가 허용하는 새 문서·편집·추가·질의 | 해당 범위의 기존 전체 API와 기본 구현·설치된 확장·재링크를 남긴다. 한정된 다른 단위는 별도로 분석한다. 외부에서 코드를 자동 취득하지 않는다. 확정본을 내보낼 때 새 `fixed` 계획을 만든다. |

- `public`은 원래 API가 허용한 입력·관찰·추가 연결을 모두 보존한다. 고정 선언도 임의 `formula`나 `edit`가 열려 있으면 해당 부분은 전체 보존이다. `sealed`는 지정된 출력 실행, 사건 전달·시간 진행·허용 관찰·저장·복원·종료만 노출한다. 무제한 `GamePlan`·시뮬레이션·범용 로더의 참조를 건네지 않는다. 호스트가 우회 경로를 보유하면 그 범위를 넓힌다. 운영 중 새 판의 검사는 기존 Live·Progressive 권한과 배포 범위를 모두 만족해야 한다.
- [Live](../../../packages/engine/src/live/session.ts)의 기존 이름·허용된 본문과 한도 교체를 유지한다. [Progressive](../progressive-composition/usage.ko.md)에서 새 함수가 도착할 수 있다. 대기 중인 참조에는 소유자의 보류·미리보기·확정 규칙을 적용한다. 현재 유효한 연결의 누락은 보류할 수 없다. `strict`는 미확인 범위로 인한 보수적 확대를 오류로 만든다. 명시적으로 요청한 `open`·`full` 자체는 불확실성이 아니다. `full`도 계약·버전·호스트와 입력 검사를 생략하지 않는다. 선택을 끄려면 같은 원본과 `{ ...target, mode: 'full' }`로 다시 계획하고 배포한다. 열린 편집 권한까지 부여하지 않는다.
- 판 전이는 현재 revision 확인 → 후보 검증 → 재링크·선택 → 원래 편집/복원 규칙 적용 → 성공 시 교체 순이다. 실패하면 기존 세션, 대기열, 구독과 마지막 배포를 유지한다. 새 세션으로 전환할 때 상태 이관은 기존 호환 스냅샷 절차로만 한다. 임의 부수 효과를 되돌릴 수 있다고 가정하지 않는다. 빌드 파일은 임시 위치에서 검증 후 한 묶음으로 공개한다.

| 재사용 단위 | 키에 포함할 내용과 무효화 |
| --- | --- |
| 선언과 연결 | 원본 형태·판·함수 전개·정규 문서·출처·스키마·옵션·컴파일러 판·최적화·실제 레지스트리와 바인딩을 포함한다. 위치만 바뀌면 위치표와 진단을 다시 만든다. 입력 검사가 바뀌면 링크부터 다시 수행한다. |
| 표현과 관찰 | 선언 키와 표현별 소비자·시간 규칙·정밀도·출력 형식·변환기 버전을 포함한다. 공유한 물리 판정이 바뀌면 모든 종속 표현을 다시 만든다. 독립 표현만 바뀌어도 그 표현의 의존성과 최종 합집합은 다시 계산한다. |
| 대상과 파일 | 위 키에 호스트·시작점·경로·대안과 정책, 조건 순서·플랫폼·해석된 파일·잠금·도구 버전·최소화·분할·외부화·압축·에셋 지문을 합친다. 같은 ID·버전도 패키지 내용이나 실제 참조가 바뀌면 재사용하지 않는다. |
| 세션 | 실행 계획까지 공유할 수 있다. `open`·`create`·`restore`마다 입력 원천, 열린 포트, 상태·시간·난수·대기·구독·통계와 정리를 독립 소유한다. 계획 캐시에는 이 값을 저장하지 않는다. |

지문은 길이와 타입이 구분된 버전 있는 안정 인코딩의 SHA-256이다. 의미 없는 집합만 정렬하고 인수·효과·일반 객체의 관찰 가능한 열거 순서와 `-0`을 구별한다. 직렬화할 수 없는 호스트는 프로세스 내 참조 동일성과 명시한 불변 판이 있을 때만 재사용한다. 변하는 클로저, 출처 미상 또는 판 미제공이면 관련 캐시를 끈다. [증분 컴파일러](../../../packages/engine/src/composition/incremental.ts)의 기존 재사용 거부를 완화하지 않는다. 복원 시 같은 원본·잠금·조건으로 깨끗하게 만든 결과와 대조한다.

<a id="exports"></a>

## 5. 공개 단위와 정적 연결

[패키지별 조사표의 마지막 열](baseline.ko.md#packages)이 43개 패키지의 결정이다. 다음 표는 신설 경로와 비교 기준의 정확한 범위다. `import * as gait from '@everlight/locomotion/gait'`처럼 가져오면 기존 `gait.stance` 표기를 유지한다. 루트 객체는 같은 명명 함수를 재사용한다. 독립 모듈이 루트 객체를 역참조하지 않는다.

| P1 공개 경로 | 명명된 값과 타입 | 함께 가져오지 않을 구현 |
| --- | --- | --- |
| `@everlight/trajectory/predict` 유지 | 현재 `predict`와 타입 그대로 | 루트·곡선 |
| `everlight-engine/time/interval` | `loop`, `window` | 곡선, 시계·샘플러 전체 |
| `@everlight/locomotion/gait` | `limb, define, phase, stance, swing`와 `Limb, Gait` | 접촉, 궤적, 발 경로, 전이와 계단 처리 |
| `@everlight/motion/markers` | `marker, event`와 `MotionMarker`, 인수에 필요한 `MotionClip` 타입 | 코덱·포즈·골격·수치 곡선 |
| `@everlight/motion-inspect/trace` | `dependencies, provenance`와 `Trace` | 애니메이션 실행, 공간 변환, 렌더러 |
| `@everlight/motion-policy/numeric` | `define, observe, infer, project, accept, recurrent`와 `Observation, Policy, Memory, Provider` | 월드 연결, 정책 설치·실행 어댑터 |

[시간 계산](../../../packages/engine/src/chrono/sampling.ts)은 검증과 함께 옮긴다. [결과](../../../packages/engine/src/result.ts)와 [식별자](../../../packages/engine/src/identifier.ts)의 Zod 가져오기는 실험한 정적 네임스페이스 멤버 참조로 좁힌다. 기존 `EngineFault` 클래스, 내부 참조 식별, `asIssue`, 검증·오류 스키마와 런타임 검사 결과를 유지한다. `gait.step`과 `contact.lock`은 기존 경로에 남긴다. 함수 안에서만 쓰던 연산을 모듈 평가 시 실행하지 않는다.

### 5.1 P2~P4에서 실행기에 공급하는 단위

`everlight-engine/bundle`은 빌드 함수만 공개한다. 배포 파일은 다음 명시한 하위 경로만 골라 쓴다. 경로 앞의 `everlight-engine/bundle/`은 표에서 생략했다. 내부 파일 전체를 와일드카드로 공개하지 않는다.

| 경로 | 공급하는 값과 경계 |
| --- | --- |
| `operation` | `linkOperation`과 기존 `execute`. 원본 값 또는 저장 문서, 실제 옵션, 선택한 기본 공급자를 받아 기존 `compile`과 같은 Result·세션을 만든다. |
| `game` | `linkGame`. 검증한 원본 게임·옵션·기본 공급자로 기존 게임 계획을 만든다. 생성·복원·초기값 변경·구조 편집 시 같은 기본 공급자를 전달한다. |
| `math`, `field`, `animation`, `time`, `random` | 각각 해당 접두사의 기존 표준 primitive를 명명된 값으로 공개한다. `math.sin`은 `sin`, `time.durationTicks`는 `durationTicks`처럼 마지막 이름을 쓴다. 같은 이름의 저작용 편의 함수와 구분한다. |
| `vector`, `transform`, `geometry`, `surface`, `analysis`, `modifier`, `curve` | [기존 7개 묶음](../../../packages/engine/src/operation/kernels.ts)의 `vectorPorts` 등 원래 이름을 쓴다. 선택한 포트 이름만 등록하고 묶음 내부에 함께 남은 구현은 포함 비용으로 표시한다. |

- 기존 `operation.compile`과 `composition.compileGame`은 전체 기본값을 전달하는 호환 진입점으로 유지한다. 선택용 두 링크 함수는 `(source, options, defaults)` 순서다. `defaults`는 `{ primitives, ports }`이며 게임은 포트가 없는 경우 빈 테이블을 받는다. 새 하위 경로에서도 기존 타입·유효성 검사·중복 판정·저장 문서 버전을 그대로 쓴다. 생성 파일 안에서만 전체 계획을 보유하고 대상의 허용 표면만 반환한다.
- [표준 대수](../../../packages/engine/src/composition/algebra.ts)의 현재 25개 primitive와 [커널 등록](../../../packages/engine/src/operation/kernel.ts)의 현재 125개 포트는 원래 정의에서 제공자 색인을 만든다. 등록 내용과 색인 양방향 일치를 시험한다. primitive의 생성·저작용 객체·전체 등록을 별도 모듈로 두고 선택 경로가 전체 객체를 가져오지 않게 한다. 직접 `mul`, `read` 등은 공통 평가기에서 실행한다. 개별 명령을 제거했다고 세지 않는다.
- `operation/plan.ts`의 호스트 포트 판정을 유지한다. 선택 커널을 `options.ports`에 넣으면 사용자 포트로 판정되어 최적화와 충돌 의미가 변한다. 내부 기본값으로만 전달한다. 누락된 내장 포트명과의 충돌도 전체 이름·계약 표로 확인한다. Operation의 명시한 algebra는 기본을 교체하며 게임은 기본과 확장을 합친다. 사용자 제공자가 우연히 표준 이름과 같아도 처리 순서와 오류를 바꾸지 않는다.
- `record-plan`·`materialized`의 암묵적 전체 기본값과 `simulation.registry`를 호환 진입점으로 옮긴다. `composition/plan.ts`, `incremental.ts`, `explanation.ts`의 표준 여부 판정은 동일 정의에서 만든 구현 없는 표준 ID 표를 쓴다. 바인딩·호출에는 실제 제공자와 기존 registry의 동일성을 쓴다. 저작용 재공개, DSL 또는 설명 코드가 전체 등록을 되가져오면 P4 실패다.
- 예를 들어 사인의 배선은 `linkOperation, execute`, `sin`, `inputs`와 원본 데이터만 가져와 `{ primitives: [sin], ports: {} }`를 전달한다. 벡터에는 `vectorPorts`에서 `model_vector_vec2`와 `model_vector_length`를 정적으로 참조한다. 기존 쿼리 링크의 원본 경로 복원이 필요하면 원본 형태와 대응표를 함께 싣는다. 데이터는 안전한 리터럴로 인코딩하고 JS로 동등하게 표현되지 않는 선언은 허용된 모듈 참조를 쓴다. 이름·경로·데이터를 실행 코드로 보간하지 않는다.

**실행물의 경계.** 호스트와 출력 구현을 같은 모듈에서 서로 가져오지 않는다. 생성한 대상별 진입점이 한 방향으로 호스트 어댑터와 공급자를 가져와 어댑터의 기존 시작 함수에 ID별 실행 기능을 전달한다. 선택한 문서의 로딩과 준비는 원본이 하던 시점에 수행한다. 교체 대안은 사용 전에 세션을 열지 않는다. 원래 함수 호출 때 바인딩했다면 배포도 같은 시점을 지킨다. 검증을 위해 별도 환경에서 실행한 호출은 런타임 초기화로 재사용하지 않는다.

| 변경 | 다시 준비하는 범위 | 실수했을 때 드러나는 현상 |
| --- | --- | --- |
| 같은 식의 두 번째 소비자 추가 | 위치와 사용처는 추가하고 한 ESM 인스턴스를 공유한다. | 임의 중복 제거로 두 번째 효과가 누락되거나 스키마와 평가 횟수가 달라진다. |
| 고정 문서에 새 벡터 호출 추가 후 원복 | 원본을 재링크하고 두 포트와 구현 모듈을 함께 넣었다가 마지막 사용처가 사라지면 뺀다. | 보존한 전역 목록 때문에 원복 뒤에도 벡터가 남는다. |
| 제한된 대안 B에서 A로 전환 | 해당 판의 연결표를 고른다. 함께 배포된 다른 판의 구현은 계속 남는다. | 전환을 삭제로 오해하면 되돌리기나 대기 작업 복원에 실패한다. |
| 같은 시점의 표현 한 개만 제외 | 해당 소비자와 그 표현 전용 코드를 다시 판정한다. | 세계 시간, 충돌 또는 먹기 결과가 달라지면 제거가 잘못됐다. |

### 5.2 공급자와 외부 패키지

실제 제공자를 고를 때는 원래 등록과 잠금을 먼저 해석한 뒤 이번 대상 조건의 공개 모듈과 일대일로 대조한다. 후보가 0개면 누락 또는 버전 불일치, 서로 다른 후보가 여러 개면 충돌로 판정한다. 명시한 별칭이 동일한 설치 파일과 같은 바인딩을 가리키는 경우에만 하나로 합친다. 대안 사이에 ID가 같아도 한 실행에 들어가지 않는 독립 바인딩은 각 판에 분리해 둔다.

제공자 키는 연산 계열·ID·계약 버전·시그니처, 패키지명·정확한 배포 판·내용 지문, 공개 경로·export·조건·설치 인스턴스다. 직접 명령과 버전 없는 포트는 해당 문서 형식·소유자 계약 버전을 쓴다. 사용자 옵션·스키마와 실제 바인딩은 별도의 사이트 키다. 기존 [플러그인 선택과 잠금](../../../packages/engine/src/plugins/index.ts)의 정수 버전, 의존 순서, 충돌·순환 진단을 먼저 사용한다. npm 버전이나 CLI 표시 이름으로 대체하지 않는다.

외부 작성자는 기존 `primitive`·포트·플러그인 등록과 공개 ESM export를 사용한다. 패키지 빌드가 **같은 등록 원본**에서 `./bundle.json` 데이터(`version: 1`, `providers`, 등록 순서와 초기화 정책)를 생성한다. 소비자는 설치·잠금에서 경로와 실제 파일 지문을 보완하고 신뢰된 등록과 비교한다. 이 자체 기술 파일은 선택 사항이다. 없을 때도 이미 연결한 호스트 전체를 참조할 수 있다. 사용자 게임에 포트 목록을 재기입시키지 않는다. 신뢰할 수 없는 메타데이터만으로 순수성이나 제거 가능성을 인정하지 않는다.

초기화가 관찰되는 모듈은 원래 순서의 import와 의존 선행 관계를 유지한다. 순환 초기화·최상위 await를 포함해 순서를 입증하기 어려우면 원본 진입점을 유지한다. 같은 설치 인스턴스의 초기화는 한 번, 사이트별 바인딩과 세션 열기는 원래 횟수다. `sideEffects: false`가 실제 등록과 모순되면 배포 검증을 실패시킨다. 패키지 전체의 설정을 일괄 변경하지 않는다.

### 5.3 설치와 탐색

1. 기존 `.`·하위 경로·peer·모듈 형식을 보존한다. 새 경로마다 명시적인 `types` → `import`, 실제 .d.ts와 .js, 소스 별칭, 빌드 입력·출력과 `files`를 맞춘다. 별도 조건이 있으면 원래 순서와 기본 분기를 유지한다. CJS 지원을 새로 약속하지 않는다. [coreEntries](../../../scripts/core-entries.mjs)와 [코어 패키징](../../../scripts/core-package.mjs), [모션 패키지 시험](../../../scripts/motion-packages.mjs)에서 하위 경로의 소유 패키지와 peer를 정확히 판정한다.
2. 소스, 실제 tar 목록, 저장소 밖 빈 소비자에서 설치한 파일을 대조한다. 별칭·상위 node_modules·소스 상대 import를 허용하지 않는다. Node ESM, 브라우저 번들, 실제 Worker에 맞춰 선언된 조건을 각각 해석하고 실행한다. NodeNext와 Bundler 모두 `strict`·`skipLibCheck false`로 공개 타입·함수 대입과 실패 예제를 검사한다. 타입 전용 참조는 별도 집계한다. 미공개 내부 경로는 거부해야 한다. [01 설치 검산](probes/consumer.mts)은 `@everlight/locomotion/gait`가 비공개인 P0 전용이다. P1부터 별도 소비자에서 이 경로의 성공과 `gait.stance` 동일성을 검사한다. `@everlight/locomotion/dist/gait.js` 같은 내부 경로의 거부를 음성 대조군으로 유지한다.
3. [공개 색인](../../../packages/capability/src/workspace.ts)과 [CLI](../../../packages/cli/src/api.ts)에 영문 `@module`, 공개 함수의 표기·별칭·제약·예제·오류·복구를 등록한다. [패키지 조회](../../../packages/cli/src/packages.ts), `get api`·`describe api`·가이드에서 실제로 가져올 경로와 타입을 확인한다. 별도 엔진 스킬을 만들지 않는다. `describe bundle <id> --file <report.json> --json`은 버전과 지문을 확인한 로컬 보고서만 읽는다. 전체 경로는 ID·판으로 구별하고 페이지는 표시 단계에서만 적용한다.

<a id="report"></a>

## 6. 진단과 보고서

[Result와 EngineIssue](../../../packages/engine/src/result.ts)를 쓴다. 기존 오류는 `kind, phase, code, path, context, cause`와 오류 발생 시점을 유지한다. 원본 오류에 배포 경로를 덧씌우지 않는다. 보충 설명은 보고서의 원본 위치와 부모 경로로 연결한다. 새 오류는 다음 표를 따른다. 각 코드 앞에는 `bundle.`을 붙인다.

| 코드 | kind / phase | path와 복구 |
| --- | --- | --- |
| `invalid`, `conflict` | failure / validation | 잘못된 입력 위치 또는 두 번째 확정 ID. 최초 위치와 기대 형식을 제시하고 선언을 수정한다. |
| `missing`, `version`, `ambiguous` | failure / compile | 필요한 사이트의 원본 경로. 요구 ID·버전·바인딩, 선택 조건과 후보를 제시한다. 호환 모듈을 설치하거나 한 공급자로 잠근다. 필수 연결 실패를 전체 모드로 숨기지 않는다. |
| `unresolved` | failure / compile | 불명확한 경계의 원본 경로. 기본은 해당 전체 경로 보존과 사유 기록, 엄격 모드 또는 완전한 경로가 없으면 실패한다. 명시한 호스트 경로나 유한한 대안으로 복구한다. |
| `unsupported`, `stale` | rejection / runtime | 교체 요청의 판·패치 위치. 지원하는 판 또는 현재 revision을 알리고 이전 실행을 유지한다. 허용 범위를 넓히려면 다시 빌드한다. |
| `mismatch` | invariant / compile | 보고서·설치·출력의 첫 불일치 위치. 예상과 실측, 파일과 부모를 남긴다. 캐시를 비우고 같은 조건으로 재해석한다. 검증 실패한 파일의 게시를 금지한다. |

원래 API의 `operation.version`, `operation.missing`, `operation.duplicate`, `schema.invalid`, `live.unsupported` 등은 그대로 둔다. 새 진단은 **배포가 추가로 확인하는 경계**에만 적용한다. 입력 값의 거부와 새 선언을 받아들일 권한의 거부를 구분한다. 형식·권한이 맞는지 먼저 검사하고 허용된 요청만 기존 실행 경로에 넘긴다.

### 보고서 예시

다음은 설계 예시의 일부다. 실제 설치 전이므로 `pending`이고 바이트는 `null`이다. `kept`는 필요한 의미, `removed`는 전달할 정적 참조에서 제외한 후보를 나타낸다. 물리 제거 판정은 검증 뒤에만 채운다.

```json
{
  "version": 1,
  "status": "pending",
  "target": { "platform": "browser", "conditions": ["browser", "import"], "scope": "fixed", "mode": "selected", "strict": true, "interface": "sealed" },
  "roots": ["wind", "host"],
  "kept": [
    {
      "key": "math.sin@1",
      "phase": "link",
      "origin": { "part": "wind", "revision": "r1", "path": ["args", 1], "document": ["value", "args", 1], "calls": [] },
      "witness": ["wind", "mul", "math.sin@1"],
      "parents": ["wind/value/mul"],
      "provider": { "module": "everlight-engine/bundle/math", "name": "sin" }
    },
    { "key": "predict", "phase": "host", "witness": ["host", "athletics.js", "@everlight/trajectory/predict"] }
  ],
  "removed": [{ "key": "model_vector_length", "reason": "unreachable", "absentInOutput": null }],
  "unknown": [],
  "artifacts": { "initial": [], "lazy": [], "external": [], "assets": [], "js": null, "gzip9": null }
}
```

완전한 보고서에는 판·환경 지문, 입력 종류, 전체 부모와 사이트/공급자 키, 보존·제외·불확실성의 사유, 원본/설치 경로, 실제 해석 조건, 파일→청크별 `bytesInOutput`, 파일 길이·gzip·해시와 실행 검증을 싣는다. 상태는 `pending → verified` 또는 `failed`다. 원본 위치와 상세 도구 자료는 배포 밖에 둔다. 오류 시에도 진단 파일은 남긴다.

`bundle.verify`는 선택된 공개 바인딩과 실제 연결 기록을 먼저 대조하고 esbuild metafile의 양수 기여량·청크 그래프와 실행 결과를 독립 대조한다. 파일 하나의 기여량을 함수별 정확한 크기로 나누지 않는다. 묶음에 함께 남은 코드, 초기화, 직접 호스트 사용, 번들러 공통 코드와 래퍼 차액을 구분한다. 도달 가능한 지연 청크와 외부 모듈은 제거량이 아니다. 필수 누락, 설명 없는 잔류와 외부화, 설치·출력 지문 불일치는 실패다.

<a id="phases"></a>

## 7. 03 Ultra 한 번으로 구현할 순서

| 단계 · 선행 | 바꿀 경계와 산출물 | 통과 근거 |
| --- | --- | --- |
| P0 · 변경 전 | 격리 사본과 잠금·도구·원본 데이터·브라우저·패키지·출력·실패 로그를 고정한다. `scripts/tree-shaking.mjs`에 원본과 대조군을 재현하는 실행 경로를 만든다. | T01·02 원본과 T12 원본 결함 검출. 별도 작업본 변경과 기존 실패 목록을 보관한다. |
| P1 · P0 | 위 5개 하위 경로, 루트 동일 참조, Zod 참조, 타입과 설치 검사, 기존 궤적 대조군을 연결한다. | T03·04와 T09 설치 부분. 루트 기능을 잃지 않고 금지 모듈이 없다. |
| P2 · P0 | 기존 정규화·계획·링커에 선택적 근거 수집을 연결하고 등록·원본·오류 위치를 제공한다. | T01·02·05·06·08의 링크 대조. 추가 호스트 실행 0회다. |
| P3 · P2 | 합성, 세 범위, 순환 종료, 재분석·지문·진단과 출력별 설명을 구현한다. | T05~08·10의 계획 대조. 모호함과 실제 누락이 구분된다. |
| P4 · P1, P3 | 선택 공급자·공개 실행 경로·ESM 생성·esbuild 검증과 전체 실행 우회 경로를 묶는다. | T01~04·08~10·12를 실제 설치 출력에서 재현한다. |
| P5 · P4 | 독립 게임, 변경·복원, 외부 확장, 기린의 기존 표·바람 빌드, 열린 편집에서 확정 내보내기를 연결한다. | T05~12의 전체 실행·브라우저·헤드리스·반례를 확인한다. |
| P6 · P5 | CLI 보고서·색인·예제·복구 가이드, 회귀 묶음과 04의 고정 입력·반복 명령을 완성한다. | 새 소비자에서 T01~12·필수 회귀 전부, `progress.ko.md`에 각 판의 명령·로그·잔여 위험을 남긴다. |

각 페이즈는 원인 수정과 시험 후 바로 이어 간다. 막힌 경로를 분리해 나머지를 진행하고 필수 증거가 빠지면 미완료다. 입력 장치·매핑 설계와 기존 조작 변경은 대상에서 제외한다.

<a id="tests"></a>

## 8. 인수 시험과 독립 정답

다음 명령은 **03의 실행 계약**이다. 저장소 루트에서 `node scripts/tree-shaking.mjs baseline`으로 P0를 동결한다. 아래 각 명령은 해당 입력·원본·선택본·결함 대조군의 결과와 지문을 남긴다. `node scripts/tree-shaking.mjs test all`은 전체를 실행하며 실패 또는 필수 미실행이면 0으로 끝나지 않는다. 페이즈의 부분 검사는 해당 증거만 기록한다. 최적화한 결과에서 기대값을 만들지 않는다.

| 독립 명령 | 고정 입력·조작 | 합격 기준 |
| --- | --- | --- |
| `node scripts/tree-shaking.mjs test T01` | [계산 검산](probes/operation.mjs)의 직접·파이프·부분 적용·커링·복원과 람다 전개, 1 더하기, 괄호와 조합 순서 변경 | 같은 정규 문서와 공급자 집합, π/2에서 2와 3, 문자열은 `validation/schema.invalid`의 `inputs.t`다. 호출 위치는 각자 남는다. 빈 조합·결합 법칙·중복과 충돌도 검사한다. |
| `node scripts/tree-shaking.mjs test T02` | 사인과 문자열 라벨 → 벡터 길이 추가 → 제거, 같은 로더·입력 t=3 | 가운데만 두 벡터 호출이 있고 길이는 5다. 세 판 모두 읽기 포트 목록은 비어 있다. 제거 후 처음의 결정·출력 해시로 돌아온다. |
| `node scripts/tree-shaking.mjs test T03` | [설치 소비자](probes/consumer.mts)의 위치 0, 속도 4, 가속도 −6, 시간 1 및 음수 | 높이는 `4 − 6/2 = 1`, 음수는 `trajectory.horizon`이다. 루트와 `/predict`의 함수 참조와 타입이 같고 좁은 출력은 predict·vector 두 파일만 기여한다. |
| `node scripts/tree-shaking.mjs test T04` | 1 Hz, offset 0, duty 0.5, t=0·0.5·1·−0.25·−1과 잘못된 입력. 나머지 P1 경로도 동일 입력 대조 | 지지 발 수 1·0·1·0·1과 상보 swing. 잘못된 발·NaN·유한 수 곱 오버플로는 `gait.limb`·`gait.phase`·`time.range`다. `time.loop(-0,1)`은 +0, 주기 0은 `time.period`다. 정·역방향 마커 b·a, 추적 start→end, [2]를 [0,1]로 제한한 값과 손실은 각각 [1]이다. 각 금지 모듈은 0 B다. |
| `node scripts/tree-shaking.mjs test T05` | [게임 검산](probes/game.mjs) 51규칙·54단위, 페이지 1·50·전체, 응답 전 저장. 추가로 A→B→A 전달과 상태 가드로 첫 응답에서 종료, 공유 구현을 쓰는 독립 두 출력 제거 | 발행 ask(3) → reply(7) 각 1회, 재전달 전 0과 후 7, 늦은 알림 1회, 다른 실행 0이다. 순환의 분석이 종료하고 페이지별 집합이 같다. 한 출력만 남아도 유지하며 마지막 시작점·초기화까지 사라져야 순환과 공유 구현이 빠진다. |
| `node scripts/tree-shaking.mjs test T06` | 상수·동적 조건, 잘못된 비선택 버전, 0 나눗셈, 원자적 실패·복구·정리·취소·지연·난수와 복원 | 상수 결과 6, 비선택 오류는 `compile/operation.version`의 `args[2]`다. 나눗셈은 호출 때 `runtime/operation.failed`이며 원본·저장·중첩·저장 중첩 경로는 `[]`·`[value]`·`[args,1]`·`[value,args,1]`다. 실패 그룹의 쓰기는 0건, 취소 작업은 재개 0회다. P0와 복구·정리 순서, 다음 난수·대기열·스냅샷·효과가 같다. |
| `node scripts/tree-shaking.mjs test T07` | Live 기존 `normal`이 `reserve`를 호출하게 교체 후 undo, 새 이름 추가, Progressive에서 [carrier 뒤 rack 추가](../../../tests/progressive-model.test.ts), 유한 범위 안팎과 오래된 판 | 8 입력의 출력은 16→4→16이다. Live 새 이름은 기존 거부, Progressive 누락은 `model.project.reference`의 `parts.json/rack`에 대기하다 정상 추가 후 확정한다. 미리보기 전 상태는 그대로다. 허용 밖·오래된 판은 적용 0건이다. 확정 내보내기를 다시 분석한다. |
| `node scripts/tree-shaking.mjs test T08` | 설치한 외부 제공자 `probe.extra`, 초기화와 검증 카운터, 포트·버전·중복·누락과 미지의 부수 효과 | 초기화는 인스턴스당 1회다. 신뢰한 원래 링크의 bind 1·평가 0, 분석 추가 호출 0, go(4) 뒤 평가 1과 결과 8이다. 비선택 포트는 정상·거부 입력 합계 open 2·검사 2·읽기 0이다. 중복은 `ports.model_vector_vec2`, 빈 대수는 `args[1]`에서 실패한다. 미지는 전체 보존 또는 엄격 거부, 누락은 양쪽 실패다. |
| `node scripts/tree-shaking.mjs test T09` | 공유 2회→직접 JS만→마지막 참조 제거, 동명 패키지, 조건별 tar, 동적 청크·외부화·타입 전용 | 두 부모와 정확한 공급자가 보인다. 직접 참조만 남아도 유지한다. 타입 전용은 런타임 0 B, 공용 청크는 1회, 지연·외부화는 절감 0 B다. 공개 경로별 동일 참조·ESM·타입·CLI와 실제 Worker 실행을 검사한다. [기존 렌더링 등록 대조](probes/bundles.mjs)에서 초기화를 누락시키면 `render.unknownOperator`여야 한다. |
| `node scripts/tree-shaking.mjs test T10` | 두 세션, 중간 저장, 스키마·같은 ID의 다른 바인딩·판·대상·표현·관찰·범위를 한 번씩 변경 후 복구 | 독립 세션의 상태와 시계는 불변이다. 제공자 교체 시 4의 결과는 8→12→8이다. 예상 키만 재사용한다. 초기 규칙 0개여도 Box 추가 뒤 결과 8 또는 원래 `operation.missing`, 사후 관찰은 8이다. 같은 입력·도구의 깨끗한 두 빌드는 정규화한 보고서와 출력 바이트가 같다. |
| `node scripts/tree-shaking.mjs test T11` | [기린 검산](probes/giraffe.mjs), 원본·기존 표·선택본, 8→4→8, 입력값·효과·바람 반례, 브라우저와 헤드리스 | 51×9에서 허용 171·거부 288, 31×9에서 107·172, 복구 후 처음과 같다. 1.259·1.261초 점프는 먹기 0·1회, 4.2초 한 번과 10·30·60 Hz는 1회다. 성체·회귀, 조작·카메라·화질·오프라인, WebGL 2 잎 끝 6점 각각 오차 0.0001 m 미만이다. |
| `node scripts/tree-shaking.mjs test T12` | P0에서 필수 import 누락·넓은 루트 회귀, P4 뒤 필수 sin 누락·전체 등록 재유입을 각각 실제 산출 과정에 주입 | 누락은 연결 또는 동작 검사, 과잉은 기여 모듈 및 크기 검사에서 예상한 이유로 실패한다. 잘못된 버전·의도한 틱보다 늦은 전달도 잡아야 한다. 결함 제거 뒤 같은 시험이 통과한다. |

**기린의 적용 조건.** [행동 표](../../../examples/giraffe-spin/abilities.ts)는 상태·사건 집합이 유한하고 전이가 열거한 상태와 사건만으로 정해지며 검증·거부·출력·후속 상태가 모두 대조된 판에 한한다. 각 상태에 도달한 입력열을 원본에서 재생해 모든 사건의 결과를 비교한다. `bite(2)`가 0.25를 만들지만 표가 0.125를 내는 반례, 외부 emit, 지연·미열거 값이 있으면 표 변환을 거부한다. [바람](../../../examples/giraffe-spin/wind.ts)은 현재 지원하는 식·버전만 낮추며 cos 반례를 거부한다. 원래 실행이 허용된 대상은 동일 의미를 검증한 전체 경로로 돌리고 필수 표현을 만들 수 없으면 게시를 중단한다. 단일 HTML에 빌드 전용 실행기를 싣지 않는다. 이 규칙은 예제의 변환기에만 둔다.

**필수 회귀.** 다음은 현재 있는 명령이다. 별도 사본에서 실행한다. 패키지 묶음, T01~12와 변경한 공개 API의 기존 시험을 함께 통과해야 한다. [02 설치 검사](design-evidence.ko.md#install)의 Compose·cinematic-production은 이번에 경로를 바꾸지 않는 패키지의 독립 대조군이다. 이 두 실패의 선행 수정은 요구하지 않는다. 공개 API 검사, 변경 경로 전부와 그 필수 의존성의 설치·타입·실행은 예외 없이 통과해야 한다. 기존 다른 작업의 실패는 P0의 같은 명령·위치와 대조한다. 필수 경로가 의존하면 해결 전까지 미완료다.

```sh
npm run package:core
npm run build:motion
npm run test:motion
npm run test:live
npm run check:public-api
node --import tsx --test --test-concurrency=3 tests/operation-*.test.ts \
  tests/composition-{optimization,explanation,error,parallel-time,recovery-flow,snapshot,observation,plugins,algebra,processor,tasks,deadline,function-edits}.test.ts \
  tests/live-runtime/*.test.ts tests/progressive-model.test.ts tests/multi-world-messages.test.ts
node --import tsx examples/giraffe-spin/build.mjs
node --import tsx --test examples/giraffe-spin/*.test.mjs
node examples/giraffe-spin/verify.mjs
```

<a id="budget"></a>

## 9. 04 Persistent와 05 Ultra

03이 `node scripts/tree-shaking.mjs measure --round A`와 `node scripts/tree-shaking.mjs measure --round B --attempt 1`부터 `4`까지를 제공한다. 04A는 최초 측정, 04B는 미달 시 원인 하나씩 바꾸는 반복이다. 다음 A·B·C는 **매 라운드에 함께 측정하는 비교군**이다.

| 비교 | 고정하는 것 | 귀속 |
| --- | --- | --- |
| A · P0 설치본 | 같은 고정 문서·스키마·호스트로 기존 전체 실행기를 쓴다. 임의 문서 로더는 별도 기록한다. | 변경 전의 크기·빌드·첫 결과·평가 기준 |
| B · 통합본 전체 | 새 패키지·링크·검증 경로로 기존 지원 집합 전부를 실제 공급한다. 크기를 키우는 가짜 호출·데이터는 금지한다. | A→B는 경로·배선·공통부 변경 전체다. |
| C · 통합본 선택 | B와 같은 모듈·경로·입력·실행기에서 `mode`만 `selected`로 바꾼다. | B→C가 IR 선택 기여다. A→C는 사용자 총 변화다. |
| 경로 대조 | 같은 판에서 `predict`·보행·시간·마커·추적·정책 호출의 import 경로만 바꾼다. | 패키지 분리 효과를 독립 집계한다. |
| 기린의 변환 대조 | 같은 판에서 표 유무, 바람 원본과 생성 JS, 동일 모델의 인코딩만 한 번에 하나씩 바꾼다. 동일 셰이더·렌더링 조건을 유지한다. | 표·생성 코드·모델 바이트와 생성 시간을 따로 낸다. 서로 동등한 표현이 없으면 비교 불가로 쓰며 절감량 합산을 금지한다. |

사인과 벡터는 [검산 문서](probes/operation.mjs)에서 얻은 같은 저장 문서를 입력으로 고정한다. 사인 시간 측정은 `t = [0, π/2, 3, -1]`을 순환하고 성공 결과를 누적 검산한다. 잘못된 입력과 0 나눗셈은 별도 동작 대조에 둔다. 독립 게임은 [명시적 왕복](probes/game.mjs)의 같은 시각과 순서, 난수 시험은 원본 시험에 지정된 시드와 저장한 로그를 사용한다. 전체 모드와 선택 모드의 호스트 및 스키마 모듈은 같은 파일이다. 진단 보고서의 타이밍과 절대 경로는 재현성 비교용 사본에서만 제외한다.

모든 비교군의 사인·벡터·독립 게임에는 사전 계산과 전용 코드 생성을 끈다. 빌드와 런타임에서 기존에 하던 정규화·상수 접기·오류 검증은 동일하게 유지한다. 비교 시 제공 함수와 소비자가 실제로 같다는 것을 먼저 검사한다. 기린 배포 비교는 원래의 표·바람 변환·모델 압축을 켠 같은 HTML끼리만 한다. 별도 변환 대조에서만 끄며 CPU 함수의 수치 대조와 실제 셰이더 대조를 구분한다.

1. P0의 장치·전원 조건·OS·Node·Chrome·잠금·도구·시드·입력열·뷰포트·카메라·품질과 esbuild ES2021·최소화·treeShaking·metafile·소스맵 제외를 고정한다. 초기 JS와 도달 가능한 모든 고유 JS 파일, 파일별 gzip 9 합, 외부·에셋과 완성 HTML을 따로 센다. 같은 파일은 한 번만 센다. 외부화와 지연 로드로 예산을 맞추지 않는다. 소스는 원인 확인용, **실제 설치본**을 합격 판정에 쓴다.
2. 비교군마다 새 프로세스 5회, 순서는 ABC→BCA→CAB→ABC→BCA다. 2군 비교는 교대로 시작한다. 빌드는 패키지 설치가 끝난 같은 입력에서 캐시 없이 시작해 선언 읽기·검증·계획·선택·ESM 생성·실제 번들과 필수 보고서 쓰기까지 잰다. 트리 셰이킹을 위한 추가 작업도 포함한다. 설치·도구 시작·후속 시험은 분리한다. 첫 결과는 새 실행 환경에서 모듈 적재 직전부터 검증한 첫 반환까지다.
3. 실행은 같은 세션에서 입력열을 고정하고 출력이 실제 소비되게 한다. 예열 100회 뒤 1,000회 평가를 재어 오름차순 950번째를 p95로 쓴다. 브라우저 시계의 해상도가 부족하면 P0 예비 측정에서 해상도의 100배 이상 걸리는 공통 최소 2의 거듭제곱 묶음 크기를 정해 고정한다. 이 경우 100묶음 예열과 1,000묶음의 호출당 평균 p95를 별도 표기하고 개별 호출 p95로 판정하지 않는다. 개별 지연 합격에는 충분한 해상도에서의 별도 표본이 필요하다. 해상도·0값을 숨기지 않는다.
4. 각 지표의 5회 중앙값·최소·최대와 원자료를 보관한다. Node와 브라우저를 따로 판정하고 빌드 시간은 해당 대상 설정으로 잰다. 같은 산출물의 크기·지문이 흔들리면 원인을 해결할 때까지 재현 실패다.

| 필수 조건 | 통과선 |
| --- | --- |
| 동작과 추적 | T01~12 및 필수 회귀 실패·미실행 0건, 필수 구현 오제거와 미설명 런타임 의존성 0건 |
| 보행 | 하위 경로의 전체 JS와 gzip 각각 같은 판 루트의 25% 이하. 루트가 커지면 동일 지표의 P0 루트를 분모 상한으로 쓴다. T03·04의 금지 모듈 0 B |
| 고정 사인 | C의 전체 JS와 gzip 각각 B의 90% 이하이면서 A 이하. 표면·메시·곡선 구현 0 B. 벡터 추가와 제거 후 원래 바이트 복원 |
| 회귀 한도 | C의 빌드·첫 결과·평가 p95 중앙값이 각각 A의 1.20·1.10·1.10배 이하. 기린 HTML은 동일 입력 P0의 1.02배 이하. 오프라인 동작·모델·화질 동일 |

04A에서 모두 통과하면 즉시 끝낸다. 아니면 04B에서 미달 원인 하나씩 변경한다. **04A 시작부터 누적 120분 또는 04B 변경안 4개 중 먼저 도달한 한도**에서 멈춘다. 측정·수정·실패한 시도도 누적한다. 재개 시 이전 시간·횟수를 합친다. 미달한 수치 중 한도 대비 초과율이 가장 큰 주 지표를 변경 전에 지정한다. 이전 유효 최선값 대비 감소율이 1% 미만이고 새로 통과한 필수 조건도 없는 변경이 두 번 연속이면 일찍 종료한다. 동작이 깨진 후보는 채택하지 않는다. 수치가 없으면 개선으로 세지 않는다. `results.ko.md`에 원자료·채택·기각·누적·중단 사유를 남기고 하나라도 미달·미실행이면 미완료다.

05는 고정 판에서 새로 설치하고 T01~12·회귀·결함 대조군과 예산 산식을 독립 재현한다. `final.ko.md`에 실제 실행한 환경별 결과, 불일치·미검증과 재개점을 기록한다. 원인 페이즈에서 수정하면 영향받은 기능과 측정을 다시 확인한다. 04의 누적 한도는 초기화하지 않는다.
