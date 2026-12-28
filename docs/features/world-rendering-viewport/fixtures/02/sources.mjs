// 02 source-side witnesses. Use --print only at the recorded pre-implementation revision.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { compileWorlds } from '../../../../../packages/engine/src/worlds/index.ts'
import { defineWorld } from '../../../../../packages/engine/src/world.ts'
import { defineWorkspace } from '../../../../../packages/editor/src/model/workspace.ts'
import { Editor } from '../../../../../packages/editor/src/model/editor.ts'
import { start, simulate, next, open, verdict } from '../../../../../examples/spellimals/journey.ts'
import { draft, select } from '../../../../../examples/spellimals/learning/draft.ts'
import { coatOf, speciesOf } from '../../../../../examples/spellimals/species.ts'

const base = new URL('../../../../../', import.meta.url)
const read = (path) => readFileSync(new URL(path, base))
const json = (path) => JSON.parse(read(path))
const hash = (value) => createHash('sha256').update(value).digest('hex')
const plain = (value) => JSON.parse(JSON.stringify(value))
const fixture = (name) => JSON.parse(readFileSync(new URL(name + '.json', import.meta.url)))
const scene = 'examples/studio/worlds/01-boreal.json'
const workspace = 'docs/features/spatial-editor/boreal.workspace.json'
const knight = 'examples/multi-world-runtime/project.yaml'
const history = 'docs/features/reinforcement-learning-editor/v3/record/training.json'

function editor() {
  return new Editor(defineWorkspace(json(workspace)), defineWorld(json(scene)), async () =>
    assert.fail('layout changed the document'),
  )
}
function legacy(review) {
  const e = editor()
  try {
    assert(e.tab({ kind: 'new', at: e.activeTab.id }).ok)
    const inserted = e.insertCanvas(
      { id: review ? 'training-review' : 'training-monitor', version: 1 },
      {},
      { sheet: e.activeTab.id, revision: e.layoutRevision },
    )
    assert(inserted.ok)
    assert.equal(inserted.value.size, review ? 14 : 6)
    return plain(e.exportLayout())
  } finally {
    e.instances.dispose()
  }
}

function duel() {
  const runtime = compileWorlds(parse(read(knight).toString())).create()
  try {
    const game = runtime.instantiate('battle', 'game', 71)
    runtime.start(game)
    runtime.pause(game)
    const checks = []
    for (let tick = 0; tick <= 600; tick++) {
      if ([0, 60, 61, 120, 600].includes(tick)) {
        const { steps, time, values } = runtime.inspect(game)
        assert.equal(steps, tick)
        checks.push({
          tick,
          time,
          helm: values['Knight.helm'],
          equipped: values['Knight.equipped'],
          hp: values['Knight.hp'],
        })
      }
      if (tick === 60) runtime.post(game, 'equip', { helm: 2 }, runtime.entity(game, 'Knight'))
      if (tick < 600) runtime.step(game, 1)
    }
    assert.deepEqual(
      checks.map((r) => r.helm),
      [1, 1, 2, 2, 2],
    )
    return checks
  } finally {
    runtime.close()
  }
}

// Only gameplay inputs and outcomes. No call to project(), readFrame() or either renderer.
function battle() {
  const first = start(47341)
  const second = next(first, simulate(first), select(draft(first), 8))
  const fight = open(second)
  const checkpoints = []
  const timeline = createHash('sha256')
  try {
    while (fight.tick()) {
      const tick = fight.frame
      const hp = fight.fighters.map((u) => u.hp)
      const missiles = fight.missiles.map((m) => m.id)
      const fields = fight.fields.map((f) => f.cast.node.elements[0])
      const chilled = fight.fighters.flatMap((u, i) =>
        u.hp && u.body.actor.readTagCount('State.Chill') ? [i] : [],
      )
      const morph = fight.fighters.flatMap((u, i) => (u.morphed > tick ? [i] : []))
      const hits = fight.fighters.flatMap((u, i) => (u.lastHit === tick ? [i] : []))
      const row = { tick, hp, missiles, fields, chilled, morph, hits }
      timeline.update(JSON.stringify(row) + '\n')
      if ([1, 120, 121, 600, 1413].includes(tick)) {
        const actors = fight.fighters.map((u) => [
          speciesOf(u.animal, u.side),
          coatOf(u.animal, u.side),
          u.x,
          u.z,
          u.heading,
        ])
        checkpoints.push({ ...row, actors })
      }
    }
    const late = checkpoints.find((row) => row.tick === 121)
    assert.deepEqual([late.missiles.length, late.fields.length, late.chilled.length], [6, 1, 1])
    return {
      input: second.log,
      action: 8,
      checkpoints,
      verdict: verdict(fight.result()),
      timeline: timeline.digest('hex'),
    }
  } finally {
    fight.dispose()
  }
}
function witnesses() {
  const files = [
    scene,
    workspace,
    knight,
    history,
    'examples/motion-deformation/everlight.project.json',
    'examples/motion-deformation/game/hall.runtime.json',
  ]
  const record = json(history)
  const tilt = record.fields.indexOf('tilt')
  const cart = [4, 3, 4].map(
    (i) => record.steps.find((row) => row.key === 'cart-2-' + i).observation[tilt],
  )
  assert.deepEqual(cart, [0.0625, -0.125, 0.0625])
  return {
    revision: 'ae86d5fb594dae96ebfb84738167546a4ad05323',
    files: Object.fromEntries(files.map((f) => [f, hash(read(f))])),
    duel: duel(),
    battle: battle(),
    cart,
  }
}

if (process.argv[2] === '--print') {
  const name = process.argv[3]
  assert(['legacy-6', 'legacy-14', 'game'].includes(name))
  console.log(JSON.stringify(name === 'game' ? witnesses() : legacy(name === 'legacy-14'), null, 2))
} else {
  for (const [n, wires] of [
    [6, 5],
    [14, 15],
  ]) {
    const saved = fixture('legacy-' + n)
    const before = structuredClone(saved)
    const e = editor()
    try {
      assert(e.openLayout(saved).ok)
      assert.equal(e.notes.bindings.length, wires)
      assert.deepEqual(plain(e.exportLayout()), before)
    } finally {
      e.instances.dispose()
    }
  }
  const expected = fixture('game')
  assert.deepEqual(plain(witnesses()), expected)
  console.log(
    'Legacy layout round trips, source hashes, duel, battle and cart match',
    expected.battle.timeline,
  )
}
