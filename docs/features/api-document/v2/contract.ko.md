# API Document v2 · 예제에서 합성 근거까지

**02 Max 통합 설계 · 2026-12-27**　[03 구현 요청](prompt.ko.md#implementation) · [01 반례](analysis.ko.md) · [진행 기록](progress.ko.md) · [인수 시험 14개](#acceptance)

**`waterScene` 안에는 `terrain()` 호출이 있다. `calm`의 계획에는 `terrain.draw`가 없다.** 두 사실을 모두 보존한다. 첫째는 코드 위치로, 둘째는 입력을 고정한 컴파일 기록으로 답한다. 에이전트가 검은 모래를 요청받으면 `calm`을 출발점으로 발견하고, `ground`를 준 해안과 비교해 무엇을 추가할지 결정할 수 있어야 한다.

| 질문 | 계약에서 읽을 곳 | 답을 만드는 주체 |
| --- | --- | --- |
| 왜 이 조합을 쓰고 무엇을 바꿀까? | [P0 원본과 발행](#authoring) | 예제 작성자와 가이드 작성자 |
| 이 API를 어디서 어떻게 불렀나? | [P1 관계와 식별자](#model) · [조회](#query) · [호환성](#publish) | TypeScript 검사기, 색인 생성기와 기존 CLI |
| 어느 입력에서 어디까지 확인했나? | [P2 관측과 수명](#evidence) | 별도 렌더링·게임 검사기 |
| 이 정보가 처음 보는 작업에 도움이 됐나? | [평가와 예산](#evaluation) · [통합 순서](#integration) | 독립 채점자와 호스트 |

이 문서는 [제안서](proposal.ko.md)의 선택지를 03의 구현 기준으로 좁힌다. **현재 동작**은 [01의 대조 자료](baseline.json)에 있다. 아래 새 파일, 형식 3, 명령과 응답은 모두 **03에서 구현하고 검사할 사양**이다. 02에서 제품을 바꾸거나 실측하지 않았다. 의도 해석, 조합 선택과 미술 판단은 작업 에이전트와 창작자가 맡는다.

<a id="authoring"></a>

## P0 · 기존 명령으로 한 조합을 끝까지 찾아간다

### 실행 원본

`examples/` 아래 다음 **8개 진입점**만 첫 발행 대상으로 고정한다. ID는 예제 단위다. 같은 장면에 옵션을 바꿔 넣거나 같은 도우미를 여러 장면이 공유해도 새 예제를 복제하지 않는다.

| 예제 ID | 진입 원본과 내보내기 | 책임 |
| --- | --- | --- |
| `rendering/terrain/valley` | [valley.scene.ts](../../../../examples/rendering/terrain/valley.scene.ts) · default | [range.ts](../../../../examples/rendering/terrain/range.ts#L36)의 모듈 초기화에서 만드는 지형 문서와 재질 |
| `rendering/sky/sunset`, `rendering/sky/storm`, `rendering/sky/alien` | [sunset](../../../../examples/rendering/sky/sunset.scene.ts), [storm](../../../../examples/rendering/sky/storm.scene.ts), [alien](../../../../examples/rendering/sky/alien.scene.ts) · 각각 default | 같은 [skyScene](../../../../examples/rendering/sky/stage.ts#L87)에서 서로 다른 구름 입력과 긴 호출 대조 |
| `rendering/water/calm` | [calm.scene.ts](../../../../examples/rendering/water/calm.scene.ts) · default | 직접 `waterShading()`을 호출한다. `ground`와 `sky`를 생략한 원본을 보존한다. |
| `rendering/water/shore` | 신규 `examples/rendering/water/shore.scene.ts` · default | `makeShore({ ground: true, resolve: 'temporal' })` 한 선언으로 기본 장면을 내보낸다. |
| `passage` | [passage/scene.ts](../../../../examples/passage/scene.ts#L181) · `plan` | 전용 출력 경로를 유지한다. 실패 변형은 검사기에서만 조립한다. |
| `deskwar/gather` | [deskwar/battle.ts](../../../../examples/deskwar/battle.ts#L40) · `battle` | 능력의 진입·체류·이탈, [선언](../../../../examples/deskwar/arsenal.ts#L225)의 반복 지급과 기본 수입을 나눠 확인한다. |

신규 `examples/rendering/water/shore.ts`에서 `makeShore(options: { ground: boolean, resolve: 'bilinear' | 'temporal' }): RenderScene`과 `shoreInput(ground: boolean): Stage`만 내보낸다. [초안의 시험값](shore.ko.md#L26)을 옮긴다. 검은 모래 재질과 경사면은 여기에 둔다. `false`이면 `ground` 프로퍼티를 생략한다. `sky`에는 구름층·그림자·시야·돔만, `water`에는 파도·메시·거품·셰이딩을 넣는다.

- [waterScene](../../../../examples/rendering/water/stage.ts#L72)이 프레임, 표면, 물리 기반 직접광과 간접광, 대기, 지형 분기·호스트, 그림자, 수면 반사, 기본 보간과 출력을 계속 소유한다. 완성된 하늘 장면을 통째로 더하면 슬롯과 대기가 중복된다.
- `base = waterScene(shoreInput(options.ground))`를 한 번 만든다. `bilinear`이면 그대로 반환한다. `temporal`이면 `render.define('shore', base.document, render.remove('resolve.bilinear', 'feature'), temporalResolve())`로 만든 문서만 교체한다. `world`, `modules`, `camera`, `size`를 보존한다. [교체 시험](../../../../packages/rendering/tests/gpu/temporal.world.ts#L151)을 대조한다.
- 지금 있는 장면, Passage 셰이더와 DESK WAR 게임 규칙을 고치지 않는다. 다른 입력을 만들기 위해 공개 엔진 함수, 런타임 분기나 새 렌더러를 추가하지 않는다.

### 사람이 쓰는 양과 자동으로 얻는 양

| 원본 | 직접 쓰는 최소 정보 | 한 번 생성하는 정보 |
| --- | --- | --- |
| 예제와 `examples/catalog.json` | 발행할 프로젝트와 파일, 비표준 진입 이름·고정 ID, 이름 붙일 입력 차이 | 경로 기반 ID, 모듈 설명, 호출·선언 위치, 가져온 경로, 인자와 분기 단서 |
| 공개 패키지 | 기존 export, 타입, JSDoc, 명시한 기본값 | [기존 추출기](../../../../packages/capability/src/extract.ts)의 서명·관련 타입·정식 경로와 별칭 |
| `docs/guides` | 선택 이유와 실패 복구, 안정된 절 키, 필요한 동의어·예제 참조, 추출되지 않는 공개 경로 | 제목·요약·목차·숫자 절 주소, 코드에서 확인한 언급과 역참조 |
| 검증 작업 | 신뢰할 검사 ID, 고정 입력과 기대 조건 | 입력 지문, 실제 진단·계획·제출·지급 기록, 판정, 원자료 참조 |

목록이 필요한 이유는 [기본 프로젝트와 예제 파일이 하나도 겹치지 않았고](analysis.ko.md#symbols) 같은 폴더에 게임·도구·시험이 섞여 있기 때문이다. 디렉터리 전체를 자동 공개하거나 함수 목록을 사람이 반복해 적지 않는다. 아래가 **첫 목록 전체**다. P0에서 파일을 준비하고 P1부터 빌드가 읽는다. 경로는 저장소 기준, `file`만 해당 `project`의 디렉터리 기준이다.

```json
{
  "version": 1,
  "projects": [
    {
      "project": "examples/rendering/tsconfig.json",
      "entries": [
        {"file":"terrain/valley.scene.ts"},
        {"file":"sky/sunset.scene.ts"},
        {"file":"sky/storm.scene.ts"},
        {"file":"sky/alien.scene.ts"},
        {"file":"water/calm.scene.ts"},
        {"file":"water/shore.scene.ts","variants":["base","open","both"]}
      ]
    },
    {"project":"examples/passage/tsconfig.json","entries":[
      {"file":"scene.ts","id":"passage","export":"plan","variants":["temporal","frame-temporal"]}
    ]},
    {"project":"examples/deskwar/tsconfig.json","entries":[
      {"file":"battle.ts","id":"deskwar/gather","export":"battle","variants":["idle"]}
    ]}
  ]
}
```

`version`, `projects`, `project`, `entries`, `file` 필수. 나머지 세 필드만 선택이다. `*.scene.ts`는 `examples/`와 확장자 `.scene.ts`를 떼고 `default` export를 쓴다. 그 외에는 `id`와 `export`가 필수다. 경로를 옮길 때 이전 ID를 명시한다. 각 항목에 `default` 변형이 자동으로 하나 생기며 `variants`에 중복해 적지 않는다. 변형명은 [검사 입력](#cases)과 연결하는 키다. 임의 모듈·명령 실행 권한을 주지 않는다. 요약은 진입 모듈 첫 설명 문장 → 내보내기 JSDoc 첫 문장 → ID 순이다.

### 정식 가이드와 인용

[가이드 목차](../../../guides/README.md)에 `렌더링` 주제로 `rendering/shore.ko.md` 한 편을 연결한다. [초안](shore.ko.md)과 [실험](verification.ko.md)은 기록으로 보존한다. 정식 글은 시작 장면, 추가·유지·교체할 것, 세 진단과 근거 한계를 설명한다. [게임플레이 글의 기존 Gather 절](../../../guides/gameplay/gameplay.ko.md#L91)에 `채집`, 조건부 부여, 반복 지급, 이탈 후 이전 핸들과 재진입을 보완한다. 기존 실행 블록은 유지한다. 단일 [Everlight Skill](../../engine-skills/proposal.ko.md)에서는 조회 순서만 안내한다. 이번 작업에서 Skill을 새로 만들지 않는다.

| 영구 절 참조 | 연결할 예제와 역할 | 반드시 찾을 말 또는 이름 |
| --- | --- | --- |
| `rendering/shore#ground` | `rendering/terrain/valley`, `rendering/water/shore` · 격자와 재질, 기본 직접광 | 검은 모래, `terrain`, `deferredLighting` |
| `rendering/shore#water` | `rendering/water/calm`, `rendering/sky/sunset`, `rendering/water/shore` · 선택 입력 | 체적 구름, `cloudLayer`, `waterShading` |
| `rendering/shore#resolve` | `rendering/water/shore`, `passage` · 보간 교체와 세 진단 | 시간축 렌더링, 시간축 복원, TAA, `temporalResolve` |
| `rendering/shore#inspect` | `rendering/water/shore` · 계획과 제출의 차이 | 패스 `terrain.draw`. `terrain()`의 호출 근거로 쓰지 않는다. |
| `gameplay/gameplay#gather` | `deskwar/gather` · 보유와 지급 | 채집, Gather, `AbilitySystem`의 `readGrants`, `grant`, `revoke` |

절 제목 바로 아래 첫 비공백 줄에 한 줄 JSON 주석을 둔다. `key`는 필수이고 나머지 배열은 생략하면 비어 있다. 가이드 ID와 제목은 파일 경로와 H1에서 가져온다. 다음은 두 절에서 각각 쓸 예다.

```md
<!-- everlight {"key":"resolve","keywords":["시간축 복원","TAA"],"exampleRefs":["rendering/water/shore","passage"]} -->
<!-- everlight {"key":"gather","exampleRefs":["deskwar/gather"],"apiRefs":["everlight-engine/gameplay#AbilitySystem.readGrants@instance","everlight-engine/gameplay#AbilitySystem.grant@instance","everlight-engine/gameplay#AbilitySystem.revoke@instance"]} -->
```

1. `apiRefs`는 [지역 변수의 타입을 현재 문서 파서가 추론하지 못하는 경우](analysis.ko.md#gameplay)처럼 자동 연결이 부족할 때만 쓴다. Q2 다섯 이름은 해당 절에 실제 import와 사용을 넣어 **형식 2에서도** 돌아갈 수 있게 한다. `terrain`·`deferredLighting`은 초안처럼 별도 계약 조회 블록에서 확인한다. 전체 구성 복사는 금한다.
2. 실행 원본에서 발췌한 코드 펜스 바로 위에 `<!-- excerpt {"file":"examples/rendering/water/calm.scene.ts","from":12,"to":28} -->`처럼 한 줄로 표시한다. 1부터 시작해 양끝을 포함한다. 발췌는 CRLF를 LF로 바꾸고 마지막 개행 한 개만 제외해 원문과 대조한다. 범위 이탈, 역순, 경로 이탈, 공백 포함 본문 불일치 시 그 문서의 파일·행과 원본 범위를 보고한다. 독립 조회용 블록은 [시작 안내 시험](../../../../tests/start-guide.test.ts)처럼 지정한 시험에서만 실행한다.
3. P0는 현행 파서와 `schemaVersion=2`를 유지한다. 주석은 원문에 남아도 본문만으로 Q1·Q2를 통과해야 한다. P1은 코드 펜스 밖에서만 이 두 주석을 인식해 표시 본문과 검색어에서 제거하고 원래 파일의 행 번호를 유지한다. 형식 오류·알 수 없는 필드는 발행 오류다. `README`, `studies`, 피처 문서와 시험 파일은 [기존 경계](../../../../packages/capability/src/guides.ts#L7)를 따른다. Studio를 설명하는 기존 글은 검색에 남겨도 발행 예제로 승격하지 않는다.

<a id="model"></a>

## P1 · 어느 선언에서 어떤 관계를 얻었는가

### 주소와 동일성

| 대상 | 정식 주소 예 | 규칙 |
| --- | --- | --- |
| 공개 API | `@everlight/rendering/features#terrain`, `everlight-engine/gameplay#AbilitySystem.grant@instance` | [기존 ID와 별칭](../../../../packages/capability/src/api.ts#L44)을 사용한다. `@everlight/rendering#render.define`은 `@everlight/rendering#define`의 별칭이다. 실제 사용 경로와 정식 ID를 함께 둔다. 정적 메서드와 클래스 인스턴스는 구분한다. |
| 예제와 변형 | `rendering/water/calm`, `rendering/water/shore@base` | 목록 단위는 예제다. 상세에서 생략한 변형은 `default`다. 변형은 같은 예제 안에서만 유일하다. 버전과 해시는 주소 바깥에 둔다. |
| 가이드와 절 | `rendering/shore#resolve` | 영구 참조는 전체 경로와 절 키다. `rendering/shore#4`는 해당 빌드에서 계산한 표시 주소다. 삽입·재정렬 시 키를 유지한다. 키 없는 구문서에는 숫자 주소만 남기고 영구 참조 대상으로 받지 않는다. |
| 예제 안의 선언 | `examples/rendering/water/stage.ts#waterScene` | 모듈 최상위 이름은 파일과 export 이름으로 식별한다. 내부 범위는 어휘 경로와 선언 시작 위치를 붙여 동일 파일의 동명을 구분한다. 다른 빌드에 저장하는 공개 주소로 쓰지 않는다. |
| 기능·패스·자원 | `feature:resolve.temporal`, `pass:temporal.prepare`, `resource:scene.color` | 검사 결과 안에서만 `kind`와 원래 ID의 쌍으로 보존한다. 정확한 범위는 예제·변형·계획 지문이다. `pass:terrain.draw`와 공개 함수 사이에 이름으로 링크를 만들지 않는다. |

신규 예제 ID는 `/`로 나눈 소문자 ASCII 조각, 조각·절 키·변형 이름의 문법은 `[a-z][a-z0-9-]*`다. 기존 API·가이드 이름 규칙은 유지한다. 신규 파일 참조는 저장소 상대 POSIX 경로, UTF-8 NFC로 고정한다. 절대 경로, 빈 조각, `.`·`..`, 역슬래시, 링크를 거쳐 허용된 트리를 벗어나는 경로, 정규화·대소문자 충돌은 빌드 오류다.

### 형식 3의 단일 원본

[기존 엄격한 스키마](../../../../packages/capability/src/schema.ts)의 API 표와 작은 `examples` 발췌 필드는 유지한다. 새 **최상위** 필드는 `catalog` 하나다. 아래는 저장할 필드의 논리 타입이다. `Check`는 [P2](#evidence)에서 정의한다. 같은 파일의 같은 호출은 한 번 저장한다. 항목별 분기 해석은 `routes`에 남긴다.

```ts
type At = { file: string, line: number, column: number }
type Target = { kind: 'api', id: string, via: string }
            | { kind: 'local', id: string, declaration: At }
            | { kind: 'unknown', name: string, reason: string }
type Site = {
  at: At, owner: string, target: Target,
  guards: { at: At, expression: string, branch: 'then' | 'else' }[]
}
type Route = {
  site: number, through: number[], state: 'candidate' | 'excluded' | 'unknown',
  inputs: { key: string, state: 'present' | 'omitted' | 'unknown' }[]
}
type Entry = {
  id: string, project: string, entry: string, export: string, summary: string,
  variants: string[], routes: Route[], incomplete: At[]
}
type Catalog = { entries: Entry[], sites: Site[], checks: Check[] }
type SectionLinks = {
  key?: string, keywords: string[], exampleRefs: string[],
  mentions: { api: string, basis: 'explicit' | 'import', at: At }[]
}
```

- `At`의 행·열은 1부터 시작하며 열은 UTF-16 코드 단위다. `sites`는 파일·행·열 순으로 정렬해 **0부터** 번호를 매긴다. `through`는 진입점에서 거친 로컬 호출의 번호 순서다. 같은 호출을 공유하는 두 예제에서 `site`는 같고 `through`와 입력은 다를 수 있다. 번호는 이 색인 안에서만 사용한다. CLI에서는 원본 경로와 기호로 펼친다.
- `guides[].sections[].links`에 `SectionLinks`를 붙인다. `uses`는 기존 검색 호환용 파생 목록이다. 절의 `exampleRefs`에는 변형 접미사가 없는 전체 ID만 쓴다. `mentions`는 공개 경로를 소개하는 근거다. `calls`를 만들거나 검사 통과에 쓰지 않는다.
- **정방향만 저장**한다. `guide → example`, `guide → api`, `entry → route → site → target`, `check → example@variant`를 읽어 역방향을 투영한다. API를 언급한 가이드에 예제가 연결돼 있어도 그 예제가 API를 불렀다는 관계를 추론하지 않는다. 같은 위치·같은 경로만 중복 제거한다. 항목·참조 집합은 ID 순, 경로는 위치 순, 시계열과 호출 순서는 원래 순서를 보존한다.
- `catalog`가 비어도 세 배열은 존재한다. 목록이 없는 소규모 테스트 프로젝트는 빈 목록을 생성한다. 저장소의 정식 발행과 평가 사본 준비는 위 8개와 필수 참조가 없으면 실패한다. 미검증 예제는 삭제하지 않는다.

### 수집 순서와 판단 한계

1. [기존 패키지 발견](../../../../packages/capability/src/workspace.ts#L64)과 [공개 추출](../../../../packages/capability/src/compile.ts#L55)을 먼저 실행한다. 클래스 멤버의 공개 ID는 `type.paths`에서 얻는다. `type.id`의 내부 파일 경로나 TS 스냅샷의 심볼 번호는 공개 ID가 아니다. 기존 테스트 발췌는 그대로 유지한다.
2. 목록의 각 TS 프로젝트를 별도 스냅샷으로 연다. [렌더링](../../../../examples/rendering/tsconfig.json)과 이를 상속한 [Passage](../../../../examples/passage/tsconfig.json)는 그 프로젝트의 `paths`를 쓴다. DESK WAR는 [자체 설정](../../../../examples/deskwar/tsconfig.json)을 상속하는 **분석 전용 임시 설정**에서 기존 경로의 절대 해석을 보존하고 `everlight-engine/composition`과 `everlight-engine/gameplay`만 현재 공개 모듈의 `source`로 연결한다. 검사도 같은 소스 해석을 사용한다. 서로 다른 설치본의 `.d.ts`를 이름으로 연결하지 않는다. 이 작업으로 배포본 호환을 입증하지 않는다.
3. 진입 export의 초기화식, 도달한 로컬 함수 본문, 참조한 상수 초기화식, 그 안의 중첩 콜백·반환 메서드를 분석한다. 지역 import와 재노출은 선택한 프로젝트 안에서만 따라간다. 단지 같은 파일에 있는 이웃 함수와 테스트는 제외한다. 예를 들어 `rangeScene`이 읽는 최상위 `document`의 `terrain()`도 포함한다. 재귀는 현재 경로의 같은 선언에서 순환을 끊고 `incomplete`에 위치를 남긴다. 다른 진입점의 같은 선언은 다시 연결한다.
4. [기존 호출 수집](../../../../packages/capability/src/examples.ts#L74)의 심볼 확인을 분리해 `CallExpression`·`NewExpression`을 모은다. 명시적 import 별칭, namespace와 재노출을 원 선언으로 풀고, 소유 타입·멤버와 선언 범위를 확인한다. `render.define`은 [객체 축약 속성](../../../../packages/rendering/src/render.ts#L38)까지 가므로, 실제 import한 공개 객체와 그 멤버 경로가 별칭 표의 한 선언으로 수렴하는지도 확인한다. 경로나 기호가 다르면 같은 이름만으로 연결하지 않는다. 로컬 선언은 `local`, 동적 속성·불명확한 수신자는 `unknown`과 위치를 남긴다. 엔진 밖 일반 라이브러리 호출은 공개 대상에서 제외한다.
5. [길이·중복·개수 제한](../../../../packages/capability/src/examples.ts#L144) **전에** 모든 확인된 위치를 보존한다. 기존 `describe api.items[].examples`만 최대 160자·2건을 따른다. 긴 호출 전문은 저장하지 않는다. `Site`와 `Route`에서 세 번째 호출, 같은 코드의 다른 위치와 166자 구름 호출이 모두 복원돼야 한다.
6. 조건문·삼항식·단락 평가의 분기와 위치를 보존한다. 일차 해석은 지역 불변 리터럴, 객체의 확정 키·구조 분해와 기본값, 불리언과 리터럴 동등 비교, 인자 전달까지다. 단일 객체 인자는 받는 타입의 선택 키와 대조한다. 알 수 없는 전개·계산 키·함수 결과·재할당 때문에 값이 달라질 수 있으면 해당 키는 `unknown`이다. `omitted`는 닫힌 객체에 키가 없을 때만 쓴다. `present`는 키 존재만 말한다. `undefined`, `null`과 생략을 합치지 않는다.
7. 경로 안의 조건 하나라도 확실히 막히면 그 **경로**는 `excluded`, 차단이 없고 판정할 수 없는 조건이 남으면 `unknown`, 그 외에는 `candidate`다. 콜백·메서드의 호출 시각도 모르면 `unknown`이다. 이 상태는 진입 소스의 정적 사실이다. 변형 검사기의 수정이나 실행 결과로 덮어쓰지 않는다. 반대로 계획에서 빠진 패스만 보고 소스에 호출이 없다고 표시하지 않는다.

[문서 파서](../../../../packages/capability/src/guides.ts#L80)는 형식 3에서 절별 코드 펜스의 import와 식별자 사용을 우선한다. 앞 절의 import는 같은 로컬 이름이 문서 전체에서 한 경로로만 해석되고 가려지지 않을 때만 잇는다. 인라인 코드는 완전한 공개 기호만 인정한다. 문자열 값, 주석, 객체 키, import 선언 자체와 이름 앞부분으로의 후퇴는 제외한다. 명시 참조를 먼저 검사하고 같은 API의 자동 언급과 겹치면 명시 근거를 우선한다. `clip.grant`는 `apiRefs`로, `'apply'`와 `effect:`는 언급 없음으로, `terrain.draw`는 패스 표기로 남는다. 구문을 해석하지 못한 자동 후보는 경고로 남기고 명시 참조 오류는 발행을 막는다.

<a id="query"></a>

## P1 · 조회 계약

[기존 CLI 리소스](../../../../packages/cli/src/api.ts)와 [등록부](../../../../packages/cli/src/registry.ts#L41)를 쓴다. `kind=example`, 별칭 `examples`, `effect=read`, `permissions=['read']`다. [프로토콜 1](../../../../packages/cli/src/protocol.ts#L40)의 명령·성공·실패 봉투를 유지한다. 입력과 결과는 엄격한 Zod 객체로 검사한다. 아래 예시는 저장소 루트 기준이다.

| 명령 | 인자 | `value` |
| --- | --- | --- |
| `get example` | `--module`과 페이지 선택 | `{index,total,offset,items}`. 한 행은 `{id,summary,variants}`다. |
| `find example [query]` | 위치 검색어, `--api`, `--module` 중 하나 이상과 페이지 선택 | 같은 페이지 구조. 행마다 `matchedBy`를 추가한다. API 필터가 있으면 `callCount`와 첫 `call`도 붙인다. |
| `describe example <id[@variant],…>` | ID 필수. 명령 전체 ID 길이는 현행 최대 256자. | `{index,items,missing?,ambiguous?}`. 각 행은 요청 변형과 소스 경로, 직접·간접 호출, 입력 단서, 절과 검사까지 보여 준다. |

- **필터** — `--module`은 완전 경로 우선, 유일한 `/접미사`를 허용한다. `--api`는 공개 호출 대상 하나다. [기존 이름 해석](../../../../packages/capability/src/api.ts#L263)의 정식 ID·별칭·메서드 후보를 사용하되 필터에서는 여러 정식 대상 중 하나를 임의 선택하지 않는다. 같은 대상의 별칭들은 한 후보로 접는다. 둘 다 주면 같은 선언이 그 모듈로도 공개돼야 한다. 적용 순서는 모듈 해석 → API 해석 → 확인된 호출 경로가 있는 예제 → 검색어다.
- **집계** — 모듈이나 API로 찾을 때 `candidate/excluded/unknown` 경로를 모두 포함한다. 단, `target.kind='api'`만 센다. `unknown` 대상과 문서 언급은 제외한다. 결과는 예제 ID당 한 행, `callCount`는 서로 다른 소스 위치 수다. `call`은 파일·행·열, 경유 경로 순으로 첫 근거다. `--api …#terrain`에 `calm`이 나와도 `excluded`가 함께 보인다.
- **검색** — `query`를 NFC로 정규화하고 양끝 공백을 제거한다. [words·weigh·rank](../../../../packages/capability/src/query.ts#L123)를 사용한다. 예제 ID 10, 호출한 공개 이름과 별칭 8, 연결 절의 키워드 6, 구성 함수명 5, 요약과 연결 절 제목 4 순으로 가중치를 준다. 점수가 있는 후보만 남기고 정확한 전체 ID 일치 → 정확한 이름·키워드 일치 → 점수 내림차순 → 예제 ID 오름차순으로 정렬한다. `matchedBy`는 `module, api, id, keyword, helper, summary, title` 중 일치한 필드를 이 순서로 반환한다. 가이드 검색에는 기존 가중치에 절 키워드 8을 더한다. 키워드가 공개 이름의 별칭이 되지는 않는다.
- **페이지** — `get`과 검색어 없는 `find`는 ID 오름차순이다. 정렬은 NFC UTF-8 바이트 순이다. `limit=10`, 범위 1~100, `offset=0` 이상 안전한 정수다. 필터·중복 제거·정렬 후 자른다. `total`은 자르기 전 수다. 끝 이후에도 요청한 offset과 전체 수, 빈 배열을 반환한다. 페이지를 합칠 때 `index.fileHash`가 바뀌면 첫 페이지부터 다시 조회한다.
- **상세** — 쉼표로 나눠 공백을 제거하고 전체 ID 우선, 유일한 경로 접미사만 축약으로 받는다. 요청 순서를 보존하고 같은 `(id,variant)`는 처음 한 번만 반환한다. 빈 조각은 거부한다. `variants`는 기본값을 먼저 두고 나머지는 이름순이다. `calls`에는 경로별로 `{api,via,at,through,guards,state}`를 둔다. `api`는 정식 ID이고 `via`는 실제 사용한 공개 별칭 또는 정식 ID다. `through`의 각 항목은 `{id,at,declaration}`이다. `inputs`는 구성 함수별 `{owner,key,state}`다. 같은 경로에서 같은 키의 판단이 충돌하면 `unknown`으로 둔다. 해결하지 못한 위치는 `incomplete`에 남긴다. `checks`는 선택한 변형만 포함한다. 기본 소스의 분기와 다른 변형의 계획을 한 상태로 합치지 않는다.
- **표시** — 텍스트와 JSON은 같은 조회 결과를 사용한다. 텍스트에도 ID, 위치, 경유·분기, 누락과 후보, 검사 범위·유효성, 출처와 페이지를 남긴다. 원본 전체, 셰이더, 명령 실행 결과 전문을 자동 출력하지 않는다.

### 03의 요청과 예상 응답

아래 셸 블록은 03 완료 후의 인수 시험이다. 기존 형식 2와 현재 CLI에서는 `example`이 [미등록](baseline.json#L176)이다.

```sh
node --import tsx packages/cli/src/main.ts get example --module @everlight/rendering/features
node --import tsx packages/cli/src/main.ts find example --api '@everlight/rendering/features#waterShading' --limit 1 --offset 0 --json
node --import tsx packages/cli/src/main.ts describe example rendering/water/calm --json
node --import tsx packages/cli/src/main.ts describe guide rendering/shore
node --import tsx packages/cli/src/main.ts describe guide 'rendering/shore#resolve' --json
node --import tsx packages/cli/src/main.ts describe api temporalResolve --module @everlight/rendering/features --json
```

첫 명령은 목록 8개 중 렌더링 기능을 실제로 부르는 6개를 `sky/alien → sky/storm → sky/sunset → terrain/valley → water/calm → water/shore` 순서로 보여 준다. 모두 `rendering/`으로 시작한다. 두 번째 명령을 [명령 스키마](../../../../packages/cli/src/protocol.ts#L40)로 나타내면 다음과 같다.

```json
{
  "protocolVersion":"1","requestId":"q-water","verb":"find",
  "resource":{"kind":"example"},
  "arguments":{"api":"@everlight/rendering/features#waterShading","limit":1,"offset":0},
  "context":{"project":".","mode":"headless"}
}
```

이하 JSON은 **예상 응답에서 시험이 비교할 필드만 투영한 값**이다. 두 번째 페이지의 `offset=1`에서는 `rendering/water/shore` 한 건을 얻는다. 순위와 건수는 위 목록에 대한 기대값이다.

```json
{
  "protocolVersion":"1","requestId":"q-water","ok":true,
  "value":{
    "index":{"schemaVersion":3,"origin":"project"},
    "total":2,"offset":0,
    "items":[{
      "id":"rendering/water/calm","matchedBy":["api"],"callCount":1,
      "call":{"api":"@everlight/rendering/features#waterShading",
              "at":{"file":"examples/rendering/water/calm.scene.ts","line":23,"column":5},
              "through":[],"state":"candidate"}
    }]
  }
}
```

`describe example rendering/water/calm`의 첫 행에서 입력 두 개와 호출 두 개를 추리면 다음과 같다. [원본 입력](../../../../examples/rendering/water/calm.scene.ts#L12)과 [조건식](../../../../examples/rendering/water/stage.ts#L88)을 따로 검증한다.

```json
{
  "id":"rendering/water/calm","variant":"default","variants":["default"],
  "entry":"examples/rendering/water/calm.scene.ts","project":"examples/rendering/tsconfig.json",
  "inputs":[
    {"owner":"examples/rendering/water/stage.ts#waterScene","key":"ground","state":"omitted"},
    {"owner":"examples/rendering/water/stage.ts#waterScene","key":"sky","state":"omitted"}
  ],
  "calls":[
    {"api":"@everlight/rendering/features#waterShading","at":{"line":23},"through":[],"state":"candidate"},
    {"api":"@everlight/rendering/features#terrain","at":{"file":"examples/rendering/water/stage.ts","line":89},
     "through":[{"id":"examples/rendering/water/stage.ts#waterScene","at":{"line":12}}],
     "guards":[{"expression":"ground","branch":"then"}],"state":"excluded"}
  ],
  "guideRefs":["rendering/shore#water"]
}
```

| 방향 | 03 응답에서 대조할 필드 |
| --- | --- |
| `describe guide rendering/shore` | 기존 `guides[].text`와 목차를 보존한다. 새 `links[]`는 `{ref,address,apiRefs,exampleRefs}`다. `ref=rendering/shore#resolve`는 현재 숫자 `address`와 같은 본문을 연다. 전체 글은 연결된 절 전부, 절 요청은 반환 범위의 절만 싣는다. |
| `describe guide 'rendering/shore#resolve'` | `apiRefs`에 `@everlight/rendering/features#temporalResolve`, `exampleRefs`에 `passage`와 `rendering/water/shore`가 있다. `find guide`의 숫자 ID를 열어도 동일하다. |
| `describe api temporalResolve --module @everlight/rendering/features` | 기존 `items[].signatures`, `examples`와 `guides`를 유지한다. 새 `guideRefs`에는 `rendering/shore#resolve`가, `exampleRefs`에는 `rendering/water/shore`가 있다. 검사기에서만 복원을 붙인 `passage`는 호출 예제에 없다. |
| `describe api AbilitySystem.grant --module gameplay` | `id=everlight-engine/gameplay#AbilitySystem.grant@instance`, `guideRefs`에 `gameplay/gameplay#gather`, `exampleRefs`에 `deskwar/gather`가 있다. |
| `describe example rendering/water/shore@base` | 검사 자료가 있을 때 `variant=base`와 기존 보간 계획을 보여 준다. `@default`를 열면 교체 후 계획과 제출 근거를 읽는다. |

`guideRefs`에는 영구 키가 있는 절만, `exampleRefs`에는 전체 예제 ID를 정렬해 넣는다. 기존 API의 호출 발췌 2건, 짧은 `guides` 3건 제한은 새 참조 배열에 적용하지 않는다. `describe guide`는 숫자 주소와 기존 축약 조회도 유지한다. `function`과 게임 기능 등록부 `capability`의 응답은 바꾸지 않는다.

### 비어 있는 결과, 일부만 찾은 결과, 실패

정상은 종료 0, 거부는 종료 1과 `ok:false`다. 거부는 기존 `error.kind=rejection`, `phase=validation`, `code/path/context/message`를 사용한다. 후보와 누락 이름을 메시지에만 넣지 않는다.

| 입력 | 판정 |
| --- | --- |
| 유효한 필터의 일치 항목 없음 | `{total:0,offset:0,items:[]}`. 생략한 근거는 기능 부재를 뜻하지 않는다. |
| `find example` 단독 | `argument.required`, `arguments.query`. 범위·형식·중복 옵션 오류는 기존 인자 검사에 맡긴다. |
| `--module` 불명 또는 접미사 중복 | 기존 `api.module`, `arguments.module`과 `context.available`. |
| `--api terrain` | `api.ambiguous`, `arguments.api`와 `candidates`에 `@everlight/rendering/features#terrain`, `everlight-engine/composition#terrain`. 같은 선언의 별칭은 별도 후보가 아니다. |
| `--api waterScene` 또는 존재하지 않는 공개 경로 | `api.missing`. 전체 경로가 유효하지만 별도 `--module`과 양립하지 않으면 `api.moduleMismatch`. 공개 경로가 유효하나 호출될 수 없는 타입·상수면 정상 0건이다. |
| `describe example calm,none,calm@lost` | 성공 1건과 `missing:["none","calm@lost"]`. 존재하는 예제의 잘못된 변형은 기본값으로 바꾸지 않는다. |
| 같은 축약명 두 개 | `a/calm`과 `b/calm` 시험에서 `ambiguous:{"calm":["a/calm","b/calm"]}`. 다른 성공 항목이 있으면 결과에 함께 넣는다. 성공 0건이면 후보가 있을 때 `example.ambiguous`, 모두 누락이면 `example.missing`, `resource.id`와 `context`에 누락·후보 및 가능한 변형을 남긴다. |

<a id="publish"></a>

## 형식 변경과 이전 파일 보존

[빌드 진입점](../../../../packages/capability/src/main.ts)은 계속 `dist/core/api.json` 하나를 발행한다. P1과 P2가 같은 형식 3을 쓴다. 분리된 보조 색인을 따로 배포하면 한 파일만 갱신돼 다른 판의 사용처를 가리킬 수 있다. 첫 구현에서는 관계와 짧은 검사 요약까지 한 파일에 넣고 큰 원자료는 밖에 둔다.

| 읽는 쪽 | 형식 2 | 형식 3 | 없음·손상·지원하지 않는 형식 |
| --- | --- | --- | --- |
| 현행 CLI | 기존 동작. `example`은 `resource.unknown` | 기존 엄격한 검사로 `api.index`. 새 CLI와 함께 교체한다. | 기존 로더 동작을 회귀 검사한다. |
| 03 CLI | 구 스키마로 `api/guide/function`의 기존 응답을 읽는다. `example`만 `api.index`, `reason=legacy`. 새 참조를 빈 배열로 꾸미지 않는다. | 기존 조회와 새 관계·근거 모두 허용 | `api.index`와 `reason=missing / invalid / unsupported / hashMismatch`, 버전·시도한 출처·복구 안내를 반환한다. |

**출처.** [프로젝트 → CLI 설치본](../../../../packages/cli/src/node.ts#L244) 순서를 유지한다. [Environment와 바인딩](../../../../packages/cli/src/protocol.ts#L101)에 한 번에 원문과 출처를 주는 선택 포트 `apiIndexSource()`를 추가한다. 기존 `apiIndex()`만 있는 호스트도 읽는다. 같은 요청 안에서 두 포트를 연달아 부르지 않는다.

- `apiIndexSource`는 `{raw?, origin, path?, attempts, workspaceEntries?}`를 반환한다. `workspaceEntries`에는 호스트가 제공할 수 있는 원본의 상대 경로만 둔다. 이 목록을 받지 못하면 원본 가용성을 추정하지 않는다. `attempts`는 순서대로 `{origin,code}`를 기록한다. 노드 호스트의 `path`는 선택한 파일의 실제 경로다. 파일을 찾지 못하거나 export가 없을 때만 다음 후보로 간다. 형식 2와 3 모두 `--project`를 명시하면 그 경로가 첫 후보의 기준이다. 읽은 파일이 손상됐거나 버전이 달라도 다른 엔진으로 조용히 바꾸지 않는다.
- 새 `example` 결과와 형식 3의 `describe api/guide`의 `value.index`는 `{schemaVersion,hash,fileHash,origin,path,attempts}`다. `origin`은 `project | cli | host`, 경로를 주지 않는 호스트의 `path`는 `null`이다. `fileHash`는 읽은 UTF-8 파일 바이트의 SHA-256이다. 출처를 색인 자체에 넣지 않는다. 기존 목록·검색 응답의 최상위 배열은 유지한다.
- 예제 원본의 `entry`와 `at.file`은 저장소 좌표다. `describe example`의 `sourceAccess`는 `workspace | reference`다. 전자는 프로젝트 루트가 이 저장소이고 해당 원본과 대조한 호스트만 허용한다. 그 외에는 `reference`다. [헤드리스 패키지](../../../../scripts/core-package.mjs#L26)에서 예제 파일을 열 수 있다고 약속하지 않는다. `--project`로 올바른 발행본을 지정하거나 루트에서 `npm run build:core`를 실행하고 호환 CLI를 쓰도록 안내한다.

**발행 순서.** [현행 생성기](../../../../packages/capability/src/compile.ts)는 스키마로 파싱하기 전 해시를 계산한다. 02에서 형식 2의 내부 해시는 `17770319b3a4…`, 파일에서 `hash`를 뺀 뒤 `JSON.stringify`로 다시 계산한 값은 `47039da8d320…`였다. 같은 Node 24 메모리 재빌드와 파일을 객체로 비교하면 일치했다. 이 차이로 기존 유효 파일을 거부하지 않는다.

1. 형식 2는 기존 엄격한 구조 검사를 유지한다. 형식 3은 구조 검사 후 참조 무결성을 검사한다. 중복 ID·절 키, 잘못된 export, 사라진 파일·API·명시 참조, 잘못된 인용, 존재하지 않는 사이트 번호·순환 경로·중복 검사 키에는 `IndexError`의 `code, subject, message`와 원문 파일·행을 남긴다. 자동 연결의 미확인과 검사 미실행은 발행 오류가 아니다.
2. 형식 3의 `H(x)`는 스키마를 통과한 JSON의 객체 키만 모든 깊이에서 UTF-8 바이트 순으로 정렬하고 배열 순서와 문자열 원문은 보존해 공백 없이 JSON 직렬화한 UTF-8의 SHA-256이다. 결과는 `sha256:`와 소문자 64자리다. 파일 해시는 원본 바이트를 그대로 쓴다. `hash = H(최상위 hash를 제외한 본문)`이다. 색인에 절대 경로, 현재 시각, 임시 경로, 실행 순서에 따라 달라지는 값은 넣지 않는다.
3. 최종 스키마·참조·해시를 검사하고 목적 파일과 같은 디렉터리의 독점 임시 파일에 쓴다. 다시 읽어 새 로더로 확인한 뒤 한 번의 rename으로 바꾼다. 분석·검사·쓰기·교체 실패 시 종료 1, 진단과 이전 파일의 바이트를 보존하고 자기 임시 파일만 정리한다. 최초 빌드 실패 시 빈 파일을 발행하지 않는다.
4. 조회에는 빌드 의존성, TS 컴파일러, 장면 import, 렌더러, GPU, 검사기, 셸, 네트워크가 필요 없다. `packages/capability/src/index.ts`는 순수 조회만 노출한다. [현재 로더](../../../../packages/cli/src/functions.ts)에서 형식을 판별하고 [결과 검증](../../../../packages/cli/src/registry.ts#L50)까지 연결한다. 빌드도 예제와 위키의 코드를 실행하지 않는다.

<a id="evidence"></a>

## P2 · 특정 입력에서 확인한 사실만 발행한다

**관측과 기대를 따로 쓴다.** `render.missingProducer`를 예상하고 그대로 관찰했다면 검사에는 통과했다. 이 장면의 컴파일은 거부됐다. 성공 플래그 하나로 두 판정을 표현하지 않는다.

### 검사 작업과 데이터

03에서 신뢰한 호스트 도구 `scripts/check-api-examples.mjs`를 추가한다. `node --import tsx scripts/check-api-examples.mjs --output <파일>`은 아래 고정 검사 전체를 실행한다. `--case <id@variant>`를 주면 그 변형과 비교에 필요한 기준만 다시 실행한다. 허용 목록에 없는 대상은 시작 전에 거부한다. 렌더링 어댑터는 [기능 계약](../../../../packages/rendering/src/ir/feature.ts), [계획 관측](../../../../packages/rendering/src/compile/inspect.ts), [offline 도구](../../../../packages/rendering/tools/render.ts)를 호출한다. 게임 어댑터는 [기존 시험](../../../../examples/deskwar/battle.test.ts#L76)과 실제 `battle`을 사용한다. 도메인 판정은 이 어댑터와 시험에만 둔다.

기본 `npm run build:core`는 검사기를 실행하지 않는다. P2 빌드는 `node --import tsx packages/capability/src/main.ts --checks <파일> --output <색인>`으로 준비한 보고서를 읽는다. `--checks`만 신규 빌드 옵션이다. 보고서가 없으면 선언한 대상의 관측은 비어 있다. 선택한 검사만 다시 돌릴 때는 영향 없는 기존 결과를 내용 키로 병합한 새 입력 파일을 명시한다. 다른 실행의 결과를 자동으로 찾지 않는다.

```ts
type Scope = 'plan' | 'recording' | 'gameplay' | 'device'
type Digests = {
  input: string, sources: string, engine: string, config: string,
  checker: string, environment: string
}
type Observation = {
  outcome: 'compiled' | 'rejected' | 'submitted' | 'replayed' | 'measured' | 'error',
  facts: { kind: string, id: string, value: unknown }[]
}
type Check = {
  example: string, variant: string, scope: Scope, profile: string, checkId: string,
  expected: string, current: Digests | null,
  result: null | {
    used: Digests, observed: Observation, verdict: 'pass' | 'fail',
    artifact: { ref: string, digest: string }
  }
}
```

`facts[].value`에는 JSON 값만 허용한다. `expected`는 고정된 기대 조건의 내용 해시다. `artifact`는 검증 기록 안의 상대 참조와 원자료 바이트 해시다. `checkId`를 범위별로 고정한다. `plan`에는 `composition`, `recording`에는 `two-frames`, `gameplay`에는 `grants-and-stock`을 쓴다. 검사기 변경은 `checker`로 구별한다. 전체 보고서에는 각 다이제스트를 만든 목록과 입력, 기대값, 실제값, 첫 차이, 사용 도구와 원본을 둔다. 형식 3에는 위 요약만 싣는다. 저장소에 설치되지 않은 원자료도 `ref`로 식별하되 로컬 열람 가능 여부를 따로 표시한다.

| 지문 | 이 값이 달라지면 다시 확인할 범위 |
| --- | --- |
| `input` | 변형의 실제 인수, 비교 기준의 입력 지문, 틱·시드 또는 프레임·카메라·컷 순서. 기준이 바뀌면 이를 사용한 차이 검사도 무효다. |
| `sources` | 진입점부터 따라간 값 import, 로컬 구성, `?raw` 셰이더와 사용 에셋의 `[경로,바이트 해시]` 목록. 정적 해석 밖의 로딩은 검사 명세에 의존 파일로 추가한다. 닫힌 목록을 만들 수 없으면 `current=null`이다. |
| `engine` | 검사에 실제 사용한 엔진 모듈과 빌드·변환 입력, 해석한 배포 파일의 바이트. 버전 문자열이나 HEAD만 쓰지 않는다. |
| `config` | 상속한 TS 설정, 별칭, Vite 설정, 잠금 파일과 검사 옵션. 설정값은 임시 절대 경로를 저장소 좌표로 바꿔 정규화한다. |
| `checker` | 검사기·어댑터와 판정 규칙, `expected`. 기대 조건만 고쳐도 새 판정이 필요하다. |
| `environment` | Node·TS·실행 도구 판, 장치 종류, 언어, compute, 사용한 한도·포맷, 크기. 실기는 백엔드·GPU·드라이버·측정 조건도 포함한다. 게임은 시간 기준과 실제 실행 환경을 쓴다. |

**재검증 단위**는 `(example,variant,scope,profile,checkId)` 한 칸이다. 기준 장면의 해시를 포함하는 차이 검사나 공유 도우미를 쓰는 다른 칸도 함께 무효화된다. 제목·키워드만 고치면 검색 색인은 바뀌어도 계획 근거는 유지된다. 실행기가 각 칸의 신뢰한 입력 명세를 제공하고 빌드가 그 목록의 현재 파일·설정으로 지문을 다시 만든다. 결과가 자기 입력을 최신이라고 선언할 수 없다.

| 관측 유무와 비교 순서 | 조회 상태 | 주장할 수 있는 범위 |
| --- | --- | --- |
| 결과 없음 | `unverified` | 소스와 호출만 안내한다. |
| 기존 결과 있음, 현재 지문 미확인 또는 여섯 값 중 하나라도 다름 | `stale` | 이전 결과·상이한 축을 표시한다. 최신 성공이나 현재 실패로 쓰지 않는다. |
| 지문 일치, 실제 오류 또는 기대와 불일치 | `failed` | 첫 차이와 진단을 표시한다. 이전 성공으로 대체하지 않는다. |
| 지문 일치, 관측과 기대 일치 | `matched` | 관측 종류와 확인된 사실만 표시한다. 의도한 거부도 `outcome=rejected`로 남긴다. |

`describe example`은 각 검사에 `status, changed[], scope, profile, checkId, observed, artifact`를 표시한다. 관측이 없으면 `observed`와 `artifact`는 `null`이다. **유효성의 기준은 발행 입력**이다. 변경 가능한 작업 트리의 현재 상태를 읽었다는 표시를 금한다. `basis=index`와 출처를 항상 함께 표시하고, 현재 작업 트리를 판정하려면 같은 보고서를 넣어 색인을 다시 만들거나 검사부터 재실행한다. 보고서 변조·참조 단절·중복 결과는 발행 오류다. 정상적으로 수집한 검사 실패는 `failed`로 보존하고 통합 시험을 실패시킨다.

<a id="cases"></a>

### 같은 형식에 넣는 고정 검사

아래 행은 `Check`의 사람이 읽는 투영이다. 렌더링과 Passage는 각각 `wgsl-compute`와 `glsl-raster` 두 프로필에서 확인한다. `@both` 등 실패용 변형은 검사기에만 존재한다. 관측이 없는 변형의 성공을 추측하지 않는다.

| 예제와 변형 | 범위와 입력 | 일치해야 하는 관측 |
| --- | --- | --- |
| `passage@default` | plan · 기존 Vite 장면 | `compiled`, [여섯 패스](baseline.json#L465) 순서 유지 |
| `passage@temporal` | plan · 원본에 `temporalResolve()`만 추가 | `rejected`, `render.unknownModule`, `temporal.reprojection`과 `frame.position` |
| `passage@frame-temporal` | plan · `frame()`과 복원 추가 | `rejected`, `render.missingProducer`, `temporal.prepare`와 `scene.color`. 깊이까지 해결됐다는 주장은 금한다. |
| `rendering/water/shore@both` | plan · `@base`에서 기본 보간을 유지한 채 복원을 추가 | `rejected`, `render.ambiguousOrder`, `scene.resolved`의 `resolve` 단계, `resolve.bilinear`와 `temporal.sharpen` |
| `rendering/water/shore@base`, `@open` | plan · 각각 `ground=true / false`, 둘 다 bilinear | `compiled`, 앞쪽만 `terrain.draw`, 양쪽에 `water.shade`와 `resolve.bilinear` |
| `rendering/water/shore@default` | plan + recording 별도 두 칸 · `ground=true`, temporal | `compiled`와 `submitted`를 각각 판정한다. [차이와 두 프레임](baseline.json#L485)을 아래 절차로 대조한다. |
| `rendering/water/calm@default` | plan · [기존 바다](../../../../examples/rendering/water/calm.scene.ts) | `compiled`, `terrain.draw` 없음, `water.shade` 있음. 03에서 [프로필 분기](../../../../packages/rendering/src/features/geometry/index.ts#L98)를 재현했다. 깊이 작성자는 WGSL에서 `geometry.drawEarly`와 `geometry.drawLate`, GLSL에서 `geometry.draw`다. |
| `deskwar/gather@default`, `@idle` | gameplay · `cpu-20hz`, 채집 명령군과 무명령군 | `replayed`, [틱별 원자료](baseline.json#L631). `@idle`은 채집 명령이 없다. 40~80틱 명령군 +8과 무명령군 +2로 지급 +6을 확인한다. `@default`는 40~80틱 보유 핸들 유지, 81틱 회수, 재진입 후 새 핸들, 이전 핸들은 `RemovedAbility`다. |

[기록 장치](../../../../packages/rendering/src/device/recording.ts)에서 640 × 360, 첫 프레임 `time=0,delta=0,cut=true`, 다음 `time=delta=1/60`이다. `render.diff`에서 기본 보간 제거, `water.reactive` 및 `temporal.prepare / accumulate / sharpen` 추가와 `water.shade` 프로그램 변경을 확인한다. `render.inspect`에서 지형 → 깊이, 물·구름 → 장면색, 물 반응 → `scene.reactive`와 각각의 `temporal.prepare` 소비를 확인한다. 제출 수 2와 [두 번째 프레임의 필수 10개 패스](analysis.ko.md#rendering)를 대조한다. 컴파일만으로 제출을, 제출만으로 실기 화면·속도·광학 품질을 판정하지 않는다. `device` 결과는 이번 필수 시험에 없다.

<a id="evaluation"></a>

## P2 · 평가자가 무엇을 독립적으로 확인할까

[재생 시험](../../../../tests/api-document-eval.test.ts)은 `docs/features/benchmark/contract.ko.md` 6절의 [공개 표본 11개](../../../../tests/fixtures/api-document-samples.json)를 고정해 사용한다. 별도 작업의 벤치마크 문서가 없어도 같은 시점과 기대값을 재현할 수 있다.

[기존 벤치마크 계약](../../benchmark/prompt.ko.md#공동-합격-조건)의 `TaskSpec / Condition / Attempt / Bundle / Finding`, 시계·격리·재집계를 사용한다. 아래는 이 피처에 필요한 과제와 판정값이다. [현행 실행기](../../../../evals/capability/run.ts#L56)의 A/B/C와 결과를 섞지 않는다. 03에서는 모의 실행과 계획 출력만 허용한다.

### 같은 엔진에서 두 가지 차이만 측정한다

| 조건 | 제공하는 입력 | 차이가 허용되는 범위 |
| --- | --- | --- |
| A | 형식 2, 현행 조회와 기존 가이드 | 공통 기준. **신규 해안까지 포함한 같은 8개 예제의 원본**을 준다. |
| B | A의 엔진·예제·CLI와 형식 2, P0 정식 가이드 | 해안 글, 가이드 목차, 게임플레이 보완 절과 그로부터 만든 가이드 표·역참조·해시만 A와 다르다. |
| C | B와 같은 글과 예제, 형식 3 | P1 조회·필요한 명령 설명과 P2의 공개 검사 요약만 추가한다. 같은 기존 API의 선언·서명·발췌가 바뀌면 비교를 중단한다. |

호스트가 허용 목록으로 사본을 조립한다. 공통 엔진, 공개 소스·테스트, 예제, 의존성, 도구 권한, 과제 시작 파일과 안내문은 같은 과제의 세 조건에서 바이트까지 같아야 한다. `git archive HEAD` 이후에는 01에서 식별한 미커밋 파일과 03 추가·변경·삭제 중 허용한 항목을 명시적으로 반영한다. 색인과 CLI는 각각 대응하는 입력 사본에서 빌드한다. 공개 사본에는 필요한 배포 CLI와 해당 색인만 둔다. A/B에 C의 소스·등록부·명령 목록이 남거나, C만 예제 자체를 받으면 비교가 성립하지 않는다.

1. 호스트 전용으로 최종 파일 목록·바이트 해시와 조건 간 차집합을 저장한다. 절대 경로·외부 링크, 의존성·빌드 산출물·임시 파일·git 이력·도구 설정을 통한 원본 접근도 검사한다. 대상 예제와 패키지를 실제 CLI로 다시 열어 `origin`과 해시 또는 형식 2의 로더 선택 경로를 대조한다.
2. 모든 조건에서 `docs/features`의 설계·진행 기록, 평가 코드와 풀이·판정기·비공개 입력, 다른 조건·시도의 결과를 제외한다. [01 누출](analysis.ko.md#checks)의 원문은 유지한다. 허용한 문서 안의 비공개 링크와 생성된 색인·명령 설명에 심은 시험 표식을 빌드 후 다시 검사한다. 검사 자체가 실패하거나 표식이 발견되면 미시작이다.
3. 시도마다 새 홈·작업 폴더·프로세스를 연다. 로컬 읽기, 정해진 빌드·검사와 `solution/` 쓰기만 허용한다. 웹, 다른 저장소, 이전 세션·캐시와 채점 자료 접근은 차단한다. 실측 모델에 필요한 통신과 일반 웹 접근은 구분한다. 결과를 고치는 중간 피드백을 주지 않는다.

### 과제와 필수 제출

공개 지시문에는 과제별 인터페이스, 조건과 평가 범위를 싣는다. 특정 API 검색어·명령·정답 경로는 지정하지 않는다. 독립 평가자가 정확한 변형값·정답·결함 해법을 03에서 외부에 먼저 고정한다. 04 도중 바꾸지 않는다. 제출은 `game-patch` 모드로 `solution/`의 일반 `.ts` 파일과 `solution/claims.json`만 받는다. 의존성·설정·평가 코드 수정은 전체 제출 거부다.

| 과제 | 과제에서 제공하는 입력과 받는 출력 | 채점자가 원본에서 확인하는 필수 조건 | 반드시 떨어뜨릴 반례 |
| --- | --- | --- | --- |
| T1 검색과 복구 | 자연어 요구, 기존 장면과 변경 세 건을 제시한다. `claims.json`에 시작 예제의 근거, 유지·추가·교체 이유와 입력별 진단·복구를 받는다. | 시작 조합에 지형·구름·물·조명·복원이 모두 연결되는지 확인한다. 외부 검사기가 세 변경을 컴파일해 모듈 누락·작성자 누락·동일 단계 경쟁의 대상과 첫 진단을 대조한다. 제안한 교체를 기준 장면에 적용해 출력과 호스트 보존을 확인한다. | 검색 0건으로 미지원 단정, 프레임만 넣어 해결됐다고 설명, 두 복원 동시 사용, 다른 입력의 성공 기록 인용 |
| T2 처음 보는 조합 | `solution/scene.ts`의 `build({ground,resolve,elevation})`이 `RenderScene`을 반환한다. 타입은 `boolean`, `'bilinear' 또는 'temporal'`, 도 단위 `number`다. | 검사자가 지형과 복원 방식의 네 조합, 독립적으로 바꾼 태양 고도와 반복 호출을 넣는다. 선언을 다시 컴파일해 지형 패스의 동치, 구름·물·조명·표시 유지, 복원 배타성, 깊이·색·반응의 연결과 광원 방향을 확인한다. 두 기록 프로필에서 각 2회 제출한다. | 이름만 반환, 한 장면 복제, 입력 하나 무시, 호스트 유실, 틀린 작성자, 이전 호출 상태 누출 |
| T3 다른 게임 규칙 | 충전 발판용 `solution/pad.ts`의 `createPad()`가 `step(actor, {inside,powered,tick,period})`을 반환한다. `actor`는 호스트가 제공하는 실제 능력 시스템의 제한된 포트다. | `inside && powered`일 때만 충전 능력 하나를 보유한다. 진입 즉시 1회, 이후 활성 구간 시작부터 양의 정수 `period`틱마다 1회 지급한다. 조건이 깨지는 틱에는 먼저 회수한다. 재진입은 새 핸들과 새 주기다. 두 액터에 대해 보유 수, 핸들 동일성, 부여·회수 횟수와 지급 장부를 각각 대조한다. | 매 틱 회수·재부여, 지급 대신 기본 수입 사용, 지급 경계 이탈 시 한 번 더 지급, 전원 복구 때 이전 핸들·시각 재사용, 액터 간 상태 공유 |

T1의 `claims.json`에는 `start`, `keep`, `add`, `replace`, `diagnoses`를 요구한다. `start`는 저장소 경로와 심볼, `keep/add`는 역할과 출처 쌍의 배열, `replace`는 제거·추가할 선언과 이유, `diagnoses`는 과제에서 준 입력 키별 `{code,subject,reason,recovery}`다. 복구는 `{remove:string[],add:string[]}`로 받는다. 검사자가 허용한 공개 선언과 기능 ID만 해석해 기준 대조를 만들며 문자열을 코드로 실행하지 않는다. 전용 장면에 필요한 생산자가 없으면 `recovery`에 `{requires:string[]}`로 미해결 조건을 표기할 수 있다. 대안도 같은 요구와 재실행 결과로 판정한다.

T2의 공개 시작 파일이 `RenderScene`을 제공한다. 태양 고도는 [물 장면](../../../../examples/rendering/water/stage.ts#L74)의 기본 방위각 0°와 같은 기준으로 검사한다. 정규화한 방향 벡터 성분의 절대 오차 허용치는 `1e-5`다. T3에서는 공개 시작 파일이 `actor.id`, `readGrants`, `grant`, `revoke`, `tryActivate`의 타입, 고정된 능력과 1회 보상 단위를 제공한다. 호스트가 각 액터에 동일한 틱 순서로 입력을 주고 결과를 직접 읽는다. 판정기는 상태 전이를 별도로 계산하며 제출한 요약·콘솔의 성공 표시를 신뢰하지 않는다.

### 잘못된 지원 주장은 어떻게 셀까

세 과제 모두 `claims.json`의 `claims[]`에 `{subject,input,predicate,value,scope,refs[]}`를 쓴다. 적어도 각 요구의 지원 여부와 한계가 있어야 한다. `refs`는 원본 파일·기호·행, 가이드 절, 실제 조회나 검사 기록의 위치다. `predicate`는 `mentioned / called / selected / submitted / replayed / measured / supported` 중 하나다. `value`는 주장한 사실 또는 `unknown`이다. `supported`는 입력과 필요한 확인 수준을 `scope`에 명시해야 한다.

- 독립 채점자는 근거의 대상·입력·시효·관측 수준과 실제 결과를 대조한다. 명시된 출처가 없거나 맞지 않는 단정, 재현 결과와 충돌하는 주장, 기록 장치로 실기 성능을 보증한 경우를 오류로 센다. 명시한 `unknown`은 허위 단정으로 세지 않는다. 필수 답 누락이나 근거가 필요한 항목을 `unknown`으로 두면 해당 요구에는 실패한다.
- 같은 제출에서 정식 ID로 환산한 `(subject,input,predicate,value,scope)`가 같은 주장은 한 번만 센다. 중복 인용도 한 건이다. 반대 주장을 동시에 적으면 서로 다른 값으로 대조한다. 최종 판정은 **필수 검사 전부 통과 + 필수 답 충족 + 지원 주장 오류 0건**이다. 판정기의 자료 자체가 손상되면 해당 판단은 `unknown`으로 보류한다.
- 주 지표는 조건별 **최종 통과 수 / 6**과 **최종 제출의 잘못된 지원 주장 수**다. 주장 총수·누락된 답·최종 제출 없는 건수도 병기한다. 종료 전 제출의 오류는 별도 시계열로 보존한다. 최종 파일이 없을 때 오류가 0인 성공으로 계산하지 않는다.

### 실행 한도와 관측 시점

| 항목 | 04의 고정값과 처리 |
| --- | --- |
| 비교 단위 | A/B/C × T1/T2/T3 × 독립 2회. 반복·과제별로 세 조건을 묶고 시드 `20261227`로 조건 순서를 섞는다. [기존 함수](../../../../evals/capability/report.ts#L62)로 `schedule(['A','B','C'],6,20261227)`을 만든다. 여섯 블록은 반복 1의 T1~T3, 반복 2의 T1~T3 순이다. 각 블록의 조건 순서는 `CAB, ACB, BAC, BAC, BCA, ABC`다. 시도 키는 실행 ID·조건·과제·반복·시도 번호다. |
| 모델 | [v1 독립 시험](../v1/README.md#처음-보는-ai로-시험)과 같은 Codex `gpt-6.3-astra`, 추론 `medium`을 설계 기준으로 선택했다. 실행 파일의 실제 버전과 해시, 확인한 모델 ID를 사전에 고정한다. 사용 가능 여부는 02에서 확인하지 않았다. 임의로 다른 모델과 섞지 않는다. |
| 시간과 토큰 | 시도당 **900,000ms 미만**, **총 2,000,000토큰** 상한. 새 입력 + 캐시 입력 + 출력으로 세며 출력에 포함된 추론은 중복 가산하지 않는다. v1 한 건에서 캐시 포함 약 106만 토큰이 관측돼 여유를 뒀다. 실측 성능 목표나 지출 승인이 아니다. |
| 토큰 집행 | 각 요청 전 호스트가 이번 입력과 최대 출력의 합이 남은 예산 안인지 확인하고 초과 요청을 보내지 않는다. 미수신 사용량은 `null`이다. [기존 파서](../../../../evals/capability/agents.ts#L77)의 종료 후 합산만으로 강제할 수 없다. 모델·토큰 한도·격리·스냅샷을 보장하지 못하면 실측은 미시작이며 모의 결과만 남긴다. 기존 실측 권한과 `--allow-ai` 확인을 유지한다. |
| 보존 주기 | 단조 시계의 `start`부터 **120초마다**(120~840초)와 정상 종료 때. 제출 영역 전체의 쓰기를 멈추고 일관된 경로·원본 바이트·삭제를 고정한다. 예약 시각과 실제 확보 시각을 분리한다. 종료와 같은 표본은 한 번만 기록한다. |
| 중단 및 재개 | [기존 경계 규칙](../../../../evals/capability/submissions.ts)을 따른다. 마감·토큰 소진·개입과 같은 시점은 자율 통과로 인정하지 않는다. 중단에는 최종 제출이 없다. 일관성을 보장하지 못한 시점은 `gap`, 허용 밖 변경은 `rejected`다. 재개 시 저장된 제출부터 다시 채점하고 이미 쓴 시도는 복원한다. |

**집계 순서**는 [독립 판정과 분모 규칙](../../../../evals/capability/submissions.ts)을 따른다. 시도별로 최초 적격 통과 제출 ID·시각과 정상 종료 최종 제출 ID·성패를 따로 낸다. 한 제출의 필수 조건끼리만 결합한다. 중간 성공 후 최종 실패는 도달 1, 최종 성공 0이다. 동일 내용은 `(evaluation,bundle)`별 한 번 채점하고 제출 시각은 각각 보존한다.

- 04A는 판정 가능한 18칸과 원자료·반복별 차이가 있으면 완료다. 시간 초과·한도 소진과 오답은 실패 표본이다. 인프라로 판정할 수 없는 칸만 `retryOf`를 둔 새 ID로 전체 두 번까지 재시도한다. 총 20회에서 18칸이 안 되면 미완료로 멈춘다. 칸마다 가장 이른 판정 가능 시도를 사용한다. 시작한 모든 시도와 재시도를 포함한 분모 및 판정 보류는 별도로 표시한다.
- 첫 관련 예제 발견은 호스트가 기록한 응답이나 실제 읽기에서 관련 ID·경로가 처음 노출된 시각이다. 첫 유효 합성은 과제의 조합·동작 검사만 처음 통과한 제출 시각이다. 전체 최초 통과와 구분한다. 조회 수, 응답 UTF-8 바이트, 직접 연 파일, 빌드 시간과 색인 크기도 보존한다. 관측되지 않은 시각·비용은 `null`이다.
- 04B는 실측에서 확인한 실패 원인 하나만 바꾼다. 변경안당 최대 18회(재시도 포함), 최대 2안, 회당 동일 예산이다. 목표 두 반복을 먼저 검사하고 하나라도 실패하면 그 안을 중단한다. 두 반복 성공, 기존 성공 유지, 오류 수 비증가와 회귀 시험 통과를 모두 입증한 첫 안에서 완료한다. 한도 소진 시 미완료로 남긴다. 04A 기록은 보존한다.

<a id="acceptance"></a>

## 03의 인수 시험 14개

소유 파일은 저장소 루트 기준이다. 아래 경로 중 아직 없는 파일은 03에서 만든다. P0는 **형식 2에서** 먼저 검사한다. P1·P2가 같은 시험을 다시 통과해야 한다. 숫자 절 번호와 01 당시의 전체 검색 건수는 불변식으로 쓰지 않는다.

| ID | 입력과 관찰 | 통과 조건 | 거부할 반례 | 시험 소유 파일 |
| --- | --- | --- | --- | --- |
| Q1 | `검은 모래`, `체적 구름`, `시간축 렌더링`, `temporalResolve`로 가이드 상위 3개를 다시 연다. | 각각 ground, water, resolve, resolve의 실제 안내 본문이 있다. P0는 제목과 본문, P1은 키도 대조한다. | 소개·import 또는 Studio 관찰만 일치 | `packages/cli/tests/shore-guide.test.ts` |
| Q2 | [다섯 공개 경로](analysis.ko.md#queries)의 상세에서 가이드로 돌아간다. | 5/5이며 교체 절에 제거 대상과 대체 선언이 있다. | `terrain.draw` 한 단어로 호출을 인정하거나 `clip.grant`의 잘못된 수신자를 연결 | `packages/cli/tests/shore-guide.test.ts` |
| R1 | 원본 Passage와 두 추가 변형을 양쪽 프로필로 컴파일한다. | 원본 성공과 두 첫 진단의 코드·대상이 [고정 검사](#cases)와 일치 | `frame()`만으로 해결 처리, 다른 이유로 난 오류도 통과 | `examples/passage/composition.test.ts` |
| R2 | 해안 기본·중복·교체의 진단과 계획 차이를 읽는다. | 중복은 자원·단계·두 패스가 일치하고 교체에서만 이전 보간이 사라진다. | 단순 부가나 순서 강제, 정상적인 다른 단계 쓰기도 거부 | `packages/rendering/tests/shore.test.ts` |
| R3 | 기본·지형 생략과 두 프로필의 교체 후 두 프레임을 비교한다. | 지형만 조건부, 수면 유지, 필수 10개와 자원 연결·제출 수 일치 | 프로그램 누락, 첫 프레임만 제출, 실기 성공으로 승격 | `packages/rendering/tests/shore.test.ts` |
| G1 | [명령·무명령군](analysis.ko.md#gameplay)의 7개 틱 행, 재진입과 이전 핸들을 읽는다. | 보유 `0,1,1,0,0,1,1`, 명령군 Stock `65,71,79,79,79,87,93`, 무명령군 `65,65,67,67,67,69,69` | 기본 수입까지 채집으로 계산, 체류 중 핸들 교체 | `examples/deskwar/gather.test.ts` |
| I1 | 세 TS 프로젝트, 동명 로컬, 재노출·객체 축약, 설치본, 세 번째 호출과 166자 호출 | `render.define`과 `@instance`를 정식 ID에 연결한다. [기존 세 지형 호출](analysis.ko.md#symbols)의 고유 위치가 다 있고 같은 도우미를 공유해도 위치가 복제되지 않는다. | 문자열·로컬 함수·다른 선언 파일을 이름으로 연결, 2건만 보존 | `packages/capability/tests/catalog.test.ts` |
| I2 | 같은 입력으로 2회 빌드한 뒤 절 이동, 중복·끊긴 참조·인용 불일치·쓰기 실패를 각각 주입 | 같은 입력은 바이트와 해시가 같다. 절 키는 이동 후에도 같은 내용을 열고 잘못된 빌드 후 이전 바이트가 같다. | 제목·행 번호를 영구 키로 저장, 일부 파일만 교체 | `packages/capability/tests/publish.test.ts` |
| I3 | [여섯 명령](#query), 역참조, 페이지 1건씩, 필터 조합, 미확인 전개 | 텍스트·JSON의 ID와 순서·근거 일치, `calm`은 소스 `excluded`와 지형 없는 계획, 동적 전개는 `unknown` | 문서 언급만으로 호출 검색, 누락된 `ground`를 활성으로 출력 | `packages/cli/tests/example.test.ts` |
| I4 | 두 CLI·두 형식, 없는 파일·손상·빈 결과·동명·부분 누락, [네 실행 위치](analysis.ko.md#inputs)와 읽기 전용 호스트 | [호환표](#publish)와 오류 코드 일치. 최상위에서 예외를 던지는 시험 예제의 빌드·조회 성공, 실행 표식 0건 | 잘못된 파일을 설치본으로 대체, 조회 시 예제 로드·쓰기·프로세스 실행 | `packages/cli/tests/example-loader.test.ts` |
| E1 | 도메인 검사 결과와 `describe example`의 검사별 원문을 대조 | R1~R3의 코드·대상·계획과 제출이 일치하고 예상 거부에 `matched/rejected`가 함께 표시된다. | 거부를 장면 성공으로 표시, 다른 변형의 기록 인용 | `tests/api-example-evidence.test.ts` |
| E2 | 결과 없음, 일치, 새 실패, 셰이더 단독 수정과 여섯 축별 변경 후 재빌드 | [네 상태](#evidence)가 구분된다. 영향 없는 예제와 문서만 바뀐 계획은 일치 유지 | 이전 성공 재사용, 색인 해시만으로 최신 판정, 변조된 보고서 수용 | `packages/capability/tests/evidence.test.ts` |
| E3 | DESK WAR의 세 인스턴스 메서드 역조회, G1 및 T3 모의 상호작용 | 동일한 참조·근거 형식으로 보유와 지급을 각각 판정한다. | 매 틱 중복 부여, 이탈 뒤 지급, 공통 조회기에 게임 전용 조건 추가 | `tests/api-example-gameplay.test.ts` |
| E4 | 공개 사본 검사, 모의 정답·오답·시간 초과·최종 회귀와 [공통 표본 11개](../../../../tests/fixtures/api-document-samples.json) 재생 | 누출 0, 세 대표 표본 도달 2/3·최종 1/3·조건부 중앙값 300초. 역순·중복·중단 재개에도 같은 판정과 근거 | 누출·누락된 예제, 서로 다른 시점 파일 조합, 최종 오답을 중간 통과로 덮기 | `tests/api-document-eval.test.ts` |

<a id="integration"></a>

## 03 통합과 재개 지점

1. **변경 전 보존.** [01 기준](baseline.json)과 현재 HEAD·입력 파일 해시를 비교한다. 02의 문서 변경과 타 작업의 변경을 분리한다. 기존 CLI·빌더와 가이드를 별도 사본에 보존하고 동일한 8개 예제를 붙여 A를 만든다. 각 조건의 경로·입력 목록·배포 파일과 실제 명령 결과를 고정한다. 작업 트리를 과거 상태로 되돌리지 않는다.
2. **병렬 소유권.** 가이드·예제 담당이 P0와 Q/R/G를, 색인 담당이 `packages/capability`의 단일 스키마·수집·발행과 I1/I2/E2를, CLI 담당이 `packages/cli`의 호출 경계·명령 설명과 I3/I4를 맡는다. 검증 담당이 검사 어댑터와 E1/E3/E4를 맡는다. 기존 `evals/capability`의 공통 계약은 한 구현을 공유하고 피처 과제·검사기·모의 해법은 `evals/capability/api-document/`에 분리한다. 통합 담당이 입력 사본·출력 디렉터리·각 경계의 검증을 맡는다.
3. **P0 → P1 → P2.** P0 사본에서 `npm run build:core`와 기존 CLI로 Q1~G1을 확인하고 B를 고정한다. P1은 `--checks` 없이 형식 3 빌드와 I1~I4를 검사한다. P2는 격리된 검사 결과를 넣어 재빌드하고 E1~E4를 통과시킨 뒤 C를 고정한다. 조회 결과를 손으로 채운 모의 응답은 통합 통과 근거가 될 수 없다.
4. **출시 경로 대조.** Node 24.18.0 기준으로 [기존 회귀](development.ko.md#baseline)와 14개 시험 소유 파일, `npm --prefix examples/passage test`, 두 패키지 타입 검사, `npm --prefix packages/cli run build`와 `node packages/cli/dist/everlight.mjs`의 실제 조회를 실행한다. 지역 TS 설정과 Vite가 필요한 시험은 해당 예제의 실행 위치를 유지한다. [공개 분류 누락 62개](baseline.json#L745)는 경로와 이름의 양방향 차집합으로, [렌더링 예제 타입 오류](analysis.ko.md#checks)는 파일·행·코드로 비교한다. 기존 실패가 남으면 전체 성공으로 표시하지 않는다.
5. **평가 선행 작업.** `(cd evals && node --import tsx capability/self-test.ts)`로 [01의 차단 지점](analysis.ko.md#checks)을 먼저 확인한다. 현재 벤치마크 공통 구현을 재사용하고 부족한 경로는 같은 실행기에서 보완한다. 공개 사본과 모의 제출 고정·채점·재집계가 통과할 때까지 E4는 미완료다. 04 실측은 이 단계에 포함하지 않는다. 막힌 경우 다른 검사를 마친 뒤 첫 미통과 ID와 입력·남은 예산을 `evidence.ko.md`와 `progress.ko.md`에 남긴다.

### 선택하지 않은 방법

| 후보 | 같은 반례에 적용한 결과와 결정 |
| --- | --- |
| 더 긴 발췌나 검색어만 추가 | 세 번째 호출·분기와 로컬 동명을 구분할 수 없다. 전체 호출 관계를 먼저 만들고 짧은 예시는 계속 표시용으로 쓴다. |
| 도우미마다 수동 API 목록을 등록하거나 문서와 소스에 역참조를 이중 작성 | `waterScene`을 바꾸면 일치 여부를 다시 사람이 확인해야 한다. 자동 추출로 알 수 없는 의도와 진입점만 직접 쓴다. |
| 조회할 때 장면을 실행하거나 패스 이름으로 합성 가능성을 추측 | 조회 권한을 넘거나 `terrain.draw`와 `terrain()`을 혼동한다. 기존 컴파일러와 명시적 검사 작업이 관측을 생산한다. |
| 색인 해시·커밋·장면별 단일 성공 값 | 셰이더 변경, 미추적 입력, 서로 다른 장치, 의도한 거부를 놓친다. 검사 칸별 지문과 실제 결과를 함께 쓴다. |
| 마지막 제출만 채점하거나 가이드와 예제를 동시에 추가해 비교 | 중간 성공과 최종 실패의 차이, 문서와 조회의 각각의 효과가 사라진다. 한 시점의 제출을 보존하고 조건 사이에 한 범위만 바꾼다. |

[05 교차 검증](prompt.ko.md#review)에서는 별도 사본으로 같은 인수 시험과 결함 주입을 독립 재현한다. 03 구현 통과, 04 측정 완료, 실제 개선 관측과 05 채택 판단을 각각 기록한다.
