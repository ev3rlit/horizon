import assert from 'node:assert/strict'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import {
  bind as output,
  bounds,
  component,
  cue,
  entity,
  event,
  frequency,
  game,
  payload,
  ref,
  seconds,
  set,
  timeline,
  when,
} from '../packages/engine/src/composition'
import { audioMeter, compileMeter, compileMotion, verticalBody } from '../packages/engine/src/domains'
import {
  atTick,
  bind,
  cadence,
  compileSignals,
  expose,
  inlet,
  remap,
  signal,
  signals,
} from '../packages/engine/src/signals'
import { accelerationRange, normalized, quantity, range } from '../packages/engine/src/units'
import boreal from '../examples/studio/works/01-boreal'

const physics = cadence('physics', frequency(4))
const display = cadence('display', frequency(8))
const analysis = cadence('analysis', frequency(4))
const meter = compileMeter(audioMeter('Band', analysis))
const pitch = signal(ref('Tone', 'pitch'), range('Hz', 0, 256), analysis)
const tone = expose(
  entity('Tone', component('pitch', 0, bounds(0, 256)), when(event('pitch'), set('pitch', payload()))),
  pitch,
)
const particle = compileMotion(
  verticalBody('Pollen', physics, {
    height: quantity('m', 25),
    gravity: quantity('m/s2', 2),
    accepts: accelerationRange(2, 20),
  }),
)
const lamp = inlet(ref('Canopy', 'light'), normalized(), display)
const reed = inlet(ref('Canopy', 'bend'), range('rad', 0, 0.5), display)
const canopy = expose(entity('Canopy', component('light', 0), component('bend', 0)), lamp, reed)
const score = signals(
  'Score',
  game(particle.entity, meter.entity, tone, canopy),
  bind(
    particle.gravity,
    remap(atTick(physics, meter.amplitude), normalized(), accelerationRange(2, 20)),
  ),
  bind(lamp, atTick(display, meter.amplitude)),
  bind(reed, remap(atTick(display, pitch), range('Hz', 0, 256), range('rad', 0, 0.5))),
)

// Exact whole periods of a recorded square wave. Estimate its frequency by
// positive crossings and independently pass the same samples to the RMS meter.
function record(level: number, hz: number) {
  const sampleRate = 2048
  const pcm = Float32Array.from({ length: sampleRate / 4 }, (_, i) =>
    (i * hz) % sampleRate < sampleRate / 2 ? level : -level,
  )
  const cycles = pcm.reduce(
    (sum, v, i) => sum + Number(v > 0 && pcm[(i + pcm.length - 1) % pcm.length] <= 0),
    0,
  )
  const measured = meter.read(sampleRate, pcm)
  assert.ok(measured.ok)
  return [...measured.value.inputs, cue(seconds(0.25), 'pitch', cycles * 4)]
}

test('A: the same recording drives gravity, particle position, light exposure and reed angle on separate clocks', () => {
  for (const declaration of [score, JSON.parse(JSON.stringify(score)), parse(stringify(score))]) {
    const plan = compileSignals(declaration).game
    for (const [amplitude, hz] of [
      [0, 0],
      [0.5, 64],
      [0.5, 128],
      [1, 128],
      [1, 256],
    ]) {
      const inputs = record(amplitude, hz)
      const run = plan.create({ seed: 17, inputs })
      const view = timeline(
        { game: plan.ir, inputs, bindings: [output('render.exposure', lamp.ref)] },
        17,
      )
      let y = 25,
        velocity = 0
      for (let sample = 1; sample <= 8; sample++) {
        const time = sample / 8
        run.advanceTo(time)
        // A timer at exactly the input timestamp runs before that input.
        const gravity = time <= 0.25 ? 2 : 2 + 18 * amplitude
        if (sample % 2 === 0) {
          y += velocity / 4 - gravity / 32
          velocity -= gravity / 4
        }
        assert.equal(run.read(ref('Pollen', 'gravity')), time < 0.5 ? 2 : gravity)
        assert.equal(run.read(ref('Pollen', 'height')), y)
        assert.equal(run.read(ref('Pollen', 'velocity')), velocity)
        assert.equal(
          view.sample(boreal, time).render.exposure,
          boreal.render.exposure + (time > 0.25 ? amplitude : 0),
        )
        assert.equal(run.read(reed.ref), time > 0.25 ? hz / 512 : 0)
      }
      run.dispose()
      view.dispose()
    }
  }
})
