import {
  surfaceNetworkSchema,
  modelSourceSchema,
  type ArtifactMesh,
  type ModelSource,
} from '../../../packages/engine/src/modeling'
import front from './source/front.source.json'
import rear from './source/rear.source.json'
export type Pressings = Readonly<{ front: ModelSource; rear: ModelSource }>
export const tooling: Pressings = {
  front: modelSourceSchema.parse(front),
  rear: modelSourceSchema.parse(rear),
}

/** Keep the authored controls and all chart keys when changing only the left offset. */
export function displaced(source: ModelSource, mm: number) {
  if (!Number.isFinite(mm) || mm < 0 || mm > 12) throw Error('Outside press travel')
  const result = structuredClone(source)
  const edit = result.program.compose.find(
    (c) => c.use === 'surface.offset@1' && c.options.id === 'flare',
  )
  if (!edit) throw Error('Missing editable arch')
  edit.options.delta = [mm ? -mm / 1000 : 0, 0, 0]
  return result
}

export function patchMap(kit: Pressings) {
  return Object.entries(kit).flatMap(([end, source]) => {
    const network = surfaceNetworkSchema.parse(source.program.compose[0].options)
    if (!Array.isArray(network.patches)) throw Error('Expected a patch network')
    return network.patches.map(({ id }) => {
      const match = /^(.+)S(\d+)$/.exec(id)
      if (!match) throw Error('Unknown patch ownership')
      return {
        end,
        parentPatch: match[1],
        childPatch: id,
        index: Number(match[2]),
        count: end === 'front' ? 8 : 4,
        orientation: 1,
      }
    })
  })
}
export function subpatch(kit: Pressings, end: keyof Pressings, patch: string, u: number, v: number) {
  if (![u, v].every((x) => x >= 0 && x <= 1)) throw Error('Outside chart')
  const children = patchMap(kit).filter((p) => p.end === end && p.parentPatch === patch)
  const t = u * children.length,
    index = Math.min(children.length - 1, Math.floor(t))
  const matches = children.filter((c) => c.index === index && c.count === children.length)
  if (matches.length !== 1) throw Error('Ambiguous chart')
  return { patch: matches[0].childPatch, parameter: [t - index, v] }
}

/** Insert only missing fixed-neighbour rail samples. The editable mesh and its face keys stay intact. */
export function stitchPreview(draft: ArtifactMesh, full: ArtifactMesh): ArtifactMesh {
  const p = [...draft.positions],
    n = [...draft.normals],
    uv = [...draft.uvs!],
    vertices = [...draft.vertices]
  const indices: number[] = [],
    faces: (typeof draft.faces)[number][] = [],
    charts: NonNullable<typeof draft.charts>[number][] = []
  const detail = new Map<string, number>()
  for (let i = 0; i < full.uvs!.length; i += 2) detail.set(full.uvs![i] + ',' + full.uvs![i + 1], i / 2)
  const split = new Map<string, number>()
  for (let i = 0; i < draft.indices.length; i += 3) {
    const tri = Array.from(draft.indices.slice(i, i + 3))
    const chart = draft.charts![i / 3]!
    const params = new Map(tri.map((k, j) => [k, chart.parameters[j]]))
    const parts = [tri]
    for (let j = 0; j < 3; j++) {
      const a = tri[j],
        b = tri[(j + 1) % 3],
        x = uv[2 * a],
        y = uv[2 * a + 1],
        u = uv[2 * b],
        v = uv[2 * b + 1]
      if (!((x === u && (x === 0 || x === 1)) || (y === v && y === 1))) continue
      const key = (x + u) / 2 + ',' + (y + v) / 2,
        k = detail.get(key)
      if (k === undefined) throw Error('Missing rail sample ' + key)
      if (!split.has(key)) {
        split.set(key, vertices.length)
        vertices.push(full.vertices[k])
        p.push(...full.positions.slice(k * 3, k * 3 + 3))
        n.push(...full.normals.slice(k * 3, k * 3 + 3))
        uv.push(...full.uvs!.slice(k * 2, k * 2 + 2))
      }
      const m = split.get(key)!,
        pa = params.get(a)!,
        pb = params.get(b)!
      params.set(m, [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2])
      const f = parts.findIndex((t) => t.includes(a) && t.includes(b))
      const c = parts[f].find((k) => k !== a && k !== b)!
      parts.splice(f, 1, [a, m, c], [m, b, c])
    }
    for (const [a, b, c] of parts) {
      indices.push(a, b, c)
      faces.push(draft.faces[i / 3])
      charts.push({ ...chart, parameters: [params.get(a)!, params.get(b)!, params.get(c)!] })
    }
  }
  if (split.size !== 48) throw Error('Expected two side rails and a hood rail')
  return {
    ...draft,
    positions: Float32Array.from(p),
    normals: Float32Array.from(n),
    uvs: Float32Array.from(uv),
    indices: Uint32Array.from(indices),
    vertices,
    charts,
    faces,
    faceRoles: faces.map(() => 'body'),
  }
}
