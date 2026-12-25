import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compileGame, ref, type Output } from '../../../packages/engine/src/composition'
import { meridian } from '../../../works/meridian'
import { metalFloorAt, walkingSurface } from '../meridian/ground'
import { winterGait } from '../../../works/polar-walk'
import { speed } from '../polar-relay/walk'
import { gameFeatures } from '../../../works/library'

test('One contact system separates imprint, material sound and metal for all Meridian surfaces', () => {
  for (const material of ['sand', 'snow', 'mud'] as const) {
    const tones = { sand: 580, snow: 935, mud: 345 }
    const output: Output[] = []
    const source = meridian(material)
    assert.deepEqual(
      gameFeatures.expand({ version: 1, compose: [{ use: 'meridian', options: { material } }] }),
      [source],
    )
    const plan = compileGame(source)
    const sim = plan.create({ seed: 13761, onEmit: (o) => output.push(o) })
    sim.send('step', 0)
    assert.deepEqual(
      output.map((o) => [o.name, o.value]),
      [['metal', 1350]],
    )
    sim.send('pace', 1)
    assert.equal(sim.read(ref('Explorer', 'load')), 1360)
    assert.ok(Math.abs(sim.read(ref('Explorer', 'contactTime')) - 0.17) < 1e-12)
    for (let i = 0; i < 24; i++) {
      sim.send('step', 1)
      sim.advanceTo((i + 1) * 0.25)
      assert.equal(sim.read(ref('Explorer', 'tone')), tones[material])
    }
    const tonesPlayed = new Set(output.filter((o) => o.name === 'grains').map((o) => o.value))
    assert.deepEqual(tonesPlayed, new Set([tones[material], tones[material] + 115]))
    const impacts = output.filter((o) => o.name === 'imprint')
    assert.equal(impacts.length, 24)
    assert.ok(impacts.every((o) => o.value === 1360))
    sim.send('pace', 0)
    assert.equal(sim.read(ref('Explorer', 'load')), 790)
    assert.equal(sim.read(ref('Explorer', 'contactTime')), 0.22)
  }
})

test('A rigid deck blocks stamps only on that height layer and the sky preserves its authored path', () => {
  const audio: boolean[] = []
  const surface = walkingSurface('snow', (metal) => audio.push(metal))
  const deck = metalFloorAt(100, 90)!
  assert.equal(deck, 22)
  assert.equal(surface.step(100, 90, deck, 0, 0, false), false)
  assert.equal(surface.step(100, 90, 0, 0, 1, true), true)
  assert.deepEqual(audio, [true, false])
  assert.equal(surface.height(100.11, 90, deck), deck)
  assert.ok(surface.height(100.11, 90, 0) < 0)
  for (const t of [0, 7.5, 12.5, 17.5, 22.5, 27.5, 32.5, 37.5]) {
    surface.advanceTo(t)
    assert.equal(surface.azimuth(), -0.756 + 0.16 * Math.sin(t * 0.004))
    assert.equal(surface.elevation(), 0.273 + 0.031 * Math.sin(t * 0.003))
  }
})

test('Polar Relay loose snow slows the visitor, while an existing trail restores speed', () => {
  const gait = winterGait()
  const snow = new Uint8Array([200, 0, 200, 255])
  assert.equal(gait.run.related('Visitor', 'ground'), 'Deck')
  assert.equal(gait.speed(snow, -1, 1), speed)
  assert.equal(gait.speed(snow, 0, 1), speed * (1 - 0.33))
  assert.equal(gait.bob(), 0.016 + 0.018 * 0.33)
  const partial = gait.speed(snow, 0, 0.45)
  assert.ok(partial < speed && partial > speed * 0.67)
  assert.equal(gait.speed(snow, 2, 1), speed)
  assert.equal(gait.bob(), 0.016)
  assert.equal(gait.imprint(1), 1)
  assert.equal(gait.imprint(0), 0)
  assert.equal(gait.speed(snow, 0, 0), speed)
  assert.equal(gait.run.read(ref('Deck', 'loose')), 0)
})
