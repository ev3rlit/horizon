# Everlight — API Document 설계 제안서

**공개 선언과 합성 기능을 한곳에서 찾고, 반환값에서 다음 호출까지 따라간다.**

> 2026-12-25 · 검토용 제안. 2장은 현재 작업 트리와 기존 빌드 산출물에서 확인한 사실이다. 3장부터는 구현할 동작과 수용 기준이다. `api` 명령과 새 산출물은 아직 제공하지 않는다.

[설계 헌법](../../../../rules/constitution/README.md) · [피처 목록](../../README.md) · [컴파일 타임 역량 탐색](../README.md#함수-조회와-평가) · [Verb-First CLI](../../verb-first-cli/proposal.ko.md) · [선언형 공개 API](../../declaration-api/proposal.ko.md)

## 1. 첫 번째 질문

DESK WAR에서 클립이 수집 지점에 도착하면 `Gather`를 부여하고 떠나면 회수한다. 이미 엔진에 이 동작이 있다면 개발자는 다음 세 가지를 알아야 한다.

1. 어떤 공개 함수로 시작해 어떤 값에서 `grant`를 호출하는가?
2. 호출이 성공했을 때 무엇을 보관하고, 그중 어떤 값을 `revoke`에 넘기는가?
3. 선언에 넣을 수 있는 옵션과 실행 중에만 확인할 수 있는 조건은 무엇인가?

**P0의 완료 조건은 사람이든 AI든 엔진 소스 없이 이 경로를 찾아 타입 검사를 통과하는 코드를 작성하는 것이다.** 함수 목록에 메서드 이름만 한 줄 더 나오는 것으로는 부족하다.

API Document는 공개 이름, 타입, 호출 규약과 그 사이의 관계를 기계가 읽을 수 있게 만든 문서다. 등록된 합성 기능의 의미와 옵션도 같은 문서에서 찾는다. 조회 결과의 식별자를 다음 조회의 입력으로 쓴다. 개발자는 공개 선언과 기존 설명을 한 번만 작성한다.

## 2. 지금 어디에서 탐색이 끊기는가

### 2.1 두 리소스가 답하는 질문

| 현재 명령 | 원자료와 동작 | 확인 지점 |
| --- | --- | --- |
| `get capability`, `find capability --query traveller`, `describe capability traveller` | 호스트의 `gameFeatures` 또는 `--plugins`로 선택한 등록 기능을 읽는다. 목록은 ID 배열, 검색과 상세는 `use`와 입력 스키마를 옮긴 `{ id, options }`를 사용한다. | [discovery.ts](../../../../packages/cli/src/discovery.ts#L203), [packages.ts](../../../../packages/cli/src/packages.ts#L32) |
| `get function`, `find function grant --module gameplay`, `describe function AbilityRuntime.create,cast` | 빌드된 함수 목록에서 모듈, 반환 타입별 묶음, 서명, 설명, 관련 타입과 실제 호출 예를 조회한다. 검색에는 `--returns`, `--accepts`, `--limit`, `--offset`이 있다. | [functions.ts](../../../../packages/cli/src/functions.ts), [query.ts](../../../../packages/capability/src/query.ts#L155) |

두 리소스는 목록·검색·상세라는 탐색 절차가 겹친다. 데이터의 의미는 다르다. 예컨대 `traveller`에는 필수 입력 `id`, `heat`, `pace`와 `heat`의 범위 0–100이 있다. 이 등록 사실만으로 같은 이름의 TypeScript 함수를 가져올 수 있다고 결론 내릴 수 없다. 반대로 공개 함수가 있다고 해서 `use`로 호출할 수 있는 것도 아니다.

현재 [빌드 설정](../../../../package.json)에서 `build:core`는 코어 컴파일 뒤 `build:functions`를 실행한다. [패키지 발견](../../../../packages/capability/src/workspace.ts) → [컴파일러 어댑터](../../../../packages/capability/src/typescript.ts) → [추출](../../../../packages/capability/src/extract.ts) → [호출 예 연결과 검증](../../../../packages/capability/src/compile.ts) → [파일 교체](../../../../packages/capability/src/main.ts) 경로가 이미 있다. [CLI 로더](../../../../packages/cli/src/node.ts#L244)는 프로젝트, CLI 설치 위치 순으로 `everlight-engine/functions.json`을 찾는다.

### 2.2 DESK WAR에서 확인한 결과

[조사 기록](../../../../examples/deskwar/ENGINE.md)에 나온 조회를 저장소 루트에서 아래와 같이 대조했다. 작성 시점에 `examples/deskwar/`는 미추적 상태여서 이 예제의 링크는 해당 작업 트리에서 확인할 수 있다. 기존 `dist/core/functions.json`의 `schemaVersion`은 1, TypeScript 버전은 7.0.2, 해시 앞 12자리는 `2b65750e0425`였다. 다시 빌드하지 않았으므로 현재 소스 전체와의 일치까지 보증하지 않는다.

```sh
node --import tsx packages/cli/src/main.ts get capability --json
node --import tsx packages/cli/src/main.ts describe capability traveller --json
node --import tsx packages/cli/src/main.ts find function grant --module gameplay --json
node --import tsx packages/cli/src/main.ts describe function AbilityRuntime.create,AbilityRuntime.createSystem,AbilitySystem.grant,AbilitySystem.revoke,cast --json
node --import tsx packages/cli/src/main.ts describe function AbilitySystem.grant --json
node --import tsx packages/cli/src/main.ts get api --json
```

| 조회 | 관찰한 값 |
| --- | --- |
| `find function grant`의 gameplay 결과 | 4건. 순서대로 `spells.grantTag`, `gameplayPorts`, `confirmTarget`, `spells.whileCasting`. 능력을 부여하는 인스턴스 메서드는 없다. |
| 여러 이름 상세 | `AbilityRuntime.create`는 `Result<AbilityRuntime>`을 반환한다. `cast`의 추론 반환형에는 `... 14 more ...`가 있다. `CastSpec`은 `Partial<Omit<AbilityData, 'implementation' \| 'parameters'>>`까지 보인다. `missing`은 `AbilityRuntime.createSystem`, `AbilitySystem.grant`, `AbilitySystem.revoke` 세 개다. |
| 단독 상세 및 새 리소스 | `describe function AbilitySystem.grant`는 `function.missing`, `get api`는 `resource.unknown`이다. |

왜 이름이 있는데도 찾을 수 없을까? [추출기의 `memberNames`](../../../../packages/capability/src/extract.ts#L89)는 선언된 타입의 호출 가능한 멤버를 조사한다. 실제로 gameplay의 `modules[].values`에는 `AbilitySystem.grant`와 `AbilitySystem.revoke`가 있다. 한편 [`collect`](../../../../packages/capability/src/extract.ts#L130)는 값으로 공개된 심볼부터 값 쪽 멤버를 깊이 2까지 따라간다. [검색과 상세](../../../../packages/capability/src/query.ts#L213)는 `functions[]`를 대상으로 한다. 정적 `create`를 찾는 경로로는 타입으로만 공개된 [`AbilitySystem`](../../../../packages/engine/src/gameplay/abilities/index.ts#L12)의 인스턴스 서명까지 갈 수 없다. [기존 타입 항목](../../../../packages/capability/src/extract.ts#L335)도 클래스를 이름으로만 적고 긴 선언은 600자에서 자른다.

실제 [모집 코드](../../../../examples/deskwar/arsenal.ts#L235)는 `AbilityRuntime.processor()`를 사용해 실행 중인 프로세서를 얻고 `accept(gas.createSystem(...))`으로 액터를 받는다. [수집 로직](../../../../examples/deskwar/battle.ts#L140)은 `readGrants({ definition: 'Gather' })[0]`으로 기존 핸들을 찾아 `revoke`에 넘긴다. 이 게임이 `grant`의 결과를 그대로 저장한다고 가정하면 실제 호출을 잘못 설명하게 된다.

| 소스까지 열어 확인한 정보 | 문서에서 따라갈 관계 |
| --- | --- |
| [createSystem](../../../../packages/engine/src/gameplay/abilities/runtime.ts#L987), [grant](../../../../packages/engine/src/gameplay/abilities/runtime.ts#L4134), [revoke](../../../../packages/engine/src/gameplay/abilities/runtime.ts#L5247) | `Result<AbilitySystem>`의 성공 값 → 인스턴스 → `Result<Handle<'Ability'>>`의 성공 값 → `revoke`의 첫 인자 |
| [Refill의 이벤트 선언](../../../../examples/deskwar/arsenal.ts#L174), [CastSpec](../../../../packages/engine/src/gameplay/abilities/authoring.ts#L26), [AbilityTrigger](../../../../packages/engine/src/gameplay/abilities/definitions.ts#L143) | `cast`의 `spec` → 선택적 `triggers` → 배열 원소 → `kind`가 `GameplayEvent`인 분기의 필수 `tag` |
| 조사 기록의 `scene.colors` 오류 | `batch.push`의 인자 타입만으로 배치 생성 시 색상 버퍼를 선언했는지 알 수 없다. 이런 조건에는 별도의 명시적 근거가 필요하다. |

## 3. 제안하는 문서의 단위와 경계

[헌법 제3·13·14장](../../../../rules/constitution/README.md)에 따라 사람이 읽는 설명과 AI가 탐색하는 관계를 같은 선언에서 얻는다. 함수 합성을 이해하려면 입력과 출력 사이의 타입, 제약, 효과를 확인할 수 있어야 한다. 인스턴스 메서드도 이때 필요한 호출 규약이다. 게임 규칙을 클래스 생명주기로 바꾸거나 게임 IR에 문서 전용 연산을 추가할 이유는 없다.

- **공개 경로**는 사용자가 실제로 가져올 수 있는 모듈과 이름이다. 공개 경로마다 값·타입 공간을 구분한다. `export type { AbilitySystem }`은 인스턴스 탐색을 허용한다. 이 경로에 `new AbilitySystem()`이나 정적 호출을 제안하지 않는다.
- **선언**은 함수, 타입 별칭, 인터페이스, 클래스, 메서드, 프로퍼티, 상수, 네임스페이스다. 각 선언에 서명, 멤버와 참조를 연결한다. 호출 가능한 프로퍼티는 프로퍼티로 남기고 호출 서명을 붙인다.
- **공개 형태**는 이름 없이 반환되거나 비공개 타입을 경유해도 소비자에게 보이는 구조다. 예를 들어 `CastSpec`의 유효 필드는 보여 주되 내부 `AbilityData`를 가져올 수 있는 이름으로 싣지 않는다. `private`, `protected`, `#` 필드, 외부에서 접근할 수 없는 심볼 키와 구현 본문은 제외한다. 브랜드가 있으면 구조만으로 생성 가능하다고 안내하지 않는다.
- **capability**는 어떤 합성 기능을 어떤 입력으로 사용할 수 있는지 설명하는 의미 메타데이터다. 등록된 `use`, 옵션 스키마, 설명과 출처를 보존한다. 명시적 연결 근거가 있을 때만 선언에 연결한다. 연결이 없는 등록 기능도 `capability:traveller`처럼 조회할 수 있다. 별도 TypeScript 선언 종류를 만들 필요가 없다.

## 4. 제안 CLI와 출력

이 장의 명령은 설치한 CLI의 이름 `everlight`를 쓴다. 저장소에서는 이를 `node --import tsx packages/cli/src/main.ts`로 바꾼다. 출력은 **구현 후 기대하는 예시**다. 셸에서 특수 문자가 들어간 ID는 작은따옴표로 감싼다.

### 4.1 목록에서 상세까지

```sh
everlight get api
everlight get api --module gameplay --kind method --limit 10 --offset 0
everlight find api grant --module gameplay --kind method
everlight find api AbilitySystem.grant --module gameplay --kind method --limit 1 --format text
everlight describe api 'everlight-engine/gameplay#AbilitySystem.grant@instance'
everlight describe api AbilitySystem.grant,AbilitySystem.revoke --module gameplay --json
everlight describe api GrantOptions --module gameplay --kind interface
everlight describe api cast --module gameplay --depth 2
everlight find api --returns Handle --accepts GrantOptions --module gameplay
everlight find api traveller --capability traveller
everlight describe api 'capability:traveller' --json
```

| 동사 | 동작 |
| --- | --- |
| `get api` | 기본은 모듈별 용도와 종류별 개수, 등록 기능 수를 보여 준다. `--module` 또는 `--kind`를 주면 해당 선언 목록, `--capability <use>`를 주면 등록 정보와 연결된 선언을 보여 준다. |
| `find api [검색어]` | 이름, 별칭, 설명, 매개변수, 타입과 등록 메타데이터를 검색한다. 검색어를 생략하면 `--returns`, `--accepts`, `--capability` 중 하나 이상이 필요하다. 타입 필터는 같은 서명 안의 이름과 타입 인자를 확인한다. 할당 가능성 판정은 하지 않는다. |
| `describe api <id[,id...]>` | 정확히 지정한 선언의 모든 공개 오버로드, 타입 인자, 멤버, 출처, 설명, 예와 연결을 보여 준다. 등록 ID이면 옵션 스키마와 연결된 선언 ID를 보여 준다. 여러 ID는 입력 순서로 중복을 제거한다. |

`--module`은 전체 import 경로 또는 유일한 마지막 경로 조각을 받는다. 별칭 경로도 필터에 참여한다. `--kind`는 `function`, `type`, `interface`, `class`, `method`, `property`, `constant`, `namespace` 중 하나다. 두 필터는 교집합으로 적용하며 등록 정보만 있는 항목은 제외한다. `--plugins`는 기존 권한과 선택 규칙으로 등록 정보의 범위만 바꾼다.

예를 들어 등록 정보에서 시작하면 다음과 같다. 이 예에서는 `traveller`에 연결된 공개 심볼이 없다고 가정한다.

```sh
everlight get api --capability traveller --format text
```

```text
1/1  offset=0
capability:traveller  A traveller slows down in the cold. Shelter temporarily improves insulation.
  required  id, heat, pace
  targets   []
```

다음은 위 `find api AbilitySystem.grant`의 첫 페이지다. 텍스트는 읽기 좋은 서명과 다음 조회에 쓸 ID를 함께 표시한다.

```text
1/1  offset=0
method  everlight-engine/gameplay#AbilitySystem.grant@instance
  grant(id: string, level = 1, options: GrantOptions = {}): Result<Handle<'Ability'>>
```

같은 검색을 JSON으로 요청한다. 출력의 요청 ID를 고정해 예시와 대조할 수 있다.

```sh
everlight find api AbilitySystem.grant --module gameplay --kind method --limit 1 --json --request-id deskwar
```

```json
{
  "protocolVersion": "1",
  "requestId": "deskwar",
  "ok": true,
  "value": {
    "total": 1,
    "offset": 0,
    "nextOffset": null,
    "items": [{
      "id": "everlight-engine/gameplay#AbilitySystem.grant@instance",
      "kind": "method",
      "signature": "grant(id: string, level = 1, options: GrantOptions = {}): Result<Handle<'Ability'>>"
    }]
  }
}
```

등록 정보가 없는 타입도 직접 조회할 수 있다. 이 예에서 `readonly`와 `?`는 각각 쓰기 제한과 생략 가능성을 뜻한다.

```sh
everlight describe api GrantOptions --module gameplay --kind interface --format text
```

```text
interface  everlight-engine/gameplay#GrantOptions
  readonly inputTag?: string
  readonly cooldownScale?: number
  readonly sourceObject?: string
source  packages/engine/src/gameplay/abilities/runtime.ts:173
```

### 4.2 AI가 반환값을 따라가는 과정

아래는 실제 게임에서 사용한 프로세서 경로와 별개로, 같은 런타임 타입에 이르는 정적 팩토리부터 시작하는 조회 예다. 각 응답에서 다음에 필요한 행만 발췌했다.

```sh
everlight describe api AbilityRuntime.create --module gameplay
everlight describe api AbilityRuntime.createSystem --module gameplay
everlight describe api AbilitySystem --module gameplay --kind class
everlight describe api AbilitySystem.grant,AbilitySystem.readGrants,AbilitySystem.revoke --module gameplay
everlight describe api Result,Handle,GrantOptions --module gameplay
```

```text
static    AbilityRuntime.create → Result<AbilityRuntime>
instance  AbilityRuntime.createSystem(attributeSets: readonly string[] = [], timeOrder = 0, options: SystemOptions = {}): Result<AbilitySystem>
class     AbilitySystem  [type-only]
  member  everlight-engine/gameplay#AbilitySystem.grant@instance
  member  everlight-engine/gameplay#AbilitySystem.readGrants@instance
  member  everlight-engine/gameplay#AbilitySystem.revoke@instance
grant       → Result<Handle<'Ability'>>
readGrants  → Handle<'Ability'>[]  [inferred]
revoke(handle: Handle<'Ability'>, mode: 'CancelImmediately' | 'RemoveOnEnd' = 'CancelImmediately'): Result<{ changed: boolean }>
Result<T>   status='Succeeded' → value: T
            status='Rejected' | 'Error' → value?: never
Handle<K extends HandleKind = HandleKind>  readonly kind: K
GrantOptions  readonly inputTag?: string, readonly cooldownScale?: number, readonly sourceObject?: string
```

AI는 JSON의 반환 타입 참조로 `Result`를 열고 성공 분기의 `T`에 해당 호출의 타입 인자를 대입한다. 아래는 [Result 선언](../../../../packages/engine/src/composition/command-boundary.ts#L18)에서 확인할 수 있는 분기만 사용한 타입 검사 예다. 실제 게임의 알림 오류 처리와 수집 종료 시점은 별도 정책이다.

```ts
import type { AbilityRuntime } from 'everlight-engine/gameplay'

function grantThenRevoke(runtime: AbilityRuntime) {
  const created = runtime.createSystem()
  if (created.status !== 'Succeeded') return created
  const actor = created.value
  const granted = actor.grant('Gather')
  if (granted.status !== 'Succeeded') return granted
  return actor.revoke(granted.value)
}
```

다음에는 선언 쪽으로 돌아간다. `describe api cast --module gameplay --depth 2`에서 `spec`의 타입 ID를 얻어 다음 명령에 쓴다.

```sh
everlight describe api CastSpec.triggers,AbilityTrigger --module gameplay
```

```text
CastSpec.triggers?  readonly AbilityTrigger[]
  element → everlight-engine/gameplay#AbilityTrigger
  { readonly kind: 'OnGranted' }
  | { readonly kind: 'GameplayEvent' | 'OwnedTagAdded' | 'OwnedTagPresent' | 'InputTriggered' | 'WhileInputActive', readonly tag: string }
```

`GameplayEvent`에는 `tag`가 필요하다. 이 정보로 `{ kind: 'GameplayEvent', tag: 'Action.Empty' }`를 작성할 수 있다. 이 태그가 실제 세션에서 발생하는지, `Gather`가 등록됐는지, 핸들이 아직 유효한지는 조회 결과로 단정하지 않는다.

### 4.3 검색, 모호성, 페이지와 오류

1. 권한과 선택한 등록 집합을 확인한다. 모듈과 종류를 먼저 거르고 같은 선언에 도달한 경로를 합친다. 일치한 경로가 대표 ID와 다르면 응답에 일치 경로도 표시한다.
2. 검색어가 `#`를 포함한 ID이거나 `AbilitySystem.grant`처럼 소유자를 적은 경로이면 정확한 경로만 찾는다. 일반 검색어는 대소문자를 접고 camelCase, 구분자와 공백으로 나눈다. 원래 이름도 보존한다. 동의어, 번역, 의미상의 유사도는 가정하지 않는다.
3. 일반 검색은 **전체 이름 또는 마지막 멤버 이름 일치 → 접두어 → 이름 토큰 → 설명·등록 옵션 → 매개변수·타입 토큰** 순이다. 별칭도 이름으로 친다. 한 단어 이상 맞은 후보를 가장 높은 일치 단계, 일치 단어 수 내림차순, 대표 ID의 코드 단위 오름차순으로 정렬한다. `grant`는 `readGrants`나 설명에만 grant가 있는 항목보다 앞선다.
4. `describe`는 순위를 사용하지 않는다. 짧은 이름의 후보가 여러 개면 후보 ID를 돌려준다. 오버로드는 한 선언이다. 여러 이름 중 하나라도 해석할 수 없으면 요청 전체를 실패로 하고 해당 이름별 후보를 제공한다. 기존 `describe function`의 부분 성공 규칙은 유지한다.
5. `get`과 `find`의 기본 `--limit`은 10, 범위는 1–100이다. `--offset`은 0 이상의 정수다. 목록은 ID 순으로, 검색은 위 순위로 정렬한 뒤 페이지를 자른다. `total`은 자르기 전 개수다. `nextOffset`은 다음 시작 위치이며 끝이면 `null`이다. 빈 목록과 범위 밖의 페이지도 성공이다. 같은 문서와 등록 집합에서만 페이지 순서를 보장한다.
6. `describe`는 기본 `--depth 0`에서 본인 서명과 직접 연결된 ID를 준다. 1–3을 지정하면 관계를 한 단계씩 더 펼친다. 이미 본 노드는 ID만 남긴다. 추가 노드는 최대 100개로 제한하고 중단된 지점은 `truncated`와 이어 볼 ID로 표시한다. 출력 길이 때문에 원본 IR의 관계를 지우지 않는다.

예를 들어 `scene`은 현재 두 패키지에 있다. 아래 요청은 한쪽을 임의로 고르면 안 된다.

```sh
everlight get api --module scene --json --request-id scene-check
```

```json
{
  "protocolVersion": "1",
  "requestId": "scene-check",
  "ok": false,
  "error": {
    "kind": "rejection",
    "code": "api.module.ambiguous",
    "phase": "validation",
    "path": ["arguments", "module"],
    "context": {
      "module": "scene",
      "candidates": ["@everlight/scene", "everlight-engine/scene"]
    },
    "message": "전체 모듈 경로를 지정하세요."
  }
}
```

| 상황 | 코드와 복구 방법 |
| --- | --- |
| 없는 모듈 또는 동명 모듈 | `api.module.missing`, `api.module.ambiguous`. 전체 경로로 다시 요청한다. |
| 선언을 못 찾음 또는 동명 선언 | `api.missing`, `api.ambiguous`. 검색하거나 후보 ID로 좁힌다. 예를 들어 `describe api grant`에는 ability와 network의 함수도 후보가 된다. |
| 잘못된 종류, 범위, 필수 인자 누락 | 기존 CLI 인자 검증을 사용하고 오류 경로에 해당 인자를 표시한다. |
| 산출물 없음, 손상, 버전 불일치 | `api.index.missing`, `api.index.invalid`, `api.index.version`. 선택한 엔진 버전과 재빌드 또는 설치 안내를 준다. 빈 목록으로 바꾸지 않는다. |
| 플러그인 선택 실패, 권한 부족 | 기존 선택·권한 오류를 전달한다. 기본 집합으로 몰래 대체하지 않는다. |

[CLI 응답 규약](../../../../packages/cli/src/cli.ts#L281)을 따른다. 성공은 종료값 0, 실패는 1이다. 기본 `text`는 성공을 stdout, 오류를 stderr로 보낸다. `--json`과 `--format json`은 성공과 실패 모두 stdout에 응답 객체 하나를 쓴다. 경고를 JSON 사이에 끼워 넣지 않는다.

## 5. API Document IR

### 5.1 저장할 데이터

최소 단위는 **선언과 타입 표현, 등록 정보**다. 서명과 멤버에서 이미 알 수 있는 관계를 별도 그래프 파일에 다시 쓰지 않는다. 아래는 직렬화 계약을 설명하는 TypeScript 초안이다. 구현 시에는 기존 방식대로 런타임 검증 스키마에서 타입을 유도한다.

```ts
type Id = string
type TypeId = string
type Source = { file: string; line: number }
type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Kind = 'function' | 'type' | 'interface' | 'class'
          | 'method' | 'property' | 'constant' | 'namespace'
type Route = {
  id: Id
  module: string
  name: string
  spaces: ('type' | 'value')[]
  via: 'export' | 'reexport' | 'member'
}
type Generic = { name: string; constraint?: TypeId; defaultType?: TypeId }
type Parameter = {
  name: string
  type: TypeId
  optional?: true
  rest?: true
  defaultText?: string
  description?: string
}
type Signature = {
  form: 'call' | 'construct'
  text: string
  generics: Generic[]
  parameters: Parameter[]
  returns: TypeId
  inferred?: true
  source: Source
}
type TypeExpr =
  | { tag: 'primitive' | 'literal'; text: string }
  | { tag: 'parameter'; name: string; scope: string }
  | { tag: 'ref'; target: Id; args: TypeId[] }
  | { tag: 'union' | 'intersection'; parts: TypeId[] }
  | { tag: 'array'; element: TypeId; readonly: boolean }
  | { tag: 'tuple'; elements: Parameter[]; readonly: boolean }
  | { tag: 'object'; members: Id[]; signatures: Signature[]; branded?: true }
  | { tag: 'external' | 'opaque'; text: string; reason: string }
type Entry = {
  id: Id
  kind: Kind
  routes: Route[]
  owner?: Id
  receiver?: 'static' | 'instance' | 'namespace' | 'object'
  members: Id[]
  type?: TypeId
  generics: Generic[]
  signatures: Signature[]
  optional?: true
  readonly?: true
  source: Source
  summary?: string
  description?: string
  returnsDoc?: string
  deprecated?: string
  examples: (Source & { code: string })[]
}
type Capability = {
  use: string
  options: { [key: string]: Json }
  description?: string
  provider: string
  targets: Id[]
}
type ApiDocument = {
  schemaVersion: 1
  extractorVersion: string
  typescript: string
  packages: { name: string; version?: string }[]
  modules: { path: string; summary?: string; exports: Id[] }[]
  entries: Record<Id, Entry>
  types: Record<TypeId, TypeExpr>
  capabilities: Capability[]
  diagnostics: { severity: 'warning' | 'error'; code: string; subject: string; message: string }[]
  hash: string
}
```

`modules[].exports`는 해당 모듈의 최상위 **경로 ID**다. `entries`의 키는 대표 ID이고 `routes`에서 경로 → 대표 ID 표를 만든다. `entries[id].type`은 별칭의 우변, 상수·프로퍼티의 타입 또는 인스턴스 형태를 가리킨다. 메서드와 함수의 오버로드는 선언 순서대로 `signatures`에 둔다. `source`는 저장소 상대 경로와 1부터 세는 줄 번호다. 설명이 없으면 필드를 생략한다.

### 5.2 이름, 별칭과 순환

- 공개 경로의 기본형은 `<import path>#<export>`다. 네임스페이스와 정적 멤버는 점으로 이어 `everlight-engine/gameplay#AbilityRuntime.create`처럼 쓴다. 인스턴스 멤버는 `everlight-engine/gameplay#AbilitySystem.grant@instance`처럼 표시한다. `@instance`를 생략한 표기는 유일할 때만 허용한다. 구분 문자가 들어간 이름은 각 조각에서 퍼센트 인코딩한다.
- `export { x as y }`와 재수출은 동일 심볼의 경로다. 각 경로에서 실제 노출하는 공간만 유지한다. `type Y = X`는 독립 선언으로 두고 우변에서 `X`를 참조한다. 병합된 클래스와 네임스페이스 등 서로 다른 종류가 같은 경로를 공유하면 각 경로에 `@class`, `@namespace`처럼 종류를 붙인다. 불명확한 동일 종류 충돌은 빌드 진단으로 남긴다.
- 대표 경로는 선언 이름과 같은 직접 공개 경로, 같은 이름의 재수출, 나머지 별칭 순으로 택하고 동률은 전체 경로 사전순으로 푼다. **지속적으로 저장할 링크는 사용한 공개 경로 ID**다. 대표가 바뀌어도 기존 경로가 여전히 공개돼 있으면 그대로 해석한다. 경로 삭제나 이름 변경은 공개 계약 변경으로 보고 추측해서 연결하지 않는다.
- 익명 반환 객체와 공개 형태의 멤버는 `<소유자>/return/<서명 키>/member/<이름>`처럼 공개 선언에서 출발한 위치로 식별한다. 이 ID는 상세 조회에만 쓰며 `routes: []`로 두어 import 후보에서 뺀다. 서명 키는 타입 매개변수를 위치로 치환하고 공백·주석을 제외한 매개변수, 제약, 반환 형태의 정규화 결과로 만든다. 재귀 지점은 조상 참조로 기록한다. 소스 줄, 컴파일러의 심볼 번호, 탐색 순서와 절대 경로는 키에 쓰지 않는다. 익명 구조가 바뀌면 키가 바뀔 수 있다.
- `TypeId`는 한 문서 안에서 타입 표현을 공유하기 위한 키다. 공개 ID처럼 빌드 간 보존을 약속하지 않는다. 먼저 키를 예약한 뒤 자식을 방문한다. `Node.next?: Node`는 기존 키를 참조한다. 무한히 커지는 제네릭은 원형과 인자 참조를 보존하고 무제한 특수화를 피한다.

### 5.3 반환·인자·멤버·참조를 읽는 법

| 관계 | IR에서 읽는 경로 | 예 |
| --- | --- | --- |
| `return` | `signatures[i].returns` | `grant` → `Result<Handle<'Ability'>>` |
| `parameter` | `signatures[i].parameters[j].type` | `revoke` → `handle` → `Handle<'Ability'>` |
| `member` | `members[]` 또는 `types[t].members[]` | `AbilitySystem` → `grant`, 성공 분기 → `value` |
| `reference` | `ref.target`, `args[]`, `parts[]`, `element`, 타입 매개변수의 제약과 기본값 | `Result<T>`의 교차 타입 → 판별 유니온 → 성공 분기의 `T` |
| `alias` | `routes[]`와 각 경로의 `spaces` | 루트의 `gameplay.AbilityRuntime.create` → gameplay 모듈의 정적 메서드 |

예를 들어 `grant`의 첫 서명에서 `returns: "t1"`인 경우 상세 JSON의 `types`는 다음처럼 연결된다. 아래 ID는 gameplay 경로에서 두 타입을 공개하는 작은 검증용 문서의 예다.

```json
{
  "t1": { "tag": "ref", "target": "everlight-engine/gameplay#Result", "args": ["t2"] },
  "t2": { "tag": "ref", "target": "everlight-engine/gameplay#Handle", "args": ["t3"] },
  "t3": { "tag": "literal", "text": "'Ability'" }
}
```

`describe`의 JSON `value`는 `roots`에 요청을 해석한 ID를 순서대로 담고 `entries`, `types`, `capabilities`에서 관련 부분만 반환한다. 서명을 읽는 데 필요한 타입 식은 기본 깊이에도 포함한다. 다음 선언으로 건너갈 때 깊이를 하나 쓴다. 잘린 타입 식에는 가까운 소유자 ID와 재조회 위치를 남긴다. `Result`의 성공 분기를 판별할 때는 리터럴과 타입 매개변수의 유효 범위를 사용한다. 문자열 `Result<...>`를 잘라 해석하거나 모든 유니온의 멤버를 무조건 합치지 않는다.

## 6. 자동 추출과 패키지 책임

### 6.1 빌드에서 한 번 추출한다

1. **공개 진입점을 정한다.** 루트와 `packages/*`의 패키지 선언, `exports`와 해당 tsconfig를 기존 발견기로 읽는다. 공개 조건과 타입 산출물을 소스 진입점에 대응시킨다. 와일드카드·조건부 경로를 정확히 해석할 수 없으면 진단한다. 디렉터리에서 발견한 모든 `export`를 공개 목록에 넣지 않는다.
2. **심볼과 경로를 분리한다.** 기존 `typescript/unstable/sync`의 프로젝트 스냅샷과 checker로 `getExportsOfModule`을 읽는다. 별칭 원본으로 동일성을 비교하되 경유한 `export type` 제한과 재수출 경로를 먼저 보존한다. 네임스페이스와 병합 선언도 같은 규칙으로 처리한다.
3. **값 쪽과 인스턴스 쪽을 각각 읽는다.** 값 타입에서 호출·공개 생성 서명, 정적 멤버와 상수를 얻는다. 선언 타입 및 반환·매개변수의 실제 타입에서는 `getPropertiesOfType`과 `getSignaturesOfType`으로 공개 멤버와 호출 규약을 얻는다. 상속된 공개 멤버는 접근 경로와 선언 출처를 구분한다. 명시적 타입이 없는 팩토리의 반환 객체도 이 단계에서 방문한다. 비공개 생성자나 타입 전용 경로는 생성 가능하다고 표시하지 않는다.
4. **타입 구조를 연결한다.** 오버로드별 공개 서명만 기록하고 구현용 서명은 제외한다. 제네릭 제약·기본값, 선택·나머지 매개변수, 리터럴, 유니온·교차 타입과 배열을 보존한다. 기본값은 안전하게 표시할 수 있는 원문만 읽고 평가하지 않는다. `Partial<Omit<...>>`처럼 조합한 타입은 checker가 계산한 유효 멤버를 함께 제공한다. 외부 라이브러리는 경계에서 멈춘다. 해석할 수 없는 조건부 타입 등은 `opaque`와 이유를 남긴다.
5. **근거가 있는 설명만 결합한다.** `@module`, JSDoc 첫 문장·본문, `@param`, `@returns`, `@deprecated`와 [기존 호출 예 추출기](../../../../packages/capability/src/examples.ts)를 재사용한다. 호출 예는 컴파일러가 수신자와 대상 심볼을 확인한 경우에만 연결한다. 동명 메서드나 문자열 일치는 근거가 아니다. 설명이 없어도 공개 선언은 조회된다.
6. **등록 정보를 결합한다.** 빌드가 이미 가진 직렬화 가능한 등록 메타데이터만 정적 문서에 담는다. 조회 시에는 호스트가 선택한 등록 집합을 같은 `Capability` 구조로 변환한다. 선택이 있으면 그 집합이 활성 범위를 결정한다. 선택하지 않은 공급자의 항목을 합집합으로 되살리지 않는다. 공급자·`use`의 일치와 명시적 공개 참조를 검증하고 연결 근거가 없으면 `targets: []`로 둔다. 이름만 같은 함수에 옵션을 붙이지 않는다.
7. **검증하고 발행한다.** 중복 경로, 해석되지 않는 로컬 참조, 끊어진 멤버·타입 키, 비공개 경로 노출을 검사한다. 순서에 의미가 없는 표만 정렬하고 서명·인자 순서는 보존한다. 스키마 검사 후에만 새 산출물로 교체한다.

엔진 모듈을 실행하거나 플러그인을 임의로 로드해서 API를 알아내지 않는다. 등록된 스키마에 범위가 있으면 그 값을 보여 준다. 예컨대 [grant 구현](../../../../packages/engine/src/gameplay/abilities/runtime.ts#L4134)의 `integer(level, 1)`은 본문에서 확인한 조건이다. 타입 `number`와 기본값 1만 보고 허용 최솟값을 만들지 않는다. 실행 순서, 효과, 비용, 부수 효과 없음, 취소 가능성도 명시된 설명·스키마가 없으면 미확인으로 둔다.

### 6.2 어느 패키지가 무엇을 아는가

| 위치 | 제안 책임 | 의존성 경계 |
| --- | --- | --- |
| `packages/capability` 빌드 진입점 | 기존 발견·추출·예제 수집을 확장한다. 새 `api-document.json`과 호환용 `functions.json`을 같은 추출 결과에서 만든다. | Node 파일 시스템과 TS compiler API 사용은 빌드 쪽으로 제한한다. 불안정한 TS API는 기존 `typescript.ts`에서 격리한다. |
| 같은 패키지의 [조회 진입점](../../../../packages/capability/src/index.ts) | 직렬화 스키마, 경로 해석, 등록 정보 결합, 목록·검색·상세 함수를 제공한다. | 문서와 질의를 받아 결과 데이터를 돌려준다. 엔진 실행, 파일 읽기, CLI 출력, TypeScript 로딩을 하지 않는다. |
| `packages/cli` | 프로젝트에 맞는 산출물을 읽고 권한을 확인한다. `selectedFeatures`를 호출하고 조회 결과를 기존 프로토콜과 텍스트로 표현한다. | CLI에서 추출기와 별도 검색 엔진을 구현하지 않는다. |
| MCP와 `packages/editor` | MCP 도구는 같은 요청 스키마와 권한을 사용한다. 에디터는 동일 ID로 자동완성, 반환 타입 이동, 정보 창을 연결한다. | CLI 텍스트를 파싱하지 않는다. 브라우저에는 직렬화한 문서 또는 조회 결과만 전달한다. |
| 엔진과 게임 | 현재 공개 선언, 등록 메타데이터, JSDoc과 실제 호출 예를 제공한다. | 문서 패키지에 의존하지 않는다. 런타임에 전체 문서나 컴파일러를 싣지 않는다. |

P0에는 기존 패키지 안에서 `resolve → filter → rank → page`와 `resolve → describe`를 순수 함수로 합성하면 충분하다. 별도 서비스나 새 패키지는 두지 않는다. CLI와 MCP가 같은 문서·선택 집합·질의를 주면 요청 ID와 표현 형식을 제외한 결과가 같아야 한다.

## 7. 산출물, 캐시와 전환

### 7.1 버전과 갱신

- **산출물** — 제안 경로는 `dist/core/api-document.json`, 공개 경로는 `everlight-engine/api-document.json`이다. 기존 `functions.json`과 독립적으로 버전을 관리한다. CLI 프로토콜 버전은 문서 형식 버전과 별개다. 호환되지 않는 구조 변경에는 `schemaVersion`을 올리고 추출 규칙 변경에는 `extractorVersion`을 올린다.
- **무결성** — `hash`를 뺀 정규화된 내용의 SHA-256을 기록한다. 생성 시각과 절대 경로는 넣지 않는다. 읽을 때 스키마, 해시와 선택한 엔진의 패키지 버전을 대조한다. 다른 버전의 CLI 내장 문서로 조용히 바꾸지 않는다. 버전과 해시만으로 미빌드 소스 변경까지 검출했다고 주장하지 않는다.
- **조회 캐시** — 장기 실행 호스트는 문서 해시로 경로·이름·역참조 표를 재사용한다. 등록 정보가 들어간 결과에는 호스트, 선택한 공급자와 버전, 옵션 스키마 지문, 권한 범위도 키에 포함한다. 선택이 바뀌면 해당 결과를 폐기한다. CLI 단발 조회에는 캐시 서버가 필요 없다.
- **증분 갱신** — P0는 전체 추출을 기준으로 삼는다. 이후 입력 파일 내용, 공개 경로, 컴파일러 설정과 버전, 추출기 버전을 키로 둔다. 바뀐 선언과 이를 참조·재수출하는 모듈을 역방향으로 무효화한다. JSDoc만 바뀌어도 검색을, 예제만 바뀌어도 해당 호출 예를 갱신한다. 설정·전역 선언·해석 경로가 바뀌거나 의존 범위가 불명확하면 전체 추출한다.
- **실패** — 임시 결과에서 두 형식의 검증을 끝낸 뒤 발행한다. 두 파일을 동시에 전환할 수 없는 환경은 같은 세대의 파일을 별도 위치에 준비하고 세대 포인터를 교체한다. 실패한 빌드는 실패로 보고하고 마지막 유효 결과를 보존한다. 이전 캐시를 최신이라고 표시하지 않는다.

### 7.2 기존 명령을 쓰는 사람에게 생기는 변화

| 기존 계약 | 전환 방법 |
| --- | --- |
| `get functions`, `get function --module composition` | 기존 모듈 개수, 함수 범위, 반환 타입별 그룹, 설명이 없는 항목과 정렬 규칙을 호환 출력으로 보존한다. 새 인스턴스 메서드는 `api`에서 먼저 제공한다. |
| `find function`, `describe function spawn,despawn` | 기존 점수·타입 필터·별칭·쉼표 조회·부분 성공·`function.*` 오류와 JSON 필드를 보존한다. 새 검색 순위와 모호성 규칙은 `api`에만 적용한다. |
| `get capabilities`, `find capability --query traveller`, `describe capability traveller --plugins <파일>` | 호스트 선택, 권한, ID 배열, `{ id, options }`와 `capability.missing`을 유지한다. 정적 문서가 없어도 기존 등록 조회는 작동한다. |
| `everlight-engine/functions.json`, `build:functions`, 공개 API 분류 검사 | 기존 경로와 v1 스키마를 유지한다. [공개 표면 검사](../../../../packages/capability/src/surface.ts)에서 쓰는 값·타입 이름 집합을 회귀 검사한다. |

먼저 같은 입력에서 두 산출물을 비교하고 구 명령은 기존 로더로 계속 제공한다. 비교가 통과한 뒤 공통 IR에서 만든 호환 출력을 사용한다. 구 엔진에 v1만 있으면 구 명령을 유지하고 `api`에는 필요한 엔진 버전을 안내한다. v1에서 누락된 메서드를 빈 결과로 합성하지 않는다. 신규 가이드와 도구 예시는 동등성이 확인된 뒤 `api` 우선으로 옮긴다. 구 명령 제거는 이 제안의 범위에 없다.

## 8. 검증 계획과 단계별 수용 기준

### 8.1 테스트 매트릭스

아래 항목은 구현 후 수행할 검사다. 작은 패키지 fixture의 기대값, 공개 경로만 사용하는 소비자 코드의 TypeScript 검사, 실제 CLI 프로세스의 출력과 종료값을 서로 대조한다.

| 대상 | 입력 또는 변화 | 통과 조건 |
| --- | --- | --- |
| 공개 경계 | 직접 공개, 별칭, `export *`, `export type`, 내부 전용 타입, 비공개 멤버 | 같은 대상은 한 번만 검색된다. 허용된 경로에서만 값·타입을 사용할 수 있다. 숨긴 이름의 import와 생성은 소비자 타입 검사에서 실패한다. |
| 인스턴스와 정적 멤버 | 타입 전용 클래스, 동명 정적·인스턴스 메서드, 추론한 반환 객체, 상속 멤버 | 수신자별 ID가 구별되고 반환 객체의 공개 메서드까지 상세 조회된다. 비공개 생성자는 나오지 않는다. |
| 선언 종류와 서명 | 네임스페이스, 상수, 인터페이스, 호출 가능한 프로퍼티, 오버로드, 제약·기본 타입, 선택·나머지 인자 | 종류 필터별 기대 집합과 서명 순서가 맞는다. 내부 구현 서명은 없다. 잘못된 제네릭 인자는 타입 검사에서 실패한다. |
| 중첩 형태 | `CastSpec.triggers`, 판별 유니온, `ResultBase & (…)`, 재귀 타입과 상호 참조 | 생략 가능한 필드와 필수 분기를 구분한다. `GameplayEvent`에서 `tag`를 빼면 타입 검사에 실패한다. 순환이 있어도 직렬화·조회가 끝난다. |
| DESK WAR | `createSystem → grant → revoke`, `readGrants`와 `GrantOptions` | 4.2의 예가 공개 import만으로 컴파일된다. `granted` 자체 또는 다른 종류의 핸들을 넘긴 반례는 실패한다. |
| 의미와 출처 | 설명 없는 API, 동명 메서드 두 개, 등록만 된 `traveller`, 잘못된 플러그인 선택 | 설명과 제약을 지어내지 않는다. 호출 예가 섞이지 않고 등록 스키마와 권한 오류가 원본과 일치한다. |
| 검색과 프로토콜 | `grant`, `scene`, 없는 이름, 중복 별칭, 빈 페이지, 범위 오류 | 정확한 이름이 첫 순위다. 페이지 합집합이 전체 정렬과 같고 중복이 없다. 텍스트·JSON·오류 코드·종료값이 4장과 일치한다. |
| 재현성과 갱신 | 경로 이동, 주석·예제·재수출 변경, 순환 의존, 손상 파일과 발행 중 실패 | 공개 경로가 같으면 ID가 유지된다. 증분 결과와 같은 입력의 전체 추출 해시가 같다. 실패 시 직전 유효본이 남는다. |
| 호환과 재사용 | 이전 v1만 설치한 프로젝트, 신·구 명령, MCP와 에디터의 동일 질의 | 기존 스냅샷과 공개 표면 검사가 통과한다. 새 소비자들은 같은 ID·순서·진단을 얻는다. 조회 과정에 compiler API가 로드되지 않는다. |

### 8.2 우선순위

**P0 — 반환 객체에서 다음 호출까지.** 공개 경로, 별칭과 타입 전용 경계, 8개 선언 종류, 인스턴스·정적 멤버, 서명과 구조화된 타입 참조, 등록 메타데이터 결합, 세 동사와 두 출력 형식을 전체 추출로 제공한다. DESK WAR의 세 누락 이름이 모두 정확히 조회돼야 한다. `grant` 검색 첫 결과, 성공 값에서 `revoke`로 이어지는 양성·음성 타입 검사, `CastSpec.triggers` 탐색, 재귀 종료, 구 명령 회귀가 모두 통과해야 한다. **인스턴스 메서드를 후속 단계로 미루지 않는다.**

**P1 — 갱신과 전환.** 증분·전체 추출의 동일성, 실패 복구, 이전 패키지 호환과 실제 배포 파일 해석을 검증한다. 기존 `npm run test:functions`와 CLI 회귀 검사에 양쪽 산출물 비교를 추가한다. 같은 머신·버전·입력에서 전체 및 단일 변경 빌드 시간, 산출물 바이트, 첫 조회와 반복 조회 시간을 나눠 기록한다. 비용이 줄었다는 결론은 반복 측정 뒤에만 낸다.

**P2 — 소비자와 실제 작업 검증.** MCP와 에디터에서 같은 조회 계약을 사용한다. 동일한 공개 패키지와 과제를 주고 기존 도구와 새 도구를 독립 세션에서 비교한다. 소스 열람 횟수, 명령 횟수, 응답 바이트, 타입 검사와 게임 테스트 통과 여부를 기록한다. DESK WAR의 부여·회수와 이벤트 선언 두 과제 모두 엔진 소스 열람 0회로 통과하고, 새 소비자의 ID와 진단이 CLI와 일치해야 한다. [기존 평가](../README.md#함수-조회와-평가)에서 확정하지 못한 토큰 절감은 별도로 측정한다.

## 9. 비목표와 리스크

게임의 공개 API 개편, 런타임 디스패치 변경, 소스 전문 검색, 자연어 의미 추론, 범용 타입 검사기 재구현, 새 문서 사이트와 수동 API 등록부는 범위 밖이다. 각각의 함수·타입·메서드마다 사람이 관계표나 Markdown을 갱신하는 절차도 추가하지 않는다.

| 위험 | 대응 |
| --- | --- |
| TS의 불안정한 API나 추론 표기가 바뀐다. | 버전별 어댑터 검사와 공개 소비자 컴파일을 함께 실행한다. 출력 문자열만으로 타입을 복원하지 않는다. |
| 거대한 타입과 순환으로 응답이 커진다. | 타입 표를 공유하고 기본 응답은 직접 관계만 보인다. 생략은 표시하고 재조회 ID를 제공한다. |
| 등록 기능과 공개 심볼을 잘못 연결한다. | 공급자와 명시적 참조를 요구한다. 연결되지 않은 기능도 독립적으로 검색 가능하게 둔다. |
| 경로가 사라지거나 일부 타입을 해석할 수 없다. | 공개 경로 변화는 비교 결과로 알린다. 필수 로컬 연결이 끊기면 빌드를 실패시키고 외부·불투명 타입은 이유와 함께 남긴다. |
| 타입이 맞는 호출을 실행 성공으로 오해한다. | 타입 검사와 런타임 검사를 분리한다. 핸들 소유권, 이벤트 발생, 색상 버퍼 상태처럼 세션에 의존하는 조건은 해당 게임 테스트에서 확인한다. |
