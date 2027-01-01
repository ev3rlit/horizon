/** Deterministic compare-and-swap probe. Loading the pending value (or a
 * component of its position) can synchronously trigger another edit. The
 * replacement control already rejects the in-flight publication. */
import assert from 'node:assert/strict'
import * as radiance from '@everlight/rendering/radiance'
import { context, shift } from './measure'

const trial = Number(process.argv[2])
const options = { unit: 'W/(m^2*sr)', band: 'visible.500-600nm.v1', leafSize: 4 } as const
const count = 12
const routes = ['row', 'axis', 'replace'] as const
const metadata = context(trial, { options, count, routes })
function sample(route: (typeof routes)[number], nested: 'patch' | 'replace') {
  const source = (i: number): radiance.BandElement => ({ position: [i, 0, 0], area: 1, radiance: 1 })
  const tree = radiance.bandHierarchy(count, source, options)
  const before = tree.revision(),
    view = tree.residency()
  const policy = { strategy: 'clipmap', eye: [0, 0, 1], radius: 64 } as const
  view.prepare(policy)
  assert.equal(view.query({ direction: [0, 0, 1] }).value, count)
  let inner = -1
  function edit() {
    if (inner !== -1) return
    inner =
      nested === 'patch'
        ? tree.update([{ index: 0, radiance: 44 }], before).revision
        : tree.replace((i) => ({ ...source(i), radiance: i === 0 ? 44 : 1 }), before).revision
  }
  let rejected = false
  const t = performance.now()
  try {
    if (route === 'row')
      tree.update(
        [
          {
            index: 0,
            get radiance() {
              edit()
              return 17
            },
          },
        ],
        before,
      )
    else if (route === 'axis') {
      const position: [number, number, number] = [0, 0, 0]
      Object.defineProperty(position, 0, {
        get() {
          edit()
          return 7
        },
      })
      tree.update([{ index: 0, position, radiance: 17 }], before)
    } else
      tree.replace((i) => {
        if (i === 1) edit()
        return { ...source(i), radiance: i === 0 ? 17 : 1 }
      }, before)
  } catch (error) {
    assert.deepEqual((error as { path: string[] }).path, ['hierarchy', 'stale'])
    rejected = true
  }
  const ms = performance.now() - t
  assert.equal(inner, 1)
  assert.throws(() => view.query())
  view.prepare(policy)
  const after = view.query({ direction: [0, 0, 1] })
  assert.equal(after.status, 'ready')
  assert.equal(after.unit, 'W/sr')
  assert.equal(after.value, tree.query({ direction: [0, 0, 1], mode: 'full' }).value)
  return {
    route,
    nested,
    ms,
    before,
    inner,
    rejected,
    revision: after.revision,
    value: after.value,
    source: tree.sample(0),
  }
}
const cases = shift(routes, trial - 1).flatMap((route) =>
  shift(['patch', 'replace'] as const, trial - 1).map((nested) => sample(route, nested)),
)
console.log(JSON.stringify({ ...metadata, cases }))
