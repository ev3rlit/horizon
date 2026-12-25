# 식, 연산, 규칙과 효과

[합성 규칙](composition-algebra.ko.md) · [피해 예시](examples/character/encounter.model.yaml)

식은 값과 의존성을 반환한다. 연산은 요구하는 구성, 입력 타입, 읽기·쓰기 범위와 실행할 계산·효과를 정의한다. 규칙은 어떤 사건과 조건에서 어느 대상에 연산을 적용하는지 정한다. 시스템은 이 규칙을 질의 결과에 연결한다. 등록하는 시점에 게임 상태가 변경되지 않는다.

```ts
import { emit, event, field, matching, numberInput, payload, ref, rule, system, targeted, when }
  from 'everlight-engine/composition'
import { ability, damage } from 'everlight-engine/gameplay'

const current = ref('Health', ['current'])
const hit = targeted(event('hit', field('amount', numberInput(Number.MIN_VALUE, Number.MAX_VALUE))))
const Damage = system('Damage', matching('Health'),
  rule('OnHit', when(hit, ability(damage(current, payload('amount')), emit('Damaged', current))), {
    reads: [current], writes: [current], emits: ['Damaged'],
  }))
```

수식과 조건은 읽기 전용이다. [실행 선언](examples/character/encounter.ts)에서 `ability`는 순차 효과를 원자적으로 묶는다. `damage` 다음의 `emit`은 피해 적용 후의 값을 읽고, 확정하면 Damaged가 전달된다. Health가 없는 대상을 직접 지정하면 거부하고, 구성 기반 질의에서는 해당 대상이 제외된다.

[damage](../../../packages/engine/src/gameplay/ability.ts)는 현재 체력과 피해량 중 작은 값을 차감한다. 체력이 이미 0이면 `target.depleted`로 거부한다. [YAML 선언](examples/character/encounter.model.yaml)에도 같은 전제가 있다.

## 실행 계약

- 컴파일러가 수식, 조건, 관계 탐색과 효과에서 추론한 접근 범위를 공개 계약과 대조한다. 신고하지 않은 쓰기나 파생값 쓰기는 거부한다.
- 순수 계산을 재사용할 때 입력이 어느 시점의 값인지 지정한다. 공격 비용을 지불하기 전 값을 뒤에서도 쓰려면 지역 값으로 한 번 붙잡는다.
- `atomic`은 즉시 실행할 효과를 묶는다. 관계 변경과 이벤트 입력을 함께 확정하려면 [이전 예제](examples/inventory/inventory.ts)의 `changes`를 `run.edit`에 전달한다. 후보가 실패하면 새 예약과 발행도 취소된다. 외부 I/O는 확정 이후 실행하고 전달 실패를 이유로 피해를 다시 적용하지 않는다.
- 병렬 분기는 충돌하는 쓰기를 명시적으로 해결하거나 거부한다. 지연된 연산의 재개에는 시간 기준과 참조 세대를 기록한다. 다른 틱에 걸친 변경을 하나의 즉시 원자 연산으로 간주하지 않는다.
