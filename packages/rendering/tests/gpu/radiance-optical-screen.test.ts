import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { withGpuPage } from './harness'
import { lab, type ScreenHost } from './radiance-screen.entry'
import { opticalScreenPass } from '../../src/radiance/device-screen-medium'

const entry = fileURLToPath(new URL('./radiance-screen.entry.ts', import.meta.url))
const haze = { source: 'haze', owner: 'air', distance: 1, albedo: 1, incident: 4 }
const fog = { source: 'fog', owner: 'air', distance: 2, albedo: 1, incident: 16 / 3 }

test('Reject a reused emission, missing optical inputs and insufficient FHD capacity', () => {
  const { source, screen, tiles, grant } = lab({ air: true })
  try {
    for (const key of ['lamp', 'tiles', 'missing'])
      assert.throws(() => opticalScreenPass(source, tiles, screen, [{ ...haze, source: key }]))
    assert.throws(() => opticalScreenPass(source, tiles, screen, []))
    assert.throws(() =>
      opticalScreenPass(source, tiles, { ...screen, maxBytes: 40 * 1024 * 1024 }, [haze]),
    )
    const pass = opticalScreenPass(source, tiles, screen, [haze])
    assert.notEqual(pass.output, pass.clear)
    grant.revoke()
    assert.throws(() =>
      pass.expose({ revision: 1, shift: 0, shutter: 0, gi: true, gain: 1, reverse: false }),
    )
  } finally {
    source.release()
    grant.revoke()
  }
})
for (const api of ['webgpu', 'webgl2'] as const)
  test('F04 ordered optical layers over FHD direct, GI and mirror paths on ' + api, async (t) => {
    const reports = await withGpuPage(entry, (page) =>
      page.evaluate(
        async ({ api, haze, fog }) => {
          const rows = []
          for (const layers of [[{ ...haze, albedo: 0 }], [haze, fog], [fog, haze]]) {
            const screen = await (globalThis as unknown as ScreenHost).openScreen(
              api,
              true,
              'summaries',
              layers,
            )
            try {
              const pair = []
              for (let tick = 0; tick < 2; tick++) {
                screen.draw(tick, { shift: 0, shutter: 0, gain: 1 - tick })
                pair.push(await screen.transfer())
              }
              rows.push(pair)
            } finally {
              screen.dispose()
            }
          }
          return rows
        },
        { api, haze, fog },
      ),
    )
    t.diagnostic(JSON.stringify({ api, reports }))
    for (const [i, pair] of reports.entries()) {
      for (const [off, row] of pair.entries()) {
        const [direct, indirect, specular, total] = row.clear
        const [surface, scatter, transmission, observed] = row.medium
        if (off) assert.deepEqual(row.clear, [0, 0, 0, 0])
        else assert(direct > 0 && indirect > 0 && specular > 0)
        assert.equal(transmission, i === 0 ? 0.5 : 0.125)
        assert.equal(scatter, [0, 4, 4.5][i])
        assert(Math.abs(surface - total * transmission) < 1e-6)
        assert(Math.abs(observed - surface - scatter) < 1e-6)
      }
    }
  })
