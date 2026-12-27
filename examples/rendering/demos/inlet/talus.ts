import { displacedSphereMesh } from '@everlight/rendering/host'
import { rng, rot, mat, obj } from '../kit'
import type { Instance } from '../spec'
import { levelAt, channels } from './ridge'

// Place chips around a larger parent stone. Vary the scale with the site, not the camera.
export function talus(height: (x: number, z: number) => number) {
  const random = rng(4083)
  const meshes = [33, 71, 29, 117].map((seed) =>
    displacedSphereMesh('talus' + seed, {
      seed,
      detail: 4,
      amplitude: 0.38,
      frequency: 2.25,
      cuts: { count: 4, softness: 0.12 },
    }),
  )
  const surfaces = ['#454447', '#6e6357', '#595352', '#80796f'].map((tone, i) => ({
    ...mat('stone' + i, tone),
    program: 'erratic',
  }))
  const instances: Instance[] = []
  function pile(x: number, z: number, size: number, count: number) {
    const axis = random() * Math.PI,
      a = Math.cos(axis),
      b = Math.sin(axis)
    for (let i = 0; i < count; i++) {
      const d = size * random() * (i ? 2 : 0)
      const px = x + d * (a + random() - 0.8),
        pz = z + d * (b + random() - 0.8)
      if (Math.abs(px) < 1.65) continue
      const width = size * (i === 0 ? 1 : 0.09 + 0.58 * random() ** 2)
      const y = height(px, pz)
      if (y + width * 0.5 < levelAt(pz) && z > 0) continue
      const mesh = meshes[Math.floor(random() * meshes.length)]
      const material =
        y < levelAt(pz) + 0.32 ? surfaces[0] : surfaces[Math.floor(random() * surfaces.length)]
      instances.push(
        obj(
          'stone' + instances.length,
          mesh.id,
          material.id,
          [px, y - width * 0.016, pz],
          [width, width * (0.51 + 0.47 * random()), width * (0.46 + 0.51 * random())],
          rot(axis + 0.52 * random(), random() * 0.53, random() * 0.42),
        ),
      )
    }
  }
  for (let i = 0; i < 29; i++) {
    const z = 6 + random() * 177
    const [west, east] = channels(z)
    const edge = i % 2 === 0 ? west - 12 : east + 7
    pile(edge + random() * 11 - 6, z, 0.6 + random() ** 2 * 4, 6)
  }
  for (let i = 0; i < 27; i++) {
    pile(-121 - 140 * random(), -170 + random() * 349, 3 + random() ** 2 * 15, 5)
  }
  for (let i = 0; i < 19; i++) pile(2 + random() * 60, 37 + random() * 191, 1 + random() ** 2 * 9, 6)
  for (let i = 0; i < 31; i++)
    pile((random() - 0.48) * 26, 4 + random() * 22, 0.14 + random() ** 3 * 1.7, 6)
  pile(4.2, 2.4, 3.4, 8)
  pile(-4.4, 12, 2.8, 7)
  pile(4.2, 15, 1.9, 7)
  pile(-20, -24, 8.5, 9)
  pile(-12, -20, 7, 8)
  pile(-22, -17, 7, 7)
  pile(36, -12, 10, 6)
  pile(-6.4, -8, 3, 10)
  pile(-6.1, -13.2, 1.85, 5)
  return { meshes, surfaces, instances }
}
