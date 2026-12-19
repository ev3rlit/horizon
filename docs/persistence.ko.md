# 저장 슬롯과 이어 하기

[실행 스냅샷](algebra.ko.md) · [저장 정책 스키마](persistence.schema.json) · [저장 파일 스키마](save.schema.json) · [복제 계약](network.ko.md)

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

`load(slot, signal?)`은 파일의 구조와 ID를 검사하고 필요한 버전 변환을 메모리에서 수행합니다. `resume(slot, plan, observers?, signal?)`은 실행 계획과 스냅샷 내부 참조까지 검사한 다음 독립된 실행기를 돌려줍니다. 동적으로 구조가 달라진 게임은 `load` 후 `restoreGameResult(saved.snapshot)`으로 복원할 수 있습니다. 이 경로에서 실행할 게임의 출처는 호스트가 확인하세요.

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

`saves.save(slot, host, revision)`은 시뮬레이션을 저장합니다. 접속자, 연결, 응답 이력과 클라이언트별 전송 상태는 저장하지 않습니다. 같은 네트워크 계획의 `plan.resume(newSession, saved.snapshot)`에 재시작마다 새로운 세션 ID를 지정하세요. 클라이언트가 다시 참가하면 저장된 게임 상태에 현재 복제 정책이 적용됩니다. 서버 저장 파일에는 비공개 필드도 들어가므로 클라이언트에 전달하지 마세요. 저장 시점 이후 외부 시스템에서 발생한 거래의 중복 제거는 별도 조정이 필요합니다.

```sh
everlight-inspect --schema=persistence
everlight-inspect --schema=save
everlight-inspect camp.json --at=3s --trace
node --import tsx --test tests/composition-persistence.test.ts
```
