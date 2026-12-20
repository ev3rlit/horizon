# 필드와 컴포넌트의 재귀 합성

[타입](type-system.ko.md) · [합성 규칙](composition-algebra.ko.md) · [제약](constraints.ko.md)

필드는 이름과 타입에 초기화, 제약, 메타데이터를 결합한다. 구조체 내부에서도 동일한 필드 규칙을 쓴다. 컴포넌트는 하나의 의미로 함께 부착하거나 제거할 상태와 정책의 단위다.

```ts
import { above, component, compose, constraint, divide, not, property, ref, struct }
  from 'everlight-engine/composition'

function resource(name: string) {
  const current = ref(name, ['current'])
  const maximum = ref(name, ['maximum'])
  return compose(
    property('current', { type: 'number', default: 100, min: 0 }),
    property('maximum', { type: 'number', default: 100, exclusiveMin: 0 }),
    property('ratio', { type: 'number', computed: divide(current, maximum) }),
    constraint(not(above(current, maximum))),
  )
}
const Health = component('Health', struct(resource('Health'),
  property('regeneration', { type: 'number', default: 0, min: 0 })))
const Mana = component('Mana', struct(resource('Mana')))
const Name = component('Name', { type: 'string', minLength: 2 })
const Destructible = component('Destructible', { type: 'tag' })
```

`resource`에 컴포넌트 이름을 전달해 지역 참조를 정한다. [사례 A](examples/verify.test.ts)에서 Sol의 Health.current는 83에서 65로 바뀌고 Mana.ratio는 1을 유지한다. 단일 값 컴포넌트는 경로를 생략해 값을 읽는다. 태그에는 읽거나 쓸 값이 없고 존재 여부를 질의한다.

## 초기화와 재평가

| 선언 | 시점과 입력 | 이후 쓰기 |
| --- | --- | --- |
| default | 생성 입력·템플릿 값이 없는 경우에만 사용 | 상태의 변경 정책을 따른다. |
| initialize | 생성 시 다른 초기 필드를 읽어 한 번 평가 | 의존 값이 바뀌어도 자동 재계산하지 않는다. |
| computed | 원본 상태가 정해진 뒤 의존성 순서로 평가 | 읽기 전용이다. 원본 변경에 따라 갱신한다. |
| immutable | 생성 후 고정 | 일반 쓰기를 거절한다. |
| optional | 부재를 유효한 상태로 허용 | 존재 여부를 확인한 뒤 접근한다. |

일반 저장 필드는 생성 시 인스턴스 지정값 → 템플릿 지정값 → 초기화 식 또는 기본값 순으로 선택한다. 같은 필드에 기본값과 생성식을 함께 선언하면 명시적 대체가 필요하다. 필수 값이 끝까지 없으면 생성을 거절한다. 계산값에 초기값을 공급할 수 없다. 초기화 의존 순환은 경로를 제시하고 거부한다.

시계·난수·외부 데이터·ID 할당은 생성 문맥에 주입한다. 재생에 필요한 시각, 시드와 입력 버전을 기록한다. 복원은 생성기를 다시 호출하지 않는다. 외부 효과는 선언 생성 시점에 실행하지 않는다.

```ts
import { array } from 'everlight-engine/collections'
import { property, struct } from 'everlight-engine/composition'

const stacks = property('stacks', array(struct(
  property('item', { type: 'asset', collection: 'ItemDefinition', version: 1 }),
  property('quantity', { type: 'integer', min: 1, max: 999, default: 1 }),
), { maxLength: 100, uniqueBy: 'item', default: [] }))
```

여기서 100은 배열 길이, 999는 한 묶음의 수량 상한이다. 독립 ID가 필요한 장비는 [아이템 엔티티](examples/inventory/README.md)로 모델링한다.
