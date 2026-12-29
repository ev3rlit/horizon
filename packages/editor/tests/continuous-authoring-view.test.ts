import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three/webgpu'
import { doorBlocks } from '../src/continuous/geometry'
import { cameraFor, rayAt, targetOf } from '../src/continuous/scene'
import {
  closest,
  desk,
  during,
  localAnchor,
  pointOnScreen,
  presentation,
  projectNote,
  restoreDesk,
  selectTools,
  type Camera,
  type Feedback,
} from '../src/continuous/workspace'

const projected = {
  revision: 100,
  tick: 120,
  size: [1280, 720] as const,
  frame: 1,
  material: 'v1',
  camera: [],
  projection: [],
}

function pick(east: number, other: 'front' | 'first' | 'last' | 'none' = 'none') {
  const ray = rayAt(cameraFor({ wing: 'east', yaw: 0 }), 880, 440, 1280, 720)
  const cube = new T.BoxGeometry()
  const objects = doorBlocks({ east, west: 2400 }).map((block) => {
    const item = new T.Mesh(cube)
    item.position.set(...block.center)
    item.scale.set(...block.size)
    item.userData.block = block
    item.updateMatrixWorld()
    return item
  })
  if (other !== 'none') {
    const copy = objects[1].clone()
    if (other === 'front') {
      copy.position.z += 1
      delete copy.userData.block
    } else copy.userData.block = { ...copy.userData.block, id: 'other.right', wing: 'west' }
    copy.updateMatrixWorld()
    if (other === 'first') objects.unshift(copy)
    else objects.push(copy)
  }
  const hits = ray.intersectObjects(objects)
  const result = closest(hits.map((hit) => ({ distance: hit.distance, target: targetOf(hit, 100) })))
  cube.dispose()
  return result
}
test('T04–06 independent tool times, one event per linked store and rollback of cyclic links', () => {
  const model: Camera = { yaw: 0, time: 3, tool: 'model', selection: 'east' }
  const level: Camera = { yaw: 0, time: 2, tool: 'placement', selection: 'tree' }
  model.yaw += 90
  assert.deepEqual(
    [
      level.yaw,
      model.yaw,
      level.time,
      model.time,
      level.tool,
      model.tool,
      level.selection,
      model.selection,
    ],
    [0, 90, 2, 3, 'placement', 'model', 'tree', 'east'],
  )
  const ws = desk()
  ws.follows.push(['level', 'play'])
  const { spec } = restoreDesk(ws)
  const linked = selectTools(spec, 'level', 'w1')
  assert.deepEqual(
    [...linked],
    [
      ['level', 'w1'],
      ['model', 'w1'],
      ['play', 'w1'],
    ],
  )
  assert.equal(spec.pin.event, 'e1')
  assert.throws(() => restoreDesk({ ...ws, follows: [...ws.follows, ['model', 'level']] }), /cycle/)
  assert.deepEqual(selectTools(spec, 'level', 'w1'), linked)
  assert.equal(selectTools(spec, 'model', 'e1', ['level', 'model']).size, 3)
})
test('T09 depthless annotation survives letterboxing', () => {
  assert.deepEqual(
    [
      [0.25, 0.25],
      [0.75, 0.75],
    ].map((p) => pointOnScreen(p, [1280, 720], [1000, 1000])),
    [
      [250, 359.375],
      [750, 640.625],
    ],
  )
})
test('T10 a visible pixel resolves to the east generator only when the foreground is unique', () => {
  const hit = pick(2400)
  assert.equal(hit.length, 1)
  assert.equal(hit[0].instance, 'east.right')
  assert.deepEqual(
    [hit[0].birth, hit[0].surface, hit[0].call, hit[0].arg],
    ['e1', '+Z', 'doorBlocks', 'east'],
  )
  assert.equal(pick(4800).length, 0)
  assert.equal(pick(2400, 'front').length, 0)
  for (const order of ['first', 'last'] as const)
    assert.deepEqual(
      pick(2400, order)
        .map((t) => t.birth)
        .sort(),
      ['e1', 'w1'],
    )
})
test('T11/T12 local anchor follows rotation, old evidence stays scoped to the original birth and expires', () => {
  assert.deepEqual(localAnchor([1, 0, 0], Math.PI / 2, [2, 0, 3]), [2, 0, 2])
  const frame = presentation('a', 'A', 'play', 1).stage()(projected)!
  const note: Feedback = {
    id: 'f1',
    intent: '넓혀 주세요',
    author: 'p1',
    target: pick(2400)[0],
    frame,
    expires: 10,
  }
  assert.equal(projectNote(note, 'p2', ['e2'], 1), undefined)
  assert.deepEqual(
    [projectNote(note, 'p1', ['e2'], 12)?.status, projectNote(note, 'p1', ['e2'], 12)?.original],
    ['deleted', undefined],
  )
  assert.equal(note.target?.birth, 'e1')
})
test('T11 surface notes keep the captured point private and separate from screen feedback', () => {
  const note: Feedback = {
    id: 'f1',
    author: 'editor',
    intent: '이 단의 마감을 확인해 주세요.',
    frame: presentation('a', 'A', 'play', 1).stage()(projected)!,
    anchor: {
      id: 'atrium.stair.6.riser',
      label: '계단 6단 앞면',
      local: [0, 0, 0.5],
      world: [0, 0.9, 3.7],
      triangle: 8,
    },
    expires: 10,
  }
  assert.deepEqual(projectNote(note, 'editor', [], 9), {
    id: 'f1',
    status: 'surface',
    anchor: note.anchor,
  })
  assert.equal(projectNote(note, 'editor', [], 10)?.anchor, undefined)
  assert.equal(projectNote(note, 'visitor', [], 9), undefined)
})
test('X01/X03 display receipts are scoped to one owner and device, late completion cannot replace a frame', () => {
  const a = presentation('a', 'A', 'play', 1),
    b = presentation('b', 'A', 'play', 1)
  const old = a.stage(),
    newer = a.stage()
  const frame = newer(projected)!
  assert.equal(old(projected), undefined)
  assert.equal(a.accepts(frame, 100), true)
  assert.equal(b.accepts(frame, 100), false)
  assert.equal(a.accepts(frame, 101), false)
  const late = a.stage()
  a.invalidate()
  assert.equal(late(projected), undefined)
  assert.equal(a.accepts(frame, 100), false)
  assert.equal(a.accepts(a.stage()(projected)!, 100), true)
})

test('T21 one face note retains its original call when correspondence splits or loses detail', () => {
  const note: Feedback = {
    id: 'f1',
    author: 'author',
    intent: '넓혀 주세요',
    target: pick(2400)[0],
    frame: presentation('h', 'A', 'play', 1).stage()(projected)!,
    expires: 10,
  }
  const project = (candidates?: string[]) => projectNote(note, 'author', ['e1'], 5, candidates)!
  assert.deepEqual(
    [
      project().id,
      project().field,
      project(['l', 'r']).choices,
      project(['l', 'r']).field,
      project([]).status,
    ],
    ['f1', 'east', ['l', 'r'], undefined, 'placement'],
  )
  assert.deepEqual(
    [project(['l']).field, note.target!.instance, note.frame.revision],
    ['east', 'east.right', 100],
  )
})

test('T24 a new session restores only workspace structure, without fallback tools or credentials', () => {
  const serialized = JSON.stringify(desk())
  const { spec, missing, unresolved } = restoreDesk(JSON.parse(serialized), [
    'level',
    'attributes',
    'play',
  ])
  assert.deepEqual(spec, desk())
  assert.deepEqual(missing, ['model'])
  assert.deepEqual(unresolved, [['level', 'model']])
  assert.throws(() => restoreDesk({ ...spec, credential: 'worker' }))
})

test('T04/T17/T18/T23 editor session plays A while B changes, validates actual T and K, and defers occupied undo', async (t) => {
  const { startWorkspace } = await import('../src/continuous/session')
  const s = await startWorkspace()
  t.after(() => s.close())
  for (let i = 1; i <= 240; i++) {
    s.advance()
    if (i === 150) {
      await s.edit({ tree: 5 })
      await s.edit({ east: 4800 })
    }
    if (i === 180) s.event('damage')
    if (i === 240) s.event('key')
  }
  assert.equal(s.b.read().values.tree, 5)
  assert.equal(s.doc.read().values.tree, 3)
  await s.compare(['east'])
  const { review, t: original, k } = s.pair!
  assert.deepEqual(review.writes, ['east'])
  assert.deepEqual(review.derived, ['east-contact'])
  assert.equal(review.values.tree, 3)
  assert.throws(() => s.doc.approve(review), /missing-evidence/)
  s.push('west', true)
  for (let i = 0; i < 120; i++) s.advance()
  assert.throws(() => s.doc.approve(review), /missing-evidence/)
  s.push('east', true)
  for (let i = 0; i < 120; i++) s.advance()
  assert.ok(original.read().contacts > 0)
  assert.equal(original.read().passed, 0)
  assert.equal(k.read().contacts, 0)
  assert.equal(k.read().passed, 81)
  assert.equal(s.doc.apply(s.doc.approve(review)).revision, 101)
  assert.ok(s.park(0, 'east'))
  assert.equal(s.doc.undo().status, 'deferred')
  assert.equal(s.doc.read().revision, 101)
  assert.ok(s.park(2, 'east'))
  assert.equal(s.doc.undo().revision, 102)
  assert.equal(s.doc.redo().revision, 103)
  assert.deepEqual(
    [s.hp, s.key, s.doc.read().values.east, s.doc.read().values.west, s.doc.read().values.tree],
    [90, 1, 4800, 2400, 3],
  )
})

test('T07/T08 inherited arguments update together, an east override survives the next change', async (t) => {
  const { changeDefinition, startWorkspace, inheriting } = await import('../src/continuous/session')
  const s = await startWorkspace()
  t.after(() => s.close())
  const values = () => s.b.read().values
  await assert.rejects(s.edit({ common: 3100, east: 3100 }))
  assert.equal(s.b.read().revision, 0)
  await s.edit(changeDefinition(values(), 3100))
  assert.deepEqual([values().east, values().west, values().common], [3100, 3100, 3100])
  await s.edit({ east: 4800 })
  assert.deepEqual(inheriting(values()), ['west'])
  await s.edit(changeDefinition(values(), 3200))
  assert.deepEqual([values().east, values().west, values().common], [4800, 3200, 3200])
  await s.history('undo')
  assert.deepEqual([values().east, values().west, values().common], [4800, 3100, 3100])
  await s.edit(changeDefinition(values(), 4800))
  await s.history('undo')
  assert.deepEqual([values().east, values().west, values().common], [4800, 3100, 3100])
  await s.history('redo')
  assert.deepEqual([values().east, values().west, values().common], [4800, 4800, 4800])
  assert.equal(s.doc.read().values.common, 2400)
})

test('P2-01 time range is half-open, stable after seeking and isolated between clocks', () => {
  const span = { clock: 'c1', start: 120, end: 180 }
  assert.deepEqual(
    [119, 120, 179, 180, 130].map((t) => during(span, 'c1', t)),
    [false, true, true, false, true],
  )
  assert.equal(Array.from({ length: 601 }, (_, i) => during(span, 'c1', i)).filter(Boolean).length, 60)
  assert.equal(during(span, 'c2', 130), false)
})
test('P2-03 generated workspace uses only the existing tool registry and cannot elevate a grant', () => {
  const manual = desk(false)
  manual.follows.push(['level', 'model'])
  const template = desk()
  assert.deepEqual(restoreDesk(template), restoreDesk(manual))
  assert.throws(() => restoreDesk({ ...template, write: 'A' }))
  const invalid = structuredClone(template)
  invalid.layout.objects[0].id = 'network'
  assert.throws(() => restoreDesk(invalid))
  assert.deepEqual(restoreDesk(template).spec, manual)
})

test('04 input capture uses one 600-step trip and 120 alternating requests', async () => {
  const { recordRoute } = await import('../src/continuous/replay')
  const { cycle, edits, laps } = await recordRoute()
  assert.equal(cycle.length * laps, 3600)
  assert.deepEqual(cycle[0].pick, [880, 440])
  assert.equal(cycle[41].expected.firstContact, 42)
  assert.equal(cycle[360].camera.centerX, -10)
  assert.deepEqual(cycle.at(-1)?.camera, cycle[0].camera)
  assert.equal(cycle.at(-1)?.expected.z, 3)
  assert.equal(edits.length, 120)
  assert.equal(edits.at(-1)?.timeUs, 59500000)
  for (const branch of ['B', 'C', 'D']) {
    const requests = edits.filter((row) => row.branch === branch)
    assert.deepEqual(
      requests.map((r) => r.finish),
      Array.from({ length: 40 }, (_, i) => (i % 2 ? 0.25 : 0.75)),
    )
  }
})

for (const writer of ['human', 'agent']) {
  test(
    'T14 ' + writer + ' uses the same editor connection, writes B and cannot reuse a closed grant',
    async (t) => {
      const { startWorkspace, contributor } = await import('../src/continuous/session')
      const s = await startWorkspace()
      const c = contributor(s.b, writer)
      t.after(() => {
        c.close()
        s.close()
      })
      await assert.rejects(c.write({ values: { east: 4800 } }, 'A'), /live.denied/)
      await c.write({ values: { east: 4800 } })
      c.close()
      await assert.rejects(c.write({ values: { east: 3000 } }), /live.denied/)
      assert.deepEqual(
        [s.doc.read().revision, s.doc.read().values.east, s.b.read().revision, s.b.read().values.east],
        [100, 2400, 1, 4800],
      )
    },
  )
}

test('T04 two completion orders leave the independently advancing control untouched', async (t) => {
  const { startWorkspace } = await import('../src/continuous/session')
  const [control, levelFirst, modelFirst] = await Promise.all([
    startWorkspace(),
    startWorkspace(),
    startWorkspace(),
  ])
  const runs = [control, levelFirst, modelFirst]
  t.after(() => runs.forEach((s) => s.close()))
  for (let i = 1; i <= 600; i++) {
    for (const s of runs) s.advance()
    if (i === 150) {
      await Promise.all([levelFirst.edit({ tree: 5 }), modelFirst.edit({ east: 4800 })])
      await Promise.all([levelFirst.edit({ east: 4800 }), modelFirst.edit({ tree: 5 })])
    }
    const state = (s: typeof control) => [s.tick, s.hp, s.key, s.doc.read(), s.passage.read()]
    for (const s of [levelFirst, modelFirst]) assert.deepEqual(state(s), state(control))
    if (i === 180) for (const s of runs) s.event('damage')
    if (i === 240) for (const s of runs) s.event('key')
  }
  assert.deepEqual([control.hp, control.key, control.tick], [90, 1, 600])
  for (const s of [levelFirst, modelFirst]) {
    assert.deepEqual([s.b.read().values.tree, s.b.read().values.east], [5, 4800])
    assert.deepEqual([s.doc.read().values.tree, s.doc.read().values.east], [3, 2400])
  }
})
