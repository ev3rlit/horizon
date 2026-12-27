import assert from 'node:assert/strict'
import test from 'node:test'
import { Screen } from '../packages/engine/src/ui'
import { Button, Panel, gameRoot } from '../packages/game-ui/src/react'

test('W07 - Screen latches an invalidation before release even if the binding returns', () => {
  const commands: string[] = []
  const screen = new Screen({ command: (cmd) => commands.push(cmd), embedded: true })
  const change = (command: string, options = {}) =>
    screen.commit([
      {
        kind: 'panel',
        id: 'p',
        anchor: 'top-left',
        children: [{ kind: 'button', id: 'buy', command, label: 'buy', children: [], ...options }],
      },
    ])
  screen.resize(360, 150, 1)
  change('one')
  for (const interruption of [
    () => change('two'),
    () => change('one', { disabled: true }),
    () => screen.commit([]),
    () => screen.invalidatePress(),
    () => screen.pointer('move', -1, 15, 4),
  ]) {
    assert.equal(screen.pointer('down', 20, 15, 4), true)
    interruption()
    change('one')
    assert.equal(screen.pointer('up', 20, 15, 4), true)
    assert.equal(screen.pointer('up', 20, 15, 4), false)
    assert.deepEqual(commands, [])
  }
  screen.pointer('down', 20, 15, 4)
  assert.equal(screen.tryCommit({ bad: true }).ok, false)
  change('one', { tone: 'accent' })
  screen.pointer('up', 20, 15, 4)
  assert.deepEqual(commands, ['one'])
})

test('W07 - local React callbacks preserve stable identity and cancel replacement', () => {
  const screen = new Screen({ embedded: true })
  const root = gameRoot(screen)
  const seen: string[] = []
  const stable = () => seen.push('stable')
  const draw = (onPress = stable, tone: 'accent' | 'warning' = 'accent') =>
    root.render(
      <Panel id="p" anchor="top-left">
        <Button id="act" label="Choose" tone={tone} onPress={onPress} />
      </Panel>,
    )
  draw()
  screen.pointer('down', 14, 14)
  draw(() => seen.push('wrong'))
  draw()
  screen.pointer('up', 14, 14)
  assert.deepEqual(seen, [])
  screen.pointer('down', 14, 14)
  draw(stable, 'warning')
  screen.pointer('up', 14, 14)
  assert.deepEqual(seen, ['stable'])
  root.dispose()
})
