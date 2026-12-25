import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse, stringify } from 'yaml'
import {
  entity,
  component,
  when,
  event,
  emit,
  increment,
  ref,
  seconds,
  bind,
  atomic,
  ensure,
  above,
  payload,
  sequence,
} from '../packages/engine/src/composition'
import {
  domain,
  sphere,
  sweep,
  command,
  tone,
  flash,
  compileDomain,
  compileDomainResult,
  sweepSphere,
  type Point,
} from '../packages/engine/src/domains'
import { parseWorld } from '../packages/engine/src/world'
import { evaluate } from '../packages/engine/src/time'

test('Swept sphere has a stable normal and surface point even for tangent and zero distance tests without a game', () => {
  const from: Point = [0, 0, 0],
    to: Point = [0, 0, 10]
  assert.deepEqual(sweepSphere(from, to, 0.5, [0, 0, 6], 1.5), {
    fraction: 0.4,
    normal: [0, 0, -1],
    point: [0, 0, 4.5],
  })
  assert.deepEqual(sweepSphere(from, to, 0, [1, 0, 5], 1), {
    fraction: 0.5,
    normal: [-1, 0, 0],
    point: [0, 0, 5],
  })
  assert.equal(sweepSphere(from, to, 0, [1.00001, 0, 5], 1), undefined)
  assert.equal(sweepSphere(from, from, 1, [1, 0, 0], 1)?.fraction, 0)
  assert.equal(sweepSphere(from, from, 1, [3, 0, 0], 1), undefined)
  assert.equal(sweepSphere(from, to, 0, [0, 0, 11], 1)?.fraction, 1)
  assert.equal(sweepSphere(from, to, 0, [0, 0, -3], 1), undefined)
  assert.throws(() => sweepSphere(from, to, -1, [0, 0, 1], 1))
})
const item = (id: string, z: number) =>
  domain(
    entity(
      id,
      component('z', z),
      component('charge', 1),
      when(
        event('pulse'),
        atomic(
          sequence(
            ensure(above(ref('charge'), 0), 'cell.empty'),
            increment('charge', payload()),
            emit('lit', ref('charge')),
          ),
        ),
      ),
      when(event('move'), increment('z', 10)),
    ),
    sphere(id, [0, 0, ref(id, 'z')], 1, 'cells'),
  )
const lamp = domain(
  item('B', 5),
  item('A', 5),
  sweep('probe', 'pulse', { from: [0, 0, 0], to: [0, 0, 8], radius: 0.5, layer: 'cells', value: -1 }),
  command('shift', 'move', 'A'),
  command('away', 'move', 'B'),
  tone('lit', { frequency: 220, duration: seconds(0.12), gain: 0.1 }),
  flash('lit', { color: '#11aa88', duration: seconds(0.2) }),
  bind('render.exposure', ref('A', 'charge')),
)
test('Domain fragments can be reopened, lowered to JSON and YAML and connected to one game port', () => {
  for (const source of [lamp, JSON.parse(JSON.stringify(lamp)), parse(stringify(lamp))]) {
    const plan = compileDomain(source)
    const { act, run } = plan.create()
    const receipt = act('probe')
    assert.ok(receipt.ok)
    assert.equal(receipt.value.contact?.entity, 'A')
    assert.equal(receipt.value.contact?.fraction, 3.5 / 8)
    assert.deepEqual(
      receipt.value.presentation.map((p) => p.route.kind),
      ['tone', 'flash'],
    )
    assert.equal(receipt.value.outputs[0].value, 0)
    assert.equal(run.read(ref('B', 'charge')), 1)
    const denied = act('probe')
    assert.equal(!denied.ok && denied.error.code, 'cell.empty')
    assert.ok(act('shift').ok)
    const further = act('probe')
    assert.equal(further.ok && further.value.contact?.entity, 'B')
    assert.ok(act('away').ok)
    const miss = act('probe')
    assert.equal(!miss.ok && miss.error.code, 'physics.miss')
    assert.equal(plan.create().run.read(ref('A', 'charge')), 1)
    const world = parseWorld(readFileSync('examples/studio/worlds/01-boreal.json', 'utf8'))
    const merged = plan.attach(world)
    assert.equal(evaluate(merged, 0).render.exposure, evaluate(world, 0).render.exposure + 1)
    assert.deepEqual(merged.simulation?.inputs, world.simulation?.inputs)
    run.dispose()
  }
})
test('Broken links are path-addressed before a command can reach the host', () => {
  for (const [source, path] of [
    [domain(lamp, command('shift', 'move', 'A')), ['commands', 3, 'id']],
    [domain(lamp, command('none', 'missing', 'A')), ['commands', 3, 'event']],
    [domain(lamp, flash('none', { color: '#123456', duration: seconds(1) })), ['routes', 2, 'output']],
    [domain(lamp, sphere('C', [1, 2, 3], 1, 'cells')), ['bodies', 2, 'entity']],
    [domain(lamp, bind('render.bloom', ref('B', 'missing'))), ['bindings', 1, 'source']],
    [domain(lamp, bind('render.exposure', ref('A', 'charge'))), ['bindings', 1, 'channel']],
    [domain(lamp, sphere('A', [ref('A', 'missing'), 0, 0], 1, 'extras')), ['bodies', 2, 'center', 0]],
  ] as const) {
    const result = compileDomainResult(source)
    assert.ok(!result.ok)
    assert.deepEqual(result.error.path, path)
    assert.equal(result.error.phase, 'compile')
  }
})

test('Scaling a swept contact down preserves its time, finite normal and misses', () => {
  for (const s of [1, 1e-120, 1e-162, 1e-180, 1e-309, Number.MIN_VALUE]) {
    const hit = sweepSphere([0, 0, 0], [4 * s, 0, 0], 0, [3 * s, 0, 0], s)
    assert.ok(hit, String(s))
    assert.ok(Math.abs(hit.fraction - 0.5) < 1e-14, String(s))
    assert.deepEqual(hit.normal, [-1, 0, 0])
    assert.deepEqual(hit.point, [3 * s - s, 0, 0])
    assert.equal(sweepSphere([0, 0, 0], [s, 0, 0], 0, [3 * s, 0, 0], s), undefined)
    assert.equal(
      sweepSphere([0, 0, 0], [s, 0, 0], 0, [1, 0, 0], 0.1)?.fraction,
      s === 1 ? 0.9 : undefined,
    )
    const center = sweepSphere([0, 0, 0], [s, s, 0], 0, [0, 0, 0], 1)
    assert.ok(center)
    assert.ok(Math.abs(Math.hypot(...center.normal) - 1) < 1e-14)
    assert.ok(Math.abs(center.normal[0] + Math.SQRT1_2) < 1e-14)
  }
})

test('A long sweep preserves the local normal and point of a grazing contact', () => {
  const z = 0.5 - 1e-9
  const reach = Math.sqrt((0.5 - z) * (0.5 + z))
  for (const extent of [1, 1e6, 1e10, 1e12]) {
    const hit = sweepSphere([-extent, 0, z], [extent, 0, z], 0.25, [0, 0, 0], 0.25)
    assert.ok(hit)
    assert.ok(Math.abs(hit.normal[0] + reach * 2) < 1e-14, String(extent))
    assert.ok(Math.abs(hit.point[0] + reach / 2) < 1e-14)
    assert.ok(Math.abs(hit.point[2] - z / 2) < 1e-14)
    const oblique = sweepSphere(
      [-extent, -extent, 0],
      [extent, extent, 0],
      0.25,
      [0.125, -0.125, 0],
      0.25,
    )
    assert.ok(oblique)
    const chord = Math.sqrt(0.5 ** 2 - 2 * 0.125 ** 2)
    assert.ok(Math.abs(oblique.normal[0] + (0.125 + chord * Math.SQRT1_2) * 2) < 1e-14)
    assert.ok(Math.abs(oblique.normal[1] - (0.125 - chord * Math.SQRT1_2) * 2) < 1e-14)
  }
})

test('An oblique sweep resolves both sides of a tangent before rounding world coordinates', () => {
  for (const length of [1, 1e5, 1e9, 1e10, 1e11]) {
    for (const gap of [0.1, 0.5 - 1e-7, 0.5, 0.5 + 1e-7]) {
      const hit = sweepSphere(
        [-3 * length, -4 * length, 0],
        [3 * length, 4 * length, 0],
        0.25,
        [-gap * 0.8, gap * 0.6, 0],
        0.25,
      )
      if (gap > 0.5) assert.equal(hit, undefined)
      else {
        assert.ok(hit, String(length))
        const reach = Math.sqrt((0.5 - gap) * (0.5 + gap))
        assert.ok(
          Math.abs(hit.normal[0] - 2 * (gap * 0.8 - 0.6 * reach)) < 1e-11,
          JSON.stringify({ length, gap, hit }),
        )
        assert.ok(Math.abs(hit.normal[1] - 2 * (-gap * 0.6 - 0.8 * reach)) < 1e-11)
      }
    }
  }
})
