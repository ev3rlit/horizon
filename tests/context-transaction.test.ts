import test from 'node:test'
import assert from 'node:assert/strict'
import {
  compileContexts,
  read,
  set,
  transitions,
  type ResourceLease,
} from '../packages/engine/src/context'
import { retry, task, timeout } from '../packages/engine/src/tasks'
import { seconds } from '../packages/engine/src/composition'

function setup() {
  const live = compileContexts({
    version: 1,
    inputs: [
      { id: 'locale', type: 'string', default: 'ko' },
      { id: 'scale', type: 'number', min: 0.5, max: 3, default: 1 },
      { id: 'count', type: 'number', integer: true, default: 2 },
      { id: 'difficulty', type: 'number', boundary: 'tick', default: 1 },
      { id: 'platform', type: 'string', authority: ['platform'], default: 'unknown' },
    ],
    derived: [{ id: 'font', type: 'string', value: read('locale') }],
  }).create({ authority: 'server' })
  const parent = live.open({ id: 'game' })
  const child = live.open({ id: 'preview', parent: 'game' })
  return { live, parent, child }
}
function gate() {
  let open!: () => void
  const waiting = new Promise<void>((accept) => (open = accept))
  return { waiting, open }
}
test('writes, scope publications and post-commit failures are atomic across a subtree', () => {
  const { live, parent, child } = setup()
  const before = live.snapshot()
  for (const [key, value, code] of [
    ['scale', 9, 'context.range'],
    ['locale', false, 'context.type'],
    ['locale', 'de', 'context.conflict'],
    ['platform', 'native', 'context.authority'],
    ['difficulty', 3, 'context.boundary'],
  ] as const) {
    const result = parent.tryApply([set('locale', 'en'), set(key, value)])
    assert(!result.ok)
    assert.equal(result.error.code, code)
    assert.deepEqual(live.snapshot(), before)
  }
  const staged = parent.preview([set('locale', 'en')])
  parent.apply([set('count', 1)])
  assert.throws(() => staged.commit(), /context.stale/)
  let calls = 0,
    delivered = 0
  parent.subscribe('font', () => {
    calls++
    assert.equal(child.read('font'), 'en')
    throw Error('paint')
  })
  child.observe((delta) => {
    delivered++
    assert.deepEqual(delta.changed, ['locale', 'scale', 'font'])
  })
  const outcome = parent.tryApply([set('locale', 'en'), set('scale', 1.5)])
  assert(!outcome.ok)
  assert.equal(outcome.error.context.committed, true)
  assert.equal(calls, 1)
  assert.equal(delivered, 1)
  assert.equal(child.read('scale'), 1.5)
  assert.equal(parent.apply([set('locale', 'en')]).scopes.length, 0)
  assert.equal(calls, 1)
})
test('a delayed candidate keeps the previous frame and picks up intervening game updates', async () => {
  const { live, parent, child } = setup()
  const loading = gate(),
    ready = gate(),
    frame = gate(),
    arrived = gate()
  const closed: string[] = []
  const effects = transitions(live, [{ key: 'font' }], {
    async load(_, id) {
      if (id === 'ja') {
        loading.open()
        await ready.waiting
      }
      return {
        value: id,
        release: () => {
          closed.push(id)
        },
      }
    },
    async boundary() {
      arrived.open()
      await frame.waiting
    },
  })
  assert((await effects.mount('preview')).ok)
  const changes: string[] = []
  child.observe((delta) => {
    if (delta.changed.includes('font'))
      changes.push(
        [
          child.read('font'),
          child.read('scale'),
          child.read('count'),
          effects.resource('preview', 'font'),
        ].join('/'),
      )
  })
  const change = effects.apply('preview', [set('locale', 'ja'), set('scale', 1.5)])
  await loading.waiting
  assert.equal(child.read('scale'), 1)
  assert.equal(effects.resource('preview', 'font'), 'ko')
  parent.apply([set('count', 1)])
  ready.open()
  await arrived.waiting
  assert.deepEqual(changes, [])
  frame.open()
  const result = await change
  assert(result.ok)
  assert.deepEqual(changes, ['ja/1.5/1/ja'])
  assert.deepEqual(closed, ['ko'])
  live.dispose()
  assert.deepEqual(closed, ['ko', 'ja'])
  assert.equal(effects.stats().references, 0)
})
test('a screen mounted while its parent waits joins the same published frame', async () => {
  const { live, child } = setup()
  const started = gate(),
    finish = gate()
  const released: string[] = []
  const view = transitions(live, [{ key: 'font' }], {
    async load(_, id) {
      if (id === 'ja') {
        started.open()
        await finish.waiting
      }
      return {
        value: id,
        release() {
          released.push(id)
        },
      }
    },
  })
  assert((await view.mount('game')).ok)
  const change = view.apply('game', [set('locale', 'ja')])
  await started.waiting
  assert((await view.mount('preview')).ok)
  assert.equal(view.resource('preview', 'font'), 'ko')
  const frames: string[][] = []
  child.subscribe('font', (value) => frames.push([String(value), view.resource('preview', 'font')]))
  finish.open()
  assert((await change).ok)
  assert.deepEqual(frames, [['ja', 'ja']])
  assert.equal(view.stats().references, 2)
  assert.deepEqual(released, ['ko'])
  live.dispose()
  assert.deepEqual(released, ['ko', 'ja'])
})
test('initial preparation catches up if the parent commits before the first font is ready', async () => {
  const { live, child } = setup()
  const started = gate(),
    finish = gate()
  const released: string[] = []
  const view = transitions(live, [{ key: 'font' }], {
    async load(_, id) {
      if (id === 'ko') {
        started.open()
        await finish.waiting
      }
      return {
        value: id,
        release() {
          released.push(id)
        },
      }
    },
  })
  const mounting = view.mount('preview')
  await started.waiting
  assert((await view.apply('game', [set('locale', 'ja')])).ok)
  assert.equal(child.read('font'), 'ja')
  assert.throws(() => view.resource('preview', 'font'), /context.notReady/)
  finish.open()
  assert((await mounting).ok)
  assert.equal(view.resource('preview', 'font'), 'ja')
  assert.deepEqual(released, ['ko'])
  live.dispose()
  assert.deepEqual(released, ['ko', 'ja'])
})
test('supersession and closing the scope drop a late lease exactly once, even across reuse of its ID', async () => {
  for (const close of [true, false]) {
    const { live, child } = setup()
    const start = gate(),
      finish = gate(),
      released = gate()
    const closed: string[] = []
    const effects = transitions(live, [{ key: 'font' }], {
      async load(_, id) {
        if (id === 'en') {
          start.open()
          await finish.waiting
        }
        return {
          value: id,
          release: () => {
            closed.push(id)
            if (id === 'en') released.open()
          },
        }
      },
    })
    assert((await effects.mount('preview')).ok)
    const previous = effects.apply('preview', [set('locale', 'en')])
    await start.waiting
    if (close) {
      child.dispose()
      live.open({ id: 'preview', parent: 'game' })
      assert((await effects.mount('preview')).ok)
    }
    assert((await effects.apply('preview', [set('locale', 'ja')])).ok)
    const cancelled = await previous
    assert(!cancelled.ok)
    assert.equal(cancelled.error.kind, 'cancelled')
    finish.open()
    await released.waiting
    assert.equal(effects.resource('preview', 'font'), 'ja')
    assert.equal(live.scope('preview').read('locale'), 'ja')
    assert.equal(closed.filter((x) => x === 'en').length, 1)
    assert.equal(effects.stats().pending, 0)
    live.dispose()
  }
})
test('retry, fallback, retention, shared use and explicit final consumer release', async () => {
  const { live, parent, child } = setup()
  const released: string[] = [],
    attempts: string[] = []
  async function load(_: string, id: string): Promise<ResourceLease<string>> {
    attempts.push(id)
    if (id === 'missing' || (id === 'fr' && attempts.filter((x) => x === id).length === 1))
      throw Error('missing')
    return {
      value: id,
      release: () => {
        released.push(id)
      },
    }
  }
  const changes = transitions(
    live,
    [{ key: 'font', policy: task('font', timeout(seconds(2)), retry(2, 'context.load')) }],
    { load },
  )
  assert((await changes.mount('game')).ok)
  assert((await changes.mount('preview')).ok)
  assert.deepEqual(attempts, ['ko'])
  const failed = await changes.apply('game', [set('locale', 'missing')])
  assert(!failed.ok)
  assert.equal(child.read('locale'), 'ko')
  const old = changes.retain('game', 'font')
  assert((await changes.apply('game', [set('locale', 'fr')])).ok)
  assert.equal(parent.read('locale'), 'fr')
  assert.deepEqual(attempts, ['ko', 'missing', 'missing', 'fr', 'fr'])
  assert.deepEqual(released, [])
  old.release()
  old.release()
  assert.deepEqual(released, ['ko'])
  child.dispose()
  assert.deepEqual(released, ['ko'])
  changes.dispose()
  assert.deepEqual(released, ['ko', 'fr'])
  const alternative = transitions(live, [{ key: 'font', fallback: ['safe'] }], { load })
  assert((await alternative.mount('game')).ok)
  assert((await alternative.apply('game', [set('locale', 'missing')])).ok)
  assert.equal(alternative.resource('game', 'font'), 'safe')
  assert.equal(alternative.stats().fallbacks, 1)
  live.dispose()
})

test('failure in a later binding releases the candidate and retains both live slots', async () => {
  const { live, child } = setup()
  const released: string[] = []
  const view = transitions(live, [{ key: 'font' }, { key: 'locale' }], {
    async load(key, id) {
      if (key === 'locale' && id === 'de') throw Error('no catalog')
      return {
        value: id,
        release: () => {
          released.push(key + '-' + id)
        },
      }
    },
  })
  assert((await view.mount('preview')).ok)
  const result = await view.apply('preview', [set('locale', 'de')])
  assert(!result.ok)
  assert.equal(result.error.code, 'context.resource')
  assert.deepEqual(released, ['font-de'])
  assert.equal(view.resource('preview', 'font'), 'ko')
  assert.equal(view.resource('preview', 'locale'), 'ko')
  assert.equal(child.version, 0)
  assert.equal(view.stats().references, 2)
  live.dispose()
  assert.deepEqual(released, ['font-de', 'font-ko', 'locale-ko'])
})

test('frame clock, queued edits and cancellation stay local to a scope', async () => {
  const { live, child } = setup()
  const other = live.open({ id: 'other', parent: 'game' })
  const started = gate(),
    ready = gate()
  let time = 10
  const view = transitions(live, [{ key: 'font' }], {
    now: () => time,
    async load(_, id) {
      if (id === 'ja') {
        started.open()
        await ready.waiting
      }
      return { value: id, release() {} }
    },
  })
  assert((await view.mount('preview')).ok)
  assert((await view.mount('other')).ok)
  const slow = view.apply('other', [set('locale', 'ja')])
  await started.waiting
  let follow: ReturnType<typeof view.enqueue> | undefined
  const seen: unknown[] = []
  child.subscribe('locale', () => {
    follow = view.enqueue('preview', [set('scale', 2)])
  })
  child.observe(() => seen.push(child.read('scale')))
  assert((await view.apply('preview', [set('locale', 'en')])).ok)
  assert((await follow)?.ok)
  assert.deepEqual(seen, [1, 2])
  assert.equal(other.read('locale'), 'ko')
  time += 25
  ready.open()
  assert((await slow).ok)
  assert.equal(view.stats().waitMs, 25)
  assert.equal(other.read('locale'), 'ja')
  assert.equal(view.stats().refreshed, 1)
  assert.equal(view.stats().cancelled, 0)
  live.dispose()
})
