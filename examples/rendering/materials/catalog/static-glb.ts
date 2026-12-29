import { planeMesh } from '@everlight/rendering/host'
import {
  createMaterialGraph,
  exportMaterialGlb,
  materialSamples,
  staticMaterialMaps,
  type MaterialGraphFile,
  type MaterialTile,
  type MaterialLossApproval,
} from '@everlight/rendering/material'
import { catalogHost, validateCatalogFile } from './index'

// A procedural sample chart has just one part. Keep its source keys even though
// the static writer ultimately emits only the attributes of its two triangles.
function chart(finish: string, extentM: readonly [number, number]) {
  const surface = planeMesh('sample', { width: extentM[0], depth: extentM[1] })
  const keys = (n: number, domain: string) =>
    Array.from({ length: n }, (_, i) => [finish, domain, String(i)])
  const mesh = {
    ...surface,
    vertices: keys(surface.positions.length / 3, 'vertex'),
    faces: keys(surface.indices.length / 3, 'triangle'),
  }
  return {
    revision: 1,
    losses: [],
    meshes: [mesh],
    instances: [
      {
        id: 'chart',
        part: 'chart',
        material: finish,
        mesh,
        matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] as const,
        tint: [1, 1, 1, 1] as const,
      },
    ],
  }
}

/** After the project's static-export approval, encode the exact full chart as an opaque GLB.
 * A loss outside the approved geometry and baked-pattern profile is always rejected. */
export function exportCatalogGlb(
  file: MaterialGraphFile,
  tile: MaterialTile,
  graphDigest: string,
  output: string,
): Uint8Array {
  validateCatalogFile(file)
  const binding = file.catalog
  if (!binding?.extentM || !output?.trim())
    throw Error('A verified physical chart and named output are required')
  const snapshot = createMaterialGraph({ ...catalogHost, source: file }).read()
  if (!snapshot.valid || snapshot.digest !== graphDigest) throw Error('Stale or invalid chart revision')
  const { width, height, planes } = tile
  const n = width * height
  if (
    tile.x !== 0 ||
    tile.y !== 0 ||
    planes.length !== 4 ||
    planes.some((p) => p.length !== 4 * n || !p.every(Number.isFinite))
  )
    throw Error('Expected a complete finite material tile')
  if (snapshot.plan?.steps.some((s) => s.op === 'cut') || binding.response?.includes('opening'))
    throw Error('The opaque GLB chart cannot preserve cutout geometry')
  const occlusion = new Float32Array(n)
  const emission = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    if (planes[0][i * 4 + 3] !== 1) throw Error('The opaque GLB chart cannot preserve alpha coverage')
    occlusion[i] = planes[1][i * 4 + 2]
    emission.set(planes[3].subarray(i * 4, i * 4 + 3), i * 3)
  }
  const samples = materialSamples(tile, binding.extentM)
  // A baked coupon has +Y up. The chart's UV has +V down, with the first row at v=0.
  const normal = Float32Array.from(samples.normal!, (v, i) => (i % 3 === 1 ? -v : v))
  const maps = staticMaterialMaps(file.finish, { ...samples, normal }, occlusion, emission)
  const sourceDigest = JSON.stringify([graphDigest, output, width, height])
  const document = file.finish
  const outputRevision = 1
  const patternPath = ['chart', file.finish]
  function approved(
    kind: MaterialLossApproval['kind'],
    replacement: string,
    path: string[] = [],
  ): MaterialLossApproval {
    return { sourceDigest, outputRevision, path: [document, ...path], kind, replacement }
  }
  const result = exportMaterialGlb(chart(document, binding.extentM), {
    document,
    sourceDigest,
    outputRevision,
    time: 0,
    sourceFeatures: [{ item: 'pattern', path: patternPath }],
    approvals: [
      approved('calls', 'triangles'),
      approved('history', 'none'),
      approved('selection', 'none'),
      approved('polygons', 'triangles'),
      approved('corners', 'vertex attributes'),
      approved('pattern', 'texture', patternPath),
    ],
    textures: maps.textures,
    paint: () => maps.paint,
    finish: () => ({}),
  })
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value.bytes
}
