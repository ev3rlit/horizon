import assert from 'node:assert/strict'
import test from 'node:test'
import { openAuthoring, resolveBindings } from 'everlight-engine/live'
import { doorBlocks, type Block } from '../src/continuous/geometry'
import { createPassage } from '../src/continuous/physics'
import { openStructure, resolveFrame } from '../src/continuous/structure'

function inherited(common: number) {
  const values = resolveBindings({ common }, { east: 'common', west: 'common' })
  return { common, east: Number(values.east), west: Number(values.west) }
}

function checkColliders(visual: readonly Block[], physical: readonly Block[]) {
  assert.equal(physical.length, visual.length)
  for (const [i, block] of physical.entries()) {
    assert.equal(block.id, visual[i].id)
    for (const field of ['center', 'size'] as const)
      block[field].forEach((v, j) => assert.ok(Math.abs(v - visual[i][field][j]) < 1e-5, block.id))
  }
}

test('T07 · both inherited openings replace a delayed recipe and a missing reference together', async (t) => {
  const initial = inherited(2400),
    final = inherited(4800)
  const late = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  let delay = false
  const b = openStructure(async (ref) => {
    if (delay) {
      started.resolve()
      await late.promise
    }
    return resolveFrame(ref)
  })
  const a = openStructure(),
    full = openStructure()
  const playing = await createPassage(initial)
  const editing = await createPassage(initial)
  t.after(() => {
    for (const view of [a, b, full, playing, editing]) view.close()
  })
  const doc = openAuthoring({ values: initial, participants: [editing] })
  t.after(doc.close)
  const draft = doc.branch('geometry')
  const published: number[] = []
  async function submit(input: ReturnType<typeof inherited> & { definition?: string }) {
    const blocks = await b.resolve(input)
    if (!blocks) return
    draft.edit(input)
    const review = doc.review(draft, ['common', 'east', 'west'])
    assert.equal(doc.apply(doc.approve(review)).status, 'applied')
    checkColliders(blocks, editing.inspect().blocks)
    published.push(input.common)
  }
  await a.resolve(initial)
  await b.resolve(initial)
  const before = b.read(),
    original = a.read()
  playing.push('east')
  delay = true
  const stale = submit(inherited(3600))
  await started.promise
  delay = false
  await assert.rejects(submit({ ...final, definition: 'missing@4' }), /unresolvedReference/)
  assert.equal(b.read(), before)
  assert.equal(doc.read().revision, 0)
  checkColliders(before.blocks, editing.inspect().blocks)
  for (let i = 0; i < 60; i++) playing.step()
  await submit(final)
  const committed = b.read()
  late.resolve()
  await stale
  assert.equal(b.read(), committed)
  assert.equal(committed.revision, before.revision + 1)
  assert.deepEqual(published, [4800])
  assert.equal(doc.read().revision, 1)
  assert.deepEqual(doc.read().values, final)
  await full.resolve(final)
  assert.deepEqual(committed.calls, full.read().calls)
  assert.deepEqual(committed.blocks, doorBlocks(final))
  for (const call of committed.calls) {
    assert.equal(call.dependency.argument, 'common')
    assert.equal(call.dependency.width, 4800)
    editing.push(call.dependency.id)
    for (let i = 0; i < 120; i++) editing.step()
    assert.equal(editing.read().passed, 81)
    assert.equal(editing.read().contacts, 0)
  }
  for (let i = 0; i < 60; i++) playing.step()
  assert.equal(playing.read().step, 120)
  assert.equal(playing.read().passed, 0)
  assert.ok(playing.read().contacts > 0)
  assert.equal(a.read(), original)
  checkColliders(original.blocks, playing.inspect().blocks)
})

test('T07/T08 · reuse unaffected calls and resolve each local override like a fresh recipe', async (t) => {
  const view = openStructure()
  t.after(view.close)
  const first = view.resolve(inherited(2400))
  assert.equal(view.resolve(inherited(2400)), first)
  const blocks = await first
  assert.equal(view.resolve(inherited(2400)), blocks)
  const base = view.read()
  for (const east of [1, 2401, 3600, 4800, 7999]) {
    const input = { ...inherited(2400), east }
    const full = openStructure()
    try {
      assert.deepEqual(await view.resolve(input), await full.resolve(input))
      assert.deepEqual(view.read().calls, full.read().calls)
      assert.deepEqual(view.read().blocks, doorBlocks(input))
      assert.equal(view.read().calls[1], base.calls[1])
      assert.equal(view.read().calls[0].dependency.argument, 'east')
    } finally {
      full.close()
    }
  }
  const saved = view.read()
  await assert.rejects(async () => view.resolve(inherited(8000)))
  assert.equal(view.read(), saved)
  const abandoned = view.resolve(inherited(3600))
  assert.equal(view.resolve({ ...inherited(2400), east: 7999 }), saved.blocks)
  assert.equal(await abandoned, undefined)
  const last = view.resolve(inherited(4800))
  view.close()
  assert.equal(await last, undefined)
  assert.equal(view.read(), saved)
  assert.throws(() => view.resolve(inherited(2400)), /closed/)
})
