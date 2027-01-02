import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as radiance from '@everlight/rendering/radiance'

const policy = { strategy: 'clipmap', eye: [0, 0, 1], radius: 64 } as const
const query = { direction: [0, 0, 1] } as const
const geometry = (i: number) => ({ position: [i, 0, 0] as const, area: 1 })
const source = (i: number) => ({ ...geometry(i), radiance: 1 })
const options = { band: 'red', unit: 'W/(m^2*sr)', leafSize: 4 } as const

for (const quantity of ['radiance', 'luminance'] as const) {
  for (const stage of ['row', 'axis'] as const) {
    for (const nested of quantity === 'radiance' ? ['patch', 'replace'] : ['patch']) {
      test(`T09: ${quantity} ${stage} getter publishing a ${nested} invalidates the entire pending batch`, () => {
        const band = quantity === 'radiance' ? radiance.bandHierarchy(12, source, options) : undefined
        const tree =
          band ?? radiance.hierarchy(12, (i) => ({ ...geometry(i), luminance: 1 }), { leafSize: 4 })
        const value = (n: number) => (band ? n : [n, n, n])
        const view = tree.residency()
        view.prepare(policy)
        assert.deepEqual(view.query(query).value, value(12))
        function publish() {
          if (tree.revision() !== 0) return
          if (band && nested === 'replace')
            band.replace((i) => ({ ...source(i), radiance: i === 0 ? 44 : 1 }), 0)
          else tree.update([{ index: 0, [quantity]: 44 }])
        }
        const position: [number, number, number] = [0, 0, 0]
        const change = { index: 0, position, [quantity]: 17 }
        if (stage === 'row')
          Object.defineProperty(change, quantity, {
            get() {
              publish()
              return 17
            },
          })
        else
          Object.defineProperty(position, 0, {
            get() {
              publish()
              return 7
            },
          })

        assert.throws(() => tree.update([{ index: 8, [quantity]: 11 }, change]), {
          name: 'EngineFault',
          path: ['hierarchy', 'stale'],
        })
        assert.equal(tree.revision(), 1)
        assert.deepEqual(tree.sample(0).position, [0, 0, 0])
        assert.deepEqual(tree.query({ ...query, mode: 'full' }).value, value(55))
        assert.deepEqual(tree.query(query).value, value(55))
        assert.throws(() => view.query(query))
        view.prepare(policy)
        assert.deepEqual(view.query(query).value, value(55))
        // A leaked edit to row 8 would still be visible after replacing row 0.
        tree.update([{ index: 0, [quantity]: 5 }])
        assert.equal(tree.revision(), 2)
        assert.deepEqual(tree.query(query).value, value(16))
        view.prepare(policy)
        assert.deepEqual(view.query(query).value, value(16))
      })
    }
  }
}
