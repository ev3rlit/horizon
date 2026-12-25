import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createElement } from 'react'
import { compileGame, type Output } from '../packages/engine/src/composition'
import { compileContexts, read, set } from '../packages/engine/src/context'
import {
  exportTranslations,
  extractCatalog,
  importTranslations,
  openMessages,
} from '../packages/engine/src/localization'
import { Screen, bindScreen, localizeUI } from '../packages/engine/src/ui'
import { parseWorld } from '../packages/engine/src/world'
import { evaluate } from '../packages/engine/src/time'
import { gameRoot } from '../packages/game-ui/src/react'
import { ImpactHud } from '../works/impact-hud'
import { health, impact } from '../works/impact'

const path = ['fire', 'shield', 'fire', 'fire', 'fire', 'cool', 'fire', 'fire', 'fire']
function connect(ui: Screen) {
  const source = [...ui.tree]
  const { catalog } = extractCatalog({ package: 'range', locale: 'ko-KR', objects: source })
  const sheet = exportTranslations(catalog, 'en-US')
  const translations: Record<string, string> = {
    health: 'Target health',
    heat: 'Emitter heat',
    fire: 'Fire',
    cool: 'Cool down',
    restart: 'Restart',
    shield: 'Enable shield',
    feedback: 'Ready',
  }
  for (const row of sheet.rows) {
    row.translation = translations[row.object.replace(/Label$/, '')]
    assert(row.translation)
    row.status = 'approved'
  }
  const book = openMessages(importTranslations(catalog, sheet))
  const panel = localizeUI(source, book, read('locale'))
  const scope = compileContexts(
    {
      version: 1,
      inputs: [
        { id: 'locale', type: 'string', default: 'ko-KR' },
        { id: 'direction', type: 'string', default: 'ltr' },
        { id: 'size', type: 'number', unit: 'px', default: 16 },
        { id: 'theme', type: 'string', default: 'dark' },
        { id: 'font', type: 'string', default: 'sans-serif' },
      ],
      derived: panel.derived,
    },
    book.operations,
  )
    .create()
    .open({ id: 'player' })
  bindScreen(ui, scope, {
    text: panel.text,
    labels: panel.labels,
    locale: 'locale',
    theme: 'theme',
    direction: 'direction',
    size: 'size',
    font: 'font',
  })
  return scope
}
function play(switchLanguage: boolean) {
  const world = impact.attach(parseWorld(readFileSync('examples/studio/worlds/01-boreal.json', 'utf8')))
  const outputs: Output[] = [],
    commands: string[] = [],
    track: [string, number, string][] = []
  const run = compileGame(world.simulation!.game).create({
    seed: world.seed,
    onEmit: (o) => outputs.push(o),
  })
  const link = impact.connect(run)
  const ui = new Screen({
    game: impact.game,
    command(id) {
      commands.push(id)
      const result = link.act(id)
      track.push([id, run.read(health), result.ok ? '' : result.error.code])
      ui.present(evaluate(world, 0), run)
    },
  })
  const root = gameRoot(ui)
  root.render(createElement(ImpactHud, { message: '준비', shielded: false }))
  ui.present(evaluate(world, 0), run)
  const scope = switchLanguage ? connect(ui) : undefined
  try {
    for (const [i, id] of path.entries()) {
      if (i === 3 && scope) {
        ui.focus('fire')
        assert.equal(ui.item('fireLabel')!.text, '발사')
        const before = run.snapshot()
        scope.apply([set('locale', 'en-US')])
        assert.equal(ui.focused, 'fire')
        assert.equal(ui.item('fireLabel')!.text, 'Fire')
        const button = ui.item('fire')!.node
        assert(button.kind === 'button')
        assert.equal(button.label, 'Fire')
        assert.deepEqual(run.snapshot(), before)
      }
      assert(ui.press(id))
      assert.equal(ui.item('points')?.text, String(run.read(health)))
      assert.equal(ui.item('health')?.ratio, run.read(health) / 100)
    }
    return { commands, track, outputs, snapshot: run.snapshot() }
  } finally {
    scope?.dispose()
    root.dispose()
    run.dispose()
  }
}

test('Impact retains every contact, rejection, command and simulation value across a language change', () => {
  const original = play(false)
  assert.deepEqual(original.commands, path)
  assert.deepEqual(
    original.track.map((row) => row[1]),
    [100, 100, 75, 50, 50, 50, 25, 0, 0],
  )
  assert.deepEqual(
    original.track.map((row) => row[2]),
    ['target.shielded', '', '', '', 'emitter.fault', '', '', '', 'target.depleted'],
  )
  assert.deepEqual(
    original.outputs,
    [75, 50, 25, 0].map((value) => ({
      time: 0,
      rule: 'Beacon#0',
      entity: 'Beacon',
      name: 'contact',
      value,
    })),
  )
  assert.deepEqual(play(true), original)
})
