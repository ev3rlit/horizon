// This program is copied into a clean package consumer. It has no imports
// from the checkout. JSON fixtures are the entire experiment input.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import {
  causeReportSchema,
  despawn,
  ref,
  restoreGame,
  telemetryReportSchema,
  timeline,
} from 'everlight-engine/composition'
import { compileBehavior, compileNavigation } from 'everlight-engine/ai'
import { declarationSource, declarationWriter } from 'everlight-engine/authoring'
import { compileDomain } from 'everlight-engine/domains'
import { box, compileModel, model, translate } from 'everlight-engine/modeling'
import { standardBindings } from 'everlight-engine/schemas'
import { compileSignals } from 'everlight-engine/signals'
import world from 'everlight-engine/worlds/01-boreal.json' with { type: 'json' }

const seed = 17
const options = { telemetry: { level: 'detail', capacity: 1024 } }
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const json = (value) => JSON.parse(JSON.stringify(value))
function value(result) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
function cause(run, field) {
  const report = causeReportSchema.parse(json(value(run.explainCause(field))))
  const log = telemetryReportSchema.parse(json(run.telemetry()))
  assert.deepEqual(standardBindings.telemetry.parse(log), log)
  assert.deepEqual(standardBindings.cause.parse(report), report)
  const sequences = new Set(log.entries.map((row) => row.seq))
  assert.ok(report.entries.every((row) => sequences.has(row.seq)))
  assert.ok(report.edges.every((edge) => sequences.has(edge.from) && sequences.has(edge.to)))
  assert.equal(report.value, run.read(field))
  return {
    target: report.target,
    coverage: report.coverage,
    records: report.entries.length,
    metrics: log.metrics,
    trace: digest(log),
    paths: [...new Set(report.entries.map((row) => row.unit))],
  }
}

function music({ score, display, cases }) {
  const plan = compileSignals(score, options).game
  return cases.map(({ amplitude, hz, inputs }) => {
    const run = plan.create({ seed, inputs })
    const screen = timeline({ game: plan.ir, bindings: [display], inputs }, seed)
    const initial = digest(run.snapshot())
    const checkpoints = []
    let height = 25,
      speed = 0,
      resumed
    for (let sample = 1; sample <= 8; sample++) {
      const time = sample / 8
      run.advanceTo(time)
      resumed?.advanceTo(time)
      const acceleration = sample < 4 ? 2 : 2 + 18 * amplitude
      if (sample % 2 === 0) {
        height += speed / 4 - acceleration / 32
        speed -= acceleration / 4
      }
      const expected = [
        acceleration,
        height,
        speed,
        world.render.exposure + (sample > 2 ? amplitude : 0),
        sample > 2 ? hz / 512 : 0,
      ]
      const actual = [
        run.read(ref('Pollen', 'gravity')),
        run.read(ref('Pollen', 'height')),
        run.read(ref('Pollen', 'velocity')),
        screen.sample(world, time).render.exposure,
        run.read(ref('Canopy', 'bend')),
      ]
      assert.deepEqual(actual, expected)
      if (resumed) assert.deepEqual(resumed.snapshot(), run.snapshot())
      if (sample === 3) resumed = plan.restore(json(run.snapshot()))
      checkpoints.push({
        tick: run.tick,
        gravity: actual[0],
        height: actual[1],
        velocity: actual[2],
        exposure: actual[3],
        bend: actual[4],
      })
    }
    const result = {
      amplitude,
      hz,
      initial,
      checkpoints,
      final: digest(run.snapshot()),
      observation: cause(run, ref('Pollen', 'height')),
    }
    resumed.dispose()
    screen.dispose()
    run.dispose()
    return result
  })
}

function bridge({ valley, route, requests }) {
  const output = []
  const { run } = compileDomain(valley, options).create({ seed, onEmit: (e) => output.push(e.name) })
  const check = (sim) => {
    const widths = sim.relations('Bank', 'Occupies').map((edge) => sim.read(ref(edge.to, 'width')))
    const spans = widths.length
      ? compileModel(model(widths.map((w) => translate(w / 2, 0, 0, box([w, 1, 2]))))).instances
      : []
    const links = [[0, 1]]
    for (const [i, span] of spans.entries()) {
      const x = span.matrix[9]
      if (x - widths[i] / 2 <= 0 && x + widths[i] / 2 >= 6) links.push([1, 2])
    }
    const reached = new Set([0])
    for (const node of reached) for (const [a, b] of links) if (a === node) reached.add(b)
    const path = compileNavigation(route, compileDomain({ ...valley, game: sim.ir }), 'Bank').find(sim)
    assert.equal(path.ok, reached.has(2))
    const count = sim.read(ref('Bank', 'bridges'))
    assert.equal(count, widths.length)
    return {
      generation: sim.generation,
      timber: sim.read(ref('Bank', 'timber')),
      count,
      reachable: path.ok,
    }
  }
  const reject = (sim, request, code) => {
    const unchanged = sim.snapshot()
    const result = sim.edit(request)
    assert.ok(!result.ok)
    assert.equal(result.error.code, code)
    assert.deepEqual(sim.snapshot(), unchanged)
    return code
  }
  const initial = digest(run.snapshot())
  const checkpoints = [check(run)]
  run.send('water', 1)
  const failures = [reject(run, requests[0], 'site.flooded')]
  run.send('water', 0)
  value(run.edit(requests[1]))
  failures.push(reject(run, requests[2], 'ecs.staleRevision'))
  checkpoints.push(check(run))
  const observation = cause(run, ref('Bank', 'timber'))
  const restored = restoreGame(json(run.snapshot()), {}, options)
  for (const sim of [run, restored]) {
    assert.deepEqual(check(sim), checkpoints[1])
    value(sim.edit(despawn('East')))
    const request = structuredClone(requests[2])
    request[0].revision = sim.generation
    const failure = reject(sim, request, 'site.shortage')
    if (sim === run) failures.push(failure)
  }
  checkpoints.push(check(run))
  assert.deepEqual(
    checkpoints.map((c) => [c.count, c.timber, c.reachable]),
    [
      [0, 3, false],
      [1, 0, true],
      [0, 0, false],
    ],
  )
  assert.deepEqual(output, ['built'])
  assert.deepEqual(run.snapshot(), restored.snapshot())
  const final = digest(run.snapshot())
  restored.dispose()
  run.dispose()
  return { initial, checkpoints, failures, output, observation, final }
}

function orchard({ orchard, resident, rain }) {
  return rain.map((n) => {
    const source = structuredClone(orchard)
    const field = source.game.entities[0].components.find((c) => c.id === 'rain').value.options.field
    assert.deepEqual(field.values, [0, 1, 1, 0])
    field.values = [0, n, n, 0]
    const area = compileDomain(source, options)
    const choice = compileBehavior(resident, area)
    const { run } = area.create({ seed })
    const initial = digest(run.snapshot())
    const sims = [run],
      checkpoints = []
    for (let day = 1; day <= 6; day++) {
      if (day === 3) sims.push(area.game.restore(json(run.snapshot())))
      for (const sim of sims) {
        sim.advanceTo(day)
        const soil = (n * day) / 2,
          growth = (3 * n * day * (day + 1)) / 16
        const command = value(choice.connect(sim).step()).receipt.command
        assert.equal(sim.read(ref('Orchard', 'soil')), soil)
        assert.equal(sim.read(ref('Orchard', 'growth')), growth)
        assert.equal(command, growth >= 3 ? 'forage' : 'wait')
        if (sim === run) checkpoints.push({ day, soil, growth, command })
      }
    }
    assert.deepEqual(run.snapshot(), sims[1].snapshot())
    const result = {
      rain: n,
      initial,
      checkpoints,
      final: digest(run.snapshot()),
      observation: cause(run, ref('Orchard', 'growth')),
    }
    for (const sim of sims) sim.dispose()
    return result
  })
}

const result = { seed, packages: ['everlight-engine'], formats: ['json', 'yaml'], experiments: {} }
for (const experiment of [music, bridge, orchard]) {
  const data = JSON.parse(
    readFileSync(
      new URL('./fixtures/semantic-kernel-worlds/' + experiment.name + '.json', import.meta.url),
    ),
  )
  const expected = experiment(data)
  for (const format of result.formats) {
    const text = value(declarationWriter(format)(data))
    const read = value(declarationSource(text, format).read())
    assert.deepEqual(read, data)
    assert.deepEqual(experiment(read), expected)
  }
  result.experiments[experiment.name] = { declaration: digest(data), result: expected }
}
process.stdout.write(JSON.stringify(result, null, 2) + '\n')
