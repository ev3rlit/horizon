import { sheetMesh, latheMesh, type Point2 } from '@everlight/rendering/host'
import { sampleRaster } from '@everlight/rendering/features'
import { inlet } from './inlet/ridge'
import { rng } from './kit'

export function uplands() {
  const height = inlet()
  const rock = sheetMesh('divide', {
    columns: 356,
    rows: 192,
    at(u, v) {
      const x = (u - 0.5) * 4070,
        z = -2536 + 2240 * v
      const h = sampleRaster(height, x, z, { filter: 'cubic' })
      return [x * 0.137, h * 0.165 - 1, z * 0.132 - 20]
    },
  })
  const colors = new Float32Array((rock.positions.length / 3) * 4)
  for (let i = 0; i < rock.positions.length; i += 3) {
    const x = rock.positions[i],
      y = rock.positions[i + 1],
      z = rock.positions[i + 2]
    const slope = rock.normals[i + 1]
    const snow = Math.min(
      1,
      Math.max(
        0,
        (y -
          41 +
          Math.cos(x * 0.075 + z * 0.03) * 6 +
          Math.sin(x * 1.1 - z * 0.29) * 2 +
          26 * (slope - 0.8)) *
          0.16,
      ),
    )
    colors.set([0.115 + snow * 0.92, 0.127 + snow * 0.92, 0.131 + snow * 0.94, 1], (i / 3) * 4)
  }
  const profile: Point2[] = []
  for (let i = 0; i < 18; i++) {
    const y = i / 18,
      r = (1 - y) * 0.54
    profile.push([0.1 * r, y], [r, y + 0.006])
  }
  profile.push([0, 1])
  const pine = latheMesh('spruce', { points: profile, segments: 13, crease: 0.25 })
  const random = rng(92)
  const drift = new Map<string, number>()
  for (let i = 0; i < pine.positions.length; i += 3) {
    const x = pine.positions[i],
      z = pine.positions[i + 2],
      y = pine.positions[i + 1]
    const k = x.toFixed(3) + ':' + z.toFixed(3) + ':' + y.toFixed(3)
    if (!drift.has(k)) drift.set(k, random() - 0.5)
    const f = drift.get(k)!
    pine.positions[i] *= 1 + 0.54 * f
    pine.positions[i + 2] *= 1 + 0.47 * f
    pine.positions[i + 1] += Math.hypot(x, z) * f * 0.205
  }
  return [{ ...rock, colors }, pine]
}
