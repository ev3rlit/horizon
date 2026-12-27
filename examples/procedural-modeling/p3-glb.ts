// node --import tsx examples/procedural-modeling/p3-glb.ts <new-directory>
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Matrix3, Matrix4, Vector3 } from 'three'
import { assets, edits } from '../../docs/features/procedural-modeling/verification/p3-reference.mts'
import type { ArtifactInstance } from '../../packages/engine/src/modeling/index.js'
import {
  deriveTangents,
  exportModelGlb,
  loadModelGltf,
  type ModelGlb,
  type ModelGlbOptions,
} from '../../packages/rendering/src/host/index.js'
import { generateAsset, initial, read, type Asset } from './p3-assets.js'

export function exportedTrial(document: Asset, revision: 0 | 3) {
  const state = { ...initial }
  for (const row of edits(assets.find((asset) => asset.id === document)!)) {
    if (row.revision > revision) break
    Object.assign(state, { [row.field]: row.value })
  }
  const { artifact, world, report } = read(generateAsset(document, state, revision))
  const paint = new Map(world.instances.map((item, i) => [item.id, world.surfaces[i]]))
  const sourceFeatures: NonNullable<ModelGlbOptions['sourceFeatures']>[number][] = []
  for (const part of report.parts) {
    const values = part.facts.find((f) => f.path[0] === 'attributes')?.value
    if (Array.isArray(values) && values[1] !== null)
      sourceFeatures.push({ item: 'role', path: part.id.split('/') })
  }
  if (document === 'B05') {
    sourceFeatures.push({ item: 'attachment', path: ['ship', 'attachments'] })
    sourceFeatures.push({ item: 'collision', path: ['ship', 'engine', 'cockpit'] })
  }
  const file = read(
    exportModelGlb(artifact, {
      document,
      outputRevision: revision,
      time: 0,
      quality: 'full',
      sourceFeatures,
      placement: (item) => item.part.split('/'),
      allowLoss: [
        'calls',
        'history',
        'selection',
        'polygons',
        'corners',
        'role',
        'attachment',
        'collision',
      ],
      paint: (item) => paint.get(item.id)!,
    }),
  )
  return { artifact, world, file }
}

function vertices(item: ArtifactInstance) {
  const { matrix: m, mesh } = item
  const matrix = new Matrix4().fromArray([
    ...m.slice(0, 3),
    0,
    ...m.slice(3, 6),
    0,
    ...m.slice(6, 9),
    0,
    ...m.slice(9),
    1,
  ])
  const inverseTranspose = new Matrix3().getNormalMatrix(matrix)
  const sign = Math.sign(matrix.determinant())
  const tangents = mesh.tangents ?? deriveTangents(mesh)
  const lower = new Vector3(Infinity, Infinity, Infinity),
    upper = new Vector3(-Infinity, -Infinity, -Infinity)
  function corner(i: number) {
    const k = mesh.indices[sign < 0 ? i - (i % 3) + [0, 2, 1][i % 3] : i]
    const p = new Vector3().fromArray(mesh.positions, k * 3).applyMatrix4(matrix)
    lower.min(p)
    upper.max(p)
    const n = new Vector3().fromArray(mesh.normals, k * 3).applyNormalMatrix(inverseTranspose)
    const t = new Vector3().fromArray(tangents, k * 4).transformDirection(matrix)
    return [
      p.x,
      p.y,
      p.z,
      n.x,
      n.y,
      n.z,
      t.x,
      t.y,
      t.z,
      tangents[k * 4 + 3] * sign,
      mesh.uvs![k * 2],
      mesh.uvs![k * 2 + 1],
    ]
  }
  return { corner, bounds: () => [...lower.toArray(), ...upper.toArray()] }
}

/** Compare the original detailed project with actual loaded nodes. No sidecar values enter the reader. */
export async function verifyGlb(
  source: ReturnType<typeof exportedTrial>,
  bytes: Uint8Array,
  report: ModelGlb['report'],
) {
  const { artifact, world } = read(await loadModelGltf(bytes, { revision: report.outputRevision }))
  const byPart = new Map(artifact.instances.map((item) => [item.part, item]))
  const surfaces = new Map(world.surfaces.map((s) => [s.id, s]))
  const original = new Map(
    source.artifact.instances.map((item, i) => [
      JSON.stringify([item.part, item.material]),
      { item, paint: source.world.surfaces[i] },
    ]),
  )
  assert.equal(byPart.size, source.artifact.instances.length)
  assert.equal(original.size, report.mapping.length)
  const placements = new Set<number>()
  let maxError = 0,
    triangles = 0
  function compare(a: readonly number[], b: readonly number[], part: string) {
    if (a.length !== b.length) throw Error('Length mismatch ' + part)
    for (let j = 0; j < a.length; j++) {
      const error = Math.abs(a[j] - b[j])
      if (!(error <= 1e-5))
        throw Error('Mismatch ' + part + ' component ' + j + ' ' + a[j] + ' vs ' + b[j])
      maxError = Math.max(maxError, error)
    }
  }
  for (const { placement, node, primitive, material, region } of report.mapping) {
    const key = JSON.stringify([placement.join('/'), region])
    const expected = original.get(key)!
    const part = 'gltf/node/' + node + '/' + primitive
    const item = byPart.get(part)!
    const surface = surfaces.get(item.material!)!
    assert.equal(item.material, 'gltf/material/' + material)
    compare(
      [...surface.baseColor!, surface.metallic!, surface.roughness!],
      [...expected.paint.baseColor!, expected.paint.metallic!, expected.paint.roughness!],
      part + '/material',
    )
    assert.equal(item.mesh.indices.length, expected.item.mesh.indices.length)
    const input = vertices(expected.item),
      output = vertices(item)
    for (let i = 0; i < item.mesh.indices.length; i++) compare(input.corner(i), output.corner(i), part)
    compare(input.bounds(), output.bounds(), part + '/bounds')
    triangles += item.mesh.indices.length / 3
    placements.add(node)
    original.delete(key)
    byPart.delete(part)
  }
  assert.equal(original.size + byPart.size, 0)
  const expected = new Set(source.artifact.instances.map((item) => item.part)).size
  assert.equal(placements.size, expected)
  if (report.document === 'B04') assert.equal(expected, 1024)
  if (report.document === 'B05') assert.equal(expected, 5)
  return {
    placements: placements.size,
    triangles,
    maxError,
    bytes: bytes.length,
    losses: report.losses.length,
  }
}

/** Publish four new files and their sidecars only in a fresh export directory. */
export async function saveGlbTrials(directory: string) {
  const trials = assets.flatMap((asset) =>
    ([0, 3] as const).map((revision) => exportedTrial(asset.id, revision)),
  )
  mkdirSync(directory)
  for (const source of trials) {
    const { bytes, report } = source.file
    const name = report.document + '-' + report.sourceRevision
    const path = join(directory, name + '.glb')
    writeFileSync(path, bytes, { flag: 'wx' })
    const facts = await verifyGlb(source, readFileSync(path), report)
    writeFileSync(path + '.json', JSON.stringify({ report, facts }) + '\n', { flag: 'wx' })
    console.log(JSON.stringify({ name, ...facts }))
  }
}
if (import.meta.main) {
  const directory = process.argv[2]
  if (!directory) throw Error('Provide a new export directory.')
  await saveGlbTrials(directory)
}
