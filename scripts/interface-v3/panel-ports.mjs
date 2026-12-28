// Executed inside an isolated installed consumer. No live editor resources or registry.
import { ui } from 'everlight-engine/ui'
import { readBoundPanel } from '@everlight/editor/panels'
import assert from 'node:assert/strict'
const pass = (result) => {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}
const sample = (value) => ({ ready: true, state: 'ready', value })
const notReady = { ready: false, state: 'unavailable' }
const status = { canApply: true, canFocus: true, busy: false, last: 'idle', code: '' }
const number = (current) => sample({ current, min: 0, max: 1000, unit: 'm' })
const draftField = (raw) => ({ raw, error: '', canEdit: true })
const player = { baseline: 1, tick: 3400, inputs: 3, different: true, canRestart: true, loading: false }
const changes = sample({
  coverage: 'partial',
  omitted: 3,
  changes: [{ key: 'a', tick: 10, before: 0, after: 1 }],
})
const inputs = {
  a: {
    entity: sample('entity-x'),
    strength: sample(4),
    opening: sample(0),
    'strength-cause': changes,
    'opening-cause': changes,
    events: sample({
      retained: 32,
      omitted: 1,
      matching: 12,
      rows: [
        { key: 'one', kind: 'input', name: 'n1', tick: 2, value: 'v-one' },
        { key: 'two', kind: 'output', name: 'n2', tick: 6, value: 'v-two' },
      ],
    }),
    metrics: sample({ stages: 3, evaluations: 4, changes: 5, outputs: 6, failures: 0, omitted: 1 }),
  },
  b: {
    feature: sample('test'),
    view: sample('view-x'),
    height: number(8),
    haze: number(0.3),
    clouds: number(0.1),
    draft: {
      dirty: true,
      valid: true,
      conflict: false,
      fields: { height: draftField('8'), haze: draftField('0.3') },
    },
  },
  c: {
    document: sample(2),
    instances: sample([
      { ...player, key: 'p1', label: 'skip', different: false },
      { ...player, key: 'p2', label: 'show' },
      { ...player, key: 'p3', label: 'later', canRestart: false, loading: true },
    ]),
  },
}
const walk = (view) => (view ? [view, ...view.children.flatMap(walk)] : [])
function check(kit, kind, data) {
  const { id, bundle, plan } = pass(readBoundPanel(JSON.parse(kit).boundPanels[0]))
  const tool = bundle.catalog[bundle.roots[0].pkg][0]
  const runtime = pass(ui.compile(tool, bundle.catalog, { providers: bundle.providers }))
  const sent = [],
    effects = []
  const host = {
    id,
    inputs: { ...data, status },
    allowed: () => true,
    emit: (port, args) => sent.push({ port, args }),
    request: (e) => effects.push(e),
  }
  for (const mode of ['prediction', 'design', 'history', 'sample', 'play']) {
    const prepared = runtime.prepare(host, { mode })
    if (mode === 'prediction') {
      assert.equal(prepared.ok, false)
      assert.equal(prepared.error.code, 'ui.unsupported')
      continue
    }
    const isolated = pass(pass(prepared).commit())
    const nodes = walk(isolated.read()).filter((n) => n.kind === 'control')
    if (kind === 'a') assert.equal(nodes.length, 0)
    const requests = kind === 'b' ? ['적용', '초점 맞추기'] : kind === 'c' ? ['최신판으로 재시작'] : []
    for (const name of requests) {
      const node = nodes.find((n) => n.props.name === name && !n.props.disabled)
      assert.ok(node, name + ' was never bound')
      const result = isolated.dispatch(node.key, 'activate', {}, node.generation)
      assert.equal(result.ok, false)
      assert.equal(result.error.code, mode === 'design' || mode === 'history' ? 'ui.stale' : 'ui.denied')
    }
    assert.equal(effects.length, 0)
    assert.equal(sent.length, 0)
    isolated.dispose()
  }
  const session = pass(pass(runtime.prepare(host, { mode: 'live' })).commit())
  const view = () => walk(session.read())
  const text = () =>
    view()
      .filter((n) => n.kind === 'text')
      .map((n) => n.props.text)
  const control = (name) => view().find((n) => n.kind === 'control' && n.props.name === name)
  function send(name, kind = 'activate', data = {}) {
    const n = control(name)
    assert.ok(n, name)
    pass(session.dispatch(n.key, kind, data, n.generation))
  }
  assert(!text().includes('idle'))
  if (kind === 'a') {
    for (const expected of ['entity-x', 'v-one', 'v-two', '일부 기록', '출력', '입력'])
      assert.ok(text().includes(expected), expected)
    assert.equal(view().filter((n) => n.kind === 'control').length, 0)
    for (const [coverage, label] of Object.entries({
      disabled: '꺼짐',
      summary: '요약',
      partial: '일부 기록',
      recorded: '기록됨',
      initial: '초기값',
    })) {
      const cause = sample({ ...changes.value, coverage })
      pass(session.update({ ...data, status, 'strength-cause': cause, 'opening-cause': cause }))
      assert.equal(text().filter((value) => value === label).length, 2)
      for (const raw of [coverage, 'input', 'output']) assert(!text().includes(raw))
    }
  }
  if (kind === 'b') {
    send('높이 (m)', 'edit', { raw: '0.' })
    send('연무', 'edit', { raw: '0.02' })
    send('취소')
    send('적용')
    send('초점 맞추기')
    assert.deepEqual(sent, [
      { port: 'edit', args: { field: 'height', raw: '0.' } },
      { port: 'edit', args: { field: 'haze', raw: '0.02' } },
      { port: 'cancel', args: {} },
    ])
    assert.deepEqual(
      effects.map((e) => e.ref.id),
      ['apply', 'focus'],
    )
    pass(
      session.update({
        ...data,
        status: { ...status, last: 'rejected', code: 'conflict', canApply: false, canFocus: false },
        draft: { ...data.draft, conflict: true },
      }),
    )
    assert.equal(control('적용').props.disabled, true)
    assert.equal(control('초점 맞추기').props.disabled, true)
    assert.ok(text().includes('요청 거부됨') && text().includes('conflict'))
  }
  if (kind === 'c') {
    assert.ok(
      !text().includes('skip') &&
        text().includes('show') &&
        text().includes('later') &&
        text().includes('불러오는 중'),
    )
    send('최신판으로 재시작')
    send('새로고침')
    assert.deepEqual(
      effects.map((e) => [e.ref.id, e.args]),
      [['restartLatest', { key: 'p2' }]],
    )
    assert.deepEqual(sent, [{ port: 'refresh', args: {} }])
  }
  pass(
    session.update({
      ...host.inputs,
      ...Object.fromEntries(Object.keys(plan.reads).map((name) => [name, notReady])),
    }),
  )
  assert.ok(text().includes('사용 불가'))
  session.dispose()
  console.log(id, 'PASS')
}
const name = process.argv[2]
const kind = name[0]
check((await import('./' + name + '.js')).kit, kind, inputs[kind])
if (name === 'a-user') {
  const { traceKit } = await import('./trace.js')
  const { user } = await import('./user.js')
  const { events, ...a } = inputs.a
  check(traceKit(user, 'alt-trace', '입력 기록', 3, 'history'), 'a', { ...a, history: events })
}
