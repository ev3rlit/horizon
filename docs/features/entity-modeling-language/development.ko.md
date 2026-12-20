# EML 개발 완료 판정표

[설계 개요](design.ko.md) · [리팩토링 대상과 순서](refactoring.ko.md)

**최종 판정은 게임 제작자의 새 프로젝트에서 한다.** 공개 함수와 직렬화된 선언만으로 사례 A~F를 작성하고 검증·실행할 수 있어야 한다. 테스트가 내부 슬롯을 직접 채우거나 사례 전용 콜백으로 제약을 대신 검사하면 통과로 인정하지 않는다.

[선언 함수 목록](functions-and-packages.ko.md)은 예시다. 기존 공개 함수가 같은 동작을 보장하면 그 함수로 시험한다. 아래 EML 번호는 설계 추적용이다.

## 제작자가 선언할 수 있어야 하는 것

- [x] **EML-1** — 같은 필드의 네 속성을 24가지 순서로 써도 동일한 의미다. 중복 기본값은 두 원본 위치로 진단하고 명시적 교체만 허용한다.
- [x] **EML-2** — [공통 Resource](fields-and-components.ko.md)를 Health와 Mana에 재사용한다. 기본값, 생성식, 읽기 전용 계산값, 태그와 중첩 필드를 선언한다. 단위 불일치와 순환 초기화를 거부한다.
- [x] **EML-3** — [기사 둘과 다리](examples/character/README.md)를 스키마·템플릿·개별 값으로 생성한다. 한 개체의 초기값이나 실행값을 바꿔도 다른 개체가 바뀌지 않는다.
- [x] **EML-4** — [인벤토리](examples/inventory/README.md), [장비](examples/equipment/README.md), [길드·스킬·퀘스트](examples/guild/README.md)를 관계와 필드로 정의한다. 중복 소유와 중복 장착을 막고 해산·삭제 결과를 양방향으로 조회한다.
- [x] **EML-5** — [대상 질의](queries.ko.md)로 살아 있는 대상, 장착한 길드원과 거리 조건을 합성한다. 캐릭터별 숙련도와 남은 슬롯이 변경 후 일치한다. [순환 공장](examples/factory/README.md) 질의는 종료한다.
- [x] **EML-6** — 같은 Damage를 캐릭터, 다리와 [함선](examples/spaceship/README.md)에 적용한다. Transfer 성공 시 이전과 알림이 한 번씩 일어난다. 거부 시 수량·소유·장착·예약·발행을 모두 보존한다.
- [x] **EML-7** — 작성 순서와 물리 배치를 바꿔도 의미가 같은 선언의 실행 흔적이 같다. 순서가 다른 계산은 구분한다. 런타임 관측값에서 원본 필드와 교체 위치로 이동한다.
- [x] **EML-8** — TypeScript, JSON, YAML, CLI에서 같은 선언을 만들고 의미 IR과 실행 결과를 비교한다. 서로 다른 패키지의 map을 함께 사용해도 변환과 타입 선언이 구분된다. 잘못된 경로는 CLI와 언어 서버에서 같은 선언을 가리킨다.
- [x] **EML-9** — [기본·사용자 패널](editor-integration.ko.md)로 새 모델을 편집한다. 템플릿 수정과 개별 수정, 실행 관측을 구분하고 다른 프로젝트에 재연결한다.
- [x] **EML-10** — 새로 생성한 상태의 [재시작·복원 표](entities-and-templates.ko.md)를 재현한다. 권한별 복제 결과와 컴파일·실행 비용을 기록한다. 구형 세이브는 필요 없다.

## 첫 실행 인수 시나리오

1. [Encounter](examples/character/encounter.model.yaml)를 읽어 엔티티 선언 8개 중 game.entities가 직접 가리키는 Rowan, Mira, Gate, Stone만 생성한다. Elite를 단독 배치하는 변형과 필수 입력이 빠진 선언의 배치 거부도 확인한다. 동일한 선언을 공개 함수로 작성해 정규화한 결과를 비교한다.
2. [기대값](examples/character/expected.json)의 초기 상태를 독립적으로 읽는다. 각 입력을 순서대로 보내고 대상별 값, 거부 이유, 확정 이벤트와 마지막 Living 결과를 대조한다. 기대값을 실행기에서 자동 생성하지 않는다.
3. Gate의 체력을 0으로 만든 뒤 추가 명중을 거부한다. Stone은 Health가 없으므로 오류를 내고 다른 대상이 대신 맞지 않아야 한다.
4. 새 프로젝트로 복제한 뒤 개체 이름과 초기값을 변경한다. 공통 연산과 패널 구현은 그대로 둔다. 예제 전용 분기가 발견되면 공통 계약부터 수정한다.
5. 항목별로 실제 사용한 선언, 실행 명령, 버전, 성공·거부 결과와 미확인 범위를 남긴다. YAML 구문 검사와 현행 회귀 검사만 통과한 상태는 목표 선언을 실행했다고 판정할 수 없다.

## 실행과 증거

저장소 루트와 Node.js 24 기준이다. [A~F 진입점](examples/verify.test.ts)은 공개 진입점으로 선언한 모델과 고정 기대값을 대조한다. [진행 기록](../../implementation/entity-modeling-progress.ko.md)에서 최초 실패와 재검증, 실행 환경, 비용을 확인할 수 있다.

| 항목 | 실제 검증 위치 | 판정 기준 |
| --- | --- | --- |
| 1~3 | [조합·생성](../../../tests/composition-entity-fields.test.ts) · [A](examples/character/encounter.ts) | 24개 순열과 교체 출처, 효과 순서 20/11, 생성식과 계산식, 필수 입력과 낡은 핸들 거부 |
| 4~6 | [관계](../../../tests/composition-entity-relations.test.ts) · [저장 필드](../../../tests/composition-entity-storage.test.ts) · [B](examples/inventory/inventory.ts) · [C](examples/equipment/equipment.ts) · [D](examples/guild/guild.ts) · [E](examples/spaceship/spaceship.ts) · [F](examples/factory/factory.ts) | 양방향 소유자, 이전 실패 전후의 저장값·이벤트·예약, 거리 경계, 삭제 정책과 두 종류의 순환 |
| 7~8 | [실행 흔적](../../../tests/composition-entity-state.test.ts) · [언어 도구](../../../tests/composition-entity-language.test.ts) · [CLI](../../../packages/cli/tests/entity-fields.test.ts) · [설치형 소비자](../../../tests/consumer.mjs) | 다른 물리 배치에서 동일한 결과, 세 입력의 IR, 잘못된 토큰의 원본 위치, 공개 패키지의 두 map |
| 9 | [패널 계약](../../../packages/editor/tests/entity-fields.test.ts) · [브라우저](../../../packages/editor/tests/panels/fields.mjs) · [독립 앱](../../../packages/editor/tests/panels/launcher.mjs) | 공통값과 개별값, 현재값과 초기값, 재연결과 저장 후 재시작 |
| 10 | [재시작·저장·복제](../../../tests/composition-entity-state.test.ts) · [관측 경로](../../../tests/composition-entity-consumers.test.ts) · [비용 표본](examples/measure.ts) | 재시작 120, 최신 적용 110, 원래 사본 복원 100, 소유자와 관전자의 필드 구분 |

```sh
npm run test:entities
node --import tsx --test tests/composition-entity-*.test.ts
node --expose-gc docs/features/entity-modeling-language/examples/measure.ts
npm --prefix packages/cli run test:models
npm run test:consumer
npm --prefix packages/cli run test:consumer
node --import tsx --test packages/cli/tests/entity-fields.test.ts packages/editor/tests/entity-fields.test.ts
node --import tsx --test tests/composition-{ecs,ability,commit,numeric}.test.ts tests/game-data.test.ts
node --import tsx --test packages/editor/tests/{panels,game-authoring}.test.ts
node --import tsx --test packages/cli/tests/{entity-authoring,component-authoring}.test.ts
```

`npm run test:consumer`가 만든 코어 패키지를 다음 CLI 설치 검사에 사용한다. 패널 인수 검사는 별도 출력 폴더와 임시 프로필을 사용하는 격리 사본에서 실행했다.

```sh
npm run package:desktop
npm --prefix packages/editor run test:panel-launcher
npm --prefix packages/editor run test:entity-fields
npm --prefix packages/editor run test:authoring-responsive
npm --prefix packages/editor run test:library-browser
```
