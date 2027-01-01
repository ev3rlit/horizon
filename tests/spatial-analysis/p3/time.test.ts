import test from 'node:test'
import assert from 'node:assert/strict'
import { temporal, math } from 'everlight-engine/observation/analysis'
import { analysis as observe } from '@everlight/rendering/representation'
import { results } from '../coverage.js'
import { authorize, pin, type Observation } from '../../../packages/engine/src/observation'
import { component, entity, game } from '../../../packages/engine/src/composition'
import { compileWorlds } from '../../../packages/engine/src/worlds'

test('A24 · confirmed ticks on actual virtual worlds, explicit time maps, events and generation changes', (context) => {
  const runner = compileWorlds({
    version: 1,
    definitions: [10, 20].map((hz) => ({
      id: 'w' + hz,
      game: game(entity('Track', component('x', 0))),
      clock: { source: 'virtual', hz },
    })),
  }).create()
  try {
    const tracks = [10, 20].map((hz) => {
      const scope = 'w' + hz
      const handle = runner.instantiate(scope, scope, 7)
      runner.start(handle)
      const { generation } = handle
      const grant = authorize({ id: 'sample', scope, generation, fields: ['x'], span: [0, 10] })
      const clock = {
        scope,
        generation,
        producerClock: scope,
        frameOfReference: 'm',
        originRevision: 0,
        first: 0,
        end: 10,
        startSeconds: 0,
        hz,
        committedThrough: 0,
      }
      const samples: Observation[] = []
      const record = () => {
        const { steps, time } = runner.inspect(handle)
        if (samples.at(-1)?.at === steps) return
        clock.committedThrough = steps
        const obs = pin(
          { ...clock, source: 'take', at: steps, revision: 1, values: { x: 2 * time } },
          grant,
        )
        assert.ok(obs.ok)
        samples.push(obs.value)
      }
      return { track: { clock, samples, unit: 'm', field: 'x', continuous: true }, grant, record }
    })
    for (let i = 0; i <= 6; i++) {
      if (i) runner.advance(0.05, 'virtual')
      for (const t of tracks) t.record()
    }
    const [a, b] = tracks.map((t) => t.track)
    assert.deepEqual(
      [a, b].map((t) => temporal.at(t, 0.1).tick),
      [1, 2],
    )
    for (const t of [a, b]) {
      assert.equal(temporal.at(t, 0.1).value, 0.2)
      assert.equal(temporal.change(t, 0, 0.1).value, 2)
    }
    assert.equal(temporal.at(a, 0.05).value, 0.1)
    assert.equal(temporal.at({ ...a, continuous: false }, 0.05).state, 'unavailable')
    const lagging = { ...b, clock: { ...b.clock, committedThrough: 1 } }
    assert.equal(temporal.at(lagging, 0.1).state, 'unavailable')
    const samples = [a, b].flatMap((track) => {
      const sample = temporal.at(track, 0.1)
      const change = temporal.change(track, 0, 0.1)
      assert.equal(sample.state, 'ok')
      assert.equal(change.state, 'ok')
      return [sample.tick, sample.value, change.value]
    })
    results(context)(
      'Multi-world|Multi-rate|Multi-world Comparison|Spatiotemporal Analysis',
      'tick, m, m/s at 10 Hz then 20 Hz, delayed state',
      [...samples, temporal.at(lagging, 0.1).state],
      [1, 0.2, 2, 2, 0.2, 2, 'unavailable'],
    )
    const items = [
      { id: 'birth', tick: 1 },
      { id: 'birth', tick: 1 },
    ]
    assert.equal(temporal.events(a.clock, items, [0, 0.1]).count, 0)
    assert.equal(temporal.events(a.clock, items, [0.1, 0.2]).count, 1)
    assert.ok(temporal.events(lagging.clock, items, [0.1, 0.2]).missing > 0)
    assert.deepEqual(
      temporal
        .trajectories([0, 0, 1].map((generation, time) => ({ id: 'x', generation, time })))
        .map((p) => p.length),
      [2, 1],
    )
    temporal.power(a)
    assert.throws(
      () => temporal.power({ ...a, samples: a.samples.filter((s) => s.at !== 2) }),
      /irregularSampling/,
    )
    tracks[0].grant.revoke()
    assert.throws(() => temporal.at(a, 0.1), /authority/)
    for (const track of tracks) {
      for (const sample of track.track.samples) sample.release()
      track.grant.revoke()
    }
  } finally {
    runner.close()
  }
})

test('A24 / registered linear film / exclude vanished surfaces before estimating temporal variation', (t) => {
  function luminance(intensity: number, visible: boolean) {
    const total = Float32Array.of(intensity, intensity, intensity, 100, 100, 100)
    const observed = observe.illumination(
      {
        total,
        direct: total.slice(),
        indirect: new Float32Array(6),
        emission: new Float32Array(6),
      },
      {
        width: 2,
        height: 1,
        lights: 1,
        volume: 1,
        linear: true,
        independent: true,
        surface: Uint8Array.of(Number(visible), 0),
      },
    )
    assert.equal(observed.state, 'ok')
    return observed.luminance.mean
  }
  const observed = [luminance(1, true), luminance(9, false), luminance(3, true)]
  const meanAndDeviation = (data: (number | null)[]) =>
    math.moments({
      width: data.length,
      height: 1,
      values: data.map((x) => x ?? 0),
      mask: data.map((x) => Number(x !== null)),
    })
  const variation = meanAndDeviation(observed)
  const stable = meanAndDeviation([luminance(1, true), luminance(1, true)])
  results(t)(
    'Temporal Stability',
    'linear Y per frame, visible count, mean, σ, stationary σ',
    [
      ...observed,
      variation.count,
      variation.mean,
      variation.standardDeviation,
      stable.standardDeviation,
    ],
    [1, null, 3, 2, 2, 1, 0],
  )
})
