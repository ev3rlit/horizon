import assert from 'node:assert/strict'
import test from 'node:test'
import { ids, program } from '../examples/reactive-context/declaration'
import { openInventory } from '../examples/reactive-context/inventory'
import { inventoryDocument } from '../examples/reactive-context/workbench'
import {
  set,
  inherit,
  type ContextChange,
  type ContextValue,
  type ScopeDefinition,
} from '../packages/engine/src/context'
import { generated, reference } from './context-reference'

// Independent sentences for the three locales in this fixture. Do not resolve
// messages through the production catalog, CLDR formatting or UI bindings.
const languages = ['ko-KR', 'en-US', 'ja-JP']
function render(name: string, [tag, n]: ContextValue[]) {
  const col = languages.indexOf(String(tag))
  assert(col >= 0)
  switch (name) {
    case 'message.forge.loc_0001':
      return ['철검', 'Iron Sword', '鉄の剣'][col]
    case 'message.forge.loc_0003':
      return [`남은 아이템 ${n}개`, n === 1 ? '1 item left' : `${n} items left`, `残り${n}個`][col]
    case 'message.forge.loc_0004':
      return ['장착', 'Equip', '装備'][col]
    case 'message.forge.loc_0005':
      return ['철검을 장착했습니다.', 'Iron Sword equipped.', '鉄の剣を装備しました。'][col]
    default:
      assert.fail('Unexpected operation ' + name)
  }
}

test('all three screens, active dependencies and resource choices match a cold interpretation after every edit', async (t) => {
  const seed = 19127
  const random = generated(seed)
  const scopes: ScopeDefinition[] = structuredClone(inventoryDocument.scopes)
  const find = (id: string) => scopes.find((s) => s.id === id)!
  const game = await openInventory({
    host: {
      async load(key, id) {
        return { value: [key, id], release() {} }
      },
    },
  })
  t.after(() => game.dispose())
  let quantity = 2,
    updates = 0,
    rejected = 0
  const layers = [...ids, 'project'] as const
  const language = () => languages[random(languages.length)]
  const scale = () => [0.75, 1, 1.25, 1.5, 2][random(5)]
  const actions = [
    () => [set('locale.language', language())],
    () => [set('ui.theme', random(2) ? 'light' : 'dark')],
    () => [set('ui.textScale', scale())],
    () => [inherit('ui.theme'), inherit('locale.language'), inherit('ui.textScale')],
    () => [set('locale.language', language()), set('ui.textScale', scale()), set('ui.theme', 'light')],
    () => [set('locale.voiceLanguage', random(2) ? language() : 'follow')],
    () => [set('locale.subtitleLanguage', random(2) ? language() : 'follow')],
    () => [set('ui.quality', random(2) ? 'high' : 'low')],
    () => [set('hint.device', ['keyboard', 'gamepad', 'touch'][random(3)])],
    () => [set('locale.language', language()), set('ui.textScale', 9)],
  ]
  for (let step = 0; step < 240; step++) {
    const id = layers[random(layers.length)]
    const index = random(actions.length + 2)
    const command = index === actions.length ? 'use' : 'restock'
    const changes: ContextChange[] | undefined = actions[index]?.()
    const at = JSON.stringify({ seed, step, id, input: changes ?? command })
    if (changes) {
      const before = game.snapshot()
      const result = await game.apply(id, changes)
      if (changes.some((change) => change.kind === 'set' && change.value === 9)) {
        assert(!result.ok, at)
        assert.equal(result.error.code, 'context.range', at)
        assert.deepEqual(result.error.path, ['changes', 1, 'value'], at)
        rejected++
      } else {
        assert(result.ok, at)
        const layer = find(id)
        const values = (layer.values ??= {})
        for (const change of changes) {
          if (change.kind === 'inherit') delete values[change.key]
          else values[change.key] = change.value
        }
      }
      assert.deepEqual(game.snapshot(), before, at)
    } else {
      const next = quantity + (command === 'use' ? -1 : 1)
      const allowed = next >= 0 && next <= 2
      assert.equal(game.command(command), allowed, at)
      if (allowed) {
        quantity = next
        updates++
        find('game').values!['inventory.count'] = quantity
      }
    }
    for (const screen of ids) {
      const expected = reference(program, scopes, screen, render)
      const { ui, scope } = game.view(screen)
      for (const [key, value] of expected.values) {
        const actual = scope.inspect(key)
        assert.deepEqual(actual.value, value, at + '/' + key)
        assert.equal(actual.provider, expected.providers.get(key) ?? null, at + '/' + key)
        assert.deepEqual(actual.reads, [...(expected.branches.get(key) ?? [])], at + '/' + key)
      }
      const want = (key: string) => expected.values.get(key)
      for (const key of ['image', 'font', 'voice'])
        assert.deepEqual(game.assets.resource(screen, key), [key, want(key)], at)
      const equip = ui.item('equip')!.node
      assert.equal(equip.kind, 'button', at)
      assert.deepEqual(
        [
          ui.item('itemName')!.text,
          ui.item('remaining')!.text,
          ui.item('equipLabel')!.text,
          equip.label,
          ui.presentation!.theme,
          ui.presentation!.size,
          ui.presentation!.locale,
        ],
        [
          want('item.name'),
          want('inventory.remaining'),
          want('inventory.equip'),
          want('inventory.equip'),
          want('ui.theme'),
          want('ui.size'),
          want('locale.language'),
        ],
        at,
      )
    }
    assert.equal(game.queryUpdates, updates, at)
    assert.equal(game.assets.stats().references, 9, at)
    assert.equal(game.view('play').ui.focused, 'equip', at)
  }
  assert(updates > 0 && rejected > 0)
  t.diagnostic(
    `seed ${seed}, 240 steps, 720 views, ${updates} quantity changes, ${rejected} rejected batches`,
  )
  game.dispose()
  assert.equal(game.assets.stats().references, 0)
  assert.equal(game.querySubscriptions, 0)
})
