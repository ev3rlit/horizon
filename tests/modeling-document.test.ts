import assert from 'node:assert/strict'
import test from 'node:test'
import { openPlant, posePlant } from '../examples/procedural-modeling/p4-plant.js'
import { workshopV3 } from '../packages/engine/src/modeling/index.js'
import { armorSource } from '../examples/procedural-modeling/armor.js'
import { mixedHistory, panelCalculation } from '../examples/procedural-modeling/p3-updates.js'
import { EngineFault, issue } from '../packages/engine/src/result.js'
import {
  openModelDocument,
  type ModelDocument,
  type ModelPresentation,
} from '../packages/engine/src/modeling/index.js'
import {
  inspectModelArguments,
  proposeModelEdit,
  type ModelRequest,
} from '../packages/engine/src/modeling/index.js'
import { materializeModel } from '../packages/engine/src/modeling/artifact.js'
import { solidVolume } from '../packages/engine/src/modeling/topology.js'
import { value, problem } from './support/operation.js'

const scope = { id: 'A/armor', generation: 1 }
function open(source: unknown = armorSource(), owner = scope, initialRequest = 7) {
  return value(openModelDocument(source, { scope: owner, fileRevision: 'f7', initialRequest }))
}
function change(
  doc: ModelDocument,
  next: ModelRequest['edit']['value'],
  call = 'plate',
  field = 'width',
) {
  const { scope, model, file } = doc.read()
  const arg = inspectModelArguments(model).find((a) => a.call === call && a.field === field)!
  return proposeModelEdit(model.plan, scope, arg, next, file?.revision)
}
function versions(doc: ModelDocument) {
  const { draft, evaluation, view, file } = doc.read()
  return [draft.request, evaluation, view?.evaluation, file?.revision]
}
function render(released: number[] = [], override: Partial<ModelPresentation> = {}): ModelPresentation {
  return {
    view: 'editor',
    device: 1,
    async submit(model) {
      return {
        value: value(materializeModel(model.parts, model.plan.revision)),
        confirmed: Promise.resolve(100 + model.plan.revision),
        release() {
          released.push(model.plan.revision)
        },
      }
    },
    ...override,
  }
}
test('P3-A/1 publishes the full operation and rejects stale, partial or revoked cuts', async (t) => {
  for (const kind of [
    'same',
    'changed',
    'mixed',
    'missing',
    'revoked',
    'stale',
    'unstamped',
    'wrongRevision',
    'bypass',
  ]) {
    const doc = value(
      openModelDocument(armorSource('query', 2), {
        scope,
        initialRequest: 7,
        fileRevision: 'f7',
        calculation: panelCalculation,
      }),
    )
    t.after(() => doc.dispose())
    value(await doc.present(render()))
    const history = mixedHistory(kind === 'changed')[1]
    const cut = {
      ...history.cut,
      scope,
      baseRevision: 0,
      stamps: history.cut.stamps.map((s) => ({ ...s, scope })),
    }
    if (kind === 'mixed') cut.stamps[1].at--
    if (kind === 'unstamped') cut.stamps.pop()
    if (kind === 'wrongRevision') cut.stamps[1].revision++
    const snapshot = { cut, values: structuredClone(history.values) }
    let valid = true
    const job = value(
      doc.stage(
        change(doc, kind === 'stale' ? 2 : history.full),
        kind === 'bypass'
          ? undefined
          : {
              inputs: {
                cut,
                snapshot: kind === 'missing' ? undefined : snapshot,
                current: (approved) =>
                  valid && approved.stamps[1].revision === history.cut.stamps[1].revision,
              },
            },
      ),
    )
    if (kind === 'revoked') valid = false
    // Producer storage may move on once the detached snapshot has been prepared.
    snapshot.values.length = 12
    snapshot.values.faces.length = 0
    const result = job.complete()
    if (kind === 'same' || kind === 'changed') {
      value(result)
      value(await doc.present(render()))
      const { calculated } = doc.read()
      assert.deepEqual(calculated?.outputs, history.published)
      assert.deepEqual(calculated?.cut, cut)
      assert.equal(change(doc, 9).before, 3)
      assert.deepEqual(versions(doc), [8, 8, 8, 'f7'])
      value(doc.undo(1))
      assert.equal(doc.read().calculated, undefined)
      assert.equal(change(doc, 9).before, 2)
    } else {
      const error = problem(result)
      if (kind === 'stale') {
        assert.equal(error.code, 'model.inputValue')
        assert.deepEqual(error.context, { expected: 3, actual: 2 })
        assert.deepEqual(error.path, ['program', 'compose', 0, 'options', 'width'])
      } else
        assert.equal(
          error.code,
          kind === 'missing' || kind === 'bypass' ? 'model.deferred' : 'model.inputCut',
        )
      assert.deepEqual(versions(doc), [8, 7, 7, 'f7'])
      assert.equal(doc.read().calculated, undefined)
      assert.equal(change(doc, 9).before, 2)
    }
  }
})
test('P3-A/2 publishes selected face identities again when two role changes preserve the count', () => {
  const states = mixedHistory('swap')
  assert.deepEqual(
    states.map((x) => x.published.width),
    [2, 3, 3],
  )
  assert.deepEqual(
    states.map((x) => x.roleCount),
    [6, 5, 5],
  )
  for (const state of states) {
    const expected = state.values.faces.filter((face) => face.role === 'armor').map((face) => face.key)
    assert.deepEqual(state.published.armor, expected)
    assert.equal(expected.length, state.roleCount)
  }
  const [, before, after] = states
  assert.notDeepEqual(before.published.armor, after.published.armor)
  assert.deepEqual(before.values.faces[0].key, ['plate', 'face', '+Y'])
  assert.deepEqual(after.values.faces[1].key, ['plate', 'face', '-Y'])
  assert.equal(after.cut.stamps[1].revision, before.cut.stamps[1].revision + 1)
})
test('P3-C/2 changing a selection axis moves only a dynamic face filter', async (t) => {
  for (const pin of [false, true]) {
    const source = armorSource('query')
    if (!pin) delete source.program.compose.find((x) => x.options.id === 'roof')!.options.pin
    const doc = open(source)
    t.after(() => doc.dispose())
    value(await doc.present(render()))
    const result = value(doc.stage(change(doc, [1, 0, 0], 'roof', 'axis'))).complete()
    if (pin) {
      assert.equal(problem(result).code, 'model.retargeted')
      assert.deepEqual(versions(doc), [8, 7, 7, 'f7'])
    } else {
      assert.deepEqual(value(result).model.selections[0].selection.faces[0].key, ['plate', 'face', '+X'])
      value(await doc.present(render()))
      assert.deepEqual(versions(doc), [8, 8, 8, 'f7'])
    }
  }
})
test('P3-C/3 rejects stale frame picks on a new pose, device and display revision', async (t) => {
  const doc = open()
  t.after(() => doc.dispose())
  const a = value(await doc.present(render([], { tick: 0 })))
  const hit = { revision: 0, instance: 'draw0', triangle: 0 }
  const picked = value(doc.pick(a, hit))
  const b = value(await doc.present(render([], { tick: 1 })))
  assert.equal(problem(doc.pick(a, hit)).code, 'model.staleDisplay')
  assert.deepEqual(value(doc.pick(b, hit)), picked)
  doc.invalidate('editor', 1)
  assert.equal(problem(doc.pick(b, hit)).code, 'model.staleDisplay')
  assert.equal(problem(await doc.present(render())).code, 'model.staleDisplay')
  const c = value(await doc.present(render([], { device: 2 })))
  assert.deepEqual(value(doc.pick(c, hit)), picked)
})
test('P3-D/4 portable source edits validate scope, content, ownership and their exact complete impact atomically', async (t) => {
  const a = open(),
    b = open(armorSource(), { ...scope, id: 'B/armor' })
  t.after(() => {
    a.dispose()
    b.dispose()
  })
  const start = b.read().model
  const frame = value(await a.present(render()))
  const selection = value(a.pick(frame, { revision: 0, instance: 'draw0', triangle: 0 }))
  const fields = inspectModelArguments(a.read().model, selection.part)
  assert.deepEqual(fields.find((x) => x.call === 'lift' && x.field === 'distance')!.affects, ['port'])
  assert.ok(!fields.some((x) => x.call === 'starboard'))
  const request = change(a, 8)
  assert.deepEqual(request.affects, ['port', 'starboard'])
  assert.equal(problem(b.stage(request)).code, 'model.stale')
  assert.equal(problem(a.stage({ ...request, scope: { ...scope, generation: 2 } })).code, 'model.stale')
  assert.equal(a.read().latest, 7)
  for (const [overrides, code] of [
    [{ unit: 'rad' }, 'unit'],
    [{ before: 7 }, 'before'],
    [{ contentId: 'foreign' }, 'library'],
    [{ affects: ['port'] }, 'affects'],
  ] as const) {
    const input = { ...request, ...structuredClone(overrides) } as ModelRequest
    assert.equal(problem(value(a.stage(input)).complete()).code, 'model.' + code)
  }
  for (const invalid of ['', -1]) {
    const result = value(a.stage([request, change(a, invalid, 'plate', 'height')])).complete()
    assert.equal(problem(result).code, 'schema.invalid')
    assert.equal(change(a, 0).before, 10)
    assert.equal(a.read().evaluation, 7)
    assert.equal(a.read().draft.batch instanceof Array, true)
  }
  const pending = value(a.stage(request))
  request.edit.value = 3
  const changed = value(pending.complete())
  assert.deepEqual(changed.edits[0].path, ['program', 'compose', 0, 'options', 'width'])
  assert.equal(change(a, 0).before, 8)
  assert.equal(solidVolume(changed.model.parts[1].solid), 192)
  assert.equal(problem(a.stage(request)).code, 'model.stale')
  assert.equal(
    problem(a.pick(frame, { revision: 0, instance: 'draw1', triangle: 0 })).code,
    'model.staleDisplay',
  )
  const roundTrip = value(a.undo(1)).model
  assert.equal(roundTrip.plan.revision, 2)
  assert.equal(solidVolume(roundTrip.parts[1].solid), 240)
  assert.equal(b.read().model, start)
  assert.equal(b.read().latest, 7)
})
for (const mode of ['reverse', 'invalid', 'device', 'file'] as const)
  test('P3-C/' + { reverse: 5, invalid: 6, device: 7, file: 8 }[mode] + ' ' + mode, async (t) => {
    const released: number[] = [],
      dropped: number[] = []
    const doc = open()
    t.after(() => doc.dispose())
    const first = value(await doc.present(render(released)))
    const reader = value(doc.retain()),
      other = value(doc.retain())
    const old = value(doc.stage(change(doc, 9), { release: () => dropped.push(8) }))
    const latest = value(doc.stage(change(doc, mode === 'invalid' ? -1 : 8)))
    const result = latest.complete()
    if (mode === 'invalid') {
      assert.equal(problem(result).code, 'schema.invalid')
      assert.deepEqual(versions(doc), [9, 7, 7, 'f7'])
    } else {
      assert.equal(value(result).model.plan.revision, 1)
      if (mode === 'device') {
        const failed = await doc.present(
          render(released, {
            async submit() {
              throw new EngineFault(issue('fixture.gpuPrepare'))
            },
          }),
        )
        assert.equal(problem(failed).code, 'fixture.gpuPrepare')
        assert.deepEqual(versions(doc), [9, 9, 7, 'f7'])
        assert.equal(
          problem(doc.pick(first, { revision: 0, instance: 'draw0', triangle: 0 })).code,
          'model.staleDisplay',
        )
      } else {
        value(await doc.present(render(released)))
        assert.deepEqual(versions(doc), [9, 9, 9, 'f7'])
        if (mode === 'file') {
          assert.equal(
            problem(
              await doc.save(1, 'f7', async () => {
                throw new EngineFault(issue('revision.conflict', { context: { current: 'fx' } }))
              }),
            ).context.current,
            'fx',
          )
          assert.equal(doc.read().file?.revision, 'f7')
        }
      }
    }
    const end = doc.read()
    assert.equal(problem(old.complete()).code, 'model.stale')
    assert.equal(problem(old.complete()).code, 'execution.staleCompletion')
    assert.deepEqual(dropped, [8])
    assert.deepEqual(doc.read(), end)
    assert.equal(released.length, 0)
    if (mode === 'device') value(await doc.present(render(released)))
    doc.dispose()
    reader.release()
    reader.release()
    assert.ok(!released.includes(0))
    other.release()
    assert.deepEqual(released, mode === 'invalid' ? [0] : [1, 0])
  })
test('P3-C/9 cancellation, close and reopen never resurrect candidates or release held frames', async () => {
  const doc = open(),
    released: number[] = []
  value(await doc.present(render(released)))
  const reader = value(doc.retain())
  const old = value(doc.stage(change(doc, 8), { release: () => released.push(8) }))
  old.cancel()
  assert.deepEqual(versions(doc), [7, 7, 7, 'f7'])
  const pending = value(doc.stage(change(doc, 8), { release: () => released.push(9) }))
  assert.equal(pending.request, 9)
  doc.dispose()
  const again = open(armorSource(), { ...scope, generation: 2 }, 0)
  value(await again.present(render()))
  assert.equal(problem(old.complete()).code, 'execution.closed')
  assert.equal(problem(pending.complete()).code, 'execution.closed')
  assert.deepEqual(versions(again), [0, 0, 0, 'f7'])
  assert.deepEqual(released, [8, 9])
  reader.release()
  assert.deepEqual(released, [8, 9, 0])
  again.dispose()
})
test('P3-C pending frames are not confirmed by submission and are discarded on a newer draft', async (t) => {
  const doc = open()
  t.after(() => doc.dispose())
  const first = value(await doc.present(render()))
  const { promise, resolve } = Promise.withResolvers<number>()
  const { promise: submitted, resolve: started } = Promise.withResolvers<void>()
  let freed = 0
  const pending = doc.present(
    render([], {
      async submit(model) {
        started()
        return {
          value: value(materializeModel(model.parts, 0)),
          confirmed: promise,
          release: () => {
            freed++
          },
        }
      },
    }),
  )
  await submitted
  const bad = value(doc.stage(change(doc, -1)))
  problem(bad.complete())
  assert.equal(doc.read().view, first)
  resolve(17)
  problem(await pending)
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(doc.read().view, first)
  assert.equal(freed, 1)
  assert.equal(doc.read().diagnostic?.code, 'schema.invalid')
})

test('P4-E a pose can advance the display revision independently without accepting stale artifacts', async (t) => {
  const { source, assets } = openPlant()
  const doc = value(
    openModelDocument(source, {
      scope: { id: 'garden', generation: 2 },
      definitions: workshopV3,
      assets,
    }),
  )
  t.after(() => doc.dispose())
  const model = doc.read().model
  assert.deepEqual(
    inspectModelArguments(model).find((x) => x.call === 'sculpted' && x.field === 'delta')?.affects,
    ['movingStem'],
  )
  assert.deepEqual(
    inspectModelArguments(model).find((x) => x.call === 'ball' && x.field === 'radius')?.affects,
    ['movingFruit'],
  )
  const { artifact } = posePlant(model, 1, 1, 32)
  const submit = async () => ({ value: artifact, confirmed: Promise.resolve(59), release() {} })
  const frame = value(
    await doc.present({ view: 'garden', device: 1, tick: 1, displayRevision: 32, submit }),
  )
  const instance = artifact.instances.find((x) => x.part === 'movingLeaf')!.id
  const hit = { revision: 32, instance, triangle: 0 }
  assert.deepEqual(value(doc.pick(frame, hit)).face, ['leaf', 'face', 'abc'])
  assert.equal(frame.revision, 0)
  assert.equal(frame.displayRevision, 32)
  assert.equal(
    problem(await doc.present({ view: 'garden', device: 1, tick: 2, displayRevision: 33, submit })).code,
    'model.staleDisplay',
  )
  assert.equal(doc.read().view, frame)
  assert.equal(doc.read().model, model)
})

test('P4-E: a display number cannot relabel a different tick, source edit or open document', async (t) => {
  const plant = openPlant()
  const doc = value(
    openModelDocument(plant.source, {
      scope: { id: 'garden', generation: 4 },
      definitions: workshopV3,
      assets: plant.assets,
    }),
  )
  t.after(() => doc.dispose())
  const model = doc.read().model
  const displayRevision = 17
  const current = posePlant(model, 2, 2, displayRevision).artifact
  const old = posePlant(model, 1, 1, displayRevision).artifact
  const foreign = posePlant(plant.model, 2, 2, displayRevision).artifact
  const unposed = value(materializeModel(model.parts, displayRevision))
  let releases = 0
  const present = (artifact: typeof current, tick?: number) =>
    doc.present({
      view: 'garden',
      device: 1,
      tick,
      displayRevision,
      async submit() {
        return {
          value: artifact,
          confirmed: Promise.resolve(51),
          release: () => {
            releases++
          },
        }
      },
    })
  const frame = value(await present(current, 2))
  const hit = { revision: displayRevision, instance: 'draw1', triangle: 0 }
  const wrongEdit = { ...current, pose: { ...current.pose!, editRevision: 99 } }
  for (const bad of [old, foreign, unposed, wrongEdit]) {
    assert.equal(problem(await present(bad, 2)).code, 'model.staleDisplay')
    assert.equal(doc.read().view, frame)
    assert.equal(value(doc.pick(frame, hit)).part, 'movingLeaf')
  }
  assert.equal(problem(await present(current)).code, 'model.staleDisplay')
  assert.equal(releases, 5)
  value(value(doc.stage(change(doc, [0, 0, 0], 'sculpted', 'delta'))).complete())
  assert.equal(problem(await present(current, 2)).code, 'model.staleDisplay')
  assert.equal(doc.read().view, frame)
  assert.equal(problem(doc.pick(frame, hit)).code, 'model.staleDisplay')
  assert.equal(releases, 6)
})
