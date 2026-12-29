// 02 design evidence against existing APIs only. This is not a progressive runtime.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { collection as c, compile, inputs, execute, list, partial } from 'everlight-engine/operation'
import { readModelProjectSync, projectDigest, packModelProject } from 'everlight-engine/authoring'
import { compileModelProject, openModelProject } from 'everlight-engine/modeling'
import { createLiveModel } from '../../../packages/editor/src/live/documents.ts'
import {
  motorcycleProject,
  extendMotorcycle,
} from '../../../examples/procedural-modeling/motorcycle/design.ts'
import { wheels } from '../../../examples/procedural-modeling/motorcycle/wheels.ts'
import { frame } from '../../../examples/procedural-modeling/motorcycle/frame.ts'
import { power } from '../../../examples/procedural-modeling/motorcycle/power.ts'
import { body } from '../../../examples/procedural-modeling/motorcycle/body.ts'
import { fixtures } from '../../../examples/procedural-modeling/motorcycle/fixtures.ts'
import { group, parts, pad } from '../../../examples/procedural-modeling/motorcycle/workshop.ts'

function read(r) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function openBody() {
  const source = read(readModelProjectSync(motorcycleProject('body')))
  return read(
    openModelProject(read(compileModelProject(source)), { scope: { id: 'ember', generation: 1 } }),
  )
}

test('PC08a | separate edits preserve the raised seat through one undo', async () => {
  const doc = openBody()
  const seen = []
  function state() {
    const { revision, source, values, model, canUndo, canRedo } = doc.read()
    seen.push([
      revision,
      source.root.groups.length,
      model.artifact.instances.length,
      values.saddleHeight,
    ])
    assert.equal(canUndo, ![0, 4].includes(revision))
    assert.equal(canRedo, [3, 4, 5].includes(revision))
  }
  try {
    state()
    read(doc.edit({ saddleHeight: 840 }))
    state()
    const { scope, revision, source: body } = doc.read()
    const job = read(await doc.stageSource({ scope, revision, ...extendMotorcycle(body, 'finish') }))
    read(job.complete())
    state()
    for (const action of ['undo', 'undo', 'redo', 'redo']) {
      read(doc[action](doc.read().revision))
      state()
    }
    assert.deepEqual(seen, [
      [0, 15, 90, 790],
      [1, 15, 90, 840],
      [2, 18, 112, 840],
      [3, 15, 90, 840],
      [4, 15, 90, 790],
      [5, 15, 90, 840],
      [6, 18, 112, 840],
    ])
  } finally {
    doc.dispose()
  }
})

test('PC05 and PC08b | isolated candidate evaluations leave the committed package unchanged', async () => {
  const doc = openBody()
  try {
    read(doc.edit({ saddleHeight: 840 }))
    const base = doc.read()
    const before = read(packModelProject(base.source))
    const rack = group('rack', '짐받이', parts(pad('steel', [0, 820, 880], [240, 18, 195])))
    assert.ok(!Object.hasOwn(base.source.modules['parts.json'].functions, 'rack'))
    // Construct independent test snapshots only. A reserialized file is not an edit proposal.
    const samples = [[rack], fixtures.slice(0, 1), fixtures.slice(0, 2), fixtures]
    for (const [i, added] of samples.entries()) {
      const mod = structuredClone(base.source.modules['parts.json'])
      const root = structuredClone(base.source.root)
      for (const { id, title, prototype, sites, definition } of added) {
        mod.functions[id] = definition
        root.groups.push({ id, title, prototype, sites })
      }
      const text = JSON.stringify(mod)
      root.lock.modules['parts.json'] = projectDigest(text)
      const candidate = read(
        readModelProjectSync({
          entry: base.source.entry,
          files: [
            { path: base.source.entry, text: JSON.stringify(root) },
            { path: 'parts.json', text },
          ],
        }),
      )
      const model = read(read(compileModelProject(candidate)).evaluate(candidate.root.values, true))
      const count = model.artifact.instances.length
      assert.equal(count, [91, 99, 108, 112][i])
      assert.equal(model.values.saddleHeight, 840)
      assert.equal(doc.read().revision, 1)
      assert.ok(read(packModelProject(doc.read().source)) === before)
      assert.equal(model.preview, true)
      assert.equal(doc.read().model.artifact.instances.length, 90)
      assert.equal(doc.read().canUndo, true)
      assert.equal(doc.read().canRedo, false)
    }
    const job = read(
      await doc.stageSource({
        scope: base.scope,
        revision: base.revision,
        ...extendMotorcycle(base.source, 'finish'),
      }),
    )
    read(job.complete())
    assert.equal(doc.read().revision, 2)
    assert.equal(doc.read().model.artifact.instances.length, 112)
    read(doc.undo(2))
    assert.ok(read(packModelProject(doc.read().source)) === before)
  } finally {
    doc.dispose()
  }
})

test('PC01 and PC02 | 255 ordered section layouts survive each of four Operation round trips', async () => {
  const spec = { sections: z.array(z.array(z.string())) }
  const { sections } = inputs(spec)
  const ids = c.flatMap(sections, (x) => x)
  const split = (n, xs) => c.chunk(xs, n)
  const pairs = partial(split, 2)
  const layouts = [sections, pairs(ids), c.flatMap(sections, pairs), list(ids)]
  const expected = [[['A'], ['B', 'C']], [['A', 'B'], ['C']], [['A'], ['B', 'C']], [['A', 'B', 'C']]]
  for (const [i, expr] of layouts.entries()) {
    const p = read(compile(expr, { inputs: spec }))
    const q = read(compile(JSON.parse(JSON.stringify(p.document)), { inputs: spec }))
    let n = 0
    for (let size = 1; size <= 8; size++)
      for (let flags = 0; flags < 2 ** (size - 1); flags++) {
        const rows = [['0']]
        for (let i = 1; i < size; i++) {
          if (flags & (1 << (i - 1))) rows.push([])
          rows.at(-1).push(String(i))
        }
        const arg = { inputs: { sections: rows } }
        const x = read(execute(p, arg)),
          y = read(execute(q, arg))
        assert.deepEqual(x, y)
        assert.deepEqual(x.flat(), rows.flat())
        n++
      }
    assert.equal(n, 255)
    assert.deepEqual(read(execute(q, { inputs: { sections: [['A'], ['B', 'C']] } })), expected[i])
  }
})

test('PC09 | 18 individual additions reproduce the original film package byte for byte', async () => {
  const movie = readFileSync(
    new URL('../live-authoring/ember/ember.model.package', import.meta.url),
    'utf8',
  )
  const parts = [...wheels, ...frame, ...power, ...body, ...fixtures]
  const model = createLiveModel({ id: 'ember' })
  const send = (edit) =>
    model.apply({ target: { generation: 1 }, baseRevision: model.observe().revision, ...edit })
  // Compare a minimal insertion at each verified span to an independent, archived package.
  const init = motorcycleProject()
  const [a, b] = init.files
  const root = JSON.parse(a.text),
    mod = JSON.parse(b.text)
  const defs = mod.functions,
    first = root.groups.length
  const groups = parts.map(({ id, title, prototype, sites }) => ({ id, title, prototype, sites }))
  const filename = b.path
  root.groups = [groups[0]]
  mod.functions = { [groups[0].id]: defs[groups[0].id] }
  b.text = JSON.stringify(mod)
  root.lock.modules[filename] = projectDigest(b.text)
  a.text = JSON.stringify(root, null, 2)
  try {
    await send({ open: init })
    for (let i = 1; i < groups.length; i++) {
      const s = read(readModelProjectSync({ packageText: model.source() }))
      const get = (path) => s.files.find((f) => f.path === path).text
      const g = groups[i],
        pretty = i < first
      const fn = parts[i].definition
      const pos = read(s.span(filename, ['functions'])).end.offset - 1
      const t = get(filename)
      const module = t.slice(0, pos) + ',' + JSON.stringify({ [g.id]: fn }).slice(1, -1) + t.slice(pos)
      const end = pretty
        ? read(s.span(a.path, ['groups', i - 1])).end.offset
        : read(s.span(a.path, ['groups'])).end.offset - 1
      const add = pretty
        ? ',\n    ' + JSON.stringify(g, null, 2).replaceAll('\n', '\n    ')
        : ',' + JSON.stringify(g)
      const lock = read(s.span(a.path, ['lock', 'modules', filename]))
      const old = get(a.path)
      const text =
        old.slice(0, lock.start.offset) +
        JSON.stringify(projectDigest(module)) +
        old.slice(lock.end.offset, end) +
        add +
        old.slice(end)
      if (i + 1 === first) assert.equal(text, motorcycleProject().files[0].text)
      await send({
        source: {
          changes: [
            { path: a.path, beforeDigest: s.digests[a.path], text },
            { path: filename, beforeDigest: s.digests[filename], text: module },
          ],
        },
      })
      assert.equal(model.observe().groups.length, i + 1)
      if (i + 1 === 15) await send({ values: { saddleHeight: 840 } })
    }
    await send({ values: { lampHeight: 865 } })
    await send({ history: 'undo' })
    assert.equal(model.observe().values.lampHeight, 815)
    await send({ history: 'redo' })
    assert.ok(model.source() === movie)
    assert.equal(model.observe().placements, 112)
    assert.equal(Buffer.byteLength(movie), 163471)
  } finally {
    model.close()
  }
})

test('PC08c | equal revised lamp packages have different undo targets on current documents', async () => {
  // A control experiment using two real commits vs one, not the proposed single publication.
  const separate = openBody(),
    draft = openBody()
  const apply = async (doc, changes) => {
    const { scope, revision } = doc.read()
    const job = read(await doc.stageSource({ scope, revision, changes }))
    return read(job.complete())
  }
  const packed = (doc) => read(packModelProject(doc.read().source))
  try {
    for (const doc of [separate, draft]) read(doc.edit({ saddleHeight: 840 }))
    const before = packed(draft)
    await apply(separate, extendMotorcycle(separate.read().source, 'finish').changes)
    const old = packed(separate)
    const { source, model } = separate.read()
    const filename = 'parts.json'
    const part = structuredClone(source.modules[filename])
    const profile = part.functions.lamp.result.compose[1][4]
    const point = profile.find((p) => Array.isArray(p) && p[1] === 103 && p[2] === 6)
    assert.deepEqual(point, ['list', 103, 6])
    point[1] = 110
    const text = JSON.stringify(part)
    const root = source.files.find((f) => f.path === source.entry).text
    const lock = read(source.span(source.entry, ['lock', 'modules', filename]))
    const files = [
      { path: filename, text },
      {
        path: source.entry,
        text:
          root.slice(0, lock.start.offset) +
          JSON.stringify(projectDigest(text)) +
          root.slice(lock.end.offset),
      },
    ]
    for (const doc of [separate, draft]) {
      const digests = doc.read().source.digests
      await apply(
        doc,
        files.map((f) => ({ ...f, beforeDigest: digests[f.path] })),
      )
      assert.equal(doc.read().model.artifact.instances.length, 112)
    }
    assert.deepEqual(
      separate.read().model.rebuilt,
      source.root.groups.map((g) => g.id),
    )
    const lamp = (state) =>
      state.artifact.instances.find((p) => p.mesh.id === 'lamp_grille').mesh.positions
    assert.notDeepEqual(lamp(separate.read().model), lamp(model))
    assert.deepEqual(lamp(draft.read().model), lamp(separate.read().model))
    const revised = packed(draft)
    assert.ok(revised === packed(separate) && revised !== old)
    assert.deepEqual([separate.read().revision, draft.read().revision], [3, 2])
    for (const doc of [separate, draft]) read(doc.undo(doc.read().revision))
    assert.ok(packed(separate) === old)
    assert.ok(packed(draft) === before)
    assert.deepEqual(
      [separate.read().source.root.groups.length, draft.read().source.root.groups.length],
      [18, 15],
    )
    assert.equal(draft.read().values.saddleHeight, 840)
    read(draft.redo(draft.read().revision))
    assert.ok(packed(draft) === revised)

    // Use the existing sequential history as an independent source for each expected state.
    const move = (action, expected, groups) => {
      const revision = separate.read().revision
      read(separate[action](revision))
      const state = separate.read()
      assert.equal(state.revision, revision + 1)
      assert.equal(state.source.root.groups.length, groups)
      assert.equal(state.model.artifact.instances.length, groups === 18 ? 112 : 90)
      assert.equal(state.values.saddleHeight, 840)
      assert.ok(packed(separate) === expected)
    }
    assert.equal(separate.read().values.saddleHeight, 840)
    move('undo', before, 15)
    move('redo', old, 18)
    move('redo', revised, 18)

    // An identical source creates no step. An explicit change back to the original does.
    const replace = (next) => {
      const { digests } = separate.read().source
      return apply(
        separate,
        next.files.map(({ path, text }) => ({ path, text, beforeDigest: digests[path] })),
      )
    }
    const revision = separate.read().revision
    assert.equal((await replace(separate.read().source)).kind, 'unchanged')
    assert.equal(separate.read().revision, revision)
    assert.equal((await replace(source)).kind, 'committed')
    assert.ok(packed(separate) === old)
    move('undo', revised, 18)
    move('undo', old, 18)
    move('undo', before, 15)
    move('redo', old, 18)
    move('redo', revised, 18)
    move('redo', old, 18)
    assert.equal(separate.read().canRedo, false)
  } finally {
    separate.dispose()
    draft.dispose()
  }
})
