# 반응형 컨텍스트 공개 API

Node.js 24에서 `everlight-engine` 배포 파일을 설치한 뒤 각 TypeScript 블록을 독립된 `.mts` 파일로 저장해 `node 파일명.mts`로 실행할 수 있다. 블록마다 기대값을 단언한다. 저장소의 `npm run test:consumer`는 설치된 이 문서에서 네 블록을 추출해 엄격한 타입 검사와 실행을 모두 수행한다.

## 1. 한 원문과 두 범위

원문에 의미가 있는 필드만 카탈로그에 넣는다. 수량은 이 예제에서 게임 입력이며 언어는 화면 입력이다. 수량을 고치면 두 범위가 각자 선택한 언어로 다시 표시한다.

```ts
import assert from 'node:assert/strict'
import { compileContexts, read, set, inherit } from 'everlight-engine/context'
import {
  extractCatalog, exportTranslations, importTranslations, message, openMessages,
} from 'everlight-engine/localization'

const { catalog } = extractCatalog({
  package: 'forge', locale: 'ko-KR',
  objects: [{ kind: 'text', id: 'remaining', value: message('남은 아이템 {count}개', { count: 'count' }) }],
})
const sheet = exportTranslations(catalog, 'en')
sheet.rows[0].translation = { plural: 'count', forms: { one: '{count} item left', other: '{count} items left' } }
sheet.rows[0].status = 'approved'
const book = openMessages(importTranslations(catalog, sheet), { 'en-GB': ['en'] })
const plan = compileContexts({
  version: 1,
  inputs: [
    { id: 'count', type: 'number', default: 2, integer: true, min: 0, scopes: ['game'] },
    { id: 'language', type: 'string', default: 'ko-KR', persistence: 'profile' },
  ],
  derived: [{
    id: 'line', type: 'string',
    value: book.bind('remaining', 'value', read('language'), { count: read('count') }),
  }],
}, book.operations)
const live = plan.create()
const game = live.open({ id: 'game', kind: 'game' })
const play = live.open({ id: 'play', parent: game.id, kind: 'player' })
const preview = live.open({ id: 'en', parent: play.id, kind: 'preview' })
preview.apply([set('language', 'en-GB')], { expected: preview.version })
assert.equal(preview.read('line'), '2 items left')
assert.equal(book.resolve(book.id('remaining', 'value'), 'en-GB').locale, 'en')
assert.equal(book.coverage('en-GB').approved, 0)
game.apply([set('count', 1)])
assert.equal(play.read('line'), '남은 아이템 1개')
assert.equal(preview.read('line'), '1 item left')
preview.apply([inherit('language')])
assert.equal(preview.read('line'), play.read('line'))
live.dispose()
```

- 원문을 다시 추출할 때는 이전 카탈로그를 `extractCatalog(source, prior, options)`에 건넨다. 이동은 `options.moves`로 지정한다. 번역 시트는 수정한 행만 남겨도 된다. 원문 버전이나 인자 계약이 맞지 않으면 전체 가져오기가 거절된다.
- `plan.ir`에는 데이터만 남는다. 사용자 연산은 ID·버전·입출력 타입을 선언하고 실행 환경에서 연결한다. `compileContextsResult`와 `scope.tryApply`는 오류를 `Result`로 반환한다.
- `scope.inspect(key)`로 공급자·실제 읽기·가능한 의존성·평가 횟수를, `scope.trace(key)`로 현재 읽기 경로를 본다. `scope.subscribe(key, fn)`는 값이 달라질 때 호출된다. 상속값과 같은 값을 직접 지정해도 공급자 변경은 별도로 추적한다.
- `plan.create({ captureCalls: true })`는 선택된 결과를 만든 등록 연산의 ID, 버전, 인자를 `inspect(key).invocation`에 남긴다. 진단 옵션은 기본적으로 꺼져 있다. 도구는 이 정보로 조건식에 가려진 자막의 요청 언어까지 보여 준다. 프로필이나 게임 저장본에는 인자를 기록하지 않는다.
- `scope.profile()`로 로컬 설정만 저장해 새 실행의 `live.open(definition, { profile })`에서 복원한다. 범위·권한·제약을 다시 검사한다.

## 2. 준비된 자원과 한 프레임에 전환하기

`transitions`에 자원 ID가 되는 키와 로더를 준다. 실제 호스트는 `load`에서 허용한 경로만 읽고 `AbortSignal`을 전달한다. 화면을 붙인 뒤 자원에 영향을 주는 변경은 해당 조정기의 `apply`로 제출한다. 일반 `scope.apply`는 로더를 호출하지 않는다.

```ts
import assert from 'node:assert/strict'
import { compileContexts, set, transitions } from 'everlight-engine/context'

const live = compileContexts({
  version: 1, inputs: [{ id: 'voice', type: 'string', default: 'ko' }],
}).create()
live.open({ id: 'hud' })
const released: string[] = []
const resources = transitions(live, [{ key: 'voice' }], {
  async load(_key, id, signal) {
    signal.throwIfAborted()
    return { value: id, release() { released.push(id) } }
  },
  async boundary(signal) { signal.throwIfAborted() },
})
assert.ok((await resources.mount('hud')).ok)
const playing = resources.retain('hud', 'voice')
assert.ok((await resources.apply('hud', [set('voice', 'ja')])).ok)
assert.equal(resources.resource('hud', 'voice'), 'ja')
assert.equal(playing.value, 'ko')
assert.equal(released.length, 0)
playing.release()
resources.dispose()
live.dispose()
assert.deepEqual(released, ['ko', 'ja'])
```

`boundary`에서 실제 프레임을 기다릴 수 있다. 준비 중에는 이전 프레임이 유지된다. 대체 자원을 허용하려면 바인딩에 `fallback`을 선언하고 `selected`로 실제 ID를 확인한다. 화면은 `everlight-engine/ui`의 `localizeUI`로 텍스트와 접근성 이름을 연결한 뒤 `bindScreen`으로 갱신한다.

## 3. 격리한 미리보기에서 변경하기

호스트가 도구 권한을 정한다. 검사 전용이면 `read`, 미리보기 변경을 허용하면 `preview`, 번역 가져오기까지 허용하면 `author`를 사용한다. `base`는 입력 문서의 리비전이고 첫 예제의 `expected`는 개별 범위의 버전이다.

```ts
import assert from 'node:assert/strict'
import { openContextTools } from 'everlight-engine/context-tools'

const source = {
  version: 1, revision: 1,
  program: { version: 1, inputs: [{ id: 'theme', type: 'string', default: 'dark' }] },
  scopes: [{ id: 'play', kind: 'player' }, { id: 'sample', kind: 'preview', parent: 'play' }],
  display: ['theme'],
}
const tools = openContextTools(source, { access: 'preview' })
const change = { action: 'override', scope: 'sample', key: 'theme', base: 1, value: 'light' } as const
const result = tools.run(change)
assert.equal(result.node?.provider, 'sample')
assert.deepEqual(result.views?.map(view => view.values.theme), ['dark', 'light'])
assert.equal(tools.document().revision, 2)
assert.equal(source.revision, 1)
const stale = tools.execute(change)
assert.ok(!stale.ok)
assert.equal(stale.error.code, 'context.revision')
tools.dispose()
```

## 4. 서버 설정을 게임 입력으로 남기기

`replicatedContexts`는 숫자 입력을 서버 전용 복제 열과 원자 이벤트로 변환한다. `fragment`를 게임의 네트워크 선언에 합성하고 `ref(key)`를 규칙에서 읽는다. 같은 틱에서 기존 타이머 처리 후 서버 설정이 기록된 플레이어 입력보다 먼저 적용된다.

```ts
import assert from 'node:assert/strict'
import { compileContexts, set } from 'everlight-engine/context'
import { replicatedContexts } from 'everlight-engine/network'
import { cue, seconds } from 'everlight-engine/composition'

const key = 'game.difficulty'
const plan = compileContexts({
  version: 1,
  inputs: [{
    id: key, type: 'number', default: 1, min: 1, max: 3, integer: true,
    authority: ['server'], scopes: ['game'], persistence: 'simulation', boundary: 'tick',
  }],
})
const binding = { entity: 'Match', event: 'configure', fields: [{ key, component: 'difficulty' }] }
const schedule = [{ tick: 1_000_000, changes: [set(key, 2)] }]
const host = replicatedContexts(plan, binding, { authority: 'server' })
assert.deepEqual(host.replay(schedule), [cue(seconds(1), 'configure', { difficulty: 2 }, 'Match')])
assert.throws(() => replicatedContexts(plan, binding).replay(schedule), /context.authority/)
```

`plan.simulation(keys)`는 지정한 틱 입력과 그 입력만으로 계산 가능한 틱 파생식으로 범위를 제한한다. `mirror(source)`는 수신한 권한 상태를 `sync()`로 반영한다. 복제 선언은 이벤트당 수치 필드 1~32개를 받는다. 로컬 언어나 글꼴 설정은 이 경로에 포함하지 않는다.

## 스키마 사용

`everlight-engine/schemas`의 `standardSchemas.validator(id)`와 `everlight-engine/schemas/<id>.json`이 같은 입력을 검사한다. 프로그램과 도구 문서는 각각 `contextProgram`과 `context`다. 그 밖에 `contextProfile`, `contextRequest`, `contextReport`, `translationCatalog`, `translations`, `screenBindings`, `contextReplication`, `contextSchedule`을 제공한다. 참조·권한·순환·실제 연산 버전은 컴파일·실행 시점에도 검사한다.
