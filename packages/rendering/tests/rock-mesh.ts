import { displacedSphereMesh } from '../src/scene/meshes'

/** A rock to test with: a sphere cut by 14 planes and roughened with noise. */
export const rockMesh = (
  id: string,
  options: Readonly<{ seed?: number; radius?: number; detail?: number }> = {},
) => displacedSphereMesh(id, { ...options, cuts: { count: 14 } })
