# 하나의 entity() 선언에서 스키마와 인스턴스 구분하기

[설계 개요](design.ko.md) · [예제 데이터](examples/character/encounter.model.yaml) · [현행 동작 재현](examples/character/README.md) · [저장과 호환성](compatibility.ko.md)

**entity()는 합성 가능한 엔티티 선언을 반환한다.** 이 선언을 다른 선언에 넣으면 구성 재료가 되고, game에 직접 넣으면 세계에 배치할 대상이 된다. 한 선언을 두 용도로 함께 사용할 수 있다. 작성자가 스키마용·템플릿용·인스턴스용 생성 함수를 따로 선택할 필요가 없다.

## 같은 Character에서 서로 다른 두 기사 만들기

아래는 [실행 선언](examples/character/encounter.ts)의 배치 부분이다. 두 코드 블록은 각각 `examples/` 아래의 TypeScript 파일로 실행한다. Health와 Mass의 구조는 한 번씩 정의한다. [YAML](examples/character/encounter.model.yaml)에도 같은 기반, 초기값과 배치가 들어 있다.

```ts
import assert from 'node:assert/strict'
import { compileGame, entity, game, ref, values } from 'everlight-engine/composition'
import { Health, Mass } from './character/encounter.ts'

const Character = entity('Character', Health)
const Bridge = entity('Bridge', Health)
const Rock = entity('Rock', Mass)

const Elite = entity('Elite', Character,
  values(Health, { current: 150, maximum: 150 }))

const Rowan = entity('Rowan', Elite, values(Health, { current: 120 }))
const Mira = entity('Mira', Elite)
const Gate = entity('Gate', Bridge)
const Stone = entity('Stone', Rock, values(Mass, 10))

const encounter = game(Rowan, Mira, Gate, Stone)
const plan = compileGame(encounter)
const target = ref('Rowan', 'Health', 'current')
assert.equal(plan.create().read(target), 120)
assert.deepEqual(plan.sourceOf(target)?.bases, ['Character', 'Elite', 'Rowan'])
```

`values`는 초기값 조각이다. Rowan은 current만 지정하고 maximum은 Elite의 150을 사용한다. 한 범위에서 다른 필드는 나누어 공급할 수 있다. 같은 필드의 중복 입력은 두 위치를 보고한다. 같은 단계의 값을 바꿀 때는 `override(values(Health, { current: 110 }))`을 쓴다. 두 기반이 서로 다른 값을 공급하면 파생 선언에서 해당 필드를 직접 지정해 충돌을 해결한다.

`compileGame(encounter).sourceOf(ref('Rowan', 'Health', 'current'))`는 타입, 배치, 기반과 개별 입력의 위치를 반환한다. 공통값과 배치값을 바꿀 때는 `plan.withInitial({ target, value, template })`을 사용하고, 배치만 바꿀 때는 template을 생략한다. 실행 중 숫자는 규칙의 효과로, 불리언·문자열·맵·배열 등의 저장 필드는 `run.edit(store(target, value))`로 변경한다. `run.value(target)`으로 현재 값을 읽는다.

## 컴파일러가 구분하는 네 가지 역할

| 역할 | 예제에서 해석한 내용 | 영향을 받는 범위 |
| --- | --- | --- |
| 스키마 | Character가 제공하는 Health의 필드·타입·조건 | 해당 정의를 조합한 선언과 사용처 |
| 템플릿 | Elite에 함께 선언한 초기 체력과 최대 체력 | 해당 값을 재사용하는 파생 선언 |
| 인스턴스 선언 | game이 직접 선택한 Rowan, Mira, Gate, Stone | 세계 안에서 해당 ID로 생성할 한 개체 |
| 실행 상태 | 실행 세션별 현재 값, 연결, 예약과 세대 | 해당 실행에서만 변경 |

역할은 사용할 때 결정한다. 예를 들어 game(Elite)도 모든 필수 입력이 채워졌다면 유효하다. 이름, 대소문자, 값 유무로 선언의 종류를 추측하지 않는다. 스키마를 조회할 때는 해석한 구조를, 템플릿을 편집할 때는 공통값을 공급한 선언을 보여 준다. 같은 구조의 서로 다른 선언을 하나의 이름으로 합치지 않는다.

## 합성 가능성과 생성 가능성

```ts
import assert from 'node:assert/strict'
import { compileGame, compileGameResult, component, entity, game, spawn, values } from 'everlight-engine/composition'
import { Health, Rowan } from './character/encounter.ts'

const Named = component('Named', { type: 'struct', fields: { name: { type: 'string', minLength: 2 } } })
const Citizen = entity('Citizen', Named, Health)
const Guide = entity('Guide', Citizen, values(Named, { name: 'Ari' }))
assert.equal(compileGameResult(game(Citizen)).ok, false)
const run = compileGame(game(Rowan)).create()
assert.equal(run.edit(spawn(Guide)).ok, true)
assert.equal(run.edit(spawn(Guide)).ok, false)
assert.deepEqual(run.query('Named'), ['Guide'])
```

1. Citizen을 정의할 때는 필드 구조와 제약을 확인한다. 필수 입력 name은 아직 공급되지 않아도 되며 미충족 요구로 남긴다. 타입 오류와 중복 정의는 즉시 진단한다.
2. game(Guide)는 Guide만 배치한다. game(Citizen)을 컴파일하면 Citizen의 name 누락을 배치 위치와 원본 필드 양쪽에 표시한다. 중복 배치 ID와 끊긴 대상 참조도 이때 검사한다.
3. spawn(Guide)는 구조 변경 요청을 만든다. 적용 시 같은 필수 입력 검사와 현재 세계의 ID·관계 검사를 거친다. 중복 ID로 실패하면 기존 상태를 유지한다.
4. 실행 계획의 create() 또는 구조 변경의 확정 시점에만 가변 상태를 할당한다. 같은 선언으로 두 실행을 시작해도 컬렉션·이력·구독이 서로 영향을 주지 않는다.

스키마의 이름과 개체의 ID는 서로 다른 이름 공간이다. 같은 ID로 재생성한 개체의 이전 핸들은 무효다. 런타임 슬롯 번호를 저장 파일, 패널 바인딩이나 영속 ID로 쓰지 않는다. 서로 다른 인스턴스가 공유할 수 있는 것은 불변 정의다. 가변 컬렉션과 구독, 편집 초안은 공유하지 않는다.

## 어떤 동작이 어떤 값을 바꾸는가

아래 행은 위에서 아래로 연속 수행한다. 재시작은 시작 당시 실행 사본의 선언을, 최신 적용은 현재 편집 문서를 사용한다.

| 동작 | 편집 문서의 Rowan 초기값 | 실행 중 Rowan | Mira | Gate |
| --- | ---: | ---: | ---: | ---: |
| 새로 시작 | 120 | 120 | 150 | 100 |
| Rowan에 피해 20 후 S 저장 | 120 | 100 | 150 | 100 |
| 원본 Rowan 초기값을 110으로 편집 | 110 | 100 | 150 | 100 |
| 같은 실행 사본 재시작 | 110 | 120 | 150 | 100 |
| 최신 선언 적용 후 새로 시작 | 110 | 110 | 150 | 100 |
| S의 원래 모델과 실행 사본으로 복원 | 110 | 100 | 150 | 100 |

S 복원은 원본 문서를 덮어쓰지 않는다. 같은 모델의 같은 실행 형식에서만 S를 복원한다. 호환되지 않으면 새로 시작한다. 재시작과 복원을 같은 명령으로 처리하지 않는다.

## 파생과 갱신의 실패

Elite 2판에서 maximum을 110으로 줄이려면 템플릿 current도 유효하게 조정해야 한다. 템플릿의 두 값을 110으로 맞춰도 첫 예제의 Rowan 지정값 120은 여전히 위반이다. 버전 전환 전에 영향을 받는 개체, 충돌 필드와 선언 위치를 제시한다. 사용자가 해결하기 전에는 기존 버전, 실행 상태와 저장 파일을 바꾸지 않는다.
