import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  aircon,
  linear,
  unitScale,
  type Coating,
} from '../../../examples/studio/polar-relay/reference/aircon'
import { add, scale, type Vec } from '../../../src/reference/math'
import {
  materials,
  transform,
  type Station,
} from '../../../examples/studio/polar-relay/reference/instances'
import { faceLabels } from '../../../examples/studio/polar-relay/reference/primary'
import { frame } from '../../../examples/studio/polar-relay/reference/station'
import type { Scene } from '../../../src/reference/scene'
import { sha256 } from '../record'

// Low byte = material + 1, upper byte = group. Zero inherits the vertex value.
function code(group: number, material: number) {
  if (group < 0 || group >= 256 || material < -1 || material >= 255)
    throw new RangeError('Invalid group or material for WebGL inspection')
  return group * 256 + material + 1
}

export function batches(s: Station) {
  const { names, labels } = faceLabels(s)
  // One float32 dictionary for mesh positions and placement axes. A 16-bit
  // reference contains three signs, an X/Z swap and an index. This shares mirrored
  // parts without quantising the thin members or rounding positions twice.
  const lookup = new Map<string, number>()
  const values: number[] = []
  function vector(v: Vec) {
    const xyz = v.map((value) => Math.abs(Math.fround(value)))
    const swap = xyz[0] > xyz[2]
    if (swap) xyz.reverse()
    const key = xyz.join(',')
    let id = lookup.get(key)
    if (id === undefined) {
      id = lookup.size
      if (id >= 4096) throw new RangeError('Vector table exceeds 12-bit index range')
      values.push(...xyz)
      lookup.set(key, id)
    }
    if (swap) id |= 4096
    for (let i = 0; i < 3; i++) if (v[i] < 0 || Object.is(v[i], -0)) id |= 8192 << i
    return id
  }
  function batch(name: string, mesh: Scene) {
    const shell = mesh === s.scene
    const direct = name === 'Exchanger'
    const indices: number[] = [],
      vertices: number[] = [],
      tags: number[] = [],
      origins: number[] = [],
      attributes: number[] = []
    const used = new Map<string, number>()
    function vertex(p: Vec, value: number) {
      // The condenser has few mirrored points. Inline its 20 μm fixed-point
      // coordinates, avoiding one RGB32F vector per unique cable or louvre.
      const position = direct
        ? p.map((v) => {
            const i = Math.round(v * unitScale) + 32768
            if (i < 0 || i > 65535 || (i - 32768) / unitScale !== v)
              throw new RangeError('Condenser position outside the authored grid')
            return i
          })
        : [vector(p)]
      const key = position.join(',') + '/' + value
      let index = used.get(key)
      if (index === undefined) {
        index = used.size
        if (index >= 65535) throw new Error('Batch exceeds 16-bit index range')
        vertices.push(...position)
        tags.push(value)
        used.set(key, index)
      }
      return index
    }
    for (const { id, a, b, c, material } of mesh.faces) {
      // Only the shell needs a group per vertex. On the condenser, two
      // nibbles select the box projection and the original material ID.
      const view = direct ? (aircon.projections[id] ?? 0) : 0
      if (direct && (view > 15 || material >= 15)) throw new RangeError('Condenser tag overflow')
      const attr = code(shell ? labels[id] : 0, material) | (view << 4)
      indices.push(vertex(a, attr), vertex(b, attr), vertex(c, attr))
    }
    if (shell) {
      origins.push(0, 0, 0)
      attributes.push(vector([1, 0, 0]), vector([0, 1, 0]), vector([0, 0, 1]), 0)
    } else
      for (const p of s.placements) {
        if (p.model !== name) continue
        origins.push(...p.p)
        // Imported hardware inherits its face finish, freeing this byte for wear.
        const tag = code(names.indexOf(p.tag), p.material)
        attributes.push(vector(p.u), vector(p.v), vector(p.w), direct ? tag | (p.wear ?? 0) : tag)
      }
    return {
      name,
      stride: direct ? 3 : 1,
      tags: shell ? Uint16Array.from(tags) : Uint8Array.from(tags),
      vertices: Uint16Array.from(vertices),
      indices: Uint16Array.from(indices),
      origins: Float32Array.from(origins),
      attributes: Uint16Array.from(attributes),
    }
  }
  const draws = [batch('Shell', s.scene), ...Object.entries(s.library).map(([k, v]) => batch(k, v))]
  const width = 64,
    height = Math.ceil(lookup.size / width)
  const vectors = new Float32Array(width * height * 3)
  vectors.set(values)
  return { draws, vectors, width, height, count: lookup.size }
}

// Keep the full-colour and normal maps in the offline assets. For the
// inspector, prefilter both finishes in linear light into one RGB565 texture.
export function condenserTexture({ size, rgba }: Coating) {
  const width = size / 2
  const data = new Uint16Array(width * width)
  function channel(i: number, peak: number) {
    const v =
      (linear[rgba[i]] +
        linear[rgba[i + 4]] +
        linear[rgba[i + 4 * size]] +
        linear[rgba[i + 4 * size + 4]]) *
      0.25
    return Math.round(peak * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055))
  }
  for (let y = 0; y < width; y++)
    for (let x = 0; x < width; x++) {
      const i = ((size - 2 * y - 2) * size + 2 * x) * 4
      data[y * width + x] = (channel(i, 31) << 11) | (channel(i + 1, 63) << 5) | channel(i + 2, 31)
    }
  // Restrict mips to reduce bleed between adjacent UV islands.
  const maxLevel = 2
  let bytes = data.byteLength
  for (let i = 1; i <= maxLevel; i++) bytes += data.byteLength / 4 ** i
  return {
    data,
    layout: { width, height: width, format: 'RGB565', maxLevel, uploadBytes: data.byteLength, bytes },
  }
}

export function geometryPage(station: Station, sceneHash: string, out: string) {
  const { draws, vectors, width, height, count } = batches(station)
  const bytes = (array: Float32Array | Uint16Array | Uint8Array) =>
    Buffer.from(array.buffer, array.byteOffset, array.byteLength)
  if (!station.coating) throw new Error('Expected condenser coating')
  const atlas = condenserTexture(station.coating)
  const stats = draws.map(({ name, stride, vertices, tags, indices, origins, attributes }) => ({
    name,
    stride,
    tagBytes: tags.BYTES_PER_ELEMENT,
    vertices: vertices.length / stride,
    triangles: indices.length / 3,
    instances: origins.length / 3,
    bytes:
      vertices.byteLength +
      tags.byteLength +
      indices.byteLength +
      origins.byteLength +
      attributes.byteLength,
  }))
  const buffers = stats.reduce((n, d) => n + d.bytes, 0)
  const layout = {
    scene: sceneHash,
    bytes: buffers + vectors.byteLength,
    buffers,
    coating: atlas.layout,
    vectors: { width, height, count, bytes: vectors.byteLength },
    // Same draws with float32 xyz + tag, uint16 indices and 3x4 + tag.
    matrixBytes: stats.reduce((n, d) => n + 16 * d.vertices + 6 * d.triangles + 52 * d.instances, 0),
    triangles: stats.reduce((n, d) => n + d.triangles * d.instances, 0),
    batches: stats,
  }
  if (layout.triangles !== station.triangles) throw new Error('Lost triangles in instance batches')
  // Approximate contact shade on the near wall and the landings from the
  // actual bounds of their mounted equipment. No second pass or shadow map.
  const mounts = station.placements
    .filter((item) => ['Exchanger', 'Winch', 'Hatch'].includes(item.model) && item.p[2] > -20)
    .map((item) => {
      const points = station.library[item.model].data.vertices.map((v) => transform(item, v))
      const [x, y, z] = [0, 1, 2].map((axis) => points.map((v) => v[axis]))
      return [
        [Math.min(...x), Math.min(...y), Math.min(...z)],
        [Math.max(...x), Math.max(...y), Math.max(...z)],
      ]
    })
  const payload = {
    ...frame,
    layout,
    camera: station.scene.data.camera,
    finishes: Object.fromEntries(materials.map((name, i) => [name, i + 1])),
    mounts,
    coating: { scale: unitScale, views: aircon.views, data: bytes(atlas.data).toString('base64') },
    // Only the strongest work lights cast a pool in the interactive study.
    // Signed power distinguishes downward fixtures from the wall lights.
    lamps: station.scene.lights
      .map(({ corner, u, v, normal, area, radiance }) => [
        ...add(corner, scale(add(u, v), 0.5)),
        area * radiance[0] * (normal[1] < -0.98 ? -1 : 1),
      ])
      .filter(([x, , , power]) => x < 0 && Math.abs(power) > 3),
    weather: readFileSync(new URL('weather.glsl', import.meta.url), 'utf8'),
    diffuseCount: station.scene.data.materials.length,
    palette: [...station.scene.data.materials, ...station.scene.lights.map((l) => l.radiance)],
    vectors: bytes(vectors).toString('base64'),
    // One aligned position stream and one contiguous tag stream share a buffer.
    meshes: draws.map(({ vertices, tags, indices, origins, attributes }) => [
      Buffer.concat([bytes(vertices), bytes(tags)]).toString('base64'),
      ...[indices, origins, attributes].map((v) => bytes(v).toString('base64')),
    ]),
  }
  const template = readFileSync(new URL('geometry.html', import.meta.url), 'utf8')
  const client = ['visibility.mjs', 'geometry.mjs']
    .map((file) => readFileSync(new URL(file, import.meta.url), 'utf8'))
    .join('\n')
  const page = template
    .replace('{{DATA}}', () => JSON.stringify(payload).replaceAll('<', '\\u003c'))
    .replace('{{SCRIPT}}', () => client)
  writeFileSync(join(out, 'geometry.html'), page)
  writeFileSync(
    join(out, 'geometry.json'),
    JSON.stringify({ ...layout, html: sha256(page) }, null, 2) + '\n',
  )
}
