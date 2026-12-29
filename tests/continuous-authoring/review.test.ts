import test from 'node:test'
import assert from 'node:assert/strict'
import {
  captureMembers,
  compareEdits,
  openAuthoring,
  openSession,
  bindAuthoringTarget,
  type AuthoringOptions,
  type Values,
  type Participant,
} from 'everlight-engine/live'

const initial = { east: 2400, west: 2400, clearance: 2400, material: 'v1', tree: 3, light: 500 }
const updates = { east: 4800, clearance: 4800, material: 'v2', tree: 5, light: 650 }
function setup(options: Partial<AuthoringOptions> = {}) {
  const d = openAuthoring({ values: initial, requires: { east: ['clearance'] }, ...options })
  const b = d.branch('B'),
    other = d.branch('lighting')
  b.edit(updates)
  other.edit({ light: 550 })
  assert.equal(d.apply(d.approve(d.review(other, ['light']))).status, 'applied')
  const review = () => d.review(b, ['east', 'material'])
  return { d, b, review }
}
test('T13 | forest query never discloses an unauthorized member or silently expands', () => {
  let trees = [
    ['a', 1],
    ['b', 1.5],
    ['d', 2],
    ['secret', 1],
  ] as [string, number][]
  const members = captureMembers(
    () => trees.filter(([, h]) => h < 2),
    ([id]) => id,
    (id) => id !== 'secret',
  )
  const { d, review } = setup({ pins: members.pins })
  const a = d.approve(review(), ['clearance'])
  trees = trees.slice(1).concat([['c', 1.8]])
  assert.deepEqual(members.read(), {
    frozen: ['a', 'b'],
    current: ['b', 'c'],
    added: ['c'],
    removed: ['a'],
  })
  assert.ok(!JSON.stringify(a).includes('secret'))
  assert.equal(d.apply(a).status, 'rejected')
  assert.equal(d.read().revision, 1)
})
test('T15 | three-way operation on 27 triples, absence and null', () => {
  const domain = [2400, 3000, 4800]
  let n = 0
  for (const o of domain)
    for (const s of domain)
      for (const t of domain) {
        const k = compareEdits({ x: o }, { x: s }, { x: t }, ['x'])
        assert.equal(k.conflicts.length, Number(new Set([o, s, t]).size === 3))
        assert.equal(k.values.x, t === o ? s : t)
        if (s === t) assert.equal(k.writes.length, 0)
        n += k.conflicts.length
      }
  assert.equal(n, 6)
  assert.deepEqual(compareEdits({ x: null }, {}, { x: 0 }, ['x']).conflicts, ['x'])
  const doc = openAuthoring({ values: { x: 2400 } }),
    b = doc.branch('B'),
    c = doc.branch('C')
  b.edit({ x: 4800 })
  c.edit({ x: 3000 })
  doc.apply(doc.approve(doc.review(c, ['x'])))
  assert.deepEqual(doc.diff(b).rows, [{ key: 'x', original: 2400, source: 4800, target: 3000 }])
  assert.throws(() => doc.approve(doc.review(b, ['x'])), /conflict/)
  assert.equal(doc.read().values.x, 3000)
})
test('T15 | revalidate parent, reference, version and ordering constraints on the combined result', () => {
  const checks: [string, Values, Values][] = [
    ['parent', { child: true }, { parent: false }],
    ['reference', { link: true }, { destination: false }],
    ['version', { use: 'v1' }, { asset: 'v2' }],
    ['order', { before: true }, { after: true }],
  ]
  for (const [reason, a, z] of checks) {
    const d = openAuthoring({
      values: { parent: true, destination: true, asset: 'v1' },
      validate: (v) =>
        v.child && !v.parent
          ? 'parent'
          : v.link && !v.destination
            ? 'reference'
            : v.use && v.use !== v.asset
              ? 'version'
              : v.before && v.after
                ? 'order'
                : undefined,
    })
    const b = d.branch('B'),
      t = d.branch('T')
    b.edit(a)
    t.edit(z)
    d.apply(d.approve(d.review(t, Object.keys(z))))
    assert.deepEqual(d.review(b, Object.keys(a)).conflicts, [reason])
    assert.equal(d.read().revision, 1)
  }
})
test('T16 X08 | explicit closure, independent history, unselected conflicts, checked inverse', () => {
  const { d, b, review } = setup(),
    r = review(),
    s = b.read()
  assert.deepEqual(
    [r.writes, r.required, r.excludedConflicts],
    [['clearance', 'east', 'material'], ['clearance'], ['light']],
  )
  assert.throws(() => d.approve(r), /dependencies/)
  assert.equal(d.read().revision, 1)
  const approved = d.approve(r, r.required)
  assert.equal(d.apply(approved).revision, 2)
  assert.deepEqual(d.read().values, {
    ...initial,
    light: 550,
    east: 4800,
    clearance: 4800,
    material: 'v2',
  })
  assert.equal(d.undo().revision, 3)
  assert.deepEqual(d.read().values, { ...initial, light: 550 })
  assert.equal(b.read(), s)
  assert.equal(d.apply(approved).revision, 2)
  assert.equal(d.read().revision, 3)
  assert.equal(d.redo().revision, 4)
  const c = d.branch('C')
  c.edit({ east: 5000, clearance: 5000 })
  d.apply(d.approve(d.review(c, ['east', 'clearance'])))
  assert.equal(d.undo(undefined, 4).reason, 'conflict')
  assert.equal(d.read().values.east, 5000)
})
test('T16 | derived dependency, satisfied dependency, partial adoption and re-review', () => {
  const { d, b, review } = setup({ requires: {}, derived: { east: ['contact'] } })
  assert.deepEqual([review().writes, review().derived], [['east', 'material'], ['contact']])
  const s1 = d.approve(d.review(b, ['east']))
  d.apply(s1)
  d.apply(s1)
  assert.equal(d.read().revision, 2)
  b.edit({ east: 5000 })
  assert.deepEqual(
    d
      .diff(b)
      .rows.filter((k) => ['material', 'east'].includes(k.key))
      .map((k) => k.original),
    [4800, 'v1'],
  )
  assert.deepEqual(review().conflicts, [])
  assert.deepEqual(review().writes, ['east', 'material'])
  const other = setup(),
    t = other.d.branch('T')
  t.edit({ east: 4800, clearance: 4800 })
  other.d.apply(other.d.approve(other.d.review(t, ['east', 'clearance'])))
  assert.deepEqual(other.review().writes, ['material'])
})
test('T16 | required changes include transitive inputs and validated cycles only', () => {
  const x = setup({ requires: { east: ['clearance'], clearance: ['asset'] } })
  assert.throws(x.review, /reference/)
  assert.deepEqual(setup({ requires: { east: ['light'] } }).review().conflicts, ['light'])
  const requires = { east: ['clearance'], clearance: ['east'] }
  assert.match(setup({ requires }).review().conflicts[0], /cycle/)
  const { d, review } = setup({ requires, allowCycle: (keys) => keys.join(',') === 'east,clearance' })
  assert.equal(d.apply(d.approve(review(), ['clearance'])).revision, 2)
})
test('X04 | complete change set, hidden last deletion and expired ancestor', () => {
  const keys = Array.from({ length: 129 }, (_, i) => String(i + 1).padStart(3, '0'))
  const all = (v: number) => Object.fromEntries(keys.map((k) => [k, v]))
  const d = openAuthoring({
    values: { ...all(0), link: false },
    validate: (v) => (v.link && v['129'] === undefined ? 'reference' : undefined),
  })
  const b = d.branch('B'),
    t = d.branch('T')
  b.edit(all(1))
  assert.equal(d.diff(b).status, 'truncated')
  assert.equal(d.diff(b).rows.length, 128)
  assert.equal(d.diff(b, 129).status, 'complete')
  assert.throws(() => d.review(b, keys.slice(0, 128)), /truncated/)
  assert.deepEqual(d.review(b, keys, 129).conflicts, [])
  b.batch([{ remove: ['129'] }])
  t.edit({ link: true })
  d.apply(d.approve(d.review(t, ['link'])))
  assert.deepEqual(d.diff(b, 129).conflicts, ['reference'])
  assert.throws(() => d.approve(d.review(b, keys, 129)), /conflict/)
  d.expire(b)
  assert.equal(d.diff(b).status, 'expired')
  assert.throws(() => d.review(b, keys), /lineage/)
  assert.equal(d.read().revision, 1)
})
test('X05 | approval is an expiring capability over exact evidence, not the ticking clock', () => {
  for (const change of ['permission', 'birth', 'members', 'resource', 'source', 'expired', 'tick']) {
    let time = 1,
      ok = true
    const pins = { birth: 'e1', members: 1, resource: 'v2' }
    const { d, b, review } = setup({ pins: () => pins, authorized: () => ok, now: () => time })
    const a = d.approve(review(), ['clearance'], 10)
    assert.equal(d.apply({ ...a }).reason, 'approval')
    if (change === 'permission') ok = false
    if (change === 'birth') pins.birth = 'e2'
    if (change === 'members') pins.members++
    if (change === 'resource') pins.resource = 'v3'
    if (change === 'source') b.edit({ east: 4900 })
    time = change === 'expired' ? 10 : 2
    assert.equal(d.apply(a).status, change === 'tick' ? 'applied' : 'rejected', change)
    assert.equal(d.read().revision, change === 'tick' ? 2 : 1)
  }
})
test('X06 | common installation, no partial output or abandoned job and no repeated publication', () => {
  for (const keys of [
    ['one', 'two'],
    ['east', 'clearance'],
  ])
    for (const mode of ['unsupported', 'fail', 'success', 'notify']) {
      const values = [10, 10],
        reads: number[][] = []
      let prepared = 0,
        pending = 0
      const participants: Participant[] = keys.map((key, i) => ({
        shared: mode !== 'unsupported' || i === 0,
        prepare(next) {
          prepared++
          if (i && mode === 'fail') throw Error('second')
          pending++
          return {
            install() {
              values[i] = Number(next[key])
              pending--
            },
            discard() {
              pending--
            },
            notify() {
              reads.push([...values])
              if (i && mode === 'notify' && reads.length === 2) throw Error('output')
            },
          }
        },
      }))
      const pair = (v: number) => Object.fromEntries(keys.map((k) => [k, v]))
      const d = openAuthoring({ values: pair(10), participants }),
        b = d.branch('B')
      b.edit(pair(40))
      const a = d.approve(d.review(b, keys)),
        result = d.apply(a)
      if (mode === 'unsupported') assert.equal(prepared, 0)
      const pass = mode === 'success' || mode === 'notify'
      assert.equal(d.read().revision, Number(pass))
      assert.equal(pending, 0)
      assert.deepEqual(values, pass ? [40, 40] : [10, 10])
      assert.deepEqual(
        reads,
        pass
          ? [
              [40, 40],
              [40, 40],
            ]
          : [],
      )
      if (mode === 'notify') {
        assert.deepEqual(result.failedViews, [1])
        assert.deepEqual(d.retryViews(1), [])
        assert.deepEqual(d.retryViews(1), [])
        assert.equal(prepared, 2)
        assert.equal(reads.length, 3)
        assert.equal(d.read().revision, 1)
      }
      if (pass) assert.equal(d.apply(a), result)
      else assert.equal(d.undo().reason, 'history')
    }
})
test('X07 | lost reply, pending duplicate, lookup, conflict, gap, eviction and generation change', async (t) => {
  const d = openAuthoring({ values: { gap: 8 } }),
    b = d.branch('B')
  b.edit({ gap: 16 })
  const a = d.approve(d.review(b, ['gap']))
  const owner = bindAuthoringTarget('A', d, (id, w) => (id === 'ok' && w === 'w' ? a : undefined))
  const session = openSession({ session: 's', history: 2 })
  t.after(session.close)
  const target = session.register(owner)
  session.grant('token', { permissions: ['read', 'edit'], writer: 'w', targets: [target] })
  const changeId = { writer: 'w', sequence: 1 }
  const send = async (params: object, method = 'apply') =>
    JSON.parse(
      JSON.stringify(
        await session.dispatch(
          JSON.stringify({
            jsonrpc: '2.0',
            method: 'live.' + method,
            id: 1,
            params: { target, ...params },
          }),
          'token',
        ),
      ),
    )
  const p = { baseRevision: 0, proposal: 'ok', changeId }
  const [lost, dup] = await Promise.all([send(p), send(p)])
  assert.equal(lost.result.status, 'applied')
  assert.equal(dup.result.order, lost.result.order)
  assert.deepEqual((await send({ receipt: changeId }, 'query')).result, lost.result)
  assert.deepEqual(await send(p), lost)
  assert.equal((await send({ ...p, proposal: 'other' })).error.data.code, 'live.conflict')
  const move = (sequence: number, history: string) =>
    send({ baseRevision: sequence - 1, changeId: { writer: 'w', sequence }, history })
  assert.equal((await move(3, 'undo')).error.data.code, 'live.order')
  assert.equal(d.read().revision, 1)
  assert.equal((await move(2, 'undo')).result.revision, 2)
  assert.equal((await move(3, 'redo')).result.revision, 3)
  assert.equal((await send(p)).result.status, 'expired')
  session.unregister(target)
  assert.equal(session.register(owner).generation, 2)
  assert.ok((await send(p)).error)
  assert.equal(d.read().revision, 3)
})
test('X10 | ordinary widget gap uses the same review with no world or device', () => {
  const d = openAuthoring({ values: { gap: 8 } }),
    b = d.branch('B'),
    c = d.branch('C')
  b.edit({ gap: 16 })
  c.edit({ gap: 12 })
  const states = [d.read()]
  d.apply(d.approve(d.review(b, ['gap'])))
  states.push(d.read())
  assert.deepEqual(d.review(c, ['gap']).conflicts, ['gap'])
  states.push(d.read())
  d.undo()
  states.push(d.read())
  d.redo()
  states.push(d.read())
  assert.deepEqual(
    states.map((s) => [s.revision, s.values.gap]),
    [
      [0, 8],
      [1, 16],
      [1, 16],
      [2, 8],
      [3, 16],
    ],
  )
})
