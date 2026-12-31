// Node + tsx. Exercise the published composition path and the current diagnostic guard.
import assert from 'node:assert/strict'
import { render } from '@everlight/rendering'
import * as lighting from '@everlight/rendering/lighting'
import * as device from '@everlight/rendering/device'
import * as metrics from '../../../../../../packages/rendering/src/lighting/metrics.ts'
import * as room from '../../../../../../packages/rendering/tests/gpu/lighting.world.ts'

const original = room.lit('analysis')
const source = render.serialize(original)
const b = lighting.progressive()
const expanded = render.define(
  b.id,
  lighting.direct(),
  render.compose(
    lighting.volume(),
    lighting.capture(),
    lighting.visibility(),
    lighting.irradiance(),
    lighting.reflection(),
    lighting.refresh(),
  ),
)
assert.equal(render.serialize(expanded), render.serialize(b))
const change = render.define(
  'analysis.distance',
  b,
  render.override(lighting.visibility({ mode: 'distance' })),
)
const off = render.define('analysis.off', change, render.remove('lighting.visibility', 'feature'))
const restored = render.define('analysis.restored', off, lighting.visibility())
const same = lighting.irradiance()
const provider = same.implementations[0].modules.find((m) => m.fills === 'probe.irradiance')
// Same slot, dependencies and shader. Only the writer's identifier differs.
const other = render.extend(same, render.remove(provider.id, 'module'), {
  ...provider,
  id: 'analysis.diffuse',
})
const extended = render.define('analysis.replacement', b, render.override(other))
const profiles = []
for (const compute of [false, true]) {
  const d = device.createRecordingDevice({ compute })
  try {
    function plan(policy) {
      const doc = lighting.compose(
        original,
        render.define('analysis.measured', policy, lighting.layers({ hybrid: true })),
      )
      const wire = render.serialize(doc)
      const roundtrip = render.parse(wire)
      assert.equal(render.serialize(roundtrip), wire)
      return render.compile(roundtrip, d.capabilities)
    }
    const signature = (p) =>
      p.modules.map(({ id, code, fills }) => [id, code, fills]).sort(([a], [b]) => a.localeCompare(b))
    const baseline = plan(b),
      external = plan(extended)
    const slot = (p) => p.modules.find((m) => m.fills === 'probe.irradiance')
    assert.notDeepEqual(signature(baseline), signature(plan(change)))
    assert(!plan(off).modules.some((m) => m.fills === 'lighting.support'))
    assert.deepEqual(signature(baseline), signature(plan(restored)))
    assert.equal(slot(external).code, slot(baseline).code)
    assert.deepEqual(slot(external).uses, slot(baseline).uses)
    const guard = async (plan) => {
      const capture = () => {
        throw Error('capture reached')
      }
      try {
        await lighting.readConfidence({ plan, capture })
      } catch (e) {
        return e.message
      }
      assert.fail('Expected a pre-read check or a call to capture')
    }
    const stock = await guard(baseline),
      replacement = await guard(external)
    assert.equal(stock, 'capture reached')
    // Preserve the 01 regression expectation. In 03 the writer may be renamed
    // if the slot, shader, dependencies and input bindings still agree.
    if (process.argv.includes('--v0')) assert.equal(replacement, stock)
    else assert.match(replacement, /Incompatible lighting.layers provider for probe.irradiance/)
    profiles.push({ compute, compiled: true, stock, replacement })
  } finally {
    d.dispose()
  }
}
assert.equal(source, render.serialize(original))
assert.throws(() => render.define('analysis.collision', b, lighting.visibility({ mode: 'distance' })))
assert.throws(() =>
  lighting.compose(
    original,
    render.define('analysis.partial', b, render.remove('lighting.capture', 'feature')),
  ),
)
const status = (policy) => ({ stats: { policy } })
const startup = metrics.validatePolicy([status('direct'), status('hybrid')], 'hybrid')
assert.throws(
  () => metrics.validatePolicy([status('direct'), status('virtual')], 'hybrid'),
  /policy.mismatch/,
)
assert.throws(() => metrics.validatePolicy([status('direct')], 'hybrid'), /policy.incomplete/)

const cache = lighting.cache({ capacity: 1, revision: 'initial' })
for (const view of ['left', 'right']) cache.demand(view, ['wall'], 0)
assert.equal(cache.stats().demanded, 1)
const obsolete = cache.request('wall')
for (let f = 0; f < 6; f++) assert(cache.face(obsolete, f))
cache.release('left')
assert.equal(cache.stats().demanded, 1)
cache.invalidate(['wall'], 1, 'edit')
cache.invalidate(['wall'], 2, 'initial')
const late = cache.complete(obsolete, 42)
assert.equal(late, false)
const fresh = cache.request('wall')
for (let f = 0; f < 6; f++) assert(cache.face(fresh, f))
assert(cache.complete(fresh, 7))
assert.equal(cache.lookup('wall'), undefined)
assert.equal(cache.commit(3).length, 1)
assert.equal(cache.lookup('wall'), 7)
const publication = cache.stats(3).published
cache.release('right')
assert.equal(cache.stats(3).slots, 0)
const slots = cache.stats(3).slots
console.log(
  JSON.stringify(
    {
      expanded: true,
      restored: true,
      unchangedSource: true,
      profiles,
      startup,
      virtualAsHybrid: 'policy.mismatch',
      lateCompletionAccepted: late,
      publication,
      slots,
    },
    null,
    2,
  ),
)
