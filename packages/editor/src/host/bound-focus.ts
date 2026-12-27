import { FlyCamera } from '../../../engine/src/time'
import type { Feature } from '../../../engine/src/world'

export function featureCamera(feature: Feature) {
  const [x, y, z] =
    feature.kind === 'spire' ? feature.base : feature.kind === 'halo' ? feature.center : feature.path[0]
  const size =
    feature.kind === 'spire'
      ? feature.height
      : feature.kind === 'halo'
        ? feature.radius * 2
        : feature.width * 6
  const h = y + (feature.kind === 'spire' ? size * 0.55 : 0)
  return new FlyCamera({
    eye: [x - size * 0.42, h + size * 0.15, z + size * 1.65],
    target: [x, h, z],
    fov: 47,
  })
}
