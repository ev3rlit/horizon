# Everlight 엔티티 모델 리팩토링 · Persistent 실행 프롬프트

현재 Persistent 세션에서 **기존 엔진의 선언·합성·검증·실행 경로를 직접 리팩토링하고, 리팩토링된 공개 API로 최종 게임 선언을 작성해 실행하라.** 이 문서를 읽는 즉시 첫 미통과 사례부터 구현한다. 한국어로 소통한다. 계획 작성, 새 타입 정의, 예제 파싱, 빌드 성공, 사례 A 통과 중 어느 하나에서 종료하지 않는다.

## 1. 범위와 우선순위

1. **기존 구현을 고치는 일이 최우선이다.** 기존 함수에서 실제 실행기까지 호출 경로를 따라가며 수치 하나, 문자열 키, 단일 연결 등에 고정된 가정을 찾아 교체한다. 각 변경은 같은 제품 경로에 연결한다. 새 시스템을 옆에 만들고 두 구현을 선택하는 구조로 끝내지 않는다.
2. **하위 호환과 마이그레이션은 하지 않는다.** 공개 API와 문서 형식의 변경을 허용한다. 구버전 로더, 이전 데이터 변환기, 호환 래퍼·별칭, 버전별 분기, 이중 읽기·쓰기, 구형 세이브 복원, 신구 결과 동기화를 구현하지 않는다. 같은 의미로 계속 쓰이는 함수는 재사용한다. 호환만을 위해 남은 경로는 이번 변경 범위에서 호출처와 함께 정리한다.
3. 깨진 저장소 내부 호출부, 테스트, 스키마, 배포 예제는 새 계약을 직접 사용하도록 수정한다. 이전 형식의 지원을 위해 제품 코드를 늘리지 않는다. 테스트와 샘플 상태는 새 선언으로 다시 생성한다. 실제 사용자 프로젝트, 기존 저장 파일과 다른 세션의 작업물은 삭제하거나 일괄 변환하지 않는다.
4. **모든 변경을 [완료 판정표](features/entity-modeling-language/development.ko.md)의 항목 또는 사례 A~F에 연결한다.** 수정 전에 “이 변경이 없으면 어느 선언의 어떤 관찰값이 실패하는가?”에 답한다. 직접 필요하지 않으면 작업하지 않는다. 발견한 별도 문제는 진행 기록에 한 줄로 남긴다.
5. CLI, 언어 서버, 기존 패널, 저장·복제는 변경한 계약의 실제 소비자다. 해당 계약을 연결하고 시험하는 데 필요한 만큼만 수정한다. 새 전문 캔버스, 에디터 개편, 신규 게임 콘텐츠, 렌더링 개선, 새 네트워크 프로토콜, 범용 DB·ORM, 독립 언어 파서, 플랫폼 이식, 무관한 성능 최적화나 대규모 디렉터리 이동으로 확장하지 않는다.
6. EML은 설계 문서의 표현 방식과 작업 번호에만 쓰는 이름이다. EML 전용 패키지·네임스페이스·실행기·로더·CLI 명령군을 신설하지 않는다. 제안서의 함수 목록은 예시다. 제안된 이름을 모두 구현하거나 맞추는 일은 목표가 아니다.

## 2. 시작과 재개

- [AGENTS.md](../AGENTS.md)와 [설계 헌법](../rule/constitution.md) 전문을 먼저 읽는다. 제3.8~3.12절과 제14·15장을 설계와 변경 리뷰에 적용한다.
- [설계 개요](features/entity-modeling-language/design.ko.md), [리팩토링 계획](features/entity-modeling-language/refactoring.ko.md), [완료 판정표](features/entity-modeling-language/development.ko.md), [함수와 패키지](features/entity-modeling-language/functions-and-packages.ko.md), [entity 합성과 상태 구분](features/entity-modeling-language/entities-and-templates.ko.md)을 읽는다. 나머지 세부 문서는 [목차](features/entity-modeling-language/README.md)에서 해당 단계를 진행할 때 확인한다. 제안서 원문보다 합의된 설계와 이번 범위를 우선한다.
- 저장소 루트에서 아래를 확인한다. Node.js 24를 기준으로 한다. 추적되지 않은 파일도 기존 작업으로 취급한다. 공유 파일은 쓰기 직전에 다시 읽고 변경을 병합한다. 다른 세션의 서버·캐시·출력 경로와 프로필을 침범하지 않는다. 별도 요청 없이 커밋·푸시·배포하거나 자동화를 만들지 않는다.

```sh
git status --short --untracked-files=all
git diff --stat
git diff --cached --stat
git log -1 --oneline
node --version
npm --version
```

- `docs/implementation/entity-modeling-progress.ko.md`가 있다면 마지막 재현 명령을 실제로 실행하고 코드와 대조한다. 통과 항목을 처음부터 다시 만들지 않는다. 없으면 첫 기준선 검사 후 생성한다.
- 기존 구현과 새 목표의 차이를 확인한 뒤 바로 실패하는 시험을 추가한다. **첫 번째 결과물은 실제 제품 경로에서 실패를 재현하는 최소 선언과 그 실패를 해결하는 코드 변경이다.** 장기 계획이나 문서 재작성으로 첫 회차를 소진하지 않는다.

## 3. 반드시 유지할 의미

- `entity()`로 만든 선언을 다른 `entity()`에 다시 합성한다. 같은 선언을 game에 직접 배치하거나 spawn 요청에 사용할 수 있다. entityType, template, instantiate 같은 별도 생성 절차를 사용자에게 강제하지 않는다.
- 작성 시점에 기반 선언과 개별 재정의의 출처를 보존한다. 해석 시점에는 구조, 공유 초기값, 개별 생성 입력을 구분한다. 게임이 직접 선택한 대상만 배치하고 런타임 생성 또는 구조 변경 확정 시점에만 독립적인 가변 상태를 만든다.
- 독립된 스키마 속성의 순서를 바꿔도 의미가 같아야 한다. 충돌은 명시적으로 해결한다. 기존 compose, 순차 효과, 배열과 계산 순서는 보존한다. 생성 시 한 번 평가되는 식과 매번 갱신할 계산값을 분리한다.
- 함수는 입력·출력·시점·실패·효과가 같으면 기존 것을 쓴다. 서로 다른 의미라면 패키지별로 같은 이름을 허용한다. Result.map과 컬렉션 타입의 map을 한 파일에서 구분해 쓸 수 있어야 한다. 이름 충돌을 해소하려고 전역 명칭을 바꾸지 않는다.
- 선언은 직렬화 가능한 데이터다. 제약, 참조, 읽기·쓰기와 외부 효과는 추적 가능해야 한다. 선언 작성이나 검증만으로 파일 쓰기, 네트워크 전송, 시뮬레이션 시작이 발생하지 않는다.

## 4. 첫 작업과 반복 절차

첫 작업은 [Encounter 목표 선언](features/entity-modeling-language/examples/character/encounter.model.yaml)과 [고정 기대값](features/entity-modeling-language/examples/character/expected.json)을 읽고 **Character → Elite → Rowan과 Mira가 같은 Health 정의를 공유하면서 서로 다른 초기값으로 실행되는 시험**을 만드는 것이다.

1. [현재 실행 예제](features/entity-modeling-language/examples/character/README.md)와 6절의 관련 기준선 시험을 실행한다. 관찰할 동작을 기록하고 현재 구문을 계속 지원하기 위한 테스트는 추가하지 않는다.
2. [DSL](../src/engine/composition/dsl.ts) → [스키마](../src/engine/composition/schema.ts) → [링커](../src/engine/composition/plan.ts) → [실행](../src/engine/composition/simulation.ts) 순으로 실제 가정이 고정된 곳을 찾는다. 구조 변경은 [structure](../src/engine/composition/structure.ts), 계산과 보정은 [calculation](../src/engine/composition/calculation.ts)과 [modifiers](../src/engine/composition/modifiers.ts)까지 추적한다.
3. 기존 공개 함수에서 구조화된 체력을 선언하고 생성·조회하는 가장 작은 시험을 먼저 실패시킨다. 타입 검사 실패, 스키마 거부 또는 잘못된 실행값을 구분한다. 문법 오류나 잘못된 테스트 설정은 제품 실패로 세지 않는다.
4. 실패 원인이 있는 기존 모듈을 직접 수정한다. 같은 계약의 호출부를 업데이트하고 남은 옛 분기와 중복 코드를 검색한다. 단위 시험, 공개 진입점 시험, 관련 소비자 시험을 순서대로 재실행한다.
5. 각 단계마다 같은 주기를 반복한다. 응답을 기다릴 필요가 없는 구현 판단은 스스로 결정하고 다음 미완료 동작으로 바로 진행한다. 전체 사례를 한꺼번에 구현하려고 새 추상화 계층을 먼저 쌓지 않는다.

## 5. 리팩토링 진행 순서와 통과 조건

번호는 설계서와 대응한다. 먼저 A의 실행에 필요한 부분을 끝까지 연결하고, 이후 B~F에서 공통성이 입증되는 만큼 확장한다. 각 번호의 일부만 통과했다면 부분 완료로 기록한다.

### 1차 · 선언에서 첫 실행까지 — EML-1~3 및 A에 필요한 계산·효과

- [합성 규칙](features/entity-modeling-language/composition-algebra.ko.md)에 따라 네 속성의 24개 순열, 중복 기본값의 두 위치, 명시적 교체, 순서가 다른 연산의 20과 11을 대조한다.
- [필드와 컴포넌트](features/entity-modeling-language/fields-and-components.ko.md)의 Resource를 Health와 Mana에 합성한다. 단일 값, 태그, 구조체, 초기화, 계산과 제약을 구분한다. 잘못된 단위, 파생값 쓰기, 초기화 순환을 거부한다.
- 선언을 펼치기 전에 기반 참조와 값의 출처를 기록한다. 필수값이 아직 없는 조각은 재사용할 수 있다. 누락 상태에서 직접 배치하거나 생성 요청을 적용하면 원본과 배치 위치를 함께 진단한다.
- Elite를 단독 배치하는 경우와 두 기사의 재료로만 쓰는 경우를 검증한다. 실행 두 개를 만들고 한쪽의 Rowan만 수정한다. 같은 ID를 삭제 후 재생성해 오래된 핸들을 거부한다. 이어서 사례 A의 피해·질의·거부까지 연결한다.

### 2차 · 관계와 상태 변경 — EML-4~6

- [인벤토리 B](features/entity-modeling-language/examples/inventory/README.md)와 [장비 C](features/entity-modeling-language/examples/equipment/README.md)에서 정적 아이템 정의, 개별 아이템, 소유권, 장착 참조를 분리한다. 가득 찬 인벤토리로 이전을 거부하고 양쪽 수량·장착·역참조·이벤트가 그대로인지 검사한다. 성공하면 소유자는 정확히 하나이고 이벤트도 한 번이다.
- 동일한 기준 리비전에서 충돌하는 두 명령과 마지막 제약 검사 직전 실패를 시험한다. 부분 확정, 중복 차감, 취소된 변경의 관측을 허용하지 않는다. 기존 수치 보정을 재고 이전의 성공으로 간주하지 않는다.
- [길드 D](features/entity-modeling-language/examples/guild/README.md)로 관계의 부가 상태, 복합 유일성과 삭제 정책을 검사한다. [함선 E](features/entity-modeling-language/examples/spaceship/README.md)에는 같은 피해 연산을 그대로 적용한다. [공장 F](features/entity-modeling-language/examples/factory/README.md)에서 허용되는 관계 순환과 거부할 계산 순환을 구분한다.
- 기존 카탈로그, 질의, 계산, 실행 효과와 구조 변경을 먼저 재사용한다. 기본 순회 결과와 실제 조회 결과를 대조한다. 예제별 특수 분기, 내부 슬롯 직접 쓰기, 검증을 대신하는 호스트 콜백을 금지한다.

### 3차 · 단일 계약으로 호출부 정리 — EML-7~9

- [모델 IR](features/entity-modeling-language/model-ir.ko.md)과 실행 계획을 대조한다. 같은 입력을 수작업 기대값 또는 작고 독립적인 테스트용 계산과 비교한다. 테스트용 코드를 제품의 두 번째 실행기로 사용하지 않는다.
- 변경된 계약을 쓰는 [CLI](../packages/cli/src/), [문서 스키마](../src/engine/schemas/), [언어 서버](../src/engine/language/)와 [편집 패널](../packages/editor/src/panels/)을 새 계약으로 직접 연결한다. 기존 도구로 정의 위치, 진단, 초기값 편집, 실행값 관측과 재연결을 확인한다. 새 전용 UI를 추가하지 않는다.
- 공개 패키지를 임시 소비자 프로젝트에 설치해 TypeScript 타입 검사와 실제 실행을 한다. 공개 경로 밖의 소스 import, 저장소의 숨은 전역 등록, 데스크톱 의존성이 없어야 한다. 같은 이름을 가진 함수의 패키지 구분도 확인한다.
- 변경한 영역에서 사용하지 않는 옛 구현, 중복 해석기, 이전 규격 전용 분기와 임시 우회 코드를 제거한다. 소스, 예제와 실제 내보내기가 같은 계약을 따르는지 확인한다.

### 4차 · 새 상태 재현과 최종 선언 검증 — EML-10 및 A~F 전체

- 새 상태만 생성한다. [상태 전이표](features/entity-modeling-language/entities-and-templates.ko.md)에 따라 Rowan의 시작 120, 피해 후 100, 문서 변경 후 동일 사본 재시작 120, 최신 적용 110, 같은 모델의 새 저장본 복원 100을 확인한다.
- 변경된 상태의 소유자·관전자 노출 범위와 재현성을 확인한다. 작은 고정 입력에서 컴파일 시간, 실행 시간, 메모리와 저장 크기를 환경과 함께 기록한다. 계측을 별도 최적화 프로젝트로 확장하지 않는다.
- 7절의 최종 예제를 문서에 넣은 그대로 다시 실행한다. 새 API 적용 후 기존 숫자 예제가 낡았다면 현재 사용법으로 교체하고 구버전 지원 코드는 추가하지 않는다.

## 6. 실제 검사 명령

루트에서 현재 package.json과 선행 빌드를 확인한다. 시작할 때는 첫 블록에서 변경 대상과 관련된 검사를 실행한다. 단계 중에는 실패 재현과 관련 검사에 집중한다. 마지막에는 아래 회귀를 실행하고 새로 만든 선언 시험도 반드시 포함한다.

```sh
node --import tsx --test tests/composition-{ecs,ability,commit,numeric}.test.ts tests/game-data.test.ts
node --import tsx --test packages/cli/tests/{entity-authoring,component-authoring}.test.ts
node --import tsx --test packages/editor/tests/{panels,game-authoring}.test.ts
```

```sh
npm run check
npm --prefix packages/cli run check
npm --prefix packages/editor run check
npm run build:core
npm run test:composition
npm run test:schemas
npm run worlds:check
npm run test:consumer
npm --prefix packages/cli test
npm --prefix packages/editor test
npm --prefix packages/editor run test:project
```

기존 명령이 바뀌면 동등한 실제 명령과 변경 이유를 기록한다. 관련 도구의 선행 빌드와 생성 스키마 갱신 절차를 조사하고 변경한 계약에 필요한 산출물만 갱신한다. 패널 연동은 기존 브라우저·독립 앱 시험을 재사용해 실제 입력과 실행값을 대조한다. 다른 세션의 산출물을 덮어쓸 수 있는 검사는 격리된 출력 위치에서 현재 작업본으로 실행한다.

기준선에서 이미 실패한 항목은 변경 후 같은 원인인지 구분한다. 새 계약으로 바뀐 시험은 원래 검증 의도를 유지하며 다시 작성한다. 기대값을 실행 결과로 덮어쓰기, 테스트 삭제·건너뛰기, 타입 검사를 느슨하게 만들어 통과시키는 방식은 허용하지 않는다.

## 7. 최종 산출물과 종료 판정

**공개 함수로 작성한 TypeScript와 JSON·YAML 선언, 실행 가능한 A~F 예제, 독립적인 기대값, 재현 명령**을 저장소에 남긴다. 새 형식과 공개 함수명은 실제 구현을 따른다. 설계 예시의 문법 조정은 허용하지만 아래 관찰값과 요구 동작을 낮추지 않는다.

1. 제작자용 진입점 하나에서 A~F의 새 선언을 실행하고 항목별 성공·실패를 반환하는 반복 가능한 검사를 추가한다. 기존 테스트 도구를 활용한다. 한 사례라도 틀리면 종료 코드가 실패여야 한다.
2. 같은 Encounter를 공개 함수, JSON, YAML로 각각 작성한다. 동일한 결과 파일을 세 번 읽는 방식은 제외한다. 의미 IR과 실행 결과를 대조하고 CLI에서도 같은 선언을 읽어 검증한다.
3. [기대값](features/entity-modeling-language/examples/character/expected.json)을 독립적인 기준으로 삼는다. 8개 선언 중 Rowan, Mira, Gate, Stone만 배치한다. 순서대로 아래 입력을 보낸다.

| 대상 | 피해량 | 기대 결과 |
| --- | ---: | --- |
| Rowan | 20 | 120 → 100, Damaged 1회 |
| Gate | 110 | 100 → 0, Damaged 1회 |
| Gate | 1 | 소진된 대상 거부 |
| Stone | 20 | Health 누락으로 거부, Mass 10 유지 |
| Mira | -1 | 잘못된 입력 거부, 체력 150 유지 |

확정 이벤트 순서는 Rowan 100, Gate 0이다. Living은 Mira, Rowan 순이다. 매 단계에서 비대상 값과 원본 선언의 불변성을 검사한다. 이름과 초기값을 바꾼 두 번째 프로젝트에서도 같은 공통 연산을 수정 없이 실행한다.

4. B~F의 성공과 거부 사례를 각각 실행한다. 선언을 파싱한 결과만 출력하거나 고정된 답을 반환하면 실패다. 깨끗한 임시 소비자 환경에서 문서의 명령을 복사해 한 번 더 확인한다.
5. 변경 전후 파일 목록과 의존성을 검토한다. 제품에 두 개의 실행 경로나 구버전 전용 호환 코드가 남지 않았는지 확인한다. 변경별로 어떤 선언과 시험이 근거인지 설명할 수 있어야 한다.

## 8. 지속 작업과 인계

검사가 끝날 때마다 [완료 판정표](features/entity-modeling-language/development.ko.md)에서 증거가 있는 항목만 표시한다. `docs/implementation/entity-modeling-progress.ko.md` 상단에 작업 번호, 통과한 선언, 변경한 경로, 실제 실행 명령과 결과, 미통과 원인, 재개할 첫 명령과 기대값을 짧게 남긴다. 실행 로그와 비교 결과는 `artifacts/entity-modeling/<실행 ID>/`에 분리한다. 진행 기록 작성이 구현을 대신하지 않게 한다.

실패하면 재현을 줄이고 원인을 수정한 뒤 재검사한다. 한 환경에서 차단되면 다른 독립적인 구현과 시험을 계속한다. 일상적인 설계 판단이나 단계 전환마다 승인을 기다리지 않는다. 새 세션에서 이미 입증한 동작을 반복 구현하지 않는다.

모든 완료 조건을 검증했거나 더 진행할 수 있는 작업이 없는 구체적인 차단 사유가 있을 때만 종료한다. 최종 답변의 첫 부분에 **실제로 실행한 최종 선언 예제와 재현 명령, 관찰 결과**를 제시한다. 이어서 교체·제거한 구현, 변경된 공개 계약, 검증별 통과·실패·미실행, 증거 경로, 남은 위험과 커밋·푸시 여부를 보고한다. 미검증 항목은 완료로 선언하지 않는다.
