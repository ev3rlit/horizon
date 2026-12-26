import {
  modelSourceSchema,
  openModelSource,
  solidVolume,
  workshopV3,
  type Solid,
} from '../../packages/engine/src/modeling/index.js'
import { EngineFault } from '../../packages/engine/src/result.js'

/** A serializable, editable sphere fixture. The two-operand grid also encloses the second sphere. */
export function sphereSource(spacing = 0.125, operation?: 'union' | 'difference') {
  const n = 3 / spacing + 1
  const ball = { use: 'distance.sphere@1', options: { id: 'ball', center: [0, 0, 0], radius: 1 } }
  const pair = [
    { use: 'distance.sphere@1', options: { id: 'tool', center: [1, 0, 0], radius: 1 } },
    { use: 'distance.combine@1', options: { id: 'pair', left: 'ball', right: 'tool', operation } },
  ]
  return modelSourceSchema.parse({
    kind: 'modeling.source',
    version: 1,
    id: 'sphereStudy',
    library: workshopV3.name,
    unit: 'm',
    angle: 'rad',
    seed: 42,
    outputs: ['fruit'],
    program: {
      version: 1,
      compose: [
        ball,
        ...(operation ? pair : []),
        {
          use: 'volume.sample@1',
          options: {
            id: 'grid',
            input: operation ? 'pair' : 'ball',
            origin: [-1.5, -1.5, -1.5],
            spacing,
            count: [operation ? n + 1 / spacing : n, n, n],
            edge: 'reject',
          },
        },
        { use: 'volume.surface@1', options: { id: 'fruit', input: 'grid', method: 'tetra6', iso: 0 } },
      ],
    },
  })
}

/** Intersect each positive axis ray and its opposite with the actual triangle projections.
 * The signed volume sum deliberately uses the world origin rather than the SDK's vertex anchor. */
export function verifyUnitSphere(solid: Solid, spacing: number) {
  let error = 0,
    errorVertex = 0,
    volume = 0
  const hits: number[][] = Array.from({ length: 6 }, () => [])
  solid.vertices.forEach((p, i) => {
    const delta = Math.abs(Math.hypot(...p) - 1)
    if (delta > error) {
      error = delta
      errorVertex = i
    }
  })
  let first = ''
  const keys = new Set<string>()
  for (const face of solid.faces) {
    const token = JSON.stringify(face.key)
    if (keys.has(token)) throw Error('Non-unique face ' + token)
    keys.add(token)
    if (!first || token < first) first = token
    const [a, b, c] = face.vertices.map((i) => solid.vertices[i])
    volume +=
      (a[0] * (b[1] * c[2] - b[2] * c[1]) +
        a[1] * (b[2] * c[0] - b[0] * c[2]) +
        a[2] * (b[0] * c[1] - b[1] * c[0])) /
      6
    for (let axis = 0; axis < 3; axis++) {
      const u = (axis + 1) % 3,
        v = (axis + 2) % 3
      const x = b[u] * c[v] - b[v] * c[u],
        y = c[u] * a[v] - c[v] * a[u],
        z = a[u] * b[v] - a[v] * b[u]
      const det = x + y + z
      if (!det || x / det < -1e-12 || y / det < -1e-12 || z / det < -1e-12) continue
      const t = (x * a[axis] + y * b[axis] + z * c[axis]) / det
      const ray = hits[2 * axis + Number(t < 0)]
      if (Math.abs(t) > 0 && !ray.some((d) => Math.abs(d - Math.abs(t)) < 1e-10)) ray.push(Math.abs(t))
    }
  }
  if (!first || hits.some((ray) => ray.length !== 1 || Math.abs(ray[0] - 1) > spacing))
    throw Error('Missing or ambiguous axis hit ' + JSON.stringify(hits))
  if (!(volume > 0 && Math.abs(volume - solidVolume(solid)) < 1e-9)) throw Error('Volume mismatch')
  if (error > spacing) throw Error('Surface error at vertex ' + errorVertex)
  return {
    vertices: solid.vertices.length,
    triangles: solid.faces.length,
    spacing,
    error,
    errorVertex,
    volume,
    volumeError: Math.abs(volume - (4 * Math.PI) / 3),
    rays: hits.flat(),
    pin: JSON.parse(first),
  }
}

if (import.meta.main) {
  for (const h of [0.125, 0.0625]) {
    const result = openModelSource(sphereSource(h), workshopV3)
    if (!result.ok) throw new EngineFault(result.error)
    console.log(JSON.stringify(verifyUnitSphere(result.value.parts[0].solid, h)))
  }
}
