import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { spawnSync, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { stringify } from 'yaml'
import { declarationReader } from '../packages/engine/src/authoring'
import {
  game,
  entity,
  when,
  event,
  after,
  seconds,
  increment,
  component,
  ref,
  emit,
  sequence,
  compileGame,
  restoreGame,
  attach,
  err,
  ok,
  issue,
  type Result,
  type Snapshot,
} from '../packages/engine/src/composition'
import {
  persistence,
  migrate,
  compilePersistence,
  compilePersistenceResult,
  memoryStore,
  type SaveStore,
  saveSchema,
} from '../packages/engine/src/persistence'
import { sqliteStore } from '../packages/engine/src/persistence/sqlite'
import {
  network,
  replicate,
  replicationContract,
  clientInput,
  visibleTo,
  localOnly,
  replicatedFields,
  compileNetwork,
  replica,
} from '../packages/engine/src/network'
function value<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
const problem = (x: Result<unknown>) => {
  if (x.ok) assert.fail('expected failure')
  return x.error
}
const stock = ref('Depot', 'stock')
const data = game(
  entity(
    'Depot',
    component('stock', 8),
    component('serial', 85324),
    when(
      event('take'),
      sequence(increment('stock', -1), after(seconds(2), increment('stock', 1), emit('restocked'))),
    ),
  ),
)
const plan = compileGame(data)
const spec = persistence('twilight', 1)
function opener(store: SaveStore) {
  return compilePersistence(spec, store)
}

for (const kind of ['memory', 'sqlite'] as const)
  test(
    kind + ' compares revisions atomically without losing waiting tasks or replaying committed events',
    async (t) => {
      const db = new DatabaseSync(':memory:')
      t.after(() => db.close())
      const store = kind === 'memory' ? memoryStore() : value(sqliteStore(db))
      const a = opener(store),
        b = opener(store)
      const empty = await a.load('north')
      assert.equal(problem(empty).code, 'save.missing')
      const first = plan.create()
      first.send('take')
      first.advanceTo(0.8)
      const revision = value(await a.save('north', first))
      assert.equal(revision, 1)
      first.advanceTo(3)
      const saved = value(await b.load('north'))
      assert.equal(saved.snapshot.tick, 800000)
      assert.equal(saved.revision, 1)
      assert.ok(saveSchema.safeParse(JSON.parse(JSON.stringify(saved))).success)
      const outputs: string[] = []
      const restored = value(await a.resume('north', plan, { onEmit: (o) => outputs.push(o.name) }))
      assert.equal(restored.run.read(stock), 7)
      assert.deepEqual(outputs, [])
      restored.run.advanceTo(2)
      restored.run.advanceTo(5)
      assert.deepEqual(outputs, ['restocked'])
      assert.equal(restored.run.read(stock), 8)
      const race = await Promise.all([
        a.save('north', first, revision),
        b.save('north', restored.run, revision),
      ])
      assert.deepEqual(race.map((x) => (x.ok ? x.value : x.error.code)).sort(), [2, 'save.conflict'])
      assert.equal(value(await b.load('north')).snapshot.tick, race[0].ok ? 3000000 : 5000000)
      assert.equal(problem(await a.save('north', first)).code, 'save.conflict')
      assert.equal(problem(await a.save('south', first, 42)).code, 'save.conflict')
      assert.equal(problem(await a.load('south')).code, 'save.missing')
      assert.equal(
        problem(await compilePersistence(persistence('other', 1), store).load('north')).code,
        'save.missing',
      )
    },
  )
test('Migrations preserve continuations and revision, with no write until explicit save', async () => {
  const store = memoryStore()
  const first = opener(store)
  const run = plan.create()
  run.send('take')
  value(await first.save('slot', run))
  const config = persistence('twilight', 3, migrate(1, 'add.capacity'), migrate(2, 'add.weight'))
  const reader = declarationReader((doc) => doc)
  const order: string[] = []
  const add = (id: string) => (snapshot: Snapshot) => {
    order.push(id)
    const next = restoreGame(snapshot)
    const report = next.edit(attach('Depot', component(id, 5)))
    return report.ok ? ok(next.snapshot()) : report
  }
  const next = compilePersistence(reader.yaml(stringify(config)), store, {
    'add.capacity': add('capacity'),
    'add.weight': add('weight'),
  })
  assert.deepEqual(next.ir, config)
  const changed = value(await next.load('slot'))
  assert.deepEqual(order, ['capacity', 'weight'])
  const restored = restoreGame(changed.snapshot)
  assert.equal(restored.read(stock), 7)
  assert.equal(restored.read(ref('Depot', 'capacity')), 5)
  restored.advanceTo(2)
  assert.equal(restored.read(stock), 8)
  assert.equal(changed.gameVersion, 3)
  assert.equal(value(await first.load('slot')).gameVersion, 1)
  assert.equal(value(await next.save('slot', restored, changed.revision)), 2)
  assert.equal(problem(await first.load('slot')).code, 'save.newer')
  value(await next.load('slot'))
  assert.equal(order.length, 2)
})
test('Bad versions, missing registrations, failed conversion and invalid content preserve the old save', async () => {
  const store = memoryStore()
  const old = opener(store)
  value(await old.save('slot', plan.create()))
  const upgrade = persistence('twilight', 2, migrate(1, 'upgrade'))
  const unknown = problem(compilePersistenceResult(upgrade, store))
  assert.equal(unknown.code, 'save.unknownMigration')
  assert.deepEqual(unknown.path, ['policies', 0, 'operation'])
  assert.equal(
    problem(compilePersistenceResult(persistence('twilight', 2, migrate(1, 'toString')), store)).code,
    'save.unknownMigration',
  )
  const gap = compilePersistence(persistence('twilight', 3), store)
  assert.equal(problem(await gap.load('slot')).code, 'save.migrationMissing')
  const broken = compilePersistence(upgrade, store, {
    upgrade: () => err(issue('inventory.capacity', { kind: 'rejection', path: ['base', 0] })),
  })
  const failed = problem(await broken.load('slot'))
  assert.equal(failed.code, 'save.migration')
  assert.equal(failed.cause?.code, 'inventory.capacity')
  assert.deepEqual(failed.path, ['policies', 0])
  const valid = value(await old.load('slot'))
  const wrongPlan = compileGame(game(entity('Cabin', component('heat', 3))))
  assert.equal(problem(await old.resume('slot', wrongPlan)).code, 'snapshot.plan')
  assert.equal(valid.revision, 1)
  const cancelled = new AbortController()
  cancelled.abort()
  assert.equal(problem(await old.save('slot', plan.create(), 1, cancelled.signal)).kind, 'cancelled')
  assert.equal(problem(await old.load('slot', cancelled.signal)).kind, 'cancelled')
  assert.equal(value(await old.load('slot')).revision, 1)
  assert.equal(problem(await old.load('../slot')).code, 'schema.invalid')
})
test('A mismatched slot, malformed body or thrown adapter failure remains data', async () => {
  const store = memoryStore()
  const slots = opener(store)
  value(await slots.save('slot', plan.create()))
  const valid = value(await slots.load('slot'))
  let readText = ''
  const adapter: SaveStore = {
    read: () => ok({ revision: 1, text: readText }),
    write() {
      throw new Error('disk full')
    },
  }
  const other = opener(adapter)
  readText = JSON.stringify({ ...valid, slot: 'copied' })
  assert.equal(problem(await other.load('slot')).code, 'save.identity')
  readText = JSON.stringify({ ...valid, revision: 8 })
  assert.equal(problem(await other.load('slot')).code, 'save.revision')
  readText = '{"kind":"broken"'
  assert.equal(problem(await other.load('slot')).code, 'save.invalid')
  const failed = problem(await other.save('slot', plan.create()))
  assert.equal(failed.code, 'save.write')
  assert.doesNotMatch(JSON.stringify(failed), /stack|node:internal/)
})
test('A new Node process reads a SQLite save and advances past a delayed effect exactly once', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'everlight-store-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'state.sqlite')
  const db = new DatabaseSync(file)
  const original = plan.create()
  original.send('take')
  original.advanceTo(1)
  value(await opener(value(sqliteStore(db))).save('checkpoint', original))
  db.close()
  const code = `
  import {DatabaseSync} from 'node:sqlite'
  import {sqliteStore}from './packages/engine/src/persistence/sqlite.ts'
  import {compilePersistence,persistence}from './packages/engine/src/persistence/index.ts'
  import {restoreGame}from './packages/engine/src/composition/index.ts'
  const db=new DatabaseSync(process.argv[1])
  const saves=compilePersistence(persistence('twilight',1),sqliteStore(db).value)
  const load=(await saves.load('checkpoint')).value
  const outputs=[]
  const run=restoreGame(load.snapshot,{onEmit:x=>outputs.push(x.name)})
  run.advanceTo(3)
  const revision=await saves.save('checkpoint',run,load.revision)
  db.close()
  console.log(JSON.stringify({outputs,revision:revision.value,tick:run.snapshot().tick}))
 `
  const child = spawnSync(
    process.execPath,
    ['--import', 'tsx', '--input-type=module', '-e', code, file],
    { encoding: 'utf8' },
  )
  assert.equal(child.status, 0, child.stderr)
  assert.deepEqual(JSON.parse(child.stdout), { outputs: ['restocked'], revision: 2, tick: 3000000 })
  const fresh = new DatabaseSync(file)
  const saved = value(await opener(value(sqliteStore(fresh))).load('checkpoint'))
  original.advanceTo(3)
  assert.deepEqual(saved.snapshot, original.snapshot())
  fresh.close()
})
test('A reconnected owner sees only committed inventory. Commands from a previous server session cannot be reused', async () => {
  const required = replicationContract(
    'carry',
    1,
    replicate(stock, clientInput('Ada', 'take'), visibleTo('Ada')),
    localOnly(ref('Depot', 'serial')),
  )
  const networkPlan = compileNetwork(network(data, required, replicatedFields(required)))
  const saves = opener(memoryStore())
  const first = networkPlan.server('dayOne')
  const owner = replica('Ada')
  value(owner.accept(value(first.join('Ada'))))
  const command = value(owner.command(stock, 1, 7))
  value(first.receive('Ada', command))
  value(first.advanceTo(1))
  value(await saves.save('slot', first))
  first.dispose()
  const resumed = value(networkPlan.resume('dayTwo', value(await saves.load('slot')).snapshot))
  const peer = replica('Ada')
  value(peer.accept(value(resumed.join('Ada'))))
  assert.equal(peer.read(stock), 7)
  assert.equal(problem(resumed.receive('Ada', command)).code, 'network.epoch')
  const other = value(resumed.join('Bo'))
  assert.deepEqual(other.fields, [])
  assert.doesNotMatch(JSON.stringify(other), /serial|stock|85324/)
  value(resumed.advanceTo(2))
  value(peer.accept(value(resumed.frame('Ada', peer.cursor))))
  assert.equal(peer.read(stock), 8)
  resumed.dispose()
})

test('SQLite never reports a pending outer transaction as saved, and an aborted write keeps the prior revision', async (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const slots = opener(value(sqliteStore(db)))
  const run = plan.create()
  value(await slots.save('slot', run))
  run.send('take')
  db.exec('BEGIN')
  const pending = await slots.save('slot', run, 1)
  db.exec('ROLLBACK')
  assert.equal(problem(pending).code, 'save.transaction')
  db.exec(
    "CREATE TRIGGER block_write BEFORE UPDATE ON everlight_saves BEGIN SELECT RAISE(ABORT,'read only'); END",
  )
  const failure = await slots.save('slot', run, 1)
  assert.equal(problem(failure).code, 'save.write')
  const result = value(await slots.load('slot'))
  assert.equal(result.revision, 1)
  assert.deepEqual(result.snapshot, plan.create().snapshot())
})
test('Six processes cannot win a compare-and-set race for the same SQLite slot', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'everlight-cas-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'state.sqlite')
  const db = new DatabaseSync(file)
  const slots = opener(value(sqliteStore(db)))
  t.after(() => db.close())
  value(await slots.save('race', plan.create()))
  const baseline = JSON.stringify(value(await slots.load('race')).snapshot)
  const contenders = Array.from({ length: 6 }, async (_, index) => {
    const code = `
     import {DatabaseSync} from 'node:sqlite'
     import {sqliteStore}from './packages/engine/src/persistence/sqlite.ts'
     import {compilePersistence,persistence}from './packages/engine/src/persistence/index.ts'
     import {restoreGame}from './packages/engine/src/composition/index.ts'
     const db=new DatabaseSync(process.argv[1],{timeout:3000})
     const store=sqliteStore(db).value
     const saves=compilePersistence(persistence('twilight',1),store)
     const run=restoreGame(JSON.parse(process.argv[3]))
     run.advanceTo(Number(process.argv[2]))
     console.log(JSON.stringify(await saves.save('race',run,1)))
     db.close()
   `
    const { stdout } = await promisify(execFile)(process.execPath, [
      '--import',
      'tsx',
      '--input-type=module',
      '-e',
      code,
      file,
      String(index + 1),
      baseline,
    ])
    return JSON.parse(stdout) as Result<number>
  })
  const results = await Promise.all(contenders)
  assert.equal(results.filter((r) => r.ok).length, 1)
  assert.equal(results.filter((r) => !r.ok && r.error.code === 'save.conflict').length, 5)
  const saved = value(await slots.load('race'))
  assert.equal(saved.revision, 2)
  assert.equal(saved.snapshot.tick, (results.findIndex((r) => r.ok) + 1) * 1e6)
})
