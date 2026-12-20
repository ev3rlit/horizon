# Everlight Entity Modeling Language (EML)

**설계와 실행 예제**　[Persistent 리팩토링 프롬프트](../../entity-modeling-refactoring-prompt.ko.md) · [설계 개요](design.ko.md) · [리팩토링 계획](refactoring.ko.md) · [완료 판정표](development.ko.md) · [실행 결과](../../implementation/entity-modeling-progress.ko.md)

**Entity Modeling Language(EML)** 는 게임 세계의 구조와 관계를 데이터로 선언하고 계산과 효과를 함수로 합성하는 표현 방식을 가리키는 설계 용어다. 기존 엔진의 공개 함수와 패키지를 확장한다. 엔티티 모델이 어떤 상태와 행동을 허용하는지 정의하면 엔진이 이를 검증하고 실행 계획을 만든다. ECS는 그 계획을 실행하는 한 방법이다.

**완료의 기준은 게임 제작자가 공개된 선언만으로 무엇을 만들 수 있는가다.** 같은 캐릭터 스키마에서 서로 다른 두 기사를 만들고, 다리에도 같은 피해 연산을 적용한다. 아이템을 다른 기사에게 넘기면 소유권과 장착 상태, 조회 결과가 함께 바뀐다. 실패하면 어느 쪽의 상태도 바뀌지 않는다. 이 과정을 위해 새 캐릭터 클래스나 전용 편집기를 작성할 필요가 없어야 한다.

**초기 개발 범위**. 기존 API·파일 형식의 하위 호환과 데이터 마이그레이션은 제외한다. 저장소 내부 호출부와 예제는 새 계약으로 직접 갱신한다. 모델이 바뀌면 선언에서 새 값을 생성한다. 같은 형식으로 새로 만든 상태의 저장·복원은 검증한다.

**엔티티 선언은 다시 합성할 수 있다.** `entity('Rowan', Elite)`로 기존 선언을 재사용하고 `game(Rowan, Mira)`로 배치 대상을 선택한다. [스키마와 인스턴스](entities-and-templates.ko.md)는 사용 문맥과 실행 단계에서 구분한다. [패키지별 이름](functions-and-packages.ko.md)은 각 기능의 의미를 따른다.

## 설계 읽는 순서

| 질문 | 문서 |
| --- | --- |
| 기존 함수와 패키지 중 무엇을 활용하는가? | [선언 범위별 함수와 패키지 책임](functions-and-packages.ko.md) |
| 선언과 함수는 어떻게 합성하는가? | [설계 철학](philosophy.ko.md) · [합성 규칙](composition-algebra.ko.md) |
| 어떤 상태를 정의할 수 있는가? | [타입](type-system.ko.md) · [필드와 컴포넌트](fields-and-components.ko.md) |
| 어떤 값이 여러 개체에 공유되는가? | [스키마·템플릿·인스턴스·실행 상태](entities-and-templates.ko.md) |
| 관계가 바뀔 때 무엇을 보장하는가? | [관계와 소유권](relations.ko.md) · [제약조건](constraints.ko.md) |
| 대상을 찾고 행동을 적용하는 방법은? | [질의](queries.ko.md) · [식·연산·효과](expressions-and-operations.ko.md) |
| 같은 의미를 어디까지 보존하는가? | [정책](policies.ko.md) · [모델 IR](model-ir.ko.md) · [컴파일러와 런타임](compiler-and-runtime.ko.md) |
| 기존 게임과 사용자가 만든 패널은 어떻게 되는가? | [호환성](compatibility.ko.md) · [편집 도구 연동](editor-integration.ko.md) |

## 표현력 검증 사례

[캐릭터와 다리](examples/character/README.md) → [인벤토리](examples/inventory/README.md) → [장비](examples/equipment/README.md) → [길드·스킬·퀘스트](examples/guild/README.md)로 게임 하나를 확장한다. [함선](examples/spaceship/README.md)과 [공장](examples/factory/README.md)은 같은 기본 연산을 다른 도메인에서 재사용할 수 있는지 검사한다.

Node.js 24에서 저장소 루트의 첫 명령으로 [여섯 사례](examples/verify.test.ts)를 실행한다. 한 사례라도 실패하면 종료 코드가 0이 아니다. 두 번째 명령은 CLI 세션을 사용한다. 세 번째는 깨끗한 임시 프로젝트에 패키지를 설치해 예제와 이 안내서의 TypeScript 코드 블록을 엄격한 타입 검사로 확인하고, A~F와 각 README의 JavaScript 코드도 실행한다.

```sh
npm run test:entities
npm --prefix packages/cli run test:models
npm run test:consumer
```

Encounter는 [TypeScript](examples/character/encounter.ts), [JSON](examples/character/encounter.game.json), [YAML](examples/character/encounter.model.yaml)로 각각 작성했다. 세 입력의 의미 IR을 서로 대조하고 실행 결과를 [고정 기대값](examples/character/expected.json)과 비교한다. 각 코드 블록은 `examples/` 아래의 독립 파일을 기준으로 작성했다. [합성 가이드](../../composition.ko.md)와 함께 현재 공개 경로를 사용한다.

## 원자료

[Component · Field · Type System](proposals/component-field-type-system.ko.md) · [필드 중심 재귀 합성](proposals/recursive-composition.ko.md) · [게임 관계 모델](proposals/relational-modeling.ko.md) · [모델링 패러다임](proposals/modeling-paradigm.ko.md) · [선언 범위별 함수와 패키지 제안](proposals/declaration-scopes.ko.md)

원문은 제안 당시 예시를 그대로 보존한다. 원문 사이의 차이는 [설계 결정](design.ko.md)에서 다룬다. [헌법](../../../rule/constitution.md)이 모든 설계와 검증에 우선한다.
