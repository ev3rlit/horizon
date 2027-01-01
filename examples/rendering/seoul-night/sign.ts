import { compileBand, type BandLayout } from '@everlight/rendering/radiance'
import { camera, unproject, district } from './district'

// The blue circuit sits just in front of the curtain wall, above a projecting sill.
export function signField() {
  const band = '450-490nm'
  const tower = district.find((b) => b.id === 'B7')!
  const d = tower.d - 0.15
  const panels: BandLayout['panels'] = Array.from({ length: 6 }, (_, i) => {
    const [x, y] = unproject(1161, 453 + i * 10, d)
    return {
      id: 'strip' + i,
      group: 'marquee',
      position: [x, y, -d],
      direction: [0, 0, 1],
      right: [1, 0, 0],
      width: 6.2,
      height: 2.45,
    }
  })
  const field = compileBand({ band, panels })
  const eye = field.observe({
    kind: 'pixel',
    position: [...camera.position],
    samples: panels.map(({ position: [x, y, z] }) => ({
      direction: [x, y - camera.position[1], z],
      weight: 1,
    })),
  })
  const [x, y, z] = panels.at(-1)!.position
  const ledge = field.observe({ kind: 'wall', position: [x, y - 2.8, z + 2], normal: [0, 1, 0] })
  function sample(power: (i: number) => number) {
    const values = Object.fromEntries(panels.map(({ id }, i) => [id, power(i)]))
    const snap = field.emit({ band, unit: 'W/(m^2*sr)', values })
    return { radiance: snap.evaluate(eye, 0).value, irradiance: snap.evaluate(ledge, 0).value }
  }
  const peak = sample(() => 1)
  return (t: number, lit: boolean) => {
    const current = sample((i) => (lit ? 0.72 + 0.28 * Math.cos(t * 0.85 - i * 0.47) : 0))
    return {
      ...current,
      source: current.radiance / peak.radiance,
      spill: current.irradiance / peak.irradiance,
    }
  }
}
