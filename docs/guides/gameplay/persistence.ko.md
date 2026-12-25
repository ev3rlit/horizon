# 저장 슬롯과 이어 하기

[실행 스냅샷](../language/algebra.ko.md) · [저장 정책 스키마](../../schemas/persistence.schema.json) · [저장 파일 스키마](../../schemas/save.schema.json) · [복제 계약](network.ko.md)

`everlight-engine/persistence`는 게임 ID와 슬롯 이름으로 저장 위치를 정합니다. `version`은 파일 형식, `gameVersion`은 게임에서 정의한 저장 데이터 버전, `revision`은 해당 슬롯에 마지막으로 확정한 저장 번호입니다. 스냅샷 안의 `revision`은 ECS 구조 변경 번호입니다.

## 저장하고 다시 시작하기

```js
import assert from 'node:assert/strict'
import { game, entity, component, when, event, after, seconds, increment, emit, compileGame }
  from 'everlight-engine/composition'
import { persistence, compilePersistence, memoryStore } from 'everlight-engine/persistence'

const plan = compileGame(game(entity('Camp', component('stock', 5),
  when(event('order'), after(seconds(2), increment('stock', 1), emit('arrived'))))))
const saves = compilePersistence(persistence('crossing', 1), memoryStore())
const run = plan.create()
run.send('order')
run.advanceTo(1)
const stored = await saves.save('north', run)
assert.deepEqual(stored, {ok: true, value: 1})
run.dispose()

const heard = []
const restored = await saves.resume('north', plan, { onEmit: output => heard.push(output.name) })
const { run: next, revision } = restored.value
assert.deepEqual(heard, [])
next.advanceTo(3)
assert.deepEqual(heard, ['arrived'])
assert.equal((await saves.save('north', next, revision)).value, 2)
const stale = await saves.save('north', next, revision)
assert.equal(stale.error.code, 'save.conflict')
next.dispose()
```

`save(slot, run, expectedRevision = 0, signal?)`은 저장소로 제어를 넘기기 전에 상태를 복사합니다. 0은 새 슬롯만 허용합니다. 다음 저장에는 이전에 읽거나 저장한 번호를 전달하세요. 충돌 시 다른 세션의 상태가 남습니다. 현재 슬롯을 다시 읽고 어떤 분기를 이어 갈지는 게임이 판단합니다. 저장은 자동으로 재시도하지 않습니다.

`find(slot, signal?)`은 슬롯이 없으면 `ok(null)`을 돌려줍니다. 어댑터가 보고한 오류는 코드가 `save.missing`과 같아도 실패로 유지합니다. [구역 스트리밍](streaming.ko.md)에서 새 게임을 생성해도 되는지 판단할 때 이 차이를 사용합니다.

`load(slot, signal?)`은 파일의 구조와 ID를 검사하고 필요한 버전 변환을 메모리에서 수행합니다. `resume(slot, plan, observers?, signal?)`은 실행 계획과 스냅샷 내부 참조까지 검사한 다음 독립된 실행기를 돌려줍니다. 동적으로 구조가 달라진 게임은 `load` 후 `restoreGameResult(saved.snapshot)`으로 복원할 수 있습니다. 이 경로에서 실행할 게임의 출처는 호스트가 확인하세요.

## 확정된 변경에 반응하기

`saveOnChange`에 엔티티 이름을 포함한 참조를 지정합니다. 여러 정책과 배열을 조합할 수 있습니다. 참조는 저장을 시작하는 조건입니다. 이어 하기에 필요한 전체 스냅샷이 하나의 슬롯에 들어갑니다. 정책만 선언하면 구독은 생기지 않습니다. 호스트가 `watch`로 실행기에 연결합니다.

```js
import assert from 'node:assert/strict'
import { game, entity, component, when, event, increment, ref, atomic, reject, compileGame }
  from 'everlight-engine/composition'
import { persistence, saveOnChange, compilePersistence, memoryStore }
  from 'everlight-engine/persistence'

const policy = persistence('camp', 1, saveOnChange(ref('Camp', 'fuel'), ref('Camp', 'water')))
const saves = compilePersistence(policy, memoryStore())
const plan = compileGame(game(entity('Camp', component('fuel', 5), component('water', 0),
  when(event('boil'), increment('fuel', -1), increment('water', 1)),
  when(event('refuse'), atomic(increment('fuel', -2), reject('camp.closed'))))))
const run = plan.create()
const bound = saves.watch('dawn', run)
assert.ok(bound.ok)
const watcher = bound.value
run.trySend('refuse')
assert.equal((await watcher.flush()).value, 0)
run.send('boil')
run.send('boil')
assert.equal((await watcher.close()).value, 1)
run.dispose()
const {run: next, revision} = (await saves.resume('dawn', plan)).value
assert.equal(next.read(ref('Camp', 'water')), 2)
const again = saves.watch('dawn', next, {revision}).value
next.send('boil')
assert.equal((await again.close()).value, 2)
next.dispose()
```

같은 동기 실행에서 여러 값이 바뀌면 다음 마이크로태스크에서 한 번 기록합니다. 원자적 규칙이 거부되면 구독 알림이 없으므로 쓰지 않습니다. 순차 실행에서 실패 전에 확정된 변경은 남습니다. 한 번에 한 건씩 쓰며 기다리는 동안 생긴 변경은 모아서 그 다음 번호로 기록합니다.

- `flush()`는 진행 중인 쓰기와 대기 중인 변경이 끝나면 저장 번호 또는 오류를 반환합니다. 구독은 유지합니다.
- `close()`는 구독을 풀고 마지막 변경을 즉시 캡처한 후 쓰기가 끝날 때까지 기다립니다. 실행기를 폐기하기 전에 호출하세요. 여러 번 닫아도 추가 저장은 발생하지 않습니다.
- `watch(slot, run, {revision, onError})`의 `onError`는 실패할 때 동기적으로 호출됩니다. 실패 후 자동 쓰기는 멈춥니다. 원인을 처리한 뒤 `retry()`로 최신 상태를 같은 번호 조건으로 다시 보낼 수 있습니다. 오류를 알리는 도중 호출한 `retry()`는 현재 시도의 결과를 받습니다. 알림이 예외를 던지면 `save.notification`의 `cause`에 원래 실패가 남습니다.
- `save.conflict`가 발생하면 구독이 종료됩니다. 다른 세션의 결과를 읽고 새로 연결하세요. 롤백·삭제·동일 이름으로 재생성한 직후 캡처를 시도하면 `save.detached`가 반환됩니다. 이전에 캡처해 이미 저장소로 전달한 쓰기는 완료될 수 있습니다.

## SQLite

Node 호스트에서 [DatabaseSync](https://nodejs.org/download/release/v24.4.0/docs/api/sqlite.html) 연결을 열고 닫습니다. 어댑터는 `everlight_saves` 테이블을 준비합니다. 최초 저장은 [중복 행을 덮어쓰지 않는 삽입](https://sqlite.org/lang_upsert.html)을, 다음 저장은 이전 번호를 조건으로 둔 갱신을 한 문장으로 수행합니다. 연결에 완료하지 않은 트랜잭션이 있으면 `save.transaction`을 반환합니다. 동기식 연결이므로 긴 입출력을 처리하는 서버에서는 저장 작업을 별도 작업자로 분리하세요.

```js
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { compileGame, game, entity, component } from 'everlight-engine/composition'
import { persistence, compilePersistence } from 'everlight-engine/persistence'
import { sqliteStore } from 'everlight-engine/persistence/sqlite'

const db = new DatabaseSync(':memory:')
try {
  const store = sqliteStore(db)
  assert.ok(store.ok)
  const saves = compilePersistence(persistence('harbor', 1), store.value)
  const run = compileGame(game(entity('Pier', component('depth', 12)))).create()
  assert.equal((await saves.save('dawn', run)).value, 1)
  assert.equal((await saves.load('dawn')).value.snapshot.tick, 0)
  run.dispose()
} finally {
  db.close()
}
```

예제의 `:memory:` 자리에 데이터베이스 파일 경로를 사용하면 프로세스를 종료한 뒤에도 불러올 수 있습니다. DB 연결과 저장 경로는 정책 문서에 직렬화하지 않습니다.

## 브라우저 저장과 탭 간 충돌

브라우저에서는 `everlight-engine/persistence/indexeddb`를 선택합니다. 전용 데이터베이스 이름으로 연결을 열고 종료 시 닫으세요. 아래는 위 예제에서 만든 `run`을 브라우저의 새 슬롯에 넣는 함수입니다.

```ts
import { compilePersistence, persistence } from 'everlight-engine/persistence'
import { indexedDBStore } from 'everlight-engine/persistence/indexeddb'
import type { Simulation } from 'everlight-engine/composition'

export async function saveCamp(run: Simulation, revision = 0, signal?: AbortSignal) {
  const opened = await indexedDBStore('crossing-saves', { signal })
  if (!opened.ok) return opened
  try {
    const saves = compilePersistence(persistence('camp', 1), opened.value)
    return await saves.save('dawn', run, revision, signal)
  } finally {
    opened.value.close()
  }
}
```

번호 확인과 쓰기는 같은 [읽기·쓰기 트랜잭션](https://developer.mozilla.org/en-US/docs/Web/API/IDBTransaction)에서 처리합니다. 성공은 [트랜잭션 완료](https://developer.mozilla.org/en-US/docs/Web/API/IDBTransaction/complete_event)까지 기다린 후 반환합니다. 두 탭이 같은 번호에서 시작하면 한 탭에만 새 번호가 주어집니다. 취소가 늦어 [중단이 불가능한 경우](https://developer.mozilla.org/en-US/docs/Web/API/IDBTransaction/abort) 실제 완료 결과를 반환합니다.

다른 탭에서 데이터베이스를 삭제하거나 [버전을 변경할 때](https://developer.mozilla.org/en-US/docs/Web/API/IDBDatabase/versionchange_event) 이전 연결이 닫힙니다. 닫힌 연결은 `save.closed`를 반환합니다. IndexedDB를 제공하지 않는 호스트는 `save.unavailable`을 반환하며 모듈을 가져올 때는 브라우저에 접근하지 않습니다. 저장소는 브라우저의 사이트별 데이터 정책을 따릅니다. 오프라인 동작은 `npm run test:persistence:browser`로 확인합니다.

## 게임 데이터 버전 변환

`migrate(1, 'pack.capacity')`는 1에서 2로 가는 한 단계입니다. 변환 이름은 호스트가 등록한 함수에서만 찾습니다. 같은 출발 버전의 중복과 등록되지 않은 연산은 컴파일 오류입니다. 필요한 단계가 없거나 저장 파일이 더 최신이면 복원을 중단합니다. 변환이 실패하면 `save.migration`에 정책 경로, `cause`에 변환 오류를 보존합니다.

```js
import assert from 'node:assert/strict'
import { game, entity, component, compileGame, attach, restoreGame, ok, ref } from 'everlight-engine/composition'
import { persistence, compilePersistence, migrate, memoryStore } from 'everlight-engine/persistence'

const store = memoryStore()
const old = compilePersistence(persistence('crossing', 1), store)
const initial = compileGame(game(entity('Pack', component('count', 3)))).create()
await old.save('camp', initial)
initial.dispose()

const policy = persistence('crossing', 2, migrate(1, 'pack.capacity'))
const current = compilePersistence(policy, store, {
  'pack.capacity': snapshot => {
    const run = restoreGame(snapshot)
    try {
      const edit = run.edit(attach('Pack', component('capacity', 12)))
      return edit.ok ? ok(run.snapshot()) : edit
    } finally {
      run.dispose()
    }
  },
})
const upgraded = (await current.load('camp')).value
assert.equal((await old.load('camp')).value.gameVersion, 1)
const run = restoreGame(upgraded.snapshot)
assert.equal(run.read(ref('Pack', 'capacity')), 12)
assert.equal((await current.save('camp', run, upgraded.revision)).value, 2)
run.dispose()
```

## 서버 복원과 검사

Studio의 **선언 검사**에서 JSON 또는 YAML 저장 파일을 열면 게임 ID, 데이터 버전, 슬롯과 저장 번호를 표시합니다. 시각을 비우면 스냅샷에 기록된 시각을 사용합니다. 더 늦은 시각을 지정하면 해당 시각까지 실행을 이어갑니다. 오류를 선택하면 저장된 규칙과 원인, 손상된 값이 있는 본문으로 이동합니다. 사본을 검사하는 동안 원래 슬롯은 갱신되지 않습니다. 게임에 등록한 버전 변환은 호스트의 `load`에서만 수행합니다.

`saves.save(slot, host, revision)`은 시뮬레이션을 저장합니다. 접속자, 연결, 응답 이력과 클라이언트별 전송 상태는 저장하지 않습니다. 같은 네트워크 계획의 `plan.resume(newSession, saved.snapshot)`에 재시작마다 새로운 세션 ID를 지정하세요. 클라이언트가 다시 참가하면 저장된 게임 상태에 현재 복제 정책이 적용됩니다. 서버 저장 파일에는 비공개 필드도 들어가므로 클라이언트에 전달하지 마세요. 저장 시점 이후 외부 시스템에서 발생한 거래의 중복 제거는 별도 조정이 필요합니다.

```sh
everlight-inspect --schema=persistence
everlight-inspect --schema=save
everlight-inspect camp.json --at=3s --trace
node --import tsx --test tests/composition-persistence.test.ts
```
