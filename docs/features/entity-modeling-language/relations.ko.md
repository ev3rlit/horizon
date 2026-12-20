# 관계 스키마와 생명주기

[게임 사례](examples/guild/README.md) · [제약 확정](constraints.ko.md)

관계 정의는 출발·도착 모델, 양쪽 최소·최대 개수, 역할과 역방향 이름, 관계에 귀속된 필드, 유일성, 생성·해제·삭제 정책을 선언한다. 관계 인스턴스는 실제 개체 ID 쌍과 필요한 추가 키, 부가 상태를 갖는다. 역방향은 같은 사실에서 계산한다.

| 관계 | 출발 하나당 도착 수 | 도착 하나당 출발 수 | 수명 규칙 예시 |
| --- | --- | --- | --- |
| Player → Character | 0..N | 1 | 플레이어 삭제 시 해당 캐릭터의 연쇄 삭제 범위를 미리 계산한다. |
| Character → Inventory / Equipment | 각각 1 | 1 | 소유자와 함께 만들고 제거한다. |
| Inventory → Item | 0..N | 0..1 | 떨어진 아이템은 허용한다. 두 인벤토리의 동시 소유는 금지한다. |
| Character → Guild | 0..1 | 0..N | 길드 해산 시 가입만 해제한다. |
| Character → Skill / Quest | 0..N | 0..N | 같은 쌍의 중복을 막고 숙련도와 진행 상태는 각 연결에 둔다. |
| Equipment → Item | 슬롯당 0..1 | 0..1 | 장착은 참조다. 소유권 이전 시 해제한다. |
| Item → ItemDefinition | 1 | 0..N | 버전이 있는 정적 자원 참조다. 아이템 삭제로 정의가 지워지지 않는다. |

```ts
import { relationType, updateLink } from 'everlight-engine/composition'

const Learned = relationType('Learned', ['Health'], ['Skill'], {
  inverse: 'students',
  onSourceDelete: 'detach',
  onTargetDelete: 'restrict',
  fields: { proficiency: { type: 'number', min: 0, max: 1, default: 0 } },
})
const train = updateLink('Rowan', 'Learned', 'Archery', { proficiency: 0.7 })
```

[길드 선언](examples/guild/guild.ts)의 `Learned`는 Health를 가진 개체와 Skill을 가진 개체를 연결한다. 같은 두 개체의 중복 연결은 거부한다. `run.edit(train)`은 Rowan과 Archery 사이의 숙련도만 바꾼다. `run.relations('Archery', 'students')`로 같은 연결을 반대 방향에서 조회한다.

관계를 다른 시스템이 영구적으로 참조해야 하면 별도 ID를 가진 연결 엔티티와 두 끝점으로 구체화한다. 이때 원래 다대다 조회는 연결 엔티티를 경유한다. 두 표현에 독립적으로 쓰는 API를 만들지 않는다.

## 변경 규칙

- 소유권, 참조, 권한은 각각 별도 정책이다. 소유하는 쪽이 삭제될 때와 소유 대상이 삭제될 때의 결과를 양쪽에 대해 확인한다.
- detach는 연결을 제거하고 restrict는 참조 중 삭제를 거부하며 cascade는 명시된 방향으로 삭제 범위를 확장한다. 필수 관계의 detach는 같은 변경에서 대체 대상이 있어야 한다.
- 배타적 소유의 순환은 거부한다. 전력망·경로망처럼 순환 가능한 관계에는 무조건 연쇄 삭제를 적용하지 않는다. 연쇄 집합과 금지 조건을 먼저 모두 구한 뒤 확정한다.
- 같은 관계를 양쪽에서 선언하면 역방향 역할과 카디널리티가 일치해야 한다. 인덱스와 역참조는 성공한 변경만 반영한다.

탑승, 부착, 전력 공급, 영향권, 시야, 네트워크 제어권은 이 기본 관계 모델 위에 의미와 정책을 합성한다. 저장된 연결과 공간 질의로 매 순간 계산한 연결은 갱신 주체와 시점을 구분한다.
