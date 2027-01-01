import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import * as field from 'everlight-engine/field'
import * as operation from 'everlight-engine/operation'
import * as observation from 'everlight-engine/observation'
import { vfx } from 'everlight-engine'
const data = JSON.parse(readFileSync('docs/features/virtualized-field/acceptance.cases.json', 'utf8'))
function take<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) throw Error(JSON.stringify(r.error))
  return r.value
}
function denied(r: { ok: boolean; error?: unknown }, code: string) {
  assert.equal(r.ok, false)
  assert.match(JSON.stringify(r.error), new RegExp(code.replace('.', '\\.')))
}
const domain = { space: 'Room', axes: 'xyz', unit: 'm', clock: 'game', boundary: 'reject' } as const
const value = {
  shape: 'scalar',
  quantity: 'extinction',
  unit: '1/m',
  support: 'point',
  band: 'visible',
  basis: 'linear',
} as const
const point = { x: 0.5, y: 0.5, z: 0.5 }
function binding(values: Record<string, unknown>, scope = 'east', latest = 1) {
  const grant = observation.authorize({
    id: 'read',
    scope,
    generation: 1,
    fields: Object.keys(values),
    span: [1, 5],
  })
  const pin = take(
    observation.pin(
      {
        source: 'live',
        scope,
        generation: 1,
        revision: 1,
        at: 1,
        latest,
        committedThrough: 1,
        frameOfReference: 'Room',
        values,
      },
      grant,
    ),
  )
  const providers: Record<string, field.Provider> = Object.fromEntries(
    Object.keys(values).map((k) => [k, { owner: 'weather' }]),
  )
  return { grant, observation: pin, providers }
}
const mist = field.define('mist', { owner: 'weather', domain, value })
const dust = field.define('dust', { owner: 'weather', domain, value })
const total = field.derive('total', 'add@1', [mist, dust], {})
const local = field.at(total, point)
const spec = { fields: [mist, dust, total], outputs: { twice: operation.math.multiply(local, 2) } }
test('A0.1 linear XZ slice of an XYZ source retains its coordinate system and gradient', () => {
  const temp = field.define('temp', {
    owner: 'weather',
    domain,
    value: { shape: 'scalar', quantity: 'temperature', unit: 'K', support: 'point' },
  })
  const grid = field.field.scalar({
    space: 'Room',
    origin: [0, 0, 0],
    step: [1, 1, 1],
    size: [2, 2, 2],
    unit: 'K',
    values: [0, 1, 2, 3, 3, 4, 5, 6],
  })
  const cut = field.derive('cut', 'slice@1', [temp], { y: 50, unit: 'cm' })
  const slab = field.define('slab', {
    owner: 'weather',
    domain: { ...domain, axes: 'xz' },
    value: temp.value,
  })
  const patch = field.scalarField(
    field.lattice(field.space('Room', 'm'), field.axis(0, 1, 2), field.axis(0, 1, 2)),
    'K',
    [1, 2, 4, 5],
  )
  const xz = { x: 0.5, z: 0.5 }
  const inputs = operation.inputs({ y: z.number() })
  const plan = take(
    field.compile(
      {
        fields: [temp, cut, slab],
        outputs: {
          k: field.at(temp, { ...xz, y: inputs.y }),
          slice: field.at(cut, xz),
          plane: field.at(slab, xz),
        },
      },
      { inputs: { y: { shape: 'scalar', quantity: 'length', unit: 'm', support: 'point' } } },
    ),
  )
  const reader = take(plan.open(binding({ temp: grid, slab: patch })))
  for (const [i, y] of data.linear.yM.entries()) {
    const r = take(reader.read({ y }))
    assert.equal(r.values.k, data.linear.expectedK[i])
    assert.equal(r.values.slice, 3)
    assert.equal(r.values.plane, 3)
  }
  assert.deepEqual(field.field.gradient(grid, [0.5, 0.5, 0.5]), data.linear.coefficientsKPerM)
  const x = field.compileField(patch)
  const sample = (a: number, b: number) => take(x.read(field.point(patch.lattice.space, a, b))).value
  assert.deepEqual(
    [sample(1, 0.5) - sample(0, 0.5), sample(0.5, 1) - sample(0.5, 0)],
    data.linear.expectedXZGradientKPerM,
  )
  denied(field.compile({ fields: [temp], outputs: { k: field.at(temp, xz) } }), 'field.axes')
  denied(
    take(plan.open(binding({ temp: { ...grid, sampledAt: 0, expiresAt: 0 }, slab: patch }))).read({
      y: 0,
    }),
    'field.stale',
  )
})
test('A0.2 quantities and cell support are checked before data access', () => {
  const mass = { shape: 'scalar', quantity: 'mass', unit: 'kg', support: 'cellTotal' } as const
  const a = field.define('a', { domain, owner: 'weather', value: mass })
  const b = field.define('b', { domain, owner: 'weather', value: { ...mass, unit: 'g' } })
  const sum = field.derive('sum', 'add@1', [a, b])
  const doc = { fields: [a, b, sum], outputs: { kg: field.at(sum, point) } }
  const plan = take(field.compile(doc))
  assert.equal(take(take(plan.open(binding({ a: 1, b: 1000 }))).read()).values.kg, 2)
  denied(
    field.compile({ ...doc, fields: [a, { ...b, value: { ...mass, support: 'cellMean' } }, sum] }),
    'field.support',
  )
  denied(
    field.compile({ ...doc, fields: [a, { ...b, value: { ...mass, unit: '1/m' } }, sum] }),
    'field.unit',
  )
  const temp = { ...mass, quantity: 'temperature', unit: 'K' }
  denied(
    field.compile({ ...doc, fields: [{ ...a, value: temp }, { ...b, value: temp }, sum] }),
    'field.unit',
  )
  const optics = field.dustOptics({
    domain,
    owner: 'weather',
    source: 'air',
    component: 'grain',
    coefficientM2PerKg: 3,
    startM: [0, 0, 0],
    displacementM: [1, 0, 0],
  })
  const p = take(field.compile(optics))
  const view = binding({ air: 0.2, cellVolume: 2, sun: 1 })
  view.providers.sun = { owner: 'cloud' }
  assert.ok(Math.abs(Number(take(take(p.open(view)).read()).values.eye) - Math.exp(-0.3)) < 1e-12)
})
test('A0.3 A1.3 portable operations, source sharing and isolated sessions', () => {
  for (const enabled of [false, true]) {
    const p = take(field.compile(spec, { optimize: { fold: enabled, share: enabled, fuse: enabled } }))
    assert.deepEqual(p.explain().reads, ['dust', 'mist'])
    const saved = take(field.compile(JSON.parse(JSON.stringify(p.document))))
    assert.deepEqual(saved.document, p.document)
    const v = binding({ mist: 0.2, dust: 0.1 })
    const a = take(p.open(v)),
      b = take(saved.open(binding({ mist: 1, dust: 2 }, 'west')))
    assert.ok(Math.abs(Number(take(a.read()).values.twice) - 0.6) < 1e-12)
    assert.equal(take(b.read()).values.twice, 6)
    v.grant.revoke()
    denied(a.read(), 'field.authority')
    assert.equal(take(b.read()).values.twice, 6)
    b.release()
    b.release()
    denied(b.read(), 'field.authority')
    const overlap = binding({ mist: 0.1, dust: 0.1 })
    for (const k of ['mist', 'dust'])
      overlap.providers[k] = { owner: 'weather', contribution: { key: 'same', weight: 0.6 } }
    denied(take(p.open(overlap)).read(), 'field.overlap')
    for (const k of ['mist', 'dust'])
      overlap.providers[k] = { owner: 'weather', contribution: { key: 'same', weight: 0.5 } }
    assert.equal(take(take(p.open(overlap)).read()).values.twice, 0.2)
  }
  const q = field.at(mist, point),
    from = binding({ mist: 0.2, dust: 0.3 })
  let reads = 0
  from.providers.mist = {
    owner: 'weather',
    sample: () => {
      reads++
      return 0.2
    },
  }
  from.providers.dust = {
    owner: 'weather',
    sample: () => {
      throw Error('unexpected')
    },
  }
  const p = take(field.compile({ fields: [mist, dust], outputs: { only: operation.math.add(q, q) } }))
  assert.equal(take(take(p.open(from)).read()).values.only, 0.4)
  assert.equal(reads, 1)
})
test('A0.4 A0.5 invalid declarations and incompatible signature changes are rejected', () => {
  const rule = {
    inputs: [value],
    output: value,
    evaluate: (v: readonly field.SampleValue[]) => Number(v[0]) * 3,
  }
  const triple = field.derive('triple', 'user.scale@1', [mist])
  const input = { fields: [mist, triple], outputs: { scaled: field.at(triple, point) } }
  const p = take(field.compile(input, { rules: { 'user.scale@1': rule } }))
  assert.equal(take(take(p.open(binding({ mist: 2 }))).read()).values.scaled, 6)
  denied(field.compile(p.document), 'field.rule')
  denied(
    field.compile(p.document, {
      rules: { 'user.scale@1': { ...rule, output: { ...value, band: 'ir' } } },
    }),
    'field.rule',
  )
  denied(field.compile(input, { rules: { 'add@1': rule } }), 'field.rule')
  denied(field.compile({ ...p.document, version: 2 }), 'field.schema')
  denied(field.compile({ ...input, fields: [mist] }), 'field.missing')
  denied(field.compile({ ...input, fields: [{ ...triple, inputs: ['triple'] }] }), 'field.cycle')
  for (const invalid of [NaN, () => 42])
    assert.equal(field.compile({ ...input, outputs: { invalid } }).ok, false)
})
test('A0.1 A0.4 vector slices retain their type and bad paths are diagnosed before providers open', () => {
  const wind = field.define('wind', {
    owner: 'weather',
    domain,
    value: { shape: 'vector', quantity: 'velocity', unit: 'm/s', support: 'point' },
  })
  const cut = field.derive('cut', 'slice@1', [wind], { y: 1, unit: 'm' })
  const typed: field.Derived<field.Triple> = cut
  const expression = field.at(typed, { x: 0, z: 0 })
  const doc = { fields: [wind, cut], outputs: { flow: expression } }
  const plan = take(field.compile(doc))
  assert.deepEqual(take(take(plan.open(binding({ wind: [1, 2, 3] }))).read()).values.flow, [1, 2, 3])
  const cases = [
    [{ ...doc, fields: [cut] }, 'field.missing', ['fields', 0, 'inputs', 0]],
    [{ ...plan.document, version: 2 }, 'field.schema', ['version']],
    [{ ...doc, fields: [wind, { ...cut, inputs: ['cut'] }] }, 'field.cycle', ['fields', 1, 'inputs', 0]],
    [
      { ...doc, fields: [wind, { ...cut, parameters: { y: 1, unit: 'kg' } }] },
      'field.rule',
      ['fields', 1, 'parameters', 'unit'],
    ],
  ] as const
  for (const [document, code, path] of cases) {
    const result = field.compile(document)
    assert.equal(result.ok, false)
    if (!result.ok) {
      assert.equal(result.error.code, code)
      assert.deepEqual(result.error.path, path)
    }
  }
})
test('A1.1 A1.2 clipped optical paths and certified refinement on the same projection', () => {
  const profile = { startPerM: 0, slopePerM2: data.fog.slopePerM2, lengthM: 1 }
  const pin = binding({ profile }).observation
  for (const [i, n] of data.fog.cellCounts.entries()) {
    let wrong = 0
    for (let k = 1; k <= 256; k++) {
      const s = k / 256,
        raw = field.linearFog(profile, s, n),
        yes = Math.exp(-s * s) >= 0.7
      if (raw.transmission >= 0.7 !== yes) wrong++
      const r = take(
        field.decide(pin, 0.7, (read, precision) =>
          field.linearFog(
            read.values.profile as typeof profile,
            s,
            precision === 'current' ? n : undefined,
          ),
        ),
      )
      assert.equal(r.value, yes)
    }
    assert.equal(wrong, data.fog.rawMismatchCount[i])
  }
  for (const [interval, value] of [
    [[0.7, 0.8], true],
    [[0.6, 0.69], false],
  ] as const)
    assert.equal(take(field.decide(pin, 0.7, () => ({ interval, proof: 'bound' }))).value, value)
  let calls = 0
  denied(
    field.decide(pin, 0.7, () => {
      calls++
      return { interval: [0.6, 0.7], proof: 'bound' }
    }),
    'field.undecided',
  )
  assert.equal(calls, 2)
  denied(
    field.decide(pin, 0.7, () => ({ interval: [0.8, 0.9], proof: 'estimate' })),
    'field.undecided',
  )
  const plan = take(field.compile({ fields: [mist], outputs: { density: field.at(mist, point) } }))
  const lost = binding({ mist: 0.2 })
  lost.providers.mist = { owner: 'weather', supply: { provides: ['mean'], lost: ['identity'] } }
  denied(take(plan.open({ ...lost, requirement: { requires: ['identity'] } })).read(), 'field.loss')
  const revoke = binding({ mist: 0.2 })
  revoke.providers.mist = {
    owner: 'weather',
    sample: () => {
      revoke.grant.revoke()
      return 0.2
    },
  }
  denied(take(plan.open(revoke)).read(), 'field.authority')
  denied(plan.open(binding({ mist: 1 }, 'east', 2)), 'field.stale')
})
test('A1.3 A4.6 VFX stable prefixes and existing explicit layer capacity', () => {
  function points(seed: number, n: number) {
    const plan = vfx.compileVfx(vfx.vfx('Dust', vfx.sparks('spray', n)))
    const shot = take(plan.spawn(vfx.emission(vfx.space('Room', 'm'), [1, 2, 3], [0, 1, 2], seed)))
    return take(shot.read(0.15)).layers[0].points
  }
  const eight = points(42, 8)
  assert.deepEqual(points(42, 64).slice(0, 8), eight)
  assert.deepEqual(points(42, 8), eight)
  assert.notDeepEqual(points(43, 8), eight)
  const layers = (n: number) =>
    vfx.compileVfx(vfx.vfx('Dust', vfx.sparks('a', 8192), vfx.sparks('b', n)))
  assert.doesNotThrow(() => layers(8192))
  assert.throws(() => layers(8193))
})

test('A0.3 A1.2 revalidate all parents and earlier outputs before publication', () => {
  const p = take(
    field.compile({
      fields: [mist, dust],
      outputs: { a: field.at(mist, point), b: field.at(dust, point) },
    }),
  )
  let active = true
  const context = binding({ mist: 0.2, dust: 0.3 })
  context.providers.mist = { owner: 'weather', valid: () => active }
  context.providers.dust = {
    owner: 'weather',
    sample: () => {
      active = false
      return 0.3
    },
  }
  denied(take(p.open(context)).read(), 'field.authority')
  denied(
    p.open({ ...context, parents: [binding({ mist: 0.2 }, 'west').observation] }),
    'field.authority',
  )
  const grant = observation.authorize({
    id: 'expired',
    scope: 'east',
    generation: 1,
    fields: ['mist'],
    span: [0, 1],
  })
  assert.equal(
    observation.pin(
      {
        source: 'live',
        scope: 'east',
        generation: 1,
        at: 1,
        revision: 1,
        committedThrough: 1,
        values: { mist: 0.2 },
      },
      grant,
    ).ok,
    false,
  )
  assert.equal(
    observation.pin(
      {
        source: 'live',
        scope: 'east',
        generation: 1,
        at: 1,
        latest: 3,
        revision: 1,
        committedThrough: 1,
        values: { mist: 0.2 },
      },
      context.grant,
    ).ok,
    false,
  )
})
test('A0.2 A1.2 aggregate error and provenance cannot bypass the contract via arithmetic', () => {
  const view = binding({ mist: 0.2, dust: 0.3 })
  const supply = {
    provides: ['extinction'],
    bounds: { 'field.abs': { value: 0.03, proof: 'bound' } },
  } as const
  for (const key of ['mist', 'dust']) view.providers[key] = { owner: 'weather', supply }
  const p = take(field.compile(spec))
  const r = take(take(p.open(view)).read()).evidence.twice
  assert.equal(r.proof, 'bound')
  assert.ok(r.interval && r.interval[0] <= 0.88 && r.interval[1] >= 1.12)
  const requirement = { requires: ['extinction'], max: { 'field.abs': 0.04 } }
  denied(take(p.open({ ...view, requirement })).read(), 'field.undecided')
  const a = field.at(mist, point)
  const sheet = field.define('sheet', { owner: 'weather', domain: { ...domain, axes: 'xz' }, value })
  denied(
    field.compile({
      fields: [mist, sheet],
      outputs: { bad: operation.math.add(a, field.at(sheet, { x: 0, z: 0 })) },
    }),
    'field.axes',
  )
  const addition = take(
    field.compile({
      fields: [mist, dust],
      outputs: { sum: operation.math.add(a, field.at(dust, point)) },
    }),
  )
  for (const weight of [1, 0.5]) {
    for (const k of ['mist', 'dust'])
      view.providers[k] = { owner: 'weather', contribution: { key: 'same', weight } }
    denied(take(addition.open(view)).read(), 'field.overlap')
  }
})
