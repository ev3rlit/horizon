import * as T from 'three/webgpu'
import type { TerrainMesh } from '../engine/adaptive'

export const terrainLimit = 24576

// The leaves of every RTIN subtree are contiguous. A full binary tree
// with n nodes has (n+1)/2 leaves. Split the tree, never an actual face.
// Bounds are local, so object rebasing and each camera's frustum still work.
export function terrainBatches(data: TerrainMesh, limit = terrainLimit) {
  const { positions, indices, branches } = data
  const base = new T.BufferGeometry()
  const position = new T.BufferAttribute(positions, 3)
  const index = new T.BufferAttribute(indices, 1)
  base.setAttribute('position', position)
  base.setIndex(index)
  base.computeVertexNormals()
  if (!branches || limit <= 0 || indices.length <= limit * 3) return [base]

  // All draws borrow the same three buffers. Release them together when
  // the complete terrain is replaced, including a failed trial draw.
  const normal = base.getAttribute('normal')
  const batches: T.BufferGeometry[] = []
  const point = new T.Vector3()
  let start = 0
  function visit(node: number, end: number) {
    const faces = (end - node + 1) / 2
    if (faces > limit && branches![node] >= 0) {
      visit(node + 1, branches![node])
      visit(branches![node], end)
      return
    }
    const g = batches.length ? new T.BufferGeometry() : base
    g.setAttribute('position', position)
    g.setAttribute('normal', normal)
    g.setIndex(index)
    const count = faces * 3
    g.setDrawRange(start, count)
    const box = new T.Box3()
    for (let i = start; i < start + count; i++)
      box.expandByPoint(point.fromBufferAttribute(position, indices[i]))
    g.boundingBox = box
    g.boundingSphere = box.getBoundingSphere(new T.Sphere())
    batches.push(g)
    start += count
  }
  visit(0, branches.length)
  return batches
}
