import { DatabaseSync } from 'node:sqlite'
import { writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { sqliteStore } from '../../packages/engine/src/persistence/sqlite'
import type { SaveStore } from '../../packages/engine/src/persistence/store'
import { command, durablePlan } from './durable'
import { take } from './h2-fixed'
import { receiver } from './receiver'

const [file, cut] = process.argv.slice(2)
const db = new DatabaseSync(file)
db.exec('PRAGMA busy_timeout=5000')
const store = take(sqliteStore(db))
const plan = durablePlan()
function crash(at: string) {
  if (at === cut) process.kill(process.pid, 'SIGKILL')
}

if (cut === 'race') {
  const guarded: SaveStore = {
    ...store,
    async read(k) {
      const head = await store.read(k)
      const go = once(process, 'message')
      process.send!('ready')
      await go
      return head
    },
  }
  const result = await plan.openDurable('persistent', 'Shop', { store: guarded, mode: 'resume' })
  if (result.ok) take(await result.value.close())
  process.send!(result.ok ? 'claimed' : result.error.code)
  process.disconnect?.()
} else {
  const guarded: SaveStore = {
    ...store,
    async write(k, revision, text) {
      const stage = revision === 2 ? 'admit' : revision === 3 ? 'final' : 'setup'
      crash('before-' + stage)
      const saved = await store.write(k, revision, text)
      if (saved.ok) crash('after-' + stage)
      return saved
    },
  }
  const r = take(
    await plan.openDurable('persistent', 'Shop', { store: guarded, mode: 'create', seed: 71 }),
  )
  const a = take(await r.join('customer', 'Ada'))
  const request = command(a, 1, 'buy', 2)
  writeFileSync(file + '.request', JSON.stringify(request))
  take(await r.exchange('customer', request))
  take(await r.step())
  const apply = receiver(db)
  take(
    await r.flush((o, term) => {
      apply(o, term)
      crash('after-payment')
    }),
  )
  throw Error('Fault was not reached')
}
db.close()
