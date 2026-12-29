import test from 'node:test'
import assert from 'node:assert/strict'
import { openAuthoring } from 'everlight-engine/live'

test('P2-05 | disjoint stale revisions may rebase in B but cannot renew approval on A', () => {
  const d = openAuthoring({ values: { east: 2400, tree: 3 } }),
    b = d.branch('B')
  const first = b.edit({ east: 4800 }, 0)
  const approved = d.approve(d.review(b, ['east']))
  assert.throws(() => b.edit({ east: 3000 }, 0), /conflict/)
  assert.equal(b.edit({ east: 4800 }, 0), first)
  assert.deepEqual(b.edit({ tree: 5 }, 0), { revision: 2, values: { east: 4800, tree: 5 } })
  assert.equal(d.apply(approved).status, 'rejected')
  assert.equal(d.read().revision, 0)
  assert.deepEqual(b.undo().values, first.values)
  assert.deepEqual(b.undo().values, d.read().values)
  assert.throws(() => b.undo(), /history/)
})
test('P2-06 | one ordered source set, one installation, no resurrection of cancelled proposals', () => {
  const d = openAuthoring({ values: { east: 2400, west: 2400, tree: 3 } })
  const b = d.branch('B'),
    c = d.branch('C')
  b.edit({ east: 4800 })
  c.edit({ tree: 5 })
  const both = [
    { branch: b, selected: ['east'] },
    { branch: c, selected: ['tree'] },
  ]
  const r = d.integrate(both)
  assert.deepEqual(d.integrate([...both].reverse()), r)
  assert.deepEqual(r.sources, { B: 1, C: 1 })
  assert.deepEqual(r.values, { east: 4800, west: 2400, tree: 5 })
  assert.equal(d.read().revision, 0)
  d.cancel(r)
  assert.throws(() => d.approve(r), /stale/)
  const late = d.approve(d.integrate(both))
  c.close()
  const replacement = d.branch('C')
  replacement.edit({ tree: 5 })
  assert.equal(d.apply(late).status, 'rejected')
  assert.equal(d.read().revision, 0)
  both[1].branch = replacement
  const next = d.integrate(both)
  assert.equal(d.apply(d.approve(next)).revision, 1)
  assert.deepEqual(d.read().values, r.values)
  assert.deepEqual(d.diff(b).rows, [])
  assert.deepEqual(d.diff(replacement).rows, [])
})
test('X09 | check the composed passage and creation identities independently of name constraints', () => {
  const d = openAuthoring({
    values: { left: 0, right: 0 },
    validate: (v) =>
      4800 - Number(v.left) - Number(v.right) < 3000
        ? 'clearance'
        : v['B/1'] && v['B/1'] === v['C/1']
          ? 'unique'
          : undefined,
  })
  const b = d.branch('B'),
    c = d.branch('C')
  b.edit({ left: 1000, 'B/1': 'lamp' })
  c.edit({ right: 1000, 'C/1': 'lamp' })
  const inputs = [
    { branch: b, selected: ['left'] },
    { branch: c, selected: ['right'] },
  ]
  for (const i of inputs) {
    const r = d.review(i.branch, i.selected)
    assert.equal(4800 - Number(r.values.left) - Number(r.values.right), 3800)
    assert.deepEqual(r.conflicts, [])
  }
  for (const order of [inputs, [...inputs].reverse()]) {
    const k = d.integrate(order)
    assert.deepEqual(k.conflicts, ['clearance'])
    assert.equal(4800 - Number(k.values.left) - Number(k.values.right), 2800)
    assert.throws(() => d.approve(k), /conflict/)
  }
  const lamps = d.integrate(inputs.map((i) => ({ ...i, selected: [i.branch.id + '/1'] })))
  assert.deepEqual(lamps.writes, ['B/1', 'C/1'])
  assert.deepEqual(lamps.conflicts, ['unique'])
  assert.equal(d.read().revision, 0)
})
test('P2-07 | fail closed at the first absent or failed gate, check evidence again on publication', () => {
  let contacts: boolean = false,
    asset = true
  const d = openAuthoring({
    values: { east: 2400, clearance: 2400, material: 'v1' },
    checks: {
      shape: (v) => (v.east === v.clearance ? true : 'mismatch'),
      resource: () => (asset ? true : 'missing-asset'),
      passage: () => (contacts ? true : undefined),
    },
  })
  const b = d.branch('B')
  b.edit({ east: 4800, material: 'v2' })
  const candidate = () => d.review(b, ['east', 'clearance', 'material'])
  assert.deepEqual(d.validate(candidate()), {
    sources: { B: 1 },
    targetRevision: 0,
    ok: false,
    stage: 'shape',
    reason: 'mismatch',
  })
  b.edit({ clearance: 4800 })
  asset = false
  assert.throws(() => d.approve(candidate()), /missing-asset/)
  asset = true
  const r = candidate()
  assert.throws(() => d.approve(r), /missing-evidence/)
  contacts = true
  assert.equal(d.validate(r).ok, true)
  const a = d.approve(r)
  assert.equal(d.read().revision, 0)
  contacts = false
  assert.equal(d.apply(a).status, 'rejected')
  assert.equal(d.read().revision, 0)
})

test('P2-05 | concurrent Live writers revalidate only branch fields, never stale history', async (t) => {
  const { openSession, bindAuthoringBranch } = await import('everlight-engine/live')
  const d = openAuthoring({ values: { east: 2400, tree: 3 } }),
    b = d.branch('B')
  const session = openSession({ session: 'authoring' })
  t.after(() => {
    session.close()
    d.close()
  })
  const target = session.register(bindAuthoringBranch(b))
  for (const writer of ['one', 'two'])
    session.grant(writer, { writer, permissions: ['read', 'edit'], targets: [target] })
  const apply = async (writer: string, sequence: number, body: object) => {
    const params = { target, baseRevision: 0, changeId: { writer, sequence }, ...body }
    const reply = await session.dispatch(
      JSON.stringify({ jsonrpc: '2.0', method: 'live.apply', id: 1, params }),
      writer,
    )
    return JSON.parse(JSON.stringify(reply)).result
  }
  const [x, y] = await Promise.all([
    apply('one', 1, { values: { east: 4800 } }),
    apply('two', 1, { values: { tree: 5 } }),
  ])
  assert.deepEqual([x.revision, y.revision], [1, 2])
  assert.equal((await apply('two', 2, { values: { east: 3000 } })).error.code, 'live.conflict')
  assert.equal((await apply('two', 3, { values: { east: 4800 } })).revision, 2)
  assert.equal((await apply('two', 4, { history: 'undo' })).error.code, 'live.stale')
  assert.deepEqual(b.read(), { revision: 2, values: { east: 4800, tree: 5 } })
  assert.equal(d.read().revision, 0)
})
