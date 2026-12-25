import assert from 'node:assert/strict'
import test from 'node:test'
import { compileContexts, read, set, inherit } from '../packages/engine/src/context'
import { asIssue } from '../packages/engine/src/result'
import { generated, reference } from './context-reference'
import type { ContextProgram, ScopeDefinition } from '../packages/engine/src/context'

test('pinning the current theme changes the provider without recomputing the palette', () => {
  const plan = compileContexts({
    version: 1,
    inputs: [{ id: 'theme.mode', type: 'string', choices: ['dark', 'light'], default: 'dark' }],
    derived: [{ id: 'palette', type: 'string', value: read('theme.mode') }],
  })
  const live = plan.create()
  const project = live.open({ id: 'project', values: { 'theme.mode': 'dark' } })
  const a = live.open({ id: 'A', parent: 'project' })
  const b = live.open({ id: 'B', parent: 'project' })
  const seen: string[] = []
  for (const scope of [a, b]) scope.subscribe('palette', (value) => seen.push(scope.id + '=' + value))
  const picture = () =>
    [a, b].map((scope) => [
      scope.inspect('theme.mode').provider,
      scope.read('palette'),
      scope.inspect('palette').evaluations,
    ])
  assert.deepEqual(picture(), [
    ['project', 'dark', 1],
    ['project', 'dark', 1],
  ])
  b.apply([set('theme.mode', 'dark')])
  assert.deepEqual(picture(), [
    ['project', 'dark', 1],
    ['B', 'dark', 1],
  ])
  assert.deepEqual(seen, [])
  project.apply([set('theme.mode', 'light')])
  assert.deepEqual(picture(), [
    ['project', 'light', 2],
    ['B', 'dark', 1],
  ])
  assert.deepEqual(seen, ['A=light'])
  b.apply([inherit('theme.mode')])
  assert.deepEqual(picture(), [
    ['project', 'light', 2],
    ['project', 'light', 2],
  ])
  assert.deepEqual(seen, ['A=light', 'B=light'])
  live.dispose()
})

const definition: ContextProgram = {
  version: 1,
  inputs: [
    { id: 'enabled', type: 'boolean', default: true, persistence: 'profile' },
    {
      id: 'brightness',
      type: 'number',
      unit: 'normalized',
      default: 1,
      scopes: ['player', 'project'],
      persistence: 'profile',
    },
    {
      id: 'device',
      type: 'string',
      choices: ['unknown', 'touch'],
      default: 'unknown',
      authority: ['platform'],
    },
    { id: 'locked', type: 'number', default: 42, mutable: false },
    { id: 'preferences', type: 'json', default: { lang: null } },
  ],
  derived: [{ id: 'echo', type: 'boolean', value: read('enabled') }],
}

test('scope creation is ordered by declared parent and rejects cycles, missing parents and foreign objects', () => {
  const plan = compileContexts(definition)
  const live = plan.create({
    scopes: [
      { id: 'child', parent: 'project' },
      { id: 'project', values: { enabled: false } },
    ],
  })
  assert.equal(live.scope('child').read('echo'), false)
  assert.throws(() => plan.create({ scopes: [{ id: 'child', parent: 'other' }] }), /context.parent/)
  assert.throws(
    () =>
      plan.create({
        scopes: [
          { id: 'a', parent: 'b' },
          { id: 'b', parent: 'a' },
        ],
      }),
    /context.cycle/,
  )
  assert.throws(() => live.open({ id: 'project' }), /context.duplicate/)
  const separate = plan.create()
  assert.throws(() => separate.open({ id: 'test', parent: live.scope('project') as unknown as string }))
  assert.throws(() => separate.scope('project'), /context.scope/)
  assert.equal(separate.stats().scopes, 0)
})
test('false, zero and unknown survive profile restoration and cannot bypass write policies', () => {
  const plan = compileContexts(definition)
  const live = plan.create()
  const project = live.open({ id: 'base', kind: 'project' })
  const player = live.open({ id: 'play', kind: 'player', parent: 'base' })
  const hud = live.open({ id: 'hud', parent: 'play' })
  player.apply([set('enabled', false), set('brightness', 0)])
  assert.equal(hud.read('echo'), false)
  assert.equal(hud.read('brightness'), 0)
  assert.equal(hud.read('device'), 'unknown')
  assert.throws(() => hud.apply([set('brightness', 1)]), /context.scopeKind/)
  assert.throws(() => hud.apply([set('echo', true)]), /context.readOnly/)
  assert.throws(() => hud.apply([set('locked', 0)]), /context.readOnly/)
  assert.throws(() => hud.apply([set('enabled', 0)]), /context.type/)
  assert.throws(() => hud.apply([set('device', 'touch')]), /context.authority/)
  assert.throws(() => live.open({ id: 'hidden', values: { device: 'touch' } }), /context.authority/)
  const data = { favorite: ['a'] }
  player.apply([set('preferences', data)])
  data.favorite.push('b')
  assert.deepEqual(hud.read('preferences'), { favorite: ['a'] })
  assert(Object.isFrozen(player.read('preferences')))
  project.apply([set('enabled', false)])
  const saved = live.snapshot('profile')
  const restored = plan.create({ scopes: JSON.parse(JSON.stringify(saved)) })
  assert.equal(restored.scope('hud').inspect('enabled').provider, 'play')
  assert.equal(restored.scope('hud').read('brightness'), 0)
  assert.deepEqual(restored.scope('hud').read('preferences'), { lang: null })
  assert.deepEqual(restored.snapshot('profile'), saved)
  assert.equal(live.scope('hud').trace('echo').length, 2)
})
test('a disposed generation cannot mutate, observe or affect a replacement scope', () => {
  const live = compileContexts(definition).create()
  const base = live.open({ id: 'base' })
  const child = live.open({ id: 'hud', parent: 'base' })
  let calls = 0
  const stop = child.subscribe('echo', () => calls++)
  const closed = child.onClose(() => calls++)
  assert.equal(live.stats().subscriptions, 1)
  base.dispose()
  assert.equal(live.stats().scopes, 0)
  assert.equal(live.stats().subscriptions, 0)
  const replacement = live.open({ id: 'hud' })
  assert.notEqual(child.generation, replacement.generation)
  assert.throws(() => child.read('echo'), /context.disposed/)
  assert.throws(() => child.apply([set('enabled', false)]), /context.disposed/)
  assert.throws(() => child.subscribe('echo', () => {}), /context.disposed/)
  closed()
  stop()
  replacement.apply([set('enabled', false)])
  assert.equal(calls, 1)
  live.dispose()
  assert.throws(() => live.open({ id: 'other' }), /context.disposed/)
})
test('nested shadowing, unpinning and partial view updates match a full parent walk', () => {
  const initial: ScopeDefinition[] = ['root', 'middle', 'child', 'sibling'].map((id, i) => ({
    id,
    ...(i && { parent: i === 2 ? 'middle' : 'root' }),
    values: {},
  }))
  const live = compileContexts(definition).create({ scopes: initial })
  const next = generated(17)
  for (let i = 0; i < 250; i++) {
    const node = initial[next(initial.length)]
    const candidate = next(3)
    if (candidate === 2) delete node.values!.enabled
    else node.values!.enabled = Boolean(candidate)
    const change = candidate === 2 ? inherit('enabled') : set('enabled', Boolean(candidate))
    live.scope(node.id).apply([change])
    for (const layer of initial) {
      const fresh = reference(definition, initial, layer.id)
      const view = live.scope(layer.id)
      assert.equal(view.inspect('enabled').provider, fresh.providers.get('enabled'), String(i))
      assert.equal(view.read('echo'), fresh.values.get('echo'), String(i))
    }
  }
  assert.throws(
    () => live.scope('root').inspect('other'),
    (e) => asIssue(e).code === 'context.missing',
  )
})
