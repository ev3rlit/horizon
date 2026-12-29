import assert from 'node:assert/strict'
import test from 'node:test'
import {
  readModelProjectSync,
  packModelProject,
  projectDigest,
  type ProjectSource,
} from 'everlight-engine/authoring'
import * as modeling from 'everlight-engine/modeling'
import { compileProgressive, progressive, sections, type Report } from 'everlight-engine/progressive'
import { err, issue, ok, type Result } from 'everlight-engine/result'
import { motorcycleProject } from '../examples/procedural-modeling/motorcycle/design.ts'
import { fixtures } from '../examples/procedural-modeling/motorcycle/fixtures.ts'

function read<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
const scope = { id: 'ember', generation: 1 }
const pack = (doc: modeling.ProjectDocument) => read(packModelProject(doc.read().source))
const plan = read(
  compileProgressive(progressive<modeling.ModelGroupPart>([], sections), modeling.modelParts),
)
const runOn = (doc: modeling.ProjectDocument) =>
  read(plan.open(modeling.bindModelParts(doc), { input: 'open' }))
function open(source: ProjectSource, validateCandidate?: modeling.ProjectOpen['validateCandidate']) {
  return read(
    modeling.openModelProject(read(modeling.compileModelProject(source)), { scope, validateCandidate }),
  )
}
const body = () => read(readModelProjectSync(motorcycleProject('body')))
const append = (items: readonly modeling.ModelGroupPart[], more = false) => ({
  kind: 'append' as const,
  section: 'finish',
  items,
  ...(more && { more: true as const }),
})
function revise(state: Report, ...items: modeling.ModelGroupPart[]) {
  return {
    kind: 'revise' as const,
    edits: items.map((item) => {
      const ref = state.pending.find((p) => p.id === item.id)!
      return { key: ref.key, beforeDigest: ref.digest, item }
    }),
  }
}
const lamp = (model: modeling.ProjectEvaluation) =>
  model.artifact.instances.find((p) => p.mesh.id === 'lamp_grille')!.mesh.positions
const [light, bars, guard] = fixtures.map((part) => modeling.modelParts.schema.parse(part))
const wider: modeling.ModelGroupPart = JSON.parse(
  JSON.stringify(light).replace('["list",103,6]', '["list",110,6]'),
)

test('PC08b/c | isolated structural previews, one final publication, separate lamp history', async (t) => {
  const doc = open(body())
  const run = runOn(doc)
  t.after(() => {
    run.dispose()
    doc.dispose()
  })
  const a = read(await run.send(append([light], true)))
  assert.equal(a.outcome, 'preview')
  const original = read(run.preview(a.previewId!))
  assert.equal(original.model.artifact.instances.length, 99)
  assert.equal(original.model.preview, true)
  assert.equal(doc.read().canUndo, false)
  read(doc.edit({ saddleHeight: 840 }))
  run.invalidate('edit')
  assert.equal(run.preview(a.previewId!).ok, false)
  const refreshed = read(await run.refresh())
  assert.equal(read(run.preview(refreshed.previewId!)).model.values.saddleHeight, 840)
  const before = pack(doc)
  const writes = doc.read().latest
  const correction = revise(refreshed, wider)
  const b = read(await run.send(correction))
  assert.notDeepEqual(lamp(read(run.preview(b.previewId!)).model), lamp(original.model))
  assert.equal((await run.send(correction)).ok, false)
  assert.equal(read(await run.send(revise(b, wider))).version, b.version)
  const c = read(await run.send(append([bars], true)))
  assert.equal(read(run.preview(c.previewId!)).model.artifact.instances.length, 108)
  assert.equal(run.preview(b.previewId!).ok, false)
  assert.ok(pack(doc) === before)
  assert.equal(doc.read().latest, writes)
  const finished = read(await run.send(append([guard])))
  assert.equal(doc.read().latest, writes + 1)
  assert.equal(doc.read().evaluation, writes + 1)
  const lampDefinition = () => doc.read().source.modules['parts.json'].functions?.[light.id]
  assert.deepEqual(lampDefinition(), wider.definition)
  assert.equal(finished.historyAdded, 2)
  assert.equal(finished.revision, 2)
  assert.equal(finished.count, 3)
  assert.equal(run.preview(c.previewId!).ok, false)
  const after = doc.read().model
  assert.equal(after.artifact.instances.length, 112)
  const originalDetail = read(
    read(modeling.compileModelProject(original.source)).evaluate(original.model.values, false),
  )
  assert.notDeepEqual(lamp(after), lamp(originalDetail))
  const final = pack(doc)
  const move = (dir: 'undo' | 'redo', revision: number, groups: number) => {
    read(doc[dir](revision - 1))
    const state = doc.read()
    assert.equal(state.revision, revision)
    assert.equal(state.values.saddleHeight, 840)
    assert.equal(state.source.root.groups.length, groups)
    return state.model
  }
  const restored = move('undo', 3, 18)
  assert.deepEqual(lamp(restored), lamp(originalDetail))
  assert.deepEqual(lampDefinition(), light.definition)
  const pristine = pack(doc)
  move('undo', 4, 15)
  assert.ok(pack(doc) === before)
  move('redo', 5, 18)
  assert.ok(pack(doc) === pristine)
  move('redo', 6, 18)
  assert.ok(pack(doc) === final)
  assert.equal(doc.read().canRedo, false)
})

const assembly: modeling.ModelAssembly = {
  entry: 'scene.json',
  alias: 'parts',
  module: 'parts.json',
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
const make = (name: string, n = 10) =>
  modeling.modelParts.schema.parse(
    modeling.group(name, name, modeling.parts(modeling.pad('steel', [0, 0, 0], [n, 10, 10]))),
  )
const tray = make('tray')
const rear = make('rack')
const baseSource = () => read(readModelProjectSync(modeling.modelAssemblySource(assembly, [tray])))

test('PC08a/09 | hand-formatted source and existing controls survive a single reversible assembly', async (t) => {
  const original = motorcycleProject('body')
  const root = original.files[0]
  root.text = root.text.replace('"seed": 42', '"seed"  :    42')
  const doc = open(read(readModelProjectSync(original)))
  const run = runOn(doc)
  t.after(() => {
    run.dispose()
    doc.dispose()
  })
  read(doc.edit({ saddleHeight: 840 }))
  run.invalidate('edit')
  const before = pack(doc)
  const finished = read(await run.send(append([light, bars, guard])))
  assert.equal(finished.historyAdded, 1)
  assert.equal(doc.read().values.saddleHeight, 840)
  assert.ok(
    doc
      .read()
      .source.files.find((f) => f.path === root.path)!
      .text.includes('"seed"  :    42'),
  )
  assert.throws(() => modeling.extendModelAssembly(doc.read().source, [light]))
  read(doc.undo(2))
  assert.ok(pack(doc) === before)
  read(doc.undo(3))
  assert.equal(doc.read().values.saddleHeight, 790)
})

test('PC08c | invalid intermediate version preserves source, history, redo and pending edits', async (t) => {
  let reject = false
  let step = 0
  const doc = open(baseSource(), (model) => {
    if (reject && !model.preview && ++step === 2) return err(issue('fixture.reject'))
    return ok(undefined)
  })
  const run = runOn(doc)
  t.after(() => {
    run.dispose()
    doc.dispose()
  })
  read(await run.send(append([make('old')])))
  read(doc.undo(1))
  run.invalidate('history')
  read(await run.send({ kind: 'resume' }))
  const before = pack(doc)
  const first = read(await run.send(append([rear], true)))
  const b = read(await run.send(revise(first, make('rack', 20))))
  const c = read(await run.send(revise(b, rear)))
  reject = true
  const failed = await run.send(append([make('end')]))
  assert.ok(!failed.ok)
  assert.equal(failed.error.code, 'fixture.reject')
  assert.equal(failed.error.context.historyIndex, 1)
  assert.deepEqual(failed.error.path.slice(0, 2), ['history', 1])
  assert.equal(run.read().count, c.count)
  assert.equal(run.read().pending.length, 1)
  assert.ok(pack(doc) === before)
  assert.equal(doc.read().revision, 2)
  assert.equal(doc.read().canRedo, true)
  reject = false
  assert.equal(read(await run.send(append([make('end')]))).historyAdded, 3)
  assert.equal(doc.read().canRedo, false)
  const final = pack(doc)
  read(doc.undo(3))
  assert.ok(pack(doc) !== final)
  read(doc.undo(4))
  assert.ok(pack(doc) === final)
  read(doc.undo(5))
  assert.ok(pack(doc) === before)
})

test('PC08c | the first publication with two affected parts preserves one correction and no empty project', async (t) => {
  let current: modeling.ProjectDocument | undefined
  const get = () => current
  const binding = modeling.bindModelParts({
    scope,
    assembly,
    get,
    install: (doc) => {
      current = doc
    },
  })
  const run = read(plan.open(binding, { input: 'open' }))
  t.after(() => {
    run.dispose()
    current?.dispose()
  })
  const a = read(await run.send(append([rear, tray], true)))
  assert.equal(a.revision, null)
  const b = read(await run.send(revise(a, make('rack', 20), make('tray', 30))))
  assert.equal(b.revision, null)
  assert.equal(get(), undefined)
  const done = read(await run.send(append([])))
  assert.equal(done.revision, 0)
  assert.equal(done.historyAdded, 1)
  const owner = get()!
  const changed = pack(owner)
  read(owner.undo(0))
  assert.equal(owner.read().canUndo, false)
  assert.ok(pack(owner) !== changed)
  assert.equal(owner.read().source.root.groups.length, 2)
  read(owner.redo(1))
  assert.ok(pack(owner) === changed)
})

test('PC07 | discarded work, foreign tokens and stale documents cannot publish', async (t) => {
  const doc = open(baseSource())
  t.after(() => doc.dispose())
  const binding = modeling.bindModelParts(doc)
  const other = modeling.bindModelParts(doc)
  const before = pack(doc)
  const batch = { initial: [{ key: 'r', item: rear }], revisions: [] }
  const first = read(await binding.prepare(binding.read(), batch))
  assert.equal(other.commit(first).ok, false)
  binding.discard(first)
  assert.equal(binding.commit(first).ok, false)
  assert.ok(pack(doc) === before)
  const a = read(await binding.prepare(binding.read(), batch))
  const b = read(await other.prepare(other.read(), batch))
  assert.equal(binding.commit(a).ok, false)
  assert.equal(read(other.commit(b)).revision, 1)
  assert.equal(other.commit(b).ok, false)
})

for (const existing of [true, false]) {
  const limit = existing ? 63 : 64
  test(`PC08c | ${limit} corrections fill the 64-step history exactly`, async (t) => {
    let doc = existing ? open(baseSource()) : undefined
    const binding = modeling.bindModelParts({
      scope,
      assembly,
      get: () => doc,
      install: (d) => {
        doc = d
      },
    })
    const run = read(plan.open(binding, { input: 'open' }))
    t.after(() => {
      run.dispose()
      doc?.dispose()
    })
    const before = doc
      ? pack(doc)
      : read(
          packModelProject(read(readModelProjectSync(modeling.modelAssemblySource(assembly, [rear])))),
        )
    let state = read(await run.send(append([rear], true)))
    for (let i = 1; i <= limit; ++i) state = read(await run.send(revise(state, make('rack', 10 + i))))
    const overflow = await run.send(revise(state, make('rack', 100)))
    assert.ok(!overflow.ok)
    assert.equal(overflow.error.code, 'progressive.limit')
    assert.equal(run.read().version, state.version)
    assert.ok(existing ? pack(doc!) === before : !doc)
    const result = read(await run.send(append([])))
    const revision = existing ? 1 : 0
    assert.deepEqual([result.historyAdded, result.revision], [64, revision])
    assert.ok(doc)
    for (let i = 0; i < 64; ++i) read(doc.undo(i + revision))
    assert.equal(doc.read().canUndo, false)
    assert.ok(pack(doc) === before)
  })
}

test('PC09 | compact source spanning the first boundary preserves order and empty function maps', () => {
  for (const functions of [undefined, {}]) {
    const snapshot = modeling.modelAssemblySource(assembly, [tray])
    const [root, mod] = snapshot.files
    const project = JSON.parse(root.text)
    const shared = { path: 'shared.json', text: mod.text }
    snapshot.files.push(shared)
    project.imports.shared = './shared.json'
    project.groups[0].prototype.call = 'shared.tray'
    project.lock.modules[shared.path] = projectDigest(shared.text)
    mod.text = JSON.stringify({ ...JSON.parse(mod.text), functions, finishes: project.finishes })
    project.lock.modules[mod.path] = projectDigest(mod.text)
    root.text = JSON.stringify(project)
    const source = read(readModelProjectSync(snapshot))
    read(modeling.compileModelProject(source))
    const { changes } = modeling.extendModelAssembly(source, [rear, make('bar')], {
      firstSectionSize: 2,
      alias: 'parts',
    })
    read(
      modeling.compileModelProject(
        read(
          readModelProjectSync({
            entry: source.entry,
            files: [...changes.map(({ path, text }) => ({ path, text })), shared],
          }),
        ),
      ),
    )
    assert.deepEqual(
      JSON.parse(changes[0].text).groups.map((g: modeling.ModelGroupPart) => g.id),
      ['tray', 'rack', 'bar'],
    )
    assert.deepEqual(Object.keys(JSON.parse(changes[1].text).functions), ['rack', 'bar'])
    assert.equal(JSON.parse(changes[0].text).lock.modules[mod.path], projectDigest(changes[1].text))
    assert.throws(() =>
      modeling.extendModelAssembly(source, [{ ...rear, prototype: { call: 'wrong.rack' } }], {
        alias: 'parts',
      }),
    )
  }
})

test('PC08c | detailed validation rejects the final version before a first or subsequent publication', async (t) => {
  for (const existing of [true, false]) {
    let reject = false,
      checked = 0
    const validateCandidate = (model: modeling.ProjectEvaluation) =>
      reject && !model.preview && ++checked === 2 ? err(issue('fixture.invalidFinal')) : ok(undefined)
    const doc = existing ? open(baseSource(), validateCandidate) : undefined
    const binding = modeling.bindModelParts({
      scope,
      assembly,
      validateCandidate,
      get: () => doc,
      install: () => assert.fail('unverified project installed'),
    })
    const run = read(plan.open(binding, { input: 'open' }))
    t.after(() => {
      run.dispose()
      doc?.dispose()
    })
    const a = read(await run.send(append([rear], true)))
    const b = read(await run.send(revise(a, make('rack', 20))))
    reject = true
    const result = await run.send(append([]))
    assert.ok(!result.ok)
    assert.equal(result.error.context.historyIndex, 1)
    assert.deepEqual(result.error.path, ['history', 1])
    assert.equal(run.read().previewId, b.previewId)
    assert.equal(run.read().count, 0)
    assert.equal(binding.read().revision, existing ? 0 : null)
    assert.ok(!doc?.read().canUndo)
  }
})

test('PC08b | only missing module functions defer a structural preview', async (t) => {
  const doc = open(baseSource())
  const run = runOn(doc)
  t.after(() => {
    run.dispose()
    doc.dispose()
  })
  const carrier = modeling.modelParts.schema.parse(
    modeling.group('carrier', 'Carrier', ['call', '$rack']),
  )
  const pending = read(await run.send(append([carrier], true)))
  assert.equal(pending.problem?.code, 'model.project.reference')
  assert.deepEqual(pending.problem?.path, ['parts.json', 'rack'])
  assert.equal(pending.previewId, undefined)
  assert.equal(pending.pending.length, 1)
  assert.equal((await run.send(append([tray], true))).ok, false)
  assert.equal(run.read().version, pending.version)
  const ready = read(await run.send(append([rear], true)))
  assert.ok(ready.previewId)
  assert.equal(doc.read().revision, 0)
  assert.equal(read(await run.send(append([]))).historyAdded, 1)
  assert.deepEqual(
    doc.read().source.root.groups.map((g) => g.id),
    ['tray', 'carrier', 'rack'],
  )
})
