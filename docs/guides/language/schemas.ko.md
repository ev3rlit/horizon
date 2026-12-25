# 프로젝트에서 쓸 선언 형식 고르기

[스키마 모음](../../schemas/schemaSet.schema.json)은 파일 이름, 문서의 `kind`, 호스트가 제공한 검증기 이름을 연결한다. 스키마 생성기, 코어 패키지, `everlight-inspect`와 [언어 서버](../tools/language-server.ko.md)는 `everlight-engine/schemas`의 `standardSchemas`를 공유한다. 게임 실행기는 이 모음을 불러올 필요가 없다.

## 기본 모음 편집하기

항구 프로젝트에서 입자 발생 파일을 제외하고, `.arrangement.json`과 `.arrangement.yaml`을 음악 문서로 읽는다. 표준 출력을 `deck.schemaSet.json`으로 저장한다.

```js
import {
  standardSchemas, schemaSet, removeSchema, useSchema, schemaAlias,
} from 'everlight-engine/schemas'

const deck = schemaSet('Deck',
  standardSchemas.ir,
  removeSchema('emission'),
  schemaAlias('arrangement', useSchema('music')),
)
console.log(JSON.stringify(deck, null, 2))
```

```sh
everlight-inspect --schemas
everlight-inspect --schemas --ir
everlight-inspect deck.schemaSet.json
everlight-inspect deck.schemaSet.json --schema=arrangement
everlight-inspect --schema=music
```

마지막 두 명령의 JSON Schema는 같다. `entries`에서 확장자 `id`, 검증기 `key`, 문서 종류 `tags`와 원문 경로 `source`를 읽는다. `steps`에는 제거·교체한 항목의 이전 경로 `previous`까지 남는다. `--inspector`로 [사용자 검사 도구](../tools/inspection.ko.md)에 이 정보를 전달할 수 있다.

`useSchema('music', 'music')`은 `kind: "music"`도 등록한다. 이미 기본 모음에 있는 종류를 별칭에 다시 쓰면 `schemas.tag` 오류가 난다. 위 예시처럼 태그를 생략하면 파일 이름만 추가한다. 같은 이름을 교체할 때는 `replaceSchema`를 사용한다. 삭제한 이름을 다시 추가하면 맨 뒤에 놓인다.

## 검증기 추가하기

새 자료형은 신뢰하는 호스트에서 등록한다. 아래 예제는 `crew` 검증기를 `.crew.yaml`, `.roster.json`과 `kind: "ship.crew"`에 연결한다. 기존 모음을 바꾸지 않고 다른 프로젝트에서도 재사용할 수 있다.

```js
import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  standardSchemas, standardBindings, compileSchemasResult,
  schemaSet, useSchema, schemaAlias, replaceSchema,
} from 'everlight-engine/schemas'
import { languageTools } from 'everlight-engine/language'

const crew = z.strictObject({
  kind: z.literal('ship.crew'),
  captain: z.string().min(1),
  shift: z.enum(['morning', 'evening']),
})
const forms = schemaSet('Ships',
  useSchema('crew', 'ship.crew'),
  schemaAlias('roster', useSchema('game')),
)
const project = schemaSet('Harbor', standardSchemas.ir, forms,
  replaceSchema(schemaAlias('roster', useSchema('crew'))),
)
const result = compileSchemasResult(project, { ...standardBindings, crew })
assert.ok(result.ok)
const schemas = result.value
assert.equal(schemas.match(undefined, 'day.roster.json').key, 'crew')
assert.equal(schemas.match('ship.crew', 'day.game.yaml').id, 'crew')
assert.deepEqual(schemas.json('crew'), schemas.json('roster'))
assert.equal(schemas.validator('roster'), crew)
const tools = languageTools({ schemas })
const diagnostics = tools.diagnostics({
  format: 'yaml', name: 'day.roster.yaml',
  text: 'kind: ship.crew\ncaptain: Mina\nshift: night\n',
})
assert.deepEqual(diagnostics[0].path, ['shift'])
```

문서에 등록된 `kind`가 있으면 그것을 우선한다. 없으면 마지막 파일명의 `.이름.json`, `.이름.yaml` 또는 `.이름.yml`을 확인한다. 어느 쪽에도 해당하지 않는 예전 문서에는 언어 서버의 기존 구조 판별을 적용한다. 모음은 문서 선택 도구로 사용한다. 게임 실행 권한이나 플러그인 접근 권한을 제한하지 않는다.

`schemaSetResult`는 다른 선언의 성공·실패를 합성한다. `compileSchemasResult`와 `plan.link`는 참조와 충돌을 검사한다. `plan.link`는 같은 호스트 검증기를 사용해 별도 모음을 컴파일한다. `plan.json(id)`은 최초 조회 때 입력용 JSON Schema를 내보내고 읽기 전용 결과를 같은 검증기의 별칭과 공유한다. 내보낼 수 없는 검증기에서는 `schemas.export`와 원래 오류 `cause`를 돌려준다. `schemas.binding`은 등록하지 않은 검증기, `schemas.duplicate`는 중복된 이름, `schemas.unknown`은 찾을 수 없는 항목이다.

## 편집기 연결

언어 서버의 `initialize` 요청에서 `initializationOptions.schemas`에 모음 JSON을 넣는다. `initializationOptions.plugins`와 함께 쓸 수 있다. 생략하면 기본 모음을 사용한다. 제공한 모음은 전체 문서 선택표가 되므로 기본 항목도 쓰려면 첫 예제처럼 합성한다. 독립 실행 CLI와 언어 서버는 패키지에 설치된 검증기만 참조한다. 선언이 파일, 실행 코드 또는 URL을 지정해 검증기를 불러올 수 없다. 프로젝트 전용 검증기는 위의 호스트 API로 제공한다.

```sh
npm run schema
npm run test:schemas
npm run test:language
npm run test:consumer
```

첫 명령은 선택한 표준 항목마다 `docs/이름.schema.json`을 쓴다. 나머지 검사는 Go의 독립 JSON Schema 검증, JSON·YAML 자동완성과 진단, 실제 표준 입출력 서버 및 설치된 패키지의 공개 경로를 대조한다.

## Semantic Kernel의 공통 자료형

| 작업 | JSON Schema |
| --- | --- |
| 합성과 편집 | [연결 계약](../../schemas/connection.schema.json), [확장 이력](../../schemas/expansion.schema.json), [신호 편집](../../schemas/signalEdit.schema.json) |
| 컴파일과 실행 | [컴파일 보고서](../../schemas/compilation.schema.json), [계획 설명](../../schemas/explanation.schema.json), [실행 분할](../../schemas/trialSchedule.schema.json) |
| 외부 효과 | [수신자 정책](../../schemas/publisher.schema.json), [전달 기록](../../schemas/publication.schema.json) |
| 관측 | [수집 설정](../../schemas/telemetryOptions.schema.json), [실행 기록](../../schemas/telemetry.schema.json), [상태 원인](../../schemas/cause.schema.json) |
