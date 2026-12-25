# 타입과 참조

[필드와 컴포넌트](fields-and-components.ko.md) · [호환성](compatibility.ko.md)

타입은 값의 형태, 의미, 허용하는 연산과 직렬화 규칙을 정의한다. 모델의 이름과 버전으로 타입을 식별한다. 익명 구조는 구조적으로 비교하되 같은 구조라도 의미 태그가 다르면 호환성을 명시한다.

| 계열 | 예시 | 검증 및 교환 규칙 |
| --- | --- | --- |
| 원시 | boolean, integer, number, string | 유한 수만 허용한다. 숫자로 교환하는 정수는 안전 정수로 제한한다. 넓은 정수는 부호·범위와 십진 문자열 인코딩을 명시한다. |
| 의미 | Length, Mass, Duration, Normalized | 차원, 단위, 범위와 기준을 보존한다. 길이와 질량을 더할 수 없다. cm → m는 변환을 명시한다. |
| 구조 | struct, tuple, Vector3 | 구조체는 이름으로, 튜플은 순서로 해석한다. 좌표는 공간과 기준 프레임을 명시한다. |
| 선택 | enum, 판별자가 있는 union, optional | 허용 태그와 해당 변형의 필드를 함께 검사한다. 누락, 명시적 null, 숫자 0을 구별한다. |
| 컬렉션 | array, set, map | 배열 순서는 의미다. 집합은 중복을 거절하고 맵은 키 타입을 보존하는 쌍으로 교환한다. 집합과 맵은 키의 표준 순서를 정의한다. |
| 참조 | EntityRef, AssetRef, FieldRef, GraphRef, OperationRef | 참조 종류·대상·버전과 수명을 검사한다. 실행 가능한 함수는 등록된 ID와 옵션으로 교환한다. |

```ts
import { component, property, ref, struct } from 'everlight-engine/composition'

const metres = { type: 'number', unit: 'm', space: 'world', default: 0 } as const
const position = struct(property('x', metres), property('y', metres), property('z', metres))
const Transform = component('Transform', struct(property('position', position)))
const horizontal = ref('Transform', ['position', 'x'])
```

위 표는 설계에서 다루는 타입 계열이다. 실제 실행 가능한 형태는 [필드 스키마](../../../packages/engine/src/composition/schema.ts)와 [사례 B의 컬렉션](examples/inventory/inventory.ts)에서 확인한다. 공통 필드 경로는 컴포넌트 ID와 경로 토큰을 분리한다. 예를 들어 `{ component: "Transform", path: ["position", "x"] }`에서 각 토큰을 실제 구조체 타입에 따라 해석한다. 현재 배열과 맵은 한 필드 단위로 조회·교체한다. 배열 재정렬 이후에도 같은 개체를 추적해야 하면 안정적인 ID로 참조한다.

직접 자신을 무한히 포함하는 값 구조는 거부한다. 서로 참조하는 엔티티는 ID로 연결할 수 있다. 사용자 타입 확장은 검증기, 지원 연산, 버전, 직렬화 규약을 공개해야 하며 런타임이 지원하지 않는 타입은 실행 전에 진단한다.
