import assert from 'node:assert/strict'
import test from 'node:test'
import { plan, type Observation } from './presentation'
import { next, open, simulate, start } from './journey'
import { openingSeed } from './session'

const settings: Observation = { mode: 'tactical', element: 'ice', actor: 1, adaptive: true }
const metrics = { missiles: 4, fields: 0, zones: 0, cues: 0 }

test('density removes decoration, not cores, actors, labels for health or area limits', () => {
  const quiet = plan(settings, metrics, false)
  const full = { ...metrics, missiles: 184, fields: 6 }
  const busy = plan(settings, full, false)
  for (const layer of ['unit', 'core', 'health', 'danger'] as const) assert.equal(busy.intensity(layer), 1)
  assert.equal(busy.trail, 0)
  assert.equal(busy.particles, 0)
  assert.ok(busy.glow < quiet.glow && busy.labels < quiet.labels)
  assert.equal(plan({ ...settings, adaptive: false }, full, false).trail, quiet.trail)
  assert.equal(plan(settings, metrics, true).particles, 0)
})

test('element mode matches fused elements and focus follows the source, not the victim', () => {
  const elemental = plan({ ...settings, mode: 'element' }, metrics, false)
  assert.ok(elemental.matches(2, ['fire', 'ice']))
  assert.equal(elemental.matches(2, ['fire']), false)
  const first = start(openingSeed)
  const second = next(first, simulate(first), { rerolls: 0, picks: [{ card: 'split', target: 0 }] })
  const battle = open(second)
  try {
    const actor = battle.teams.dawn[0].body.actor.id
    const focus = plan({ ...settings, mode: 'focus', actor }, metrics, false)
    let split = 0,
      links = 0,
      absorbed = 0,
      breaks = 0
    while (battle.tick()) {
      for (const cue of battle.events) {
        if (!focus.matches(cue.source, cue.elements)) continue
        if (cue.kind === 'split') split++
        if (cue.kind === 'link') links++
        if (cue.ward === 'absorb') {
          assert.ok(cue.amount > 0)
          assert.notEqual(cue.unit, actor)
          absorbed++
        }
        if (cue.ward === 'break') breaks++
      }
    }
    assert.ok(
      split > 0 && links > 0 && absorbed > 0 && breaks > 0,
      JSON.stringify({ split, links, absorbed, breaks }),
    )
    assert.deepEqual(battle.result(), simulate(second))
  } finally {
    battle.dispose()
  }
})
