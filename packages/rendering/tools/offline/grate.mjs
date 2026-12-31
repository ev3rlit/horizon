// Place pixel centres at each opening and on its surrounding bars.
// Narrower rail bars use a half-pixel shift, so the samples sit on their centre lines.
import { captureFrame, freezeFrame } from '@everlight/rendering/offline'
import { scanFrame } from '../../../../examples/rendering/spatial-scan/offline.ts'
export const gratings = { deck: [1560, 34, 0.331], railMesh: [2510, 10, 0.449] }
export function grating(name) {
  const [nu, nv] = gratings[name]
  const { scene } = captureFrame(scanFrame(0))
  const w = scene.world
  const side = nu / nv,
    steps = name === 'deck' ? 3 : 2
  const dx = steps === 3 ? 0 : -0.25 / nu,
    dy = steps === 3 ? 0 : -0.25 / nv
  const mesh = {
    id: 'specimen',
    positions: Float32Array.of(-side, 1, -1, side, 1, -1, side, -1, -1, -side, -1, -1),
    indices: Uint32Array.of(0, 2, 1, 0, 3, 2),
    normals: Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1),
    uvs: Float32Array.of(dx, dy, 1 + dx, dy, 1 + dx, 1 + dy, dx, 1 + dy),
  }
  return freezeFrame(
    {
      document: scene.document,
      size: [nu * steps, nv * steps],
      world: {
        ...w,
        meshes: [mesh],
        instances: [{ id: 'test', mesh: mesh.id, surface: name, position: [0, 0, 0] }],
        surfaces: w.surfaces.filter((s) => s.id === name),
      },
      camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], near: 0.05, fov: Math.PI / 2 },
    },
    { time: 7.68 },
  )
}
