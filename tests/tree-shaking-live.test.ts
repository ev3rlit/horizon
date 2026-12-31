import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'
import * as authoring from 'everlight-engine/authoring'
import * as bundle from 'everlight-engine/bundle'
import * as game from 'everlight-engine/bundle/game'
import * as composition from 'everlight-engine/composition'
import * as live from 'everlight-engine/live'
import * as modeling from 'everlight-engine/modeling'
import * as progressive from 'everlight-engine/progressive'
import { EngineFault, type Result } from 'everlight-engine/result'

function read<T>(result: Result<T>) {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}

const normal = composition.lambda(['n'], ({ n }) => composition.multiply(n, 2))
const discount = composition.lambda(['n'], ({ n }) => composition.invoke('reserve', n))
const distance = composition.lambda(['n'], ({ n }) => composition.squareRoot(n))
function meter(rate = normal) {
  return composition.game(
    composition.functions({
      normal: rate,
      reserve: composition.lambda(['n'], ({ n }) => composition.divide(n, 2)),
    }),
    composition.entity(
      'Meter',
      composition.when(
        composition.event('go'),
        composition.emit('price', composition.invoke('normal', composition.payload())),
      ),
    ),
  )
}
const part = (source: composition.Game) => read(bundle.game('meter', source))
const standard = part(meter())
const discounted = part(meter(discount))
const fixed = { kind: 'fixed' } as const
const finite = { kind: 'finite', alternatives: [discounted] } as const
const open = { kind: 'open' } as const
function deploy(current: bundle.Part, scope: bundle.Target['scope']) {
  const target = bundle.target({
    platform: 'node',
    strict: true,
    scope,
    events: [{ part: 'meter', name: 'go' }],
    observations: [{ part: 'meter', kind: 'effect', subject: 'price', clock: 'event' }],
  })
  return read(bundle.plan(current, target, bundle.catalog()))
}
function link(plan: bundle.Plan, source: composition.Game, revision: string) {
  return read(game.linkGame(source, {}, read(bundle.defaults(plan, 'meter', revision))))
}
function start(plan: bundle.Plan) {
  return live.bindLiveGame('counter', link(plan, meter(), standard.revision).create(), {
    events: { go: { min: 0, max: 100 } },
    states: {},
    functions: ['normal', 'reserve'],
    observe: () => ({}),
  })
}
type Counter = ReturnType<typeof start>
function price(owner: Counter) {
  const result = owner.execute({ operation: { kind: 'event', id: 'go', value: 8 } })
  assert.ok('effects' in result && result.effects.length === 1)
  return result.effects[0].value
}

// The bundle admits a complete candidate. The original owner is still the
// only writer, including when the same declaration recurs after undo.
function replace(
  owner: Counter,
  plan: bundle.Plan,
  rate: typeof normal,
  base: string,
  revision: number,
) {
  const source = owner.source()
  const definition = { ...source.functions!.normal, body: rate.body }
  const candidate = { ...source, functions: { ...source.functions, normal: definition } }
  const next = part(candidate)
  const approved = read(bundle.authorize(plan, part(source).revision, base, next))
  const prepared = plan.target.scope.kind === 'open' ? deploy(next, open) : plan
  link(prepared, candidate, approved)
  owner.apply({
    baseRevision: revision,
    patch: [{ op: 'replace', path: '/functions/normal/body', value: rate.body }],
  })
  assert.equal(part(owner.source()).revision, approved)
}

test('T07 | Live can reach reserve, undo, and reject stale or unlisted revisions without writing', (t) => {
  const plan = deploy(standard, finite)
  const counter = start(plan)
  t.after(() => counter.close())
  const values = [price(counter)]
  const before = counter.checkpoint()
  const state = counter.observe()
  assert.throws(
    () => replace(counter, deploy(standard, fixed), discount, standard.revision, 0),
    /bundle.unsupported/,
  )
  assert.throws(() => replace(counter, plan, distance, standard.revision, 0), /bundle.unsupported/)
  assert.throws(() => replace(counter, plan, discount, discounted.revision, 0), /bundle.stale/)
  assert.deepEqual(counter.observe(), state)
  assert.deepEqual(counter.checkpoint(), before)
  assert.throws(() => counter.apply({ baseRevision: 0, history: 'undo' }), /live.history/)

  replace(counter, plan, discount, standard.revision, 0)
  values.push(price(counter))
  const changed = counter.checkpoint()
  assert.throws(() => counter.apply({ baseRevision: 0, history: 'undo' }), /live.stale/)
  assert.deepEqual(counter.checkpoint(), changed)
  read(bundle.authorize(plan, part(counter.source()).revision, discounted.revision, standard))
  counter.apply({ baseRevision: 1, history: 'undo' })
  values.push(price(counter))
  assert.deepEqual(values, [16, 4, 16])
  assert.equal(part(counter.source()).revision, standard.revision)
  assert.throws(() => replace(counter, plan, discount, standard.revision, 0), /live.stale/)
  assert.equal(counter.observe().revision, 2)
  assert.deepEqual(counter.source(), meter())
})

test('T07 | Open Live retains the owner policy and exports only the confirmed function body', (t) => {
  const editing = deploy(standard, open)
  const owner = start(editing)
  t.after(() => owner.close())
  assert.ok(editing.variants[0].choices[0].full)
  const initial = owner.checkpoint()
  for (const op of ['replace', 'add']) {
    assert.throws(
      () => owner.apply({ baseRevision: 0, patch: [{ op, path: '/functions/newFn/body', value: 2 }] }),
      (error: unknown) =>
        error instanceof EngineFault &&
        error.path[0] === 'patch' &&
        (op === 'add' || error.data.code === 'live.unsupported'),
    )
  }
  // A valid, deployable game is not necessarily a legal hot replacement.
  assert.throws(() => replace(owner, editing, distance, standard.revision, 0), /live.incompatible/)
  assert.deepEqual(owner.checkpoint(), initial)
  assert.equal(owner.observe().revision, 0)
  replace(owner, editing, discount, standard.revision, 0)
  assert.equal(price(owner), 4)
  const source = owner.source()
  const current = part(source)
  const published = deploy(current, fixed)
  assert.notEqual(published.fingerprint, editing.fingerprint)
  assert.ok(editing.providers.length > 0)
  assert.deepEqual(published.providers, [])
  const run = link(published, source, current.revision).create()
  t.after(() => run.dispose())
  assert.equal(run.send('go', 8)[0].value, 4)
  assert.throws(
    () => read(bundle.authorize(published, current.revision, current.revision, standard)),
    /bundle.unsupported/,
  )
  assert.equal(price(owner), 4)
})

test('T07 | The emitted finite deployment admits complete alternatives and preserves existing sessions', async (t) => {
  const [entry] = read(bundle.emit(deploy(standard, finite))).entries
  const root = fileURLToPath(new URL('../', import.meta.url))
  const output = await esbuild.build({
    absWorkingDir: root,
    stdin: { resolveDir: root, sourcefile: entry.name, contents: entry.contents },
    format: 'esm',
    platform: 'node',
    logLevel: 'silent',
    bundle: true,
    minify: true,
    write: false,
    metafile: true,
  })
  assert.equal(output.outputFiles.length, 1)
  assert.deepEqual(Object.values(output.metafile.outputs)[0].imports, [])
  const encoded = Buffer.from(output.outputFiles[0].contents).toString('base64')
  const installed = await import('data:text/javascript;base64,' + encoded)
  function openSession() {
    const linked = installed.link('meter')
    assert.ok(linked.ok)
    const session = linked.value.create()
    t.after(() => session.dispose())
    assert.ok(!('edit' in session))
    assert.throws(() => session.send('other', 8), /bundle.unsupported/)
    return () => session.send('go', 8)[0].value
  }
  const first = openSession()
  assert.equal(first(), 16)
  assert.equal(installed.compile('meter', meter(distance)).error.code, 'bundle.unsupported')
  const outside = part(meter(distance))
  assert.equal(installed.select(outside.revision, standard.revision).error.code, 'bundle.unsupported')
  assert.equal(installed.revision(), standard.revision)
  assert.equal(read(installed.select(discounted.revision, standard.revision)), discounted.revision)
  const second = openSession()
  assert.equal(second(), 4)
  assert.equal(installed.select(standard.revision, standard.revision).error.code, 'bundle.stale')
  assert.equal(installed.revision(), discounted.revision)
  assert.equal(read(installed.select(standard.revision, discounted.revision)), standard.revision)
  assert.deepEqual([first(), second(), openSession()()], [16, 4, 16])
})

test('T07 | Progressive resolves the pending carrier, isolates preview and recompiles the committed project', async (t) => {
  const assembly: modeling.ModelAssembly = {
    entry: 'scene.json',
    module: 'parts.json',
    alias: 'parts',
    firstSectionSize: 1,
    root: {
      kind: 'modeling.project',
      version: 1,
      id: 'ember',
      library: 'workshop@4',
      seed: 1,
      inputs: {},
      values: {},
      finishes: { steel: { binding: 'steel', version: 1 } },
    },
  }
  const pad = (id: string) =>
    modeling.modelParts.schema.parse(
      modeling.group(id, id, modeling.parts(modeling.pad('steel', [0, 0, 0], [10, 10, 10]))),
    )
  const tray = pad('tray')
  const carrier = modeling.modelParts.schema.parse(
    modeling.group('carrier', 'Carrier', ['call', '$rack']),
  )
  const source = read(authoring.readModelProjectSync(modeling.modelAssemblySource(assembly, [tray])))
  const baseline = read(modeling.compileModelProject(source))
  const doc = read(modeling.openModelProject(baseline, { scope: { id: 'ember', generation: 1 } }))
  const plan = read(
    progressive.compileProgressive(
      progressive.progressive<modeling.ModelGroupPart>([], progressive.sections),
      modeling.modelParts,
    ),
  )
  const run = read(plan.open(modeling.bindModelParts(doc), { input: 'open' }))
  t.after(() => {
    run.dispose()
    doc.dispose()
  })
  const append = (items: modeling.ModelGroupPart[], more = true) =>
    run.send({ kind: 'append', section: 'finish', items, ...(more && { more: true as const }) })
  const before = read(authoring.packModelProject(doc.read().source))
  const waiting = read(await append([carrier]))
  assert.equal(waiting.problem?.code, 'model.project.reference')
  assert.deepEqual(waiting.problem?.path, ['parts.json', 'rack'])
  assert.equal(waiting.previewId, undefined)
  assert.equal(waiting.pending.length, 1)
  assert.equal((await append([tray])).ok, false)
  assert.equal(run.read().version, waiting.version)
  const ready = read(await append([pad('rack')]))
  assert.ok(ready.previewId)
  assert.ok(read(run.preview(ready.previewId)).model.preview)
  assert.equal(doc.read().revision, 0)
  assert.equal(doc.read().canUndo, false)
  assert.equal(read(authoring.packModelProject(doc.read().source)), before)

  assert.equal(read(await append([], false)).historyAdded, 1)
  assert.equal(run.preview(ready.previewId).ok, false)
  const committed = doc.read()
  assert.equal(committed.revision, 1)
  assert.deepEqual(
    committed.source.root.groups.map((group) => group.id),
    ['tray', 'carrier', 'rack'],
  )
  const { entry, files } = JSON.parse(read(authoring.packModelProject(committed.source)))
  const reopened = read(authoring.readModelProjectSync({ entry, files }))
  const published = read(modeling.compileModelProject(reopened))
  assert.notEqual(published.contentId, baseline.contentId)
  const rebuilt = read(published.evaluate(committed.values, false))
  assert.equal(rebuilt.preview, false)
  const { revision, ...publishedModel } = committed.model.artifact
  assert.equal(revision, committed.revision)
  // The exported assembly opens a new history. Meshes, placements and
  // losses must still match the exact committed artifact.
  assert.deepEqual(rebuilt.artifact, { revision: 0, ...publishedModel })
})
