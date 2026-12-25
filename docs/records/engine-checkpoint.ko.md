# Everlight 엔진 개발 중간 정리

2026-12-20 KST 기준으로 개발을 잠시 멈췄다. 아래 번호는 이번 개발 요청의 순서다. 각 항목은 실행과 검증까지 확인한 범위를 나타낸다. 장기 로드맵의 단계 번호나 전체 완성률과는 구분한다.

## 지금 실행할 수 있는 것

[시나리오 컴파일러](../../packages/engine/src/scenario.ts)는 규칙과 데이터 연결, 정해진 입력을 실행용 IR로 만든다. [시나리오 검사](../../tests/composition-scenario.test.ts)와 [패키지 소비자 검사](../../tests/consumer.mjs)에서 선언과 내보낸 IR의 재생 결과를 대조했다. [시간과 게임 데이터](../guides/language/time-and-data.ko.md)에는 Everfense의 TypeScript 시간 구현을 활용한 시계 합성과 Go 도구 및 TypeScript SDK를 연결했다.

| 순서 | 검증한 동작 |
| --- | --- |
| 1 · [Game Algebra](../guides/language/algebra.ko.md) | `when`, `chance`, `P`, `boost`, `seconds`와 사용자 연산을 합성한다. `withValue`로 구한 값을 대기 후에도 재사용한다. |
| 2 · [동적 ECS](../../tests/composition-ecs.test.ts) | 엔티티 생성·제거, 컴포넌트 부착·분리, 관계 변경을 묶어 검증한다. 같은 이름으로 다시 만든 엔티티는 이전 핸들과 구분한다. |
| 3 · [효과](../../tests/composition-effects.test.ts) | 기간 효과를 중첩·교체·갱신하고 발생자별 취소, 만료, 면역과 소유권을 처리한다. |
| 4 · [실행과 복원](../../tests/composition-snapshot.test.ts) | 저장 시점의 난수, 타이머, 예약 입력, 효과와 대기 중인 실행을 복원하고 입력을 재생한다. |
| 5 · [도메인 합성](../guides/language/domains.ko.md) | 충돌에서 [공격·비용·피해](../guides/gameplay/gameplay.ko.md), React UI와 소리까지 연결한다. 선택형 전투 플러그인을 제거해도 컴파일한 시나리오를 재생할 수 있다. |
| 6 · [의도와 제작 도구](../guides/language/intent.ko.md) | 등록한 기능과 입력 스키마를 검색하고 후보를 실행해 목표에 맞는 수정안을 찾는다. Studio와 언어 서버에서 오류가 난 선언을 추적한다. |
| 7 · [네트워크](../guides/gameplay/network.ko.md) | 서버 권한과 관전자별 공개 범위를 적용한다. 실제 로컬 통신에서 응답 유실, 재시도와 재시작 후 중복 처리를 검사했다. |

[오류는 데이터](../../packages/engine/src/result.ts)로 남긴다. `Result`가 성공과 실패를 구분하고 `EngineIssue`가 코드, 경로와 원인을 담는다. 예를 들어 결제를 거부했을 때 `atomic`으로 지출은 취소하면서도 [거부 당시의 부족액](../../tests/composition-reported.test.ts)은 복구 규칙에서 읽을 수 있다.

## 엔티티와 컴포넌트 개편 전에 볼 곳

현재 [선언](../../packages/engine/src/composition/dsl.ts)에서 `entity('Hero', component('hp', 100))`는 이름과 상태를 함께 만든다. [v1 스키마](../../packages/engine/src/composition/schema.ts)에서 엔티티는 컴포넌트, 관계와 규칙을 갖는다. 컴포넌트 하나는 쓰기 가능한 수치 하나 또는 읽기 전용 파생식 하나다. 시스템은 컴포넌트 이름으로 대상을 찾는다.

| 논의할 결정 | 현재 구조에서 영향을 받는 부분 |
| --- | --- |
| 선언 이름과 실행 중인 개체의 정체성을 어떻게 구분할까 | `ref('Hero', 'hp')`는 이름을 쓴다. [실행 핸들](../../packages/engine/src/composition/structure.ts)은 `id`와 `generation`을 쓴다. 삭제 후 재생성, 지연 효과의 대상과 소유권을 함께 확인해야 한다. |
| 재사용할 컴포넌트 정의, 개체별 값, 실행용 열을 어디까지 분리할까 | 예를 들어 `hp`와 `maxHp`를 독립 수치로 유지할지 `Health`의 필드로 묶을지에 따라 참조, 질의, 파생식과 변경 알림이 달라진다. 현재 [실행기](../../packages/engine/src/composition/simulation.ts)는 수치를 `Float64Array`에 저장한다. |
| 규칙과 관계를 어느 선언에 둘까 | 엔티티 자체 규칙과 시스템 규칙이 함께 있다. [실행 계획](../../packages/engine/src/composition/plan.ts), 관계를 통한 참조, 이벤트 순서, 오류 경로와 편집기 이동을 함께 검증해야 한다. |

개편 방침은 아직 정하지 않았다. 재개할 때는 먼저 한 가지 예제에 기존 표기와 제안 표기를 나란히 작성하고, 같은 입력으로 값·이벤트 순서·오류·복원 결과를 대조하는 것이 좋다. 이후 v1 선언과 저장 파일의 호환 범위를 정하고 기존 월드, 네트워크 공개 정책, CLI·언어 서버·Studio를 순서대로 확인한다.

## 남겨 둔 재현 사례

재고 7개에서 4개를 빼고, 이미 9개가 든 10칸짜리 보관함에 넣으면 일반 증가 연산은 각 수치를 따로 제한해 3개와 10개를 남긴다. 총량이 16개에서 13개로 줄어도 두 연산은 각각 성공한다. `atomic`만으로는 수량 보존을 보장하지 않는다. 정수 판정은 구현했다. 부족·초과 시 양쪽 변경을 함께 거부할 이동 규칙, 저장·재접속과 소유자 공개 범위 검사는 남아 있다.

마감 시 [검증 기록](engine-progress.ko.md)과 [기능별 근거](../roadmap/verified-engine.ko.md)를 남겼다. 마지막 수치 수정 후 전체 테스트 1,361건, 별도 합성 테스트 939건, 현재 작업 트리의 월드 11개와 독립 패키지 설치가 통과했다. 두 테스트 집합은 겹친다.
