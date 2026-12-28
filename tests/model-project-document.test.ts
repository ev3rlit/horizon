import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import {
  openModelProject,
  type ProjectDocument,
  type ProjectOpen,
} from '../packages/engine/src/modeling/project-document.js'
import { compileModelProject } from '../packages/engine/src/modeling/project-plan.js'
import {
  readModelProjectSync,
  projectDigest,
  packModelProject,
} from '../packages/engine/src/modeling/project-source.js'
import { err, issue, ok } from '../packages/engine/src/result.js'
import { problem, value } from './support/operation.js'

const scope = { id: 'rig', generation: 9 }
const packageText = readFileSync(
  new URL('../docs/features/procedural-modeling/verification/v5/axles.model.json', import.meta.url),
  'utf8',
)
const source = value(readModelProjectSync({ packageText }))
const plan = value(compileModelProject(source))
function open(opts: Partial<ProjectOpen> = {}) {
  return value(openModelProject(plan, { scope, fileRevision: 'a', ...opts }))
}
function rear(doc: ProjectDocument) {
  return doc.read().model.artifact.instances[2].matrix[11]
}
const detail = (doc: ProjectDocument, bedLength = 2080) => value(doc.edit({ bedLength }))
test('a drag publishes read-only previews, then one reversible source and the correct rear sites', (t) => {
  const doc = open()
  t.after(() => doc.dispose())
  const base = doc.read()
  const [arg] = doc.inspect()
  assert.equal(arg.unit, 'mm')
  assert.equal(arg.affects.length, 2)
  assert.deepEqual(arg.path, ['values', 'bedLength'])
  assert.equal(doc.inspect(base.model.artifact.instances[0].id).length, 0)
  const intent = { kind: 'preview', drag: 1 } as const
  for (const bedLength of [1700, 1830, 2080]) {
    assert.equal(value(doc.edit({ bedLength }, intent)).kind, 'preview')
    const s = doc.read()
    assert.equal(s.source, base.source)
    assert.equal(s.preview!.values.bedLength, bedLength)
    assert.equal(s.canUndo, false)
    assert.equal(s.revision, 0)
  }
  doc.cancel()
  assert.equal(doc.read().preview, undefined)
  assert.equal(doc.read().model, base.model)
  value(doc.edit({ bedLength: 1920 }, { kind: 'preview', drag: 2 }))
  assert.equal(value(doc.edit({ bedLength: 2080 }, { kind: 'detail', drag: 2 })).kind, 'committed')
  assert.equal(rear(doc), 2.25)
  assert.equal(doc.read().model.artifact.meshes[0], base.model.artifact.meshes[0])
  assert.equal(doc.read().model.artifact.instances[0].matrix[11], -1.65)
  assert.equal(
    value(readModelProjectSync({ packageText: value(packModelProject(doc.read().source)) })).root.values
      .bedLength,
    2080,
  )
  assert.equal(value(doc.undo(1)).revision, 2)
  assert.equal(doc.read().canUndo, false)
  assert.equal(rear(doc), 1.75)
  assert.equal(doc.read().source.digest, source.digest)
  assert.equal(value(doc.redo(2)).revision, 3)
  assert.equal(rear(doc), 2.25)
  assert.equal(detail(doc).kind, 'unchanged')
  assert.equal(doc.read().revision, 3)
})

test('validation failure rolls back geometry and history and cannot poison another document', (t) => {
  let blocked = 2080
  const validateCandidate: ProjectOpen['validateCandidate'] = (c) =>
    c.values.bedLength === blocked ? err(issue('fixture.late')) : ok(undefined)
  const doc = open({ validateCandidate }),
    other = open({ scope: { ...scope, generation: 10 } })
  t.after(() => {
    doc.dispose()
    other.dispose()
  })
  const before = doc.read().model
  assert.equal(problem(doc.edit({ bedLength: 2080 })).code, 'fixture.late')
  assert.equal(detail(doc, 1580).revision, 0)
  assert.equal(doc.read().model, before)
  assert.equal(doc.read().canUndo, false)
  detail(other)
  blocked = 1580
  detail(doc)
  assert.equal(problem(doc.undo(1)).code, 'fixture.late')
  assert.equal(doc.read().canUndo, true)
  assert.equal(doc.read().canRedo, false)
  assert.equal(rear(other), 2.25)
  assert.equal(problem(openModelProject(plan, { scope, validateCandidate })).code, 'fixture.late')
})
test('only the latest ticket may commit and all request tags are checked', (t) => {
  const doc = open()
  t.after(() => doc.dispose())
  const original = value(doc.propose('bedLength', 2080))
  for (const patch of [
    { affects: [] },
    { unit: 'm' as const },
    { before: { value: 1550, unit: 'mm' } },
    { contentId: 'wrong' },
    { expectedFileRevision: 'b' },
    { scope: { ...scope, generation: 2 } },
  ]) {
    const job = value(doc.stage({ ...original, ...patch }))
    assert.equal(problem(job.complete()).code, 'model.stale')
  }
  const old = value(doc.stage(original))
  const latest = value(doc.stage(value(doc.propose('bedLength', 1790))))
  value(latest.complete())
  const end = doc.read()
  assert.equal(problem(old.complete()).code, 'model.stale')
  assert.equal(problem(old.complete()).code, 'execution.staleCompletion')
  assert.equal(problem(latest.complete()).code, 'execution.staleCompletion')
  assert.deepEqual(doc.read(), end)
  const cancelled = value(doc.stage(value(doc.propose('bedLength', 1900))))
  cancelled.cancel()
  assert.equal(problem(cancelled.complete()).code, 'execution.staleCompletion')
  assert.equal(doc.read().values.bedLength, 1790)
  assert.equal(problem(doc.edit({ bedLength: 1581 })).code, 'schema.invalid')
})
test('module + root lock change is one edit, stale source reads and unsynchronised changes fail', async (t) => {
  const doc = open()
  t.after(() => doc.dispose())
  const original = source.files.find((f) => f.path === 'layout.yaml')!
  const root = source.files.find((f) => f.path === source.entry)!
  const text = original.text.replace('value: 870', 'value: 860')
  const beforeDigest = source.digests[original.path]
  const change = {
    scope,
    revision: 0,
    expectedFileRevision: 'a',
    changes: [{ path: original.path, beforeDigest, text }],
  }
  assert.equal(problem(await doc.stageSource(change)).code, 'model.project.lock')
  assert.equal(doc.read().source, source)
  change.changes.push({
    path: source.entry,
    beforeDigest: source.digests[source.entry],
    text: root.text.replace(beforeDigest, projectDigest(text)),
  })
  const late = doc.stageSource(change)
  doc.cancel()
  assert.equal(problem(await late).code, 'model.stale')
  const job = value(await doc.stageSource(change))
  assert.equal(doc.read().source, source)
  value(job.complete())
  assert.equal(rear(doc), 1.76)
  assert.notEqual(doc.read().source.contentId, source.contentId)
  value(doc.undo(1))
  assert.equal(rear(doc), 1.75)
  assert.equal(doc.read().source, source)
})

test('confirmation owns the frame and invalidating a device waits for the last reader', async (t) => {
  const doc = open()
  t.after(() => doc.dispose())
  const released: number[] = []
  const show = (id: number, device = 1) =>
    doc.present({
      view: 'v',
      device,
      displayRevision: id,
      async submit(model) {
        return {
          value: model.artifact,
          confirmed: Promise.resolve(id + 10),
          release() {
            released.push(id)
          },
        }
      },
    })
  const first = value(await show(1))
  const instance = doc.read().model.artifact.instances[2].id
  const hit = { instance, revision: 1, triangle: 0 }
  assert.equal(value(doc.pick(first, hit)).preview, false)
  const held = value(doc.retain())
  value(doc.edit({ bedLength: 1920 }, { kind: 'preview', drag: 1 }))
  const preview = value(await show(2))
  assert.equal(value(doc.pick(preview, { ...hit, revision: 2 })).preview, true)
  assert.equal(problem(doc.pick(first, hit)).code, 'model.staleDisplay')
  detail(doc)
  assert.equal(problem(doc.pick(preview, { ...hit, revision: 2 })).code, 'model.staleDisplay')
  doc.invalidate('v', 1)
  assert.equal(problem(await show(3)).code, 'model.staleDisplay')
  value(await show(4, 2))
  doc.dispose()
  assert.deepEqual(released, [2, 4])
  held.release()
  held.release()
  assert.deepEqual(released, [2, 4, 1])
})
test('saving is serialized and the receipt cannot mark a newer edit as saved', async (t) => {
  const doc = open()
  t.after(() => doc.dispose())
  const done = deferred<string>()
  const pending = doc.save(0, 'a', async (_, guard) => {
    guard()
    return done.promise
  })
  assert.equal(problem(await doc.save(0, 'a', async () => '')).code, 'revision.busy')
  detail(doc)
  done.resolve('b')
  assert.equal(value(await pending), 'b')
  assert.deepEqual(doc.read().file, { revision: 'b', evaluation: 0 })
  assert.notEqual(doc.read().evaluation, doc.read().file?.evaluation)
  const stale = doc.save(1, 'b', async (_, guard) => {
    detail(doc, 1700)
    guard()
    return 'c'
  })
  assert.equal(problem(await stale).code, 'model.stale')
  assert.equal(doc.read().file?.revision, 'b')
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

test('late preview acknowledgement releases one temporary lease and cannot displace detailed selection', async (t) => {
  const doc = open()
  t.after(() => doc.dispose())
  value(doc.edit({ bedLength: 1840 }, { kind: 'preview', drag: 1 }))
  const ack = deferred<number>(),
    started = deferred<void>()
  let released = 0
  const pending = doc.present({
    view: 'editor',
    device: 1,
    async submit(model) {
      started.resolve()
      return {
        value: model.artifact,
        confirmed: ack.promise,
        release() {
          released++
        },
      }
    },
  })
  await started.promise
  detail(doc)
  const frame = value(
    await doc.present({
      view: 'editor',
      device: 1,
      async submit(model) {
        return { value: model.artifact, confirmed: Promise.resolve(4), release() {} }
      },
    }),
  )
  ack.resolve(3)
  problem(await pending)
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(released, 1)
  assert.equal(doc.read().view, frame)
  const instance = doc.read().model.artifact.instances[2].id
  const ray = {
    revision: frame.displayRevision,
    instance,
    origin: [0.81, 0.415, 2],
    direction: [0, 0, 1],
  } as const
  assert.equal(value(doc.repick(frame, ray)).instance, instance)
  assert.equal(value(doc.repick(frame, { ...ray, origin: [100, 0, 0] })).face, undefined)
  assert.equal(problem(doc.repick({ ...frame, device: 2 }, ray)).code, 'model.staleDisplay')
})

test('TALUS follows a wheel to its defining module and never guesses between two split floor ribs', async (t) => {
  const asset = readFileSync(
    new URL('../examples/procedural-modeling/pickup/talus.model.json', import.meta.url),
    'utf8',
  )
  const project = value(compileModelProject(value(readModelProjectSync({ packageText: asset }))))
  const doc = value(openModelProject(project, { scope }))
  t.after(() => doc.dispose())
  function present() {
    return doc.present({
      view: 'app',
      device: 1,
      async submit(model) {
        return { value: model.artifact, confirmed: Promise.resolve(10), release() {} }
      },
    })
  }
  const a = value(await present())
  const wheel = value(
    doc.pick(a, { revision: a.displayRevision, instance: 'wheel_rubberRearR', triangle: 0 }),
  )
  assert.equal(wheel.location.group.file, 'project.yaml')
  assert.equal(wheel.location.definition?.file, 'runninggear.json')
  assert.equal(wheel.location.output?.file, 'tyre.json')
  assert.ok(wheel.location.output!.start.line > 1)
  const length = doc.inspect('wheel_rubberRearR').find((e) => e.field === 'bedLength')
  assert.equal(length?.source.file, 'project.yaml')
  assert.equal(length?.definition.file, 'design.json')
  detail(doc)
  const b = value(await present())
  const again = value(doc.reselect(b, wheel))
  assert.equal(again.kind, 'face')
  assert.equal(problem(doc.reselect(b, { ...wheel })).code, 'model.selectionOwner')
  const rib = value(doc.pick(b, { revision: b.displayRevision, instance: 'liner_dark', triangle: 624 }))
  assert.equal(rib.location.output?.file, 'tail.json')
  assert.deepEqual(rib.element?.key.slice(0, 2), [2, 0])
  value(doc.edit({ tread: 315 }))
  const c = value(await present())
  assert.deepEqual(value(doc.reselect(c, rib)), {
    kind: 'part',
    part: 'liner_dark',
    instance: 'liner_dark',
    reason: 'topology',
  })
})

test('only a successful detail edit can carry the last preview across gestures', (t) => {
  const used: (number | undefined)[] = []
  let reject = false
  const doc = value(
    openModelProject(
      {
        ...plan,
        evaluate(values, preview, previous) {
          if (preview) used.push(previous?.values.bedLength)
          return plan.evaluate(values, preview, previous)
        },
      },
      {
        scope,
        validateCandidate: () => (reject ? err(issue('fixture.late')) : ok(undefined)),
      },
    ),
  )
  t.after(doc.dispose)
  const move = (drag: number, bedLength: number) =>
    value(doc.edit({ bedLength }, { kind: 'preview', drag }))
  move(1, 1700)
  reject = true
  assert.equal(problem(doc.edit({ bedLength: 1700 })).code, 'fixture.late')
  reject = false
  move(2, 1820)
  detail(doc, 1820)
  move(3, 1850)
  value(doc.undo(1))
  move(4, 1860)
  const pending = value(doc.stage(value(doc.propose('bedLength', 1860))))
  pending.cancel()
  move(5, 1890)
  assert.deepEqual(used, [undefined, undefined, 1820, undefined, undefined])
  doc.dispose()
  assert.equal(problem(doc.edit({ bedLength: 1800 })).code, 'model.closed')
})
