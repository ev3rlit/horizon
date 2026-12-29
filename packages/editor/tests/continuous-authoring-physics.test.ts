import assert from 'node:assert/strict'
import test from 'node:test'
import { openAuthoring, type Participant } from 'everlight-engine/live'
import { doorBlocks, type Block, type Wing } from '../src/continuous/geometry'
import { createPassage, passageCheck, type Passage } from '../src/continuous/physics'

const narrow = { east: 2400, west: 2400 }
const wide = { east: 4800, west: 2400 }

function measure(blocks: readonly Block[], id: string) {
  const block = blocks.find((item) => item.id === id)
  assert.ok(block)
  return block.center.map((c, i) =>
    [c - block.size[i] / 2, c + block.size[i] / 2].map((v) => Number(v.toFixed(5))),
  )
}

test('P0 · the same source projects to stable local blocks without changing its neighbour', () => {
  const original = doorBlocks(narrow)
  const edited = doorBlocks(wide)
  assert.equal(new Set(original.map((b) => b.id)).size, 6)
  assert.deepEqual(measure(original, 'east.right'), [
    [1.2, 4],
    [0, 3],
    [-0.4, 0.4],
  ])
  assert.deepEqual(measure(edited, 'east.left'), [
    [-4, -2.4],
    [0, 3],
    [-0.4, 0.4],
  ])
  assert.deepEqual(measure(edited, 'east.top'), [
    [-4, 4],
    [3, 4],
    [-0.4, 0.4],
  ])
  for (const set of [original, edited])
    assert.deepEqual(measure(set, 'west.right'), [
      [-8.8, -6],
      [0, 3],
      [-0.4, 0.4],
    ])
  for (const east of [0, 1.25, NaN, 8000]) assert.throws(() => doorBlocks({ east, west: 2400 }))
})

function run(p: Passage, wing: Wing, expectPass: boolean) {
  const { blocks, cart, timestep } = p.inspect()
  assert.deepEqual(cart, [3, 2, 1])
  assert.ok(Math.abs(timestep - 1 / 60) < 1e-8)
  const x = wing === 'east' ? 0 : -10
  const wall = expectPass ? 2.4 : 1.2
  assert.deepEqual(measure(blocks, wing + '.left'), [
    [x - 4, x - wall],
    [0, 3],
    [-0.4, 0.4],
  ])
  assert.deepEqual(measure(blocks, wing + '.right'), [
    [x + wall, x + 4],
    [0, 3],
    [-0.4, 0.4],
  ])
  assert.deepEqual(measure(blocks, wing + '.top'), [
    [x - 4, x + 4],
    [3, 4],
    [-0.4, 0.4],
  ])
  p.push(wing)
  const frames = Array.from({ length: 120 }, () => p.step())
  for (const frame of frames) {
    assert.equal(frame.x, x)
    assert.ok(Math.abs(frame.y - 1) < 0.01)
    if (expectPass) assert.ok(Math.abs(frame.z - (3 - 0.05 * frame.step)) < 0.001)
    else assert.ok(frame.z - 0.5 >= 0.4 - 0.05)
  }
  const last = frames.at(-1)!
  assert.ok(last.floorContacts > 0)
  assert.ok(last.minDistance >= -0.05)
  assert.equal(last.passed, expectPass ? 81 : 0)
  assert.equal(last.contacts === 0, expectPass)
  assert.deepEqual(p.inspect().cart, [3, 2, 1])
  if (!expectPass) assert.ok(Math.abs(frames[last.firstContact - 1].z - 0.9) < 0.05)
}

test('T23 · compare independent T and K, then replay apply, undo and redo on A', async (t) => {
  const values = { ...narrow, material: 'v1' }
  const a = await createPassage(values)
  t.after(a.close)
  const doc = openAuthoring({ values, participants: [a] })
  t.after(doc.close)
  const b = doc.branch('B')
  b.edit({ east: 4800, west: 4000, material: 'v2' })
  const review = doc.review(b, ['east'])
  assert.deepEqual(review.values, { ...wide, material: 'v1' })
  const [before, after] = await Promise.all([
    createPassage(doc.read().values),
    createPassage(review.values),
  ])
  t.after(before.close)
  t.after(after.close)
  a.push()
  const playing = a.step()
  run(before, 'east', false)
  run(after, 'east', true)
  assert.deepEqual(a.read(), playing)
  assert.equal(doc.apply(doc.approve(review)).status, 'applied')
  assert.deepEqual(a.read(), playing)
  run(a, 'east', true)
  run(a, 'west', false)
  assert.equal(doc.undo().status, 'applied')
  run(a, 'east', false)
  assert.equal(doc.redo().status, 'applied')
  run(a, 'east', true)
  run(a, 'west', false)
  assert.equal(doc.read().revision, 3)
  assert.equal(a.inspect().pending, 0)
})

test('T18 · preserve the live body when a cart enters during preparation or has a reserved sweep', async (t) => {
  const p = await createPassage(wide)
  t.after(p.close)
  const doc = openAuthoring({ values: wide, participants: [p] })
  t.after(doc.close)
  const b = doc.branch('B')
  b.edit(narrow)
  p.park(2)
  const approval = doc.approve(doc.review(b, ['east']))
  let checks = 0
  const result = doc.apply(approval, () => {
    if (++checks === 2) assert.ok(p.park(0))
  })
  assert.deepEqual(result, { status: 'deferred', reason: 'occupied', revision: 0 })
  assert.equal(p.read().z, 0)
  assert.equal(p.step().floorContacts, 1)
  assert.equal(p.inspect().pending, 0)
  assert.ok(p.park(2))
  for (const end of [0, -2]) {
    p.reserve(end)
    assert.equal(doc.apply(approval).status, 'deferred')
    assert.equal(p.inspect().reserved, end)
    assert.equal(p.inspect().pending, 0)
    assert.deepEqual(doc.read().values, wide)
    assert.equal(doc.undo().reason, 'history')
    assert.equal(p.step().z, 2)
  }
  p.reserve()
  const before = p.read()
  assert.equal(doc.apply(approval).status, 'applied')
  assert.deepEqual(p.read(), before)
  assert.equal(p.step().floorContacts, before.floorContacts + 1)
  assert.equal(p.park(0), false)
  assert.equal(doc.undo().status, 'applied')
  assert.ok(p.park(0))
  assert.equal(doc.redo().status, 'deferred')
  assert.equal(doc.read().revision, 2)
  assert.ok(p.park(2))
  assert.equal(doc.redo().status, 'applied')
})

test('T18 · floor removal is rejected, a safe edit preserves movement after preparation', async (t) => {
  const values = { ...wide, floor: true }
  const p = await createPassage(values)
  t.after(p.close)
  const doc = openAuthoring({ values, participants: [p] })
  t.after(doc.close)
  const b = doc.branch('B')
  b.batch([{ remove: ['floor'] }])
  assert.equal(doc.apply(doc.approve(doc.review(b, ['floor']))).reason, 'unsupported-floor')
  assert.equal(doc.read().revision, 0)
  assert.equal(p.step().floorContacts, 1)
  assert.equal(doc.undo().reason, 'history')
  p.push()
  const job = p.prepare(narrow, wide)
  const after = p.step()
  assert.equal(job.validate?.(), undefined)
  job.install()
  job.notify?.()
  assert.deepEqual(p.read(), after)
  assert.equal(p.step().velocity, -3)
  assert.equal(p.inspect().pending, 0)
})

test('X06 · second participant failure discards private physics, notification sees one publication', async (t) => {
  const p = await createPassage(narrow)
  t.after(p.close)
  let fail = true
  let display = 2400
  const observed: number[][] = []
  const displayHost: Participant = {
    prepare(next) {
      assert.equal(p.inspect().pending, 1)
      if (fail) throw new Error('display-unavailable')
      return {
        discard() {},
        install() {
          display = Number(next.east)
        },
        notify() {
          const centre = measure(p.inspect().blocks, 'east.right')[0][0]
          observed.push([display, centre, doc.read().revision])
          throw new Error('display-offline')
        },
      }
    },
  }
  const doc = openAuthoring({ values: narrow, participants: [p, displayHost] })
  t.after(doc.close)
  const b = doc.branch('B')
  b.edit(wide)
  const approve = () => doc.approve(doc.review(b, ['east']))
  assert.equal(doc.apply(approve()).reason, 'display-unavailable')
  assert.equal(display, 2400)
  assert.equal(doc.read().revision, 0)
  assert.equal(doc.undo().reason, 'history')
  assert.equal(p.inspect().pending, 0)
  run(p, 'east', false)
  fail = false
  const approval = approve()
  const applied = doc.apply(approval)
  assert.equal(applied.status, 'applied')
  assert.deepEqual(applied.failedViews, [1])
  assert.deepEqual(doc.apply(approval), applied)
  assert.deepEqual(observed, [[4800, 2.4, 1]])
  assert.equal(p.inspect().pending, 0)
  run(p, 'east', true)
})

test('X06 · reject a missing or mismatched clearance before publishing an independently edited mesh', async (t) => {
  const values = { ...narrow, clearance: 2400 }
  const p = await createPassage(values)
  t.after(p.close)
  let displayed = doorBlocks(narrow)
  let prepared = 0
  const mesh: Participant = {
    prepare(next) {
      const candidate = doorBlocks({ east: Number(next.east), west: Number(next.west) })
      prepared++
      return {
        discard() {
          prepared--
        },
        install() {
          prepared--
          displayed = candidate
        },
      }
    },
  }
  const doc = openAuthoring({ values, participants: [mesh, p] })
  t.after(doc.close)
  const branch = doc.branch('B')
  const publish = () => doc.apply(doc.approve(doc.review(branch, ['east', 'clearance'])))
  branch.edit({ east: 4800 })
  assert.equal(publish().reason, 'clearance-mismatch')
  branch.batch([{ remove: ['clearance'] }])
  assert.equal(publish().reason, 'missing-clearance')
  assert.equal(prepared, 0)
  assert.equal(doc.read().revision, 0)
  assert.equal(doc.undo().reason, 'history')
  assert.deepEqual(displayed, doorBlocks(narrow))
  run(p, 'east', false)
  branch.edit({ clearance: 4800 })
  assert.equal(publish().status, 'applied')
  assert.equal(prepared, 0)
  assert.deepEqual(displayed, doorBlocks(wide))
  run(p, 'east', true)
})

test('T18 · a live cart backs out of contact without resetting its body or step counter', async (t) => {
  const cart = await createPassage(narrow)
  t.after(cart.close)
  for (const speed of [NaN, -3.01, 3.01]) assert.throws(() => cart.drive(speed), /invalid-velocity/)
  cart.drive(-3)
  for (let i = 0; i < 120; i++) cart.step()
  const hit = cart.read()
  assert.ok(hit.contacts > 0 && Math.abs(hit.z - 0.9) < 0.05)
  for (let i = 120; i < 600; i++) {
    const distance = 3 - cart.read().z
    cart.drive(Math.abs(distance) < 1e-5 ? 0 : Math.max(-3, Math.min(3, distance * 60)))
    cart.step()
  }
  const last = cart.read()
  assert.equal(last.step, 600)
  assert.ok(last.contacts >= hit.contacts)
  assert.equal(last.firstContact, hit.firstContact)
  assert.ok(Math.abs(last.z - 3) < 1e-5)
  assert.equal(last.velocity, 0)
})

test('P2-07 · validate the selected T/K simulation before authorizing a publication', async (t) => {
  const values = { ...narrow, clearance: 2400, material: 'v1', light: 550, tree: 3 }
  let check: ReturnType<typeof passageCheck> | undefined
  const doc = openAuthoring({
    values,
    revision: 100,
    checks: { passage: (...args) => check?.(...args) },
  })
  t.after(doc.close)
  const branch = doc.branch('B')
  const selection = ['east', 'clearance', 'material']
  branch.edit({ east: 4800, material: 'v2', tree: 5 })
  const target = doc.read()
  const before = await createPassage(target.values)
  t.after(before.close)
  const broken = doc.review(branch, selection)
  check = passageCheck(broken, target, before.read(), before.read())
  assert.deepEqual(doc.validate(broken), {
    sources: broken.sources,
    targetRevision: 100,
    ok: false,
    stage: 'passage',
    reason: 'clearance-mismatch',
  })
  assert.throws(() => doc.approve(broken), /clearance-mismatch/)

  branch.edit({ clearance: 4800 })
  const review = doc.review(branch, selection)
  assert.equal(review.values.tree, 3)
  const after = await createPassage(review.values)
  t.after(after.close)
  const denied = (reason: string) => {
    assert.deepEqual(doc.validate(review), {
      sources: review.sources,
      targetRevision: 100,
      ok: false,
      stage: 'passage',
      reason,
    })
    assert.throws(() => doc.approve(review), new RegExp(reason))
  }
  check = passageCheck(review, target, before.read(), after.read(), ['v1'])
  denied('asset-missing')
  for (let i = 0; i < 120; i++) {
    before.step()
    after.step()
  }
  check = passageCheck(review, target, before.read(), after.read())
  denied('missing-evidence')
  run(before, 'east', false)
  run(after, 'west', false)
  check = passageCheck(review, target, before.read(), after.read())
  denied('missing-evidence')
  run(after, 'east', true)
  check = passageCheck(review, target, before.read(), { ...after.read() })
  denied('missing-evidence')
  check = passageCheck(review, target, before.read(), after.read())
  assert.equal(doc.validate(review).ok, true)
  assert.equal(check(review.values, review.sources, 101), undefined)
  assert.equal(check(review.values, broken.sources, 100), undefined)
  assert.equal(check(branch.read().values, review.sources, 100), undefined)
  assert.equal(doc.read(), target)
  assert.equal(doc.apply(doc.approve(review)).status, 'applied')
  assert.deepEqual(doc.read().values, review.values)
})
