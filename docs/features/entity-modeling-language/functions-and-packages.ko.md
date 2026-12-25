# 선언 범위별 함수와 패키지 책임

[설계 결정](design.ko.md) · [함수 목록 원안](proposals/declaration-scopes.ko.md) · [리팩토링 순서](refactoring.ko.md)

**EML은 엔티티 모델을 표현하는 방식을 설명하는 설계 용어다.** 패키지, import 경로, 명령, 별도 런타임이나 파일 형식에 이 이름을 붙이지 않는다. 함수 목록은 사용자가 표현할 의미의 예시다. 아래의 현재 함수는 저장소 구현을 가리키고 새 함수의 이름은 후보로만 쓴다.

## 1. 함수 선택 기준

기존 함수의 입력 범위, 출력 데이터, 평가 시점, 실패 방식과 부수 효과를 먼저 비교한다. 모두 같으면 기존 함수를 사용한다. 일부만 같으면 공통 연산을 재사용하고 필요한 범위에서 검증과 변환을 추가한다. 새로운 의미가 확인될 때만 기본 요소를 확장한다.

예를 들어 체력의 허용 범위, 피해 입력의 허용 범위, 실행값의 보정은 화면에서 모두 최솟값·최댓값으로 보일 수 있다. 하지만 제작자가 120을 입력했을 때 오류를 내야 하는 곳과 피해 계산 후 0에서 멈춰야 하는 곳은 다르다.

| 의도 | 현재 사용할 수 있는 연산 | 설계에서 지킬 차이 |
| --- | --- | --- |
| 다른 컴포넌트에서도 쓸 조각 묶기 | [compose, composeResult](../../../packages/engine/src/composition/index.ts) | 기존 조각의 순서를 유지한다. 원안의 fragment를 단순 별칭으로 추가하지 않는다. |
| 두 숫자 비교, 범위와 복합 조건 | [above, below, equals, atLeast, between, and, or, not](../../../packages/engine/src/composition/dsl.ts) | 조건식을 만들고 제약의 소유 범위·진단·위반 정책은 별도로 결합한다. |
| 이벤트 입력 제한 | [integerInput, numberInput](../../../packages/engine/src/composition/argument.ts) | 수치 입력 검사를 공유한다. 상태 필드의 초기화와 저장은 별도 책임이다. |
| 값의 상·하한 보정 | [bounds와 실행 보정](../../../packages/engine/src/composition/modifiers.ts) | 재고 부족처럼 거부해야 하는 변경에 보정을 적용하지 않는다. |
| 계산값과 일시적 값 | derive, withValue, local | 의존성에 따른 재계산, 한 번 잡아 둔 지역 값, 생성 시 초기화를 구분한다. |
| 구성으로 대상 찾기 | matching, system, query, refine, count | 컴포넌트 소속과 수치 필드 경로를 구분한다. 질의는 확정된 값을 읽는다. |
| 관계 선언과 조회 | relationType, relation, related | 끝점과 개수, 부가 필드, 유일성, 소유와 삭제 정책을 선언한다. 단일 참조와 집합 조회를 구분한다. |
| 상태 변경과 복구 | sequence, atomic, ensure, recover, changes, store | 순차 효과의 순서를 유지한다. 구조와 입력을 한 묶음으로 확정할 때는 `run.edit(changes(...))`를 사용한다. |
| 모델 확장 | defineFeature, defineFeatureResult, library | 공개 등록 방식과 출처 추적을 검토한다. 스키마 확장에 필요한 허용 범위와 검증 계약을 보완한다. |

## 2. 선언을 받는 범위

선언 조각은 자신이 유효한 범위와 반환하는 의미를 공개한다. TypeScript에서 잘못된 합성을 먼저 잡고 JSON·YAML·CLI·에디터 입력에도 동일한 검사를 적용한다. 다음 표의 각 행은 논리적 책임을 뜻한다. 행마다 별도 패키지를 만들 필요는 없다.

| 선언 범위 | 허용할 구성 | 대표적인 오류 |
| --- | --- | --- |
| 타입 | 값의 형태, 의미, 단위, 허용 연산 | 길이와 질량의 직접 연결 |
| 필드 | 타입 하나, 초기값 공급 규칙, 값 제약, 메타데이터 | 기본값 두 개, 계산값에 대한 초기 쓰기 |
| 구조체·컬렉션 | 재귀 필드, 원소 타입, 길이·유일성·정렬 조건 | 원소의 수량 상한을 배열 길이로 해석 |
| 컴포넌트 | 단일 값 또는 필드 묶음, 파생값, 여러 필드의 불변식, 태그 | current가 maximum보다 큼 |
| 엔티티 스키마 | 필요한 구성, 배제 조건, 허용 관계와 키 | 서로 배제한 구성을 동시 요구 |
| 템플릿 | 기반 스키마·버전, 공유할 생성값과 명시적 교체 | 실행 핸들이나 실제 개체 ID를 기본값으로 공유 |
| 인스턴스 선언 | 세계 내 ID, 모델 참조, 개별 값과 실제 연결 | 중복 ID, 필수 입력 누락 |
| 관계 | 양 끝 타입·개수, 관계 필드, 역참조, 소유와 삭제 규칙 | 같은 아이템의 이중 소유 |
| 세계·질의 | 여러 개체의 조건, 집계, 공간·시점, 결과 순서 | 권한을 적용하기 전 비공개 수량 집계 |
| 연산·효과 | 요구 조건, 입력, 읽기·쓰기, 순서, 확정과 복구 | 읽기 전용 경로 쓰기, 확정 전 외부 발행 |

각 확장에는 소유 범위, 허용 타입, 중복 규칙, 해석 시점, 지원하지 않을 때의 처리와 진단 위치를 요구한다. 예를 들어 표시 힌트는 미지원 시 원본을 보존하고 기본 표시로 열 수 있다. 필수 제약이나 쓰기 권한은 무시한 채 실행하지 않는다.

## 3. 이름은 패키지의 의미 안에서 결정한다

하나의 의미를 표현하는 기존 함수가 있으면 재사용한다. 서로 다른 의미의 함수는 **각 패키지에서 자연스러운 같은 이름을 쓸 수 있다**. 전체 저장소에서 고유한 이름을 만들 필요는 없다. 함수명 충돌만을 이유로 새 패키지를 만들지도 않는다.

```ts
import * as Result from 'everlight-engine/result'
import * as Collections from 'everlight-engine/collections'

const labels = Collections.map({ type: 'string' }, { type: 'string' }, { default: [], maxLength: 4 })
const limit = Result.map((type: typeof labels) => type.maxLength)(Result.ok(labels))
```

두 경로를 같은 엔진 패키지에서 공개한다. `Collections.map`은 [Stock의 라벨](examples/inventory/inventory.ts)처럼 키와 값의 타입, 초기값과 최대 길이를 선언한다. 맵의 입력은 키와 값의 쌍을 담은 배열이다. `Result.map`은 성공값을 변환하고 실패는 그대로 전달한다. [사례 B 검사](examples/verify.test.ts)는 두 함수를 별칭으로 함께 가져와 스키마와 `Result.ok(4)`를 대조한다.

| 같은 이름 | 의미가 결정되는 범위 | 함께 사용할 때의 구분 예시 |
| --- | --- | --- |
| map | 성공값에 함수를 적용 / 키·값 타입을 구성 | Result.map / Collections.map |
| set | 상태 쓰기 효과 / 집합 타입 선언 | Composition.set / Collections.set |
| field | 이벤트의 입력 / 구조의 속성 | Composition.field / Types.field |
| bounds | 수치 상태의 범위 / 공간 경계 | Composition.bounds / Spatial.bounds |
| detach | 컴포넌트 제거 요청 / 참조 해제 정책 | Composition.detach / Relations.detach |

표의 이름 공간은 설명용이다. 같은 공개 경로에서 의미가 다른 함수를 무차별 재수출하거나 인자 개수만으로 판별하지 않는다. 같은 의미의 연산에 입력 타입만 추가하는 경우에는 기존 함수의 확장을 먼저 검토한다.

이름은 가져올 때만 필요하다. 예를 들어 컬렉션 타입 선언은 타입 노드로, 상태 쓰기는 효과 노드로 해석한다. 직렬화한 선언에서 같은 철자가 생겨도 노드 범위와 연산 종류로 구분한다. 외부 확장은 등록된 고유 ID와 버전으로 해석한다. 로컬 별칭 변경으로 의미 IR이 달라져서는 안 된다. Result.map에 전달하는 호스트 함수 자체를 저장하지 않는다.

### 기존 계약과 만나는 지점

- 기존 entity()는 다른 entity()에 전달해 합성한다. [선언의 역할](entities-and-templates.ko.md)은 컴파일러가 문맥에 따라 구분한다. game은 초기 배치를, [spawn](../../../packages/engine/src/composition/structure.ts)은 실행 중의 생성 요청을 표현한다.
- 기존 component는 숫자 초기값을 받는다. 구조화 정의에는 타입이 식별되는 별도 입력이 필요하다. 인자 생략만으로 잘못된 초기값과 태그를 구별하지 않는다.
- 기존 field는 이벤트 입력이고 [공간 필드](../../../packages/engine/src/field/scalar.ts)는 공간을 표본화한다. 모델의 이름 있는 속성은 이들과 구분한다. 기존 두 인자 ref는 개체와 컴포넌트를 가리킨다. 중첩 값은 [구조화된 경로](type-system.ko.md)로 참조한다.
- [Result.map](../../../packages/engine/src/result.ts)과 컬렉션 타입은 각각 소유 패키지에서 제공한다. 특정 관계를 지금 끊는 명령은 disconnect다. 대상 삭제 시의 정책은 명령과 분리한다.
- [units의 range](../../../packages/engine/src/units/range.ts)는 단위가 있는 구간이다. 필드의 일반 수치 조건은 between 등으로 표현한다. 타입의 최솟값 조건과 두 수 중 작은 값을 계산하는 minimum도 구분한다.
- hasOne·hasMany·belongsTo는 양 끝의 개수와 역방향을 표현하는 조합으로 제공할 수 있다. 소유와 연쇄 삭제를 암묵적으로 추가하지 않는다. unique는 무결성 조건이고 인덱스는 이를 검사하거나 검색하는 방법이다.
- 동일한 구조를 설명하는 object와 struct, array와 list는 차이가 필요한 사례가 나올 때까지 대표 표현 하나를 사용한다. optional과 nullable은 각각 부재와 명시적 null을 구분한다.
- 수치 비트 폭은 반올림·오버플로·직렬화 결과가 달라지는 경우에만 공개 타입 계약에 넣는다. 저장 최적화만 필요한 경우에는 배치 힌트로 둔다. 생성 시각과 난수는 재현 가능한 입력으로 받는다.

## 4. 패키지와 의존성

기준은 [실제 공개 경로](../../../package.json)와 [독립 코어 패키지 빌드](../../../scripts/core-package.mjs)다. 아래 경로는 기존 everlight-engine의 하위 진입점이다. 새 기능은 우선 기존 소유 영역의 내부 모듈에 두고 공개 사용 사례로 필요한 부분만 노출한다.

| 영역 | 맡는 일 | 경계 |
| --- | --- | --- |
| [composition](../../../packages/engine/src/composition/index.ts) | 모델 선언 조각, 타입·참조 해석, 제약, 효과와 실행 계획 연결 | 선언 생성과 실제 실행을 내부에서 분리한다. 에디터·CLI·전체 문서 목록에 의존하지 않는다. |
| [schemas](../../../packages/engine/src/schemas/index.ts) | 문서 종류·파일명·검증기를 연결하고 개발 도구에 공개 | 기존 스키마 모음은 문서 선택을 담당한다. 모델의 의미 검증을 복제하지 않는다. |
| [units](../../../packages/engine/src/units/index.ts) · [time](../../../packages/engine/src/chrono/index.ts) · [field](../../../packages/engine/src/field/) | 단위, 시각, 공간 도메인의 기존 의미와 변환 | 게임 스키마를 읽기 위해 전체 도메인 구현을 로드하지 않도록 의존성을 확인한다. |
| [game-data](../../../packages/engine/src/game-data/) · [gameplay](../../../packages/engine/src/gameplay/) | 정적 카탈로그·키·조회와 실제 게임 연산 | 정적 정의와 실행 중 개체의 수명은 분리한다. Health와 장비는 공통 모델의 사용 사례다. |
| [persistence](../../../packages/engine/src/persistence/) · [network](../../../packages/engine/src/network/) | 새 실행 상태의 저장·복원, 수신 범위·권한·복제 | 과거 저장값 변환은 제외한다. 모델 선언만으로 I/O가 시작되지 않는다. |
| [inspection](../../../packages/engine/src/inspection/) · [language](../../../packages/engine/src/language/) · [authoring](../../../packages/engine/src/authoring.ts) | 타입과 출처 조회, 원문 진단과 편집 | UI 구현과 분리한다. |
| [CLI](../../../packages/cli/) · [Editor](../../../packages/editor/) | 공통 선언을 생성·편집·실행하는 사용자 인터페이스 | 위젯, 표시 순서, 명령 입력과 파일 권한은 각 호스트에서 처리한다. |

공통 선언 모듈은 하위 타입과 데이터 계약을 제공한다. 해석기는 선언 모듈에, 실행기는 해석 결과에 의존한다. 전 도메인을 모으는 schemas에서 모델 검증기를 등록하는 방향을 지킨다. 구현을 분리할 때는 공개 의존성 순환, 불필요한 런타임 포함, 독립 소비자의 필요를 먼저 확인한다.

## 5. 처음 필요한 기능을 결정하는 시험

1. [Encounter](examples/character/encounter.model.yaml)를 작성한다. 수치 필드와 단위, 초기값, 필드 간 제약, 계산, 스키마·템플릿·개체, 대상 질의와 피해 효과가 필요하다. 원안의 최소 함수 목록만으로 부족한 템플릿과 실행 연결을 먼저 채운다.
2. [인벤토리](examples/inventory/README.md)와 [장비](examples/equipment/README.md)에 필요한 컬렉션·키·소유권·장착 참조를 추가한다. 슬롯이 가득 찼을 때 부분 확정이 없어야 한다.
3. [길드](examples/guild/README.md), [함선](examples/spaceship/README.md), [공장](examples/factory/README.md)으로 관계 상태와 순환 정책을 검사한다. 동일 기능을 새 이름으로 다시 구현한 부분이 없는지 검토한다.
4. 설치한 공개 경로만 사용해 동일한 선언을 작성한다. CLI·에디터·헤드리스 실행의 결과와 오류 위치를 대조한다. 그래픽이나 데스크톱 없이도 선언을 검증할 수 있어야 한다.

완료 여부는 원안의 함수 개수나 디렉터리 수로 판정하지 않는다. [완료 판정표](development.ko.md)의 사례를 공개 선언만으로 재현할 수 있어야 한다.
