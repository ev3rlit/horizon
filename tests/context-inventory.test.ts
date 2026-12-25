import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { inherit, set, type TransitionHost } from '../packages/engine/src/context'
import { openInventory, type InventoryView } from '../examples/reactive-context/inventory'

const ko = ['철검', '남은 아이템 2개', '장착', '장착', 'dark', 16]
const en = ['Iron Sword', '2 items left', 'Equip', 'Equip', 'light', 16]
const ja = ['鉄の剣', '残り2個', '装備', '装備', 'dark', 20]
const host: TransitionHost<string> = {
  async load(_key, id) {
    return { value: id, release() {} }
  },
}
async function setup(t: test.TestContext, provider = host) {
  const game = await openInventory({ host: provider })
  t.after(() => game.dispose())
  return game
}
function display({ ui }: InventoryView) {
  const button = ui.item('equip')!.node
  assert.equal(button.kind, 'button')
  return [
    ui.item('itemName')!.text,
    ui.item('remaining')!.text,
    ui.item('equipLabel')!.text,
    button.label,
    ui.presentation?.theme,
    ui.presentation?.size,
  ]
}
const language = (locale: string) => set('locale.language', locale)
const theme = (name: string) => set('ui.theme', name)
const scale = (value: number) => set('ui.textScale', value)

test('inventory 1 · one shared query, three scopes and one accessible name per command', async (t) => {
  const game = await setup(t)
  assert.deepEqual(game.views().map(display), [ko, en, ja])
  assert.equal(game.querySubscriptions, 1)
  assert.equal(game.live.stats().subscriptions, 3)
  assert.equal(game.view('play').ui.focused, 'equip')
  assert.deepEqual(game.commands, [])
  for (const { scope, ui } of game.views()) {
    assert.equal(scope.inspect('inventory.count').provider, 'game')
    assert.equal(ui.presentation?.version, scope.version)
    assert.equal(ui.item('equip')!.node.kind, 'button')
  }
})
test('inventory 2 · one visible frame for Japanese to English, light and 150%', async (t) => {
  const game = await setup(t)
  const frames = game.views().map((v) => v.ui.layouts)
  const evaluations = game.views().map((v) => v.scope.inspect('item.name').evaluations)
  const result = await game.apply('previewJa', [language('en-US'), theme('light'), scale(1.5)])
  assert(result.ok)
  assert.deepEqual(
    result.value.scopes.map((s) => s.id),
    ['previewJa'],
  )
  assert.deepEqual(
    game.views().map((v, i) => v.ui.layouts - frames[i]),
    [0, 0, 1],
  )
  assert.deepEqual(
    game.views().map((v, i) => v.scope.inspect('item.name').evaluations - evaluations[i]),
    [0, 0, 1],
  )
  assert.deepEqual(game.views().map(display), [ko, en, [...en.slice(0, 5), 24]])
})
test('inventory 3 · reapplying the same override is a no-op for resources, layout and notifications', async (t) => {
  const game = await setup(t)
  const view = game.view('previewEn')
  const observe = () => [
    view.scope.version,
    view.ui.layouts,
    view.scope.inspect('locale.language'),
    game.live.stats(),
    game.assets.stats().attempts,
  ]
  const before = observe()
  let notices = 0
  const off = view.scope.observe(() => notices++)
  const result = await game.apply('previewEn', [language('en-US')])
  off()
  assert(result.ok)
  assert.equal(notices, 0)
  assert.deepEqual(observe(), before)
})
test('inventory 4 · an equal pin protects just its branch until inherit', async (t) => {
  const game = await setup(t)
  const preview = game.view('previewJa')
  const frames = game.views().map((v) => v.ui.layouts)
  assert((await game.apply('previewJa', [theme('dark')])).ok)
  assert.equal(preview.scope.inspect('ui.theme').provider, 'previewJa')
  assert((await game.apply('project', [theme('light')])).ok)
  assert.deepEqual(
    game.views().map((v, i) => v.ui.layouts - frames[i]),
    [1, 0, 0],
  )
  assert.equal(preview.ui.presentation?.theme, 'dark')
  assert((await game.apply('previewJa', [inherit('ui.theme')])).ok)
  assert.equal(preview.ui.presentation?.theme, 'light')
  assert.equal(preview.scope.inspect('ui.theme').provider, 'project')
})
test('inventory 5 · a settled quantity change reaches all messages without evaluating the name or theme', async (t) => {
  const game = await setup(t)
  const untouched = () =>
    game.views().map(({ scope }) => ['item.name', 'ui.theme'].map((id) => scope.inspect(id)))
  const before = untouched()
  assert(game.command('use'))
  assert.deepEqual(
    game.views().map((v) => display(v)[1]),
    ['남은 아이템 1개', '1 item left', '残り1個'],
  )
  assert.deepEqual(untouched(), before)
  assert.equal(game.queryUpdates, 1)
  assert.equal(game.command('use'), true)
  assert.equal(game.command('use'), false)
  assert.equal(display(game.view('previewEn'))[1], '0 items left')
})
test('inventory 6 · while paused, labels and hits follow the visible frame and Enter emits equip once', async (t) => {
  const game = await setup(t)
  game.pause(true)
  const before = game.snapshot()
  game.advance(1)
  const v = game.view('play')
  assert((await game.apply('play', [language('en-US')])).ok)
  assert.deepEqual(display(v), [...en.slice(0, 4), 'dark', 16])
  assert.equal(v.ui.focused, 'equip')
  assert.deepEqual(game.snapshot(), before)
  assert.deepEqual(game.commands, [])
  const { x, y, width, height } = v.ui.item('equip')!.rect
  assert.equal(v.ui.hit(x + width / 2, y + height / 2), 'equip')
  game.pause(false)
  game.advance(1)
  assert.notDeepEqual(game.snapshot(), before)
  assert(v.ui.key('Enter'))
  assert.deepEqual(game.commands, ['equip'])
  assert.deepEqual(game.events, ['iron_sword'])
})

function delayed() {
  let resume!: () => void, started!: () => void
  const wait = new Promise<void>((r) => (resume = r)),
    ready = new Promise<void>((r) => (started = r))
  let releases = 0,
    hold = false
  const provider: TransitionHost<string> = {
    async load(key, id) {
      if (!hold || key !== 'font' || id !== 'en-US') return { value: id, release() {} }
      started()
      await wait
      return {
        value: id,
        release() {
          releases++
        },
      }
    },
  }
  return {
    provider,
    ready,
    arm: () => {
      hold = true
    },
    resume: () => resume(),
    releases: () => releases,
  }
}
test('inventory 7 · cancelled English font cannot win over Japanese and the new count', async (t) => {
  const font = delayed()
  const game = await setup(t, font.provider)
  assert.deepEqual(game.views().map(display), [ko, en, ja])
  // Release the shared English lease before simulating a cold load.
  game.close('previewEn')
  font.arm()
  const view = game.view('play')
  const pending = game.apply('play', [language('en-US')])
  await font.ready
  assert.deepEqual(display(view), ko)
  game.command('use')
  assert((await game.apply('play', [language('ja-JP')])).ok)
  const result = await pending
  assert(!result.ok)
  assert.equal(result.error.code, 'context.cancelled')
  font.resume()
  await setImmediate()
  assert.equal(font.releases(), 1)
  assert.deepEqual(display(view), ['鉄の剣', '残り1個', '装備', '装備', 'dark', 16])
})
test('inventory 8 · a bad scale or forbidden write rejects the whole request with a path', async (t) => {
  const game = await setup(t)
  const before = () => [
    game.live.snapshot(),
    game.live.stats(),
    game.views().map(display),
    game.commands.slice(),
    game.assets.stats().references,
  ]
  const original = before()
  for (const [change, code] of [
    [scale(9), 'context.range'],
    [set('inventory.count', 33), 'context.scopeKind'],
  ] as const) {
    const result = await game.apply('previewJa', [language('en-US'), change])
    assert(!result.ok)
    assert.equal(result.error.code, code)
    assert.deepEqual(result.error.path.slice(0, 2), ['changes', 1])
    assert.deepEqual(before(), original)
  }
})
test('inventory 9 · reopening a preview during preparation preserves the new generation, then releases all previews', async (t) => {
  const font = delayed()
  const game = await setup(t, font.provider)
  assert.deepEqual(game.views().map(display), [ko, en, ja])
  game.close('previewEn')
  game.close('previewJa')
  font.arm()
  const usage = () => [
    game.live.stats().subscriptions,
    game.assets.stats().references,
    game.assets.stats().resources,
    game.assets.stats().pending,
  ]
  const playOnly = usage()
  const old = await game.open('previewJa')
  const pending = game.apply('previewJa', [language('en-US')])
  await font.ready
  game.close('previewJa')
  const next = await game.open('previewJa')
  assert.notEqual(old.scope.generation, next.scope.generation)
  font.resume()
  assert(!(await pending).ok)
  await setImmediate()
  assert.deepEqual(display(next), ja)
  assert.equal(font.releases(), 1)
  game.close('previewJa')
  assert.deepEqual(usage(), playOnly)
  assert.deepEqual(display(game.view('play')), ko)
})
