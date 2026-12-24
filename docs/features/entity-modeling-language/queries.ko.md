# 모델을 질의하고 다시 합성하기

[관계](relations.ko.md) · [선언형 집계와 반응형 질의](../aggregation/README.md) · [실행 계획](compiler-and-runtime.ko.md)

질의는 대상 스키마 또는 필요한 컴포넌트, 필터, 관계 경로, 투영, 정렬, 범위와 기준 시점을 갖는 읽기 전용 선언이다. 결과의 타입과 읽는 필드·관계·공간 인덱스를 분석할 수 있어야 한다.

```ts
import { above, and, count, matching, query, ref, refine } from 'everlight-engine/composition'

const Living = query('Living', matching('Health'), { where: above(ref('Health', ['current']), 0) })
const Nearby = refine(Living, 'Nearby', ['Position'], {
  where: and(above(count('Membership'), 0), above(count('Equipped', { where: { slot: 'mainHand' } }), 0)),
  within: {
    coordinates: ['x', 'y', 'z'].map((key) => ref('Position', [key])),
    center: [0, 0, 0],
    radius: 5,
    unit: 'm',
    space: 'world',
  },
  orderBy: [{ value: ref('Health', ['current']), direction: 'desc' }],
  include: ['Contains', 'Equipped'],
  limit: 10,
})
```

- where와 관계 존재 검사는 대상을 제한한다. include는 연결된 데이터를 결과에 포함한다. 여러 아이템이 있어도 루트 엔티티가 중복되지 않는다.
- 관계가 없으면 존재 조건은 거짓이다. 선택적 값은 누락으로 반환한다. 없는 필드와 유효하지만 비어 있는 결과를 구분한다.
- 공간 비교는 좌표계와 단위가 같아야 하며 경계 거리까지 포함한다. [길드 예제](examples/guild/guild.ts)에서 원점부터 (3, 4, 0)까지 정확히 5m인 Rowan은 포함하고 (4, 4, 0)의 Mira는 제외한다. 정렬 동률에는 안정적인 개체 ID를 쓴다. 제한은 정렬 후 적용한다.
- 한 번의 질의는 동일한 확정 시점을 본다. 반응형 구독은 확정 전 중간값을 노출하지 않는다. 구조 변경 후에는 새 조건으로 대상을 다시 결정한다.
- 메모리 순회 결과를 기준으로 인덱스 조회와 ECS 대상 선택을 비교한다. 정적 카탈로그의 정의와 현재 개체를 연결할 때 두 버전을 함께 기록한다. 접근 권한을 적용한 뒤 집계한다.

계층 패널, 게임 시스템, AI, 테스트가 같은 질의를 사용한다. UI의 펼침 상태나 정렬 선택이 시뮬레이션의 대상 순서를 바꾸지 않는다.
