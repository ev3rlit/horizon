# 합성의 세 가지 의미

[개요](design.ko.md) · [연산과 효과](expressions-and-operations.ko.md)

| 합성 | 입력과 결과 | 순서와 실패 |
| --- | --- | --- |
| 선언 조합 | 같은 범위에 들어갈 선언 조각 → 다시 쓸 수 있는 조각 | 독립 속성의 조합은 교환·결합 가능하다. 충돌 시 전체 진단을 반환한다. |
| 함수 합성 | A → B, B → C를 연결해 A → C | 앞 단계의 출력 의미와 뒤 단계의 입력 의미가 맞아야 한다. 순서를 보존한다. |
| 효과 합성 | 읽기·쓰기·발행·검증 계획 → 하나의 효과 계획 | 순차 실행, 원자적 확정, 실패 전파와 복구 범위를 명시한다. |

기존 [compose](../../../packages/engine/src/composition/dsl.ts)는 순서를 보존해 조각을 펼친다. 스키마의 순서 독립성은 선언을 받은 **범위의 해석기**가 보장한다. 전역 정렬로 기존 효과와 규칙의 순서를 바꾸지 않는다.

## 수집과 해석

1. 범위별로 조각을 펼치며 각 조각의 원본 위치를 유지한다. 타입, 기본값, 제약, 참조, 정책을 분류한다. 허용하지 않는 조각은 해당 위치에서 거부한다.
2. 이름을 등록하고 기본 선언과 파생 단계를 분리한다. 하나의 필드에는 타입 하나와 최대 하나의 기본값만 둔다. 독립 조건은 모두 만족해야 한다. 중복 ID, 양립 불가능한 범위, 모순된 필수 정책은 오류다.
3. 명시한 기반에서 교체·제거 대상을 찾는다. 대상이 없거나 같은 단계가 하나의 값을 두 번 교체하면 거부한다. 다음 단계에서 다시 파생하는 것은 가능하다.
4. 참조와 초기화 순서를 해석하고 유효성을 검증한다. 의미상 순서가 없는 항목만 안정적으로 정규화한다. 작성 순서와 UI 표시 순서는 별도 정보로 남긴다.

```ts
import { numeric, override, property } from 'everlight-engine/composition'

const normalized = (v = 0) => numeric({ type: 'number' }, { min: 0 }, { max: 1 }, { default: v })
const roughness = property('roughness', normalized(0.5))
const a = property('factor', normalized())
const b = property('factor', numeric({ max: 1 }, { default: 0 }, { min: 0 }, { type: 'number' }))
const changed = numeric(normalized(), override({ default: 0.5 }))
```

a와 b의 의미 IR은 같다. `numeric(normalized(), { default: 0.5 })`는 중복 공급이므로 충돌한다. 매개변수를 쓰거나 기반의 기본값을 명시적으로 교체한다. `default`, `initialize`, `computed`는 한 필드에서 하나만 선택할 수 있다. 모델 조각은 빈 조각을 더하거나 괄호를 바꿔도 의미가 유지되어야 한다. 함수 합성의 항등 연산은 입력을 그대로 반환하며, 효과의 빈 순서는 아무것도 변경하지 않는다.

시험에서는 네 속성의 24개 순열을 비교한다. 반대로 시작값 2에 3을 더한 뒤 4를 곱하면 20이고 곱한 뒤 더하면 11이다. 이 두 계획을 같은 것으로 정규화하면 실패다.
