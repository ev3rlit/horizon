# Everlight — Engine Skills 설계 제안서

**하나의 Everlight Skill에서 만들려는 규칙에 필요한 합성 방법과 검증 근거만 찾아 읽는다.**

[현재 스킬](../../../skills/everlight/SKILL.md) · [구현 범위와 검증 결과](validation.ko.md). 아래의 조사 시점 및 명령 제안은 당시 기록으로 보존한다.

> 2026-12-25 · 검토용 제안. **패키지별 Skill을 만들지 않고 단일 Everlight `SKILL.md`에서 지식을 계층적으로 공개한다**는 방향은 합의했다. 1장의 현황과 14장의 실제 사례를 제외한 파일 배치, 조회 계약, 단계와 수용 기준은 설계안이다.

[설계 헌법](../../../rules/constitution/README.md) · [피처 목록](../README.md) · [API Document](../api-document/proposal.ko.md) · [컴파일 타임 역량 탐색](../capability-discovery/README.md) · [Verb-First CLI](../verb-first-cli/proposal.ko.md) · [기존 가이드](../../guides/README.md)

## 1. 배경 — 함수를 찾은 다음에 남는 질문

DESK WAR의 종이클립은 채집 명령을 받고 자원 지점에 들어가면 종이를 모은다. 지점에 머무르는 동안 지급은 반복되어야 하지만, 채집 능력을 매번 새로 부여하면 안 된다. 명령을 바꾸거나 범위를 벗어나면 지급도 멈춰야 한다.

**API Document는 무엇을 쓸 수 있는가에 답한다.** `grant`를 어느 객체에서 호출하고 어떤 핸들을 `revoke`에 넘길 수 있는지 알려 준다. **Skill은 요구를 어떻게 선언하고 합성하는가에 답한다.** 위 요구에서 능력의 보유 기간과 효과의 반복 주기를 구분하고, 각각 어디에 선언하며 무엇으로 중복을 검출할지 안내한다. 이 문서에서 Skill은 사람과 AI가 함께 쓰는 엔진 사용 지침을 뜻한다. 게임 속 능력은 Ability로 부른다.

### 현재 작업 트리에서 확인한 사실

- [엔진 사용법 찾기](../../../rules/engine-usage/README.md)에서는 게임 규칙을 작성할 때 `composition` 목록부터 보고 함수를 고른 뒤 상세와 호출 예를 확인하도록 한다. [함수 조회](../../../packages/cli/src/functions.ts)와 [등록 기능 조회](../../../packages/cli/src/discovery.ts#L203)가 있고, [함수 합성](../../guides/language/composition.ko.md)과 [능력의 조건과 결과](../../guides/gameplay/gameplay.ko.md)를 설명하는 문서가 있다. 저장소에 별도 `SKILL.md`나 `skills/everlight/` 트리는 없다.
- 기존 빌드의 함수 목록으로 아래 상세를 조회하면 `cast`와 `contribution`의 사용 예가 나온다. `AbilitySystem.grant`, `AbilitySystem.readGrants`, `AbilitySystem.revoke`는 `missing`에 남는다. [DESK WAR 조사 기록](../../../examples/deskwar/ENGINE.md)에서도 함수 조회 후 가이드와 구현, 테스트를 열어 호출 방법을 확인했다. 조회 누락만으로 엔진 기능이 없다고 판단할 수 없다.
- 조사 시작 시점의 CLI에서 `get guide`, `get example`, `get api`는 모두 `resource.unknown`을 반환했다. [API Document 제안서](../api-document/proposal.ko.md)와 `examples/deskwar/`는 당시 미추적 자료였다. 두 자료를 가리키는 링크는 해당 작업 트리를 기준으로 한다.
- 작성 중 작업 트리에 추가된 `packages/capability/src/guides.ts`에는 기존 `docs/guides/`를 제목별로 나누고 코드의 공개 경로를 연결하는 수집기가 있다. 이 수집기의 입력과 6장의 Skill 참조 트리는 구분한다. 9장의 명령과 출력은 이 제안에서 기대하는 계약이다.

저장소 루트에서 현재 조회를 재현한다. 기존 함수 목록을 다시 빌드하지 않았으므로 최신 소스 전체와의 일치까지 전제하지 않는다.

```sh
node --import tsx packages/cli/src/main.ts get function
node --import tsx packages/cli/src/main.ts get function --module composition
node --import tsx packages/cli/src/main.ts get function --module gameplay
node --import tsx packages/cli/src/main.ts describe function cast,contribution,AbilityRuntime.processor,AbilitySystem.grant,AbilitySystem.readGrants,AbilitySystem.revoke --json
```

## 2. 목표

| 목표 | 사용자가 할 수 있어야 하는 일 |
| --- | --- |
| 단일 진입점 | 패키지 이름을 몰라도 Everlight 하나를 선택해 시작한다. |
| 점진 탐색 | 한 줄 요약을 비교하고 필요한 본문과 근거만 읽는다. 이미 아는 항목은 바로 연다. |
| 패키지 독립 | 능력, 시간, 경제가 섞인 요구를 하나의 과제로 탐색한다. 패키지 이동 후에도 같은 지식 ID를 쓴다. |
| 선언과 합성 우선 | 상태·관계·규칙·효과를 분리하고 기존 연산의 입력과 출력을 맞춘다. |
| 재사용 | 지점 채집에서 찾은 ‘조건이 유지되는 동안만 부여’ 패턴을 장비 착용에도 적용한다. |
| 유지보수 최소화 | 설계 이유를 한 곳에 쓰고 서명, 예제 본문, 역참조와 목차를 중복 관리하지 않는다. |
| 검증 | 제안과 실제 호출을 구별하고 타입 검사, 실행 명령과 관찰할 불변식까지 찾는다. |

## 3. 책임과 원본

```text
Constitution → Skill → Knowledge → API Document / Examples → Engine
```

화살표는 판단의 근거를 찾아가는 방향이다. 엔진이 문서를 읽어 게임을 실행한다는 뜻은 아니다.

| 계층 | 책임 | 원본과 변경 위치 |
| --- | --- | --- |
| Constitution | 어떤 설계를 받아들일지 정한다. | [헌법](../../../rules/constitution/README.md) 제3·5·13·14·15장. 원칙을 바꾸는 결정은 여기서 다룬다. |
| Skill | 어떤 질문부터 하고 언제 탐색을 멈출지 안내한다. | 단일 `skills/everlight/SKILL.md`의 작업 절차와 탐색 지침 |
| Knowledge | 개념, 선택 기준, 합성 순서, 실패 양상과 검증 방법을 설명한다. | 주제별 Markdown 본문과 명시한 관계. 이미 있는 설명은 원문을 연결한다. |
| API Document | 공개 이름, 수신자, 서명, 타입, 등록 옵션과 출처를 제공한다. | 공개 선언·스키마·JSDoc에서 추출한 조회 결과. 오류는 해당 원자료나 추출기에서 고친다. |
| Examples | 어떤 조합을 실제로 사용했고 무엇을 검사했는지 보인다. | 게임·견본 코드와 테스트, 해당 버전에서 얻은 실행 결과 |
| Engine | 선언을 검증·컴파일·실행하고 관측 가능한 결과를 낸다. | 엔진 구현과 실행 계약. 예제 한 건의 결과를 모든 조합의 보장으로 확대하지 않는다. |

예를 들어 회수 인자의 타입은 API에서 확인하고, 정확히 언제 회수할지는 가이드에서 설명한다. 이탈 후 지급이 멈추는지는 테스트로 확인한다. 세 근거가 어긋나면 버전과 출처를 표시하고 원본에서 고친다.

## 4. 단일 Skill 아키텍처

Everlight 전체가 하나의 Skill이다. 사용자는 ‘채집을 구현한다’고 요청할 수 있어야 한다. 필요한 패키지를 먼저 골라 여러 Skill을 활성화하거나, 중복된 작업 지침의 우선순위를 조정하는 일을 사용자에게 맡기지 않는다.

- 엔진의 시작 절차, 확장 판단, 검증 기준은 한 번만 적는다. 하위 문서는 독립적으로 활성화되는 Skill이 아니다.
- 지식은 개념과 과제에 따라 분류한다. 패키지는 실제 API를 좁혀 찾을 때 쓰는 정보다. 패키지 추가가 새 Skill이나 새 분류의 생성 조건이 되지 않는다.
- 새 도메인이 기존 패턴을 쓰면 사례와 참조만 연결한다. 선택 기준이나 불변식이 달라질 때 그 차이를 설명하는 문서를 추가한다.
- 기본 경로는 Markdown 링크다. CLI가 없는 환경에서도 같은 문서를 읽을 수 있고, CLI는 필요한 부분을 선택해 전달한다.

## 5. 계층적 점진 공개(Progressive Disclosure)

| 수준 | 답하는 질문 | 처음 보여 줄 내용 |
| --- | --- | --- |
| L0 · Entry | 어디서 시작하는가? | `SKILL.md`의 원칙, 작업 순서, 상위 목차 |
| L1 · Fundamentals | 무엇을 선언하고 무엇을 실행에 맡기는가? | 상태·관계·조건·이벤트·효과·시간, 선언과 실행의 경계 |
| L2 · Patterns | 어떤 조합을 다시 쓸 수 있는가? | 조건부 부여와 회수, 주기적 효과, 중복 방지의 적용 조건과 반례 |
| L3 · Guides | 이 과제에서는 무엇을 연결하는가? | 자원 채집의 주체와 대상, 선택한 패턴, 검증 시나리오 |
| L4 · Technical Reference | 정확한 호출과 근거는 무엇인가? | API 상세, 실제 코드 위치, 타입과 테스트, 실행 명령 |

수준은 필요한 설명의 깊이를 나타낸다. **L0부터 L4까지 순서대로 읽도록 강제하지 않는다.** ‘회수 인자가 무엇인가’는 L4에서 끝난다. ‘왜 두 번 지급되는가’는 L3에서 L2의 중복 방지 조건을 거쳐 테스트로 이동한다. 개념이 불분명할 때만 L1을 연다. 다음 결정을 내릴 근거가 충분하면 탐색을 멈춘다.

## 6. 파일 트리와 참조 그래프

다음은 **초기 분류안**이다. 이 트리 전체를 미리 작성하지 않는다. 첫 과제에 필요한 문서만 만들고 내용이 없는 분류를 빈 파일로 채우지 않는다.

```text
skills/everlight/
├── SKILL.md
└── references/
    ├── fundamentals/
    │   ├── index.md
    │   ├── declaration-and-composition.md
    │   └── execution-boundary.md
    ├── patterns/
    │   ├── index.md
    │   ├── conditional-grant.md
    │   └── periodic-effect.md
    ├── guides/
    │   ├── index.md
    │   └── resource-gathering.md
    └── verification/
        ├── index.md
        └── grant-lifecycle.md
```

**물리적으로는 트리다.** 각 문서는 한 곳에서 관리한다. `index.md`는 범위와 선택 기준, 바로 아래 문서의 제목·요약·링크를 보여 준다. `verification`은 여러 수준에서 함께 쓰는 검증 절차를 모은다. L4에 해당하는 API와 실제 코드는 원래 위치에 둔다.

**논리적으로는 그래프다.** 채집 가이드에서 `conditional-grant`와 `periodic-effect`를 함께 참조한다. 장비 가이드도 같은 `conditional-grant`를 가리킬 수 있다. 두 가이드를 함께 펼쳐도 이 패턴의 본문은 한 번만 읽는다. 상하 관계는 순환을 금지하고, 서로 관련된 문서 사이에서는 이미 방문한 ID로 돌아오면 멈춘다.

기존 가이드가 이미 답하는 질문은 해당 절로 연결한다. 예를 들어 선언과 합성의 기초에서 [함수 합성으로 게임 만들기](../../guides/language/composition.ko.md)를 안내하고, Skill 쪽에는 어느 상황에서 그 설명을 적용하는지 적는다. 기존 가이드의 제목과 공개 경로를 수집한 결과가 있으면 같은 조회에서 재사용한다.

## 7. SKILL.md에 남길 내용

본문은 **100~200줄을 권장**한다. 검사를 실패시키는 제한으로 쓰지 않는다. 진입점만 읽고 다음에 무엇을 조회할지 정할 수 있는지가 기준이다.

| 항목 | 담을 내용 |
| --- | --- |
| Purpose · 목적 | 어떤 Everlight 작업에서 사용하며 어떤 결과를 내는가 |
| Core Principles · 핵심 원칙 | 도메인 의미, 선언과 합성, 명시적 의존성과 효과, 헌법 원문 |
| Workflow · 작업 순서 | 요구 분해 → 기존 패턴과 함수 조회 → 합성 → 검증 |
| Navigation · 탐색 | 상위 인덱스, 목적에 따른 바로가기, 조회 예와 중단 기준 |
| Extension · 확장 | 도메인 합성으로 해결할 수 있는지 판단하고 빠진 의미를 기록하는 방법 |
| Verification · 검증 | 타입, 거부·실패, 실행 결과와 불변식, 확인하지 못한 범위의 보고 방법 |

모든 하위 제목, 전체 함수 목록과 긴 예제를 진입점에 펼치지 않는다. 예를 들어 ‘능력을 잠시 부여’에는 패턴으로 가는 링크 하나와 언제 그 링크를 따라갈지 적으면 된다.

## 8. 요구를 선언과 합성으로 바꾸는 절차

1. **원자료에서 기대 동작을 적는다.** 규칙, 예시 입력과 관찰할 결과부터 확인한다. ‘안에 있다’라는 상태와 ‘들어왔다’라는 변화를 구분한다.
2. **일곱 질문으로 분해한다.** 아래 질문에 답하고 없거나 미정인 항목을 구별한다. 질문을 채우려고 비용이나 이벤트를 새로 만들지 않는다.
3. **기존 조합을 찾는다.** 과제와 패턴에서 후보를 좁힌다. 현재는 [함수 조회 순서](../../../rules/engine-usage/README.md)를 따르고, 새 API 조회가 제공되면 공개 경로와 타입을 따라간다. 입력과 출력의 단위, 시간 기준, 대상, 실패 분기를 대조한다.
4. **작은 선언을 합성한다.** 조건, 비용, 효과와 반복 정책을 독립적으로 정의하고 다시 쓸 수 있는 조합에 이름을 붙인다. 어느 상태를 읽고 무엇을 변경하는지, 어떤 변환이 필요한지 드러낸다.
5. **실행 경계를 정하고 검증한다.** 선언을 실행할 입력, 외부로 보낼 명령과 결과 처리 지점을 고른다. 정상 경로와 거부, 중복, 종료 후의 상태를 검사한다.

| 질문 | 선언하기 전에 정할 의미 |
| --- | --- |
| 주체 | 누가 행동하고 어느 객체가 권한과 상태를 소유하는가? |
| 대상 | 조건을 판정하는 대상과 효과가 적용되는 대상이 같은가? |
| 조건 | 진입·유지·종료 조건과 실행을 막는 조건은 무엇인가? |
| 비용 | 무엇을 언제 차감하며, 실패하면 무엇이 남는가? |
| 효과 | 어떤 값을 누구에게 얼마나 변경하며, 어디까지가 한 번의 성공인가? |
| 시간 | 첫 적용 시점, 반복 간격, 만료와 재진입 기준은 무엇인가? |
| 이벤트 | 어떤 사건을 관찰하거나 발행하는가? 현재 상태에서 판정할 수 있는 변화인가? |

**선언과 명령형 실행의 경계.** 게임 규칙은 조건과 효과가 보이는 데이터로 합성한다. 호스트가 입력을 받고 시간을 전진시키거나 런타임에 명령을 전달할 때는 수신자와 실행 시점, 결과와 실패 처리를 드러낸다. 호스트에서 같은 비용 차감이나 효과 지급을 다시 계산하지 않는다. 실행 순서와 데이터 배치 최적화는 선언의 의미를 보존하는 컴파일러와 런타임의 책임이다.

**확장 판단.** 도메인 함수의 합성으로 해결할 수 있으면 코어를 확장하지 않는다. 찾지 못했을 때는 먼저 조회 누락과 표현력 부족을 구분한다. 표현할 수 없는 의미가 남을 때만 시도한 조합과 반례, 다른 규칙에서의 재사용 사례를 기록하고 [헌법](../../../rules/constitution/README.md) 제5.1절과 제15.1절에 따라 새 연산을 검토한다.

## 9. Verb-First CLI로 필요한 만큼 조회하기

아래는 **구현 후의 명령과 예상 출력**이다. 설치한 CLI 이름 `everlight`를 쓴다. 저장소에서는 이를 `node --import tsx packages/cli/src/main.ts`로 바꾼다. `guide`는 기초, 패턴, 과제, 검증을 모두 탐색하는 리소스다.

| 명령 | 기본 응답 |
| --- | --- |
| `get guide` | 최상위 분류의 경로와 한 줄 요약 |
| `get guide <path>` | 해당 분류 바로 아래의 ID, 제목과 요약. 경로는 `references/` 기준 논리 경로다. |
| `find guide <query>` | ID, 제목, 키워드, 요약에서 일치한 후보와 선택에 필요한 설명 |
| `describe guide <id>` | 지정한 문서 한 건의 본문과 출처, 연결된 문서·API·예제 ID |
| `get example` | 예제 ID, 제목과 확인된 검증 상태 |
| `find example <query>` | 과제, 키워드 또는 연결한 API ID가 일치하는 예제 |
| `describe example <id>` | 원본 위치, 관련 가이드와 API, 실행 조건·명령과 기대 결과 |

**기본은 비재귀다.** `get`은 직계 항목만, `find`는 후보 요약만, `describe`는 선택한 본문만 반환한다. `get guide --depth 2`는 루트에서 자식과 손자까지 요약을 펼친다. 깊이는 목차에서 내려간 횟수이며 L0~L4와 무관하다. `related`나 API, 예제 본문은 따라가지 않는다. 인덱스와 문서를 선택하는 경로는 파일명이나 패키지명이 바뀌어도 같은 ID를 가리킬 수 있다.

### 9.1 목차에서 시작하기

```text
$ everlight get guide
fundamentals  선언과 실행의 경계를 정한다.
patterns      여러 규칙에 쓰이는 조합을 고른다.
guides        과제별로 패턴과 API를 연결한다.
verification  관찰할 결과와 반례를 정한다.

$ everlight get guide patterns
patterns/conditional-grant  조건이 유지되는 동안만 능력을 부여한다.
patterns/periodic-effect    반복 주기와 효과를 분리한다.

$ everlight get guide --depth 2
fundamentals
  fundamentals/declaration-and-composition
  fundamentals/execution-boundary
patterns
  patterns/conditional-grant
  patterns/periodic-effect
guides
  guides/resource-gathering
verification
  verification/grant-lifecycle
```

마지막 출력은 구조를 보이기 위해 요약을 생략했다. 목록에서 골랐다면 검색을 거치지 않고 ID로 바로 상세를 연다.

### 9.2 과제에서 시작하기

```text
$ everlight find guide 채집
guides/resource-gathering  자원 채집  진입과 이탈에 맞춰 능력을 관리하고 지급 주기를 정한다.

$ everlight describe guide guides/resource-gathering
자원 채집
  채집 가능 여부가 바뀔 때 보유 상태를 맞춘다.
  머무르는 동안에는 지급 조건만 다시 평가한다.
related      patterns/conditional-grant  patterns/periodic-effect  verification/grant-lifecycle
apiRefs      everlight-engine/gameplay#AbilitySystem.grant@instance
             everlight-engine/gameplay#AbilitySystem.readGrants@instance
             everlight-engine/gameplay#AbilitySystem.revoke@instance
exampleRefs  deskwar/gather
source       skills/everlight/references/guides/resource-gathering.md
```

상세는 일부만 발췌했다. `--format json`은 [CLI 응답 규약](../../../packages/cli/src/cli.ts#L281)에 맞춰 하나의 객체를 돌려준다. 다음은 후보가 한 건일 때의 예다.

```sh
everlight find guide 채집 --format json --request-id gather
```

```json
{
  "protocolVersion": "1",
  "requestId": "gather",
  "ok": true,
  "value": {
    "total": 1,
    "offset": 0,
    "nextOffset": null,
    "items": [{
      "id": "guides/resource-gathering",
      "title": "자원 채집",
      "summary": "진입과 이탈에 맞춰 능력을 관리하고 지급 주기를 정한다."
    }]
  }
}
```

검색은 정확히 일치하는 ID와 제목을 우선하고 동점은 ID 순으로 정렬한다. 동의어가 필요하면 키워드로 명시한다. 검색 결과가 없으면 빈 목록을 반환한다. 상세에서 없는 ID를 요청하면 해당 ID와 검색 방법을 진단으로 돌려준다. 비슷한 문서를 임의로 열지 않는다.

### 9.3 예제로 이동하기

```text
$ everlight get example
deskwar/gather  DESK WAR 자원 채집  [type checked, tested, executable]

$ everlight find example 채집
deskwar/gather  DESK WAR 자원 채집  [type checked, tested, executable]

$ everlight describe example deskwar/gather
guide   guides/resource-gathering
source  examples/deskwar/arsenal.ts  examples/deskwar/battle.ts
test    examples/deskwar/battle.test.ts
run     node --import tsx --test --test-name-pattern='resource point grants' examples/deskwar/battle.test.ts
expect  Gather 보유 수 0 → 1 → 0, 본부 Stock 65 → 71 → 79
```

이 예의 실행 단위는 채집 시나리오다. 조회 자체는 코드를 실행하지 않는다. 상태 표기의 근거는 12장과 14장에서 다룬다.

## 10. KnowledgeDocument IR

저자는 일반 Markdown에 YAML frontmatter로 필요한 메타데이터만 붙인다. 조회기는 이를 본문과 함께 읽어 `KnowledgeDocument`라는 중간 표현으로 다룬다. **문서 작성용 DSL을 도입하지 않는다.** 아래는 정식화할 때 필요한 최소 정보다. 파일 위치와 부모 관계에서 알 수 있는 값은 도구가 채운다.

| 필드 | 의미와 생성 방법 |
| --- | --- |
| `id` | 지식 안에서 유일한 안정적 ID. 최초 경로를 본떠도 파일 이동 때 자동으로 바꾸지 않는다. |
| `title`, `summary` | 제목과 한 줄 선택 기준. 목차와 검색 결과가 함께 쓴다. |
| `kind` | `index`, `fundamental`, `pattern`, `guide`, `verification` 중 문서의 역할 |
| `parent`, `children` | 소속 인덱스 ID와 직계 자식 ID 목록. 부모는 하나이며 최상위는 `null`이다. 자식 목록은 부모 관계에서 계산한다. |
| `prerequisites`, `related` | 이해에 필요한 선행 개념과 선택적으로 따라갈 관련 문서 ID 목록. 선행 지식이 있으면 다시 읽지 않아도 된다. |
| `apiRefs`, `exampleRefs` | 공개 API 경로 ID와 예제 ID 목록. 각 원본의 식별 체계를 유지한다. |
| `keywords` | 현장에서 쓰는 검색어와 명시한 별칭 |
| `source` | 읽어 온 Markdown의 저장소 상대 경로. 로더가 기록한다. |

`skills/everlight/references/guides/resource-gathering.md`의 작성 예다. 본문은 사람도 바로 읽을 수 있다.

```markdown
---
id: guides/resource-gathering
title: 자원 채집
summary: 진입과 이탈에 맞춰 능력을 관리하고 지급 주기를 정한다.
kind: guide
parent: guides
prerequisites: [fundamentals/declaration-and-composition]
related: [patterns/conditional-grant, patterns/periodic-effect, verification/grant-lifecycle]
apiRefs:
  - 'everlight-engine/gameplay#AbilitySystem.grant@instance'
  - 'everlight-engine/gameplay#AbilitySystem.readGrants@instance'
  - 'everlight-engine/gameplay#AbilitySystem.revoke@instance'
exampleRefs: [deskwar/gather]
keywords: [채집, 자원, gather, 회수]
---

채집 가능 여부가 바뀔 때 보유 상태를 맞춘다.
머무르는 동안에는 지급 조건만 다시 평가한다.
```

이 문서의 `children`은 빈 배열이고 `source`는 위 경로다. 생략한 목록은 빈 배열로 읽는다. ID와 출처를 구분하므로 파일을 옮겨도 다른 가이드의 참조를 다시 쓸 필요가 없다. 본문은 질의에 필요할 때만 읽을 수 있다.

## 11. API Document와 양방향으로 연결하기

[API Document 제안서](../api-document/proposal.ko.md) 4.2절과 5.2절의 공개 경로 규칙을 따른다. `<import path>#<export>`에 인스턴스 멤버는 `.멤버@instance`를 붙인다. 정적 메서드 `everlight-engine/gameplay#AbilityRuntime.create`와 인스턴스 메서드 `everlight-engine/gameplay#AbilitySystem.grant@instance`를 구분한다. 셸에서는 전체 ID를 작은따옴표로 감싼다.

```sh
everlight describe guide guides/resource-gathering
everlight describe api 'everlight-engine/gameplay#AbilitySystem.grant@instance'
everlight describe api 'everlight-engine/gameplay#AbilitySystem.readGrants@instance'
everlight describe api 'everlight-engine/gameplay#AbilitySystem.revoke@instance'
```

- **가이드 → API.** `apiRefs`에는 실제 사용한 공개 경로 ID를 저장한다. API 문서의 `routes`로 대표 선언을 해석한다. 빌드 내부의 `TypeId`나 소스 줄 번호를 지속적인 링크로 저장하지 않는다.
- **API → 가이드.** 같은 참조에서 역색인을 만들어 API 상세를 볼 때 `guides/resource-gathering`으로 돌아갈 수 있게 한다. 별칭으로 찾아도 같은 선언의 관련 가이드를 보여 준다. 공개 경로가 사라지면 원본 가이드와 끊긴 ID를 보고한다.
- **공통 조회 기반.** ID 해석, 필터, 정렬, 페이지 처리, 진단과 출력 형식은 공통으로 쓴다. 검색 대상과 순위 기준은 리소스별로 둔다. CLI, MCP와 에디터가 같은 질의 결과를 이용한다.
- **별도 모델.** `ApiDocument`는 선언·타입·등록 정보를, `KnowledgeDocument`는 설계 판단과 문서 관계를 관리한다. 역참조는 조회 시 결합한다. API 추출기가 가이드에 의존하거나 가이드가 서명 사본을 보유할 필요가 없다.

`api`가 제공되기 전에도 가이드와 기존 `function` 조회는 독립적으로 쓸 수 있다. API 산출물이 없으면 참조 검증을 ‘미확인’으로 표시한다. 검증기가 실제로 공개 경로를 찾지 못한 경우와 구별한다.

## 12. 예제의 원본과 검증 상태

예제 ID 하나에 원본 파일과 찾을 심볼 또는 테스트 이름, 실행 전제, 재현 명령, 기대 결과를 연결한다. 코드 일부를 보여 줄 때는 해당 원본에서 가져오고 주변 선언이 필요한 발췌임을 표시한다. API 문서에서 실제 호출을 추출했다는 사실만으로 그 호출의 동작을 보증할 수 없다.

| 표시 | 요구하는 근거 | 판단할 수 있는 범위 |
| --- | --- | --- |
| `conceptual` | 의도를 설명하는 개념 예 또는 의사 코드라는 명시 | 합성 아이디어만 전달한다. 실행 가능한 호출로 추천하지 않는다. |
| `type checked` | 지정한 프로젝트 설정으로 해당 코드가 포함된 타입 검사 통과 | 정적 타입과 호출 형태가 맞는다. |
| `tested` | 해당 경로를 실행한 테스트 이름, 단언과 통과 기록 | 검사한 입력과 기대 결과에 한해 동작을 확인했다. |
| `executable` | 필요한 의존성·입력, 진입점, 실행 명령과 재현한 관찰 결과 | 설명한 환경에서 해당 시나리오를 실제로 실행할 수 있다. |

실제 코드에는 근거가 있는 표시를 함께 붙일 수 있다. 실행할 수 있어도 단언이 없으면 `tested`로 올리지 않는다. 검사하지 않은 실제 코드는 상태를 미확인으로 남긴다. 코드나 의존 버전이 바뀌면 이전 기록과 현재 결과를 구별한다.

## 13. 유지보수와 자동 검증

| 사람이 관리한다 | 도구가 생성하거나 확인한다 |
| --- | --- |
| 왜 이 조합을 골랐는지, 어느 조건에서 깨지는지, 대안의 선택 기준 | 인덱스의 자식 목록과 요약, 검색 색인, API·예제 역참조 |
| 주제의 경계, 선행 지식, 실제로 관련된 API와 사례 | ID 중복, 부모 누락과 순환, 끊긴 문서 링크, 공개 경로 해석, 예제 원본 존재 여부 |
| 지켜야 할 불변식과 실패 사례, 기대값의 타당성 | 지정한 타입 검사와 테스트 실행, 종료값과 검증 범위, 산출물의 최신 여부 |

한 패턴을 여러 가이드에 복사하지 않는다. 예를 들어 지급 간격이 달라지면 게임 선언과 기대값을 검토한다. 공통 패턴에는 시간 단위를 맞추는 이유와 중복 방지 조건만 남긴다. 목차의 설명은 원본 요약을 재사용하고, 자동 생성 영역이 사람이 쓴 선택 기준을 덮어쓰지 않게 한다.

검증 실패에는 원본 경로와 ID, 실패한 관계 또는 재현 명령을 남긴다. 깨진 링크를 검색 순위가 높은 다른 대상으로 바꾸거나 실행하지 않은 테스트에 통과 표시를 붙이지 않는다.

## 14. DESK WAR 사례 — 자원 채집

### 14.1 현재 게임에서 확인한 규칙

[게임 설명](../../../examples/deskwar/README.md), [능력 선언](../../../examples/deskwar/arsenal.ts#L225), [행동 판정](../../../examples/deskwar/battle.ts#L140)을 8장의 질문으로 읽으면 다음과 같다.

| 질문 | DESK WAR의 답 |
| --- | --- |
| 주체 | 살아 있는 종이클립(`Clip`)이 `Gather`를 보유한다. |
| 대상 | 거리는 채집 명령의 목적지까지 잰다. 종이는 같은 편 본부의 `Stock`에 지급한다. |
| 조건 | 명령이 `gather`이면서 거리 < 1.27일 때만 보유한다. `State.Bound` 또는 `State.Refill`이면 발동할 수 없다. |
| 비용 | `Gather`에 별도 자원 차감은 없다. 유닛 생산 비용과 구분한다. |
| 효과 | 발동이 성공할 때 `Bundle`로 본부에 종이 6장을 더한다. |
| 시간 | 최초 발동이 가능하면 즉시 시도한다. 이후 [Sorting의 2초 재사용 대기](../../../examples/deskwar/arsenal.ts#L209)가 끝나고 조건이 맞을 때 다시 시도한다. |
| 이벤트 | 명령 변경과 위치 변화로 진입·이탈을 판정한다. 현재 호스트는 매번 조건을 평가한다. 별도의 진입·이탈 이벤트가 발행된다고 가정하지 않는다. |

[실제 선언의 일부](../../../examples/deskwar/arsenal.ts#L225)를 발췌했다. 주변 정의와 함께 쓰는 배열 원소다.

```ts
contribution('Bundle', 'Stock', 6),
cast('Gather', { requirements: free, cooldown: 'Sorting' }, commit, apply('Bundle', 'target')),
```

### 14.2 부여는 한 번, 지급은 여러 번

[호스트의 행동 판정](../../../examples/deskwar/battle.ts#L141)은 `readGrants({ definition: 'Gather' })[0]`으로 현재 핸들을 찾는다. 다음 표는 이 코드를 다른 과제에서도 쓸 수 있게 정리한 것이다.

| 채집 조건 | 기존 핸들 | 보유 상태를 맞추는 동작 | 발동 판단 |
| --- | --- | --- | --- |
| 거짓 | 없음 | 그대로 둔다. | 시도하지 않는다. |
| 참 | 없음 | `grant('Gather')`를 한 번 호출하고 결과를 확인한다. | 부여에 성공하고 대기 중이 아니면 시도한다. |
| 참 | 있음 | 기존 부여를 유지한다. | `Busy.Sorting`이 없을 때만 다시 시도한다. |
| 거짓 | 있음 | 같은 액터에서 찾은 핸들로 `revoke`한다. | 시도하지 않는다. |

[`grant`](../../../packages/engine/src/gameplay/abilities/runtime.ts#L4134)는 성공 결과에 핸들을 담는다. 이 게임은 그 값을 장기 보관하지 않는다. [`readGrants`](../../../packages/engine/src/gameplay/abilities/runtime.ts#L2329)로 찾은 핸들을 [`revoke`](../../../packages/engine/src/gameplay/abilities/runtime.ts#L5247)에 넘긴다. [발동 함수](../../../examples/deskwar/arsenal.ts#L242)도 현재 핸들을 다시 찾고 발동 거부를 처리한다.

**보유 수를 제한하는 조건과 지급 횟수를 제한하는 조건은 다르다.** 핸들 존재 검사가 중복 부여를 막고, 재사용 대기와 발동 요건이 반복 지급을 제어한다. 호스트가 `Stock`을 직접 더하면 선언한 지급과 겹친다. 또 첫 핸들을 고르는 방법은 해당 액터에 이 능력을 부여하는 경로가 하나라는 전제에 기대고 있다. 부여 출처가 여럿인 장비 규칙에 적용한다면 어떤 출처의 핸들을 회수할지 먼저 정해야 한다.

### 14.3 검증 근거와 남은 반례

저장소 의존성과 엔진 빌드가 준비된 작업 트리에서 다음과 같이 확인한다.

```sh
node node_modules/typescript/bin/tsc -p examples/deskwar/tsconfig.json --noEmit --incremental false
node --import tsx --test --test-name-pattern='resource point grants' examples/deskwar/battle.test.ts
```

작성 시점에 위 타입 검사와 [채집 테스트 한 건](../../../examples/deskwar/battle.test.ts#L76)이 통과했다. 테스트는 시작할 때 보유 수 0, 채집 명령 후 40스텝에 1과 재고 71, 다시 40스텝 뒤 재고 79를 확인한다. 이동 명령 후 한 스텝에 보유 수는 0이고 이후 50스텝 동안 재고는 79다. [초기 재고](../../../examples/deskwar/arsenal.ts#L205)는 65다. 두 번째 증가분 8에는 채집 6과 [4초마다 지급되는 기본 수입](../../../examples/deskwar/arsenal.ts#L227) 2가 함께 들어 있다.

**추가 검증 제안.** 명령을 유지한 채 거리만 1.27에 도달하는 경우, 같은 명령 반복, 발동 거부, 이탈 직후 재진입을 각각 검사한다. 매 스텝 보유 수가 0 또는 1인지, 거부 시 지급이 없는지, 이탈 후 기본 수입을 제외한 채집 증가분이 0인지 확인한다. 기존 한 건에서 이 반례까지 검증했다고 보지 않는다.

## 15. 도입 순서

| 단계 | 범위 | 다음 판단에 필요한 결과 |
| --- | --- | --- |
| P0 | 단일 `SKILL.md`, 선언·합성 가이드, 필요한 분류의 계층 인덱스, `get/find/describe guide` | 목차 또는 검색으로 과제에서 패턴까지 가고 기존 함수 조회와 실제 테스트를 찾을 수 있다. |
| P1 | `KnowledgeDocument` IR 정식화, API 양방향 참조, 인덱스·참조·테스트 자동 검증, 실행 가능한 예제 | 끊긴 ID와 실패한 예제를 검출하고 실제 공개 경로와 실행 결과까지 대조한다. |
| P2 | `get/find/describe example`, MCP, 에디터 | 같은 자료와 질의에서 CLI와 동일한 ID, 정렬과 진단을 얻는다. |
| P3 | 지식 부족 분석 | 결과가 없는 검색, 반복되는 소스 탐색, 잘못된 호출과 우회 사례에서 보강할 지식을 찾고 효과를 다시 측정한다. |

**P0에도 최소 메타데이터가 필요하다.** `id`, `title`, `summary`, `kind`와 소속 정보로 목차와 상세를 연결한다. 소속과 출처는 파일 위치에서 유도할 수 있고 검색에는 필요한 키워드만 보탠다. 이 정보와 Markdown만으로 세 동사를 구현할 수 있어야 한다. 정식 IR, API 산출물, 별도 서버나 범용 지식 플랫폼을 첫 가이드의 선행 조건으로 두지 않는다. 단계 번호는 이 제안의 우선순위이며 API Document의 단계와 독립적이다.

## 16. 수용 기준과 비교 측정

### 16.1 기능과 검증

| 대상 | 재현할 검사 | 통과 조건 |
| --- | --- | --- |
| 단일 진입점 | 새 패키지의 기능을 기존 과제에 연결한다. | Everlight `SKILL.md`는 하나로 유지된다. 패키지명을 입력하지 않아도 관련 패턴을 찾는다. |
| 점진 공개 | 6장의 트리에서 루트, `patterns`, 깊이 2, 전체 ID를 각각 조회한다. | 루트는 네 분류, `patterns`는 두 자식만 보인다. 깊이 2에서도 본문은 열지 않는다. 상세는 상위 문서를 거치지 않고 한 건만 연다. |
| 검색 | `채집`, 존재하지 않는 검색어와 ID, 상호 참조하는 두 문서를 사용한다. | 9장의 텍스트와 JSON이 같은 ID를 가리킨다. 빈 결과와 상세 오류를 구분하며 순환 탐색이 종료된다. |
| 원본과 참조 | 같은 ID로 파일을 이동하고, 중복 ID·부모 순환·삭제된 API 경로·없는 테스트를 각각 입력한다. | 이동 후 기존 참조가 유지된다. 잘못된 입력마다 출처를 포함한 진단이 나오고 허위 통과 기록이 남지 않는다. |
| 실제 과제 | 14장의 채집 사례와 추가 반례를 테스트하고, 같은 패턴을 장비 착용과 해제에 재사용한다. | 타입과 동작 검사가 통과한다. 중복 부여·중복 지급·해제 후 효과가 없으며 새 코어 연산이 필요하지 않다. |

### 16.2 기존 방식과 비교하는 방법

[역량 탐색 평가 계획](../capability-discovery/evaluation.ko.md)의 독립 과제와 숨긴 테스트 방식을 활용한다. A는 현재 작업 지침·가이드·함수 조회를 사용한다. B는 A에 단일 Skill과 계층 탐색을 더한다. API Document가 제공되는 시점에는 양쪽에 같은 버전을 제공해 API 확장 효과가 섞이지 않게 한다.

같은 엔진 버전, 과제 설명, 테스트, 도구 권한과 시간 한도를 고정한다. AI는 모델과 설정도 맞춘다. 각각 독립 세션에서 순서를 바꿔 반복한다. 채집 구현과 장비 적용을 별도 과제로 주고 정답 코드는 가린다. **테스트 실행 로그와 조회·열람 기록**을 남겨 작업자의 자기 평가와 대조한다.

| 측정값 | 집계 단위 |
| --- | --- |
| 소스 탐색 | 엔진 구현 검색 횟수, 열어 본 파일 수와 재열람 횟수. 가이드와 공개 예제 열람은 분리한다. |
| 읽은 문서량 | 진입점·목차·본문·CLI 응답의 실제 전달량을 UTF-8 바이트로 합산한다. 반복 조회도 포함한다. |
| 잘못된 API | 존재하지 않는 이름, 잘못된 수신자·인자·반환값 사용을 타입 진단과 실행 기록으로 확인해 시도별로 센다. |
| 테스트 | 타입 검사와 숨긴 동작 테스트의 첫 시도·최종 통과 수, 전체 수, 재실행 횟수를 남긴다. 미실행은 따로 표시한다. |
| 우회 횟수 | 공개 합성으로 가능한 동작을 내부 API 접근, 호스트의 규칙 재구현, 불필요한 코어 수정으로 해결하려 한 횟수를 근거와 함께 센다. 정상적인 명령 전달은 제외한다. |

과제별로 시행 수, 성공률과 각 횟수·바이트의 중앙값을 나란히 보고한다. 실패한 시도도 포함한다. **수용 목표**는 두 과제의 최종 타입·동작 검사 통과, 최종 잘못된 API 사용과 불필요한 우회 0건이다. 첫 시도 성공률이 낮아지지 않고 소스 탐색과 문서량이 함께 줄었을 때 탐색 비용이 개선됐다고 판단한다. 한쪽만 줄면 각각의 변화와 실패 사례를 보고한다. 아직 이 비교를 수행하지 않았다.

## 17. 비목표

- 패키지마다 Skill을 만들거나 사용자가 여러 Skill의 적용 순서를 정하게 하지 않는다.
- 모든 API의 서명과 타입을 수동으로 문서화하지 않는다.
- 지식 작성 전용 DSL을 만들지 않는다.
- 벡터 데이터베이스를 검색의 필수 조건으로 두지 않는다.
- 특정 모델, 에이전트 제품이나 에디터에 지식 형식을 종속시키지 않는다.
- 설계 의도와 선택 기준까지 전부 자동 생성하지 않는다.
- Skill을 도입하기 위해 엔진 코어를 리팩터링하지 않는다.

## 18. 핵심 원칙

1. **시작은 한 곳에서 한다.** 패키지가 늘어도 사용자에게 요구하는 첫 선택은 늘리지 않는다.
2. **의미를 먼저 정한다.** 기존 선언을 합성하고, 그 결과를 다음 합성에 다시 쓴다.
3. **필요한 만큼만 연다.** 목차에서 내려갈 수도, 이미 아는 ID로 바로 갈 수도 있다.
4. **사실은 원본에서 가져온다.** 사람이 판단 근거를 쓰고 도구가 관계와 검증 결과를 갱신한다.
5. **성공은 실제 과제로 판정한다.** 규칙의 동작을 테스트하고 그 답에 도달하는 비용을 잰다.

## 19. 결론

채집 구현에서 다시 쓸 만한 지식은 ‘조건이 유지되는 동안 능력을 한 번만 부여하고, 효과의 반복은 별도로 제어한다’는 판단이다. 이 판단을 한 곳에 두면 장비와 다른 일시적 능력에도 적용할 수 있다. 정확한 호출은 API에서, 동작은 실행 예제에서 확인한다.

첫 단계는 이 경로를 **하나의 Everlight Skill, 짧은 선언·합성 가이드와 조회 세 동사**로 끝까지 연결하는 것이다. 다음 문서는 실제 과제에서 판단이 막힌 지점부터 추가한다.
