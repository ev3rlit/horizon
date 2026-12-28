import { panelMounts } from '../src/host/panel-mount'
import type { Editor } from '../src/model/editor'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { ui, type Part, type ViewNode } from 'everlight-engine/ui'
import type { Result } from 'everlight-engine/result'
import { defineBoundPanel, panelPorts, type Plan, type Player } from '../src/panels'
import { PanelSession } from '../src/host/panel-session'
import { noAccess, ownerAccess, type PanelSource } from '../src/host/panel-source'
const take = <T>(r: Result<T>) => {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function probe(plan: Plan, ...parts: Part[]) {
  const ports = take(panelPorts(plan))
  const tool = ui.tool({ id: 'probe', version: 1, ...ports, body: ui.group('body', parts) })
  const bundle = take(
    ui.pack([ui.ref('tests', 'probe', 1)], {
      catalog: { tests: [tool] },
      releases: { tests: '1' },
      providers: Object.values(ports.effects).map((x) => ({ ...x, build: '1', target: 'editor' })),
    }),
  )
  return take(
    defineBoundPanel({
      kind: 'everlight.panel',
      schema: 1,
      id: 'probe',
      version: 1,
      title: 'probe',
      size: [320, 240],
      plan,
      bundle,
    }),
  )
}
function fixture() {
  let revision = 0
  const effects: string[] = []
  let next = 'a'
  let load = false
  let resolve!: () => void, reject!: (error: Error) => void
  const promise = new Promise<void>((done, failed) => {
    resolve = done
    reject = failed
  })
  const gate = { resolve, reject, promise }
  const source: PanelSource = {
    guard: () => revision + '/' + next,
    stamp: () => source.guard() + '/' + load,
    read(op) {
      const value =
        op.op === 'selection.feature'
          ? next
          : op.op === 'view.target'
            ? 'camera'
            : op.op === 'document.revision'
              ? revision
              : op.op === 'play.instances'
                ? [
                    {
                      key: 'private',
                      label: 'copy',
                      baseline: 0,
                      tick: 0,
                      inputs: 0,
                      different: true,
                      canRestart: !load,
                      loading: load,
                    } satisfies Player,
                  ]
                : { current: 1, min: 0, max: 3, unit: 'm' }
      return { state: 'ready', ready: true, value }
    },
    focus: (id, view) => {
      effects.push(id + '/' + view)
    },
    async apply(changes, valid) {
      await gate.promise
      if (!valid()) throw Error('panel.stale')
      revision++
      effects.push(String(changes[0].value))
    },
    async restart(key, valid) {
      load = true
      await gate.promise
      load = false
      if (!valid()) throw Error('panel.stale')
      effects.push(key)
    },
  }
  return {
    effects,
    source,
    gate,
    choose: (id: string) => {
      next = id
    },
    advance: () => revision++,
  }
}
function node(host: PanelSession, id: string): ViewNode {
  const find = (n: ViewNode): ViewNode | undefined =>
    n.source.part === id ? n : n.children.map(find).find(Boolean)
  const n = find(host.read()!)
  assert.ok(n, id)
  return n
}
const focus = probe(
  {
    reads: { item: { op: 'selection.feature' }, view: { op: 'view.target' } },
    focus: { feature: 'item', view: 'view' },
  },
  ui.control('go', { name: 'Aim', role: 'button', outputs: { activate: ui.request('focus', {}) } }),
  ui.text('item', ui.input('item', 'state')),
)
const edit = probe(
  { reads: { field: { op: 'world.parameter', path: 'environment.haze' } }, edit: { fields: ['field'] } },
  ui.control('raw', {
    role: 'textbox',
    name: 'number',
    value: ui.input('draft', 'fields', 'field', 'raw'),
    outputs: { edit: ui.emit('edit', { field: ui.constant('field'), raw: ui.event('raw') }) },
  }),
  ui.control('apply', { role: 'button', name: 'apply', outputs: { activate: ui.request('apply', {}) } }),
  ui.control('cancel', { role: 'button', name: 'cancel', outputs: { activate: ui.emit('cancel', {}) } }),
  ui.text('valid', ui.input('status', 'canApply')),
  ui.text('conflict', ui.input('draft', 'conflict')),
)
const replay = probe(
  {
    reads: {
      copies: { op: 'play.instances', document: 'version' },
      version: { op: 'document.revision' },
    },
    restartLatest: { instances: 'copies' },
  },
  ui.when(
    'loaded',
    ui.input('copies', 'ready'),
    ui.repeat(
      'members',
      { items: ui.input('copies', 'value'), keyBy: ui.item('key') },
      ui.control('restart', {
        name: ui.item('key'),
        role: 'button',
        outputs: { activate: ui.request('restartLatest', { key: ui.item('key') }) },
      }),
    ),
  ),
)
const settle = () => new Promise<void>((resolve) => setImmediate(resolve))

test('restoring in a fresh process never reissues a previous profile’s row key', () => {
  const entry = new URL('../src/host/panel-session.ts', import.meta.url)
  const { source } = fixture()
  const startup = JSON.stringify({
    panel: replay,
    values: Object.fromEntries(
      Object.values(replay.plan.reads).map((read) => [
        read.op,
        source.read(read, replay.plan.reads, {}),
      ]),
    ),
  })
  const profile = () =>
    execFileSync(
      process.execPath,
      [
        '--import',
        'tsx',
        '--input-type=module',
        '-e',
        `
    import { readFileSync } from 'node:fs'
    import { PanelSession } from '${entry.href}'
    const { panel, values } = JSON.parse(readFileSync(0, 'utf8'))
    const source = { guard: () => '', stamp: () => '', read: op => values[op.op] }
    const host = new PanelSession(panel, source, { read: () => true, write: () => true })
    const find = node => node.source.part === 'restart'
      ? node.props.name : node.children.map(find).find(Boolean)
    process.stdout.write(find(host.read()))
    host.dispose()
  `,
      ],
      { input: startup, encoding: 'utf8' },
    )
  const first = profile()
  const restored = profile()
  assert.ok(first && restored)
  assert.doesNotMatch(first + restored, /private/)
  assert.notEqual(first, restored)
})

test('guard breaks ABA holds, retries deliver once, revoke clears previously exposed values', () => {
  const { source, effects, choose } = fixture()
  const host = new PanelSession(focus, source, ownerAccess)
  const old = node(host, 'go')
  const hold = host.begin(old)!
  choose('b')
  host.sync()
  choose('a')
  host.sync()
  assert.equal(host.release(hold), false)
  assert.equal(host.dispatch(node(host, 'go')), true)
  const receipt = host.inspect().receipt!
  const same = { id: receipt.id, ref: ui.ref('editor', 'focus', 1), args: {}, origin: 'go' }
  assert.deepEqual(host.request(same), receipt)
  assert.equal(host.request({ ...same, args: { view: 'other' } }).state, 'rejected')
  host.changeAccess(noAccess)
  assert.equal(host.dispatch(old), false)
  assert.equal(host.dispatch(node(host, 'go')), false)
  assert.equal(node(host, 'item').props.text, 'unavailable')
  assert.equal(host.request(same).state, 'rejected')
  host.changeAccess(ownerAccess)
  assert.equal(host.dispatch(old), false)
  assert.deepEqual(effects, ['a/camera'])
  host.dispose()
  assert.equal(host.read(), null)
})

test('an invalid local edit stays editable and can be cancelled; the revision is part of the draft', async () => {
  const { source, effects, advance, gate } = fixture()
  const host = new PanelSession(edit, source, ownerAccess)
  const type = (raw: string) => host.dispatch(node(host, 'raw'), 'edit', { raw })
  for (const raw of ['-', '0.', '4', '0x1', '1e309']) {
    assert.ok(type(raw))
    assert.equal(node(host, 'raw').props.value, raw)
    assert.equal(host.dispatch(node(host, 'apply')), false)
  }
  type('0.7')
  assert.equal(node(host, 'valid').props.text, true)
  advance()
  host.sync()
  assert.equal(node(host, 'conflict').props.text, true)
  assert.equal(host.dispatch(node(host, 'apply')), false)
  host.dispatch(node(host, 'cancel'))
  assert.equal(node(host, 'raw').props.value, '1')
  type('0.7')
  assert.ok(host.dispatch(node(host, 'apply')))
  assert.equal(host.inspect().last, 'pending')
  gate.resolve()
  await settle()
  assert.equal(host.inspect().last, 'applied')
  assert.deepEqual(effects, ['0.7'])
  type('0.8')
  host.changeAccess({ read: () => true, write: () => false })
  assert.equal(node(host, 'raw').props.value, '')
  assert.equal(host.dispatch(node(host, 'apply')), false)
  host.dispose()
})

test('row identity is mount-local; changing access during pending work blocks even a late commit', async () => {
  const { source, effects, gate } = fixture()
  const locks = new Set<string>()
  const host = new PanelSession(replay, source, ownerAccess, locks)
  const copy = new PanelSession(replay, fixture().source, ownerAccess, locks)
  const row = node(host, 'restart')
  const other = node(copy, 'restart')
  assert.notEqual(row.props.name, other.props.name)
  assert.ok(host.dispatch(row))
  const receipt = host.inspect().receipt!
  assert.equal(receipt.state, 'pending')
  assert.equal(
    host.request({
      id: receipt.id + '/retry',
      ref: ui.ref('editor', 'restartLatest', 1),
      args: { key: other.props.name },
      origin: row.key,
    }).state,
    'rejected',
  )
  assert.ok(copy.dispatch(other))
  assert.equal((copy.inspect().receipt as { code: string }).code, 'panel.busy')
  host.changeAccess(noAccess)
  gate.resolve()
  await settle()
  assert.deepEqual(effects, [])
  assert.equal(host.receipt(receipt.id), undefined)
  assert.equal(locks.size, 0)
  host.dispose()
  copy.dispose()
})

test('installation failure never becomes applied; unrelated updates do not publish', async () => {
  const { source, effects, gate } = fixture()
  const host = new PanelSession(replay, source, ownerAccess)
  const before = host.inspect()
  for (let i = 0; i < 8; i++) host.sync()
  assert.deepEqual(before, host.inspect())
  assert.ok(host.dispatch(node(host, 'restart')))
  gate.reject(Error('install'))
  await settle()
  assert.equal(host.inspect().last, 'failed')
  assert.equal(host.inspect().code, 'panel.install')
  assert.deepEqual(effects, [])
  host.dispose()
})

test('a malformed unavailable view cannot delay revocation of a sibling or its held input', () => {
  const { source, effects } = fixture()
  const errors: unknown[] = []
  const mounts = panelMounts({
    notify() {},
    report(error: unknown) {
      errors.push(error)
    },
  } as Editor)
  // This portable declaration assumes the optional list always exists. It is
  // renderable for the owner, but fails preparation after access is withdrawn.
  const unguarded = probe(
    {
      reads: {
        version: { op: 'document.revision' },
        copies: { op: 'play.instances', document: 'version' },
      },
    },
    ui.repeat(
      'members',
      { items: ui.input('copies', 'value'), keyBy: ui.item('key') },
      ui.text('label', ui.item('label')),
    ),
  )
  const first = new PanelSession(unguarded, source, ownerAccess)
  const second = new PanelSession(focus, source, ownerAccess)
  mounts.sessions.set('first', first)
  mounts.sessions.set('second', second)
  const held = second.begin(node(second, 'go'))!
  const seen: (ViewNode | null)[] = []
  const stop = first.subscribe(() => seen.push(second.read()))
  assert.doesNotThrow(() => mounts.restrict(noAccess))
  assert.equal(first.read(), null)
  assert.equal(first.inspect().active, false)
  assert.deepEqual(seen, [null])
  assert.equal(node(second, 'item').props.text, 'unavailable')
  assert.equal(second.release(held), false)
  assert.equal(errors.length, 1)
  assert.equal(effects.length, 0)
  stop()
  mounts.restrict(ownerAccess)
  assert.equal(node(first, 'label').props.text, 'copy')
  assert.ok(second.dispatch(node(second, 'go')))
  assert.deepEqual(effects, ['a/camera'])
  first.dispose()
  second.dispose()
})
