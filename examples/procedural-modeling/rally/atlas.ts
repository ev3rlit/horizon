import {
  projectModelSurface,
  type ArtifactInstance,
  type CornerUV,
  type Solid,
  type XYZ,
  type ModelArtifact,
} from '../../../packages/engine/src/modeling'
import { textureMips, type TextureData } from '../../../packages/rendering/src/host'
import { paint, textures } from './paint'
import type { Car } from './parts'

const size = 2048,
  pad = 8
type Island = { part: string; x: number; y: number; source: TextureData }
const corners = [0, 1, 2]
function triangle(item: ArtifactInstance, i: number): Solid {
  const { positions, indices, uvs, faces } = item.mesh
  if (!uvs || !faces[i]) throw Error('Missing textured face ' + item.id + ' ' + i)
  const ids = corners.map((k) => indices[3 * i + k])
  return {
    vertices: ids.map((j): XYZ => [positions[3 * j], positions[3 * j + 1], positions[3 * j + 2]]),
    faces: [
      {
        key: faces[i],
        vertices: corners,
        material: item.material,
        uv: ids.map((j): CornerUV => [uvs[2 * j], uvs[2 * j + 1]]),
      },
    ],
  }
}

function edge(a: CornerUV, b: CornerUV, p: CornerUV) {
  return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
}
function clamp(x: number, n: number) {
  return Math.min(n - 1, Math.max(0, x))
}

// The projection is per source triangle. Two neighbouring faces may share a
// sample on their common edge; their projected texture coordinates must agree.
function transfer(low: ArtifactInstance, high: ArtifactInstance, island: Island, atlas: Uint8Array) {
  const { source, x, y } = island
  const { width: w, height: h } = source
  const lookup = new Map(high.mesh.faces.map((key, i) => [JSON.stringify(key), i]))
  const owners = new Int32Array(w * h).fill(-1)
  let covered = 0
  for (let f = 0; f < low.mesh.indices.length / 3; f++) {
    const part = triangle(low, f),
      face = part.faces[0]
    const m = lookup.get(JSON.stringify(face.key))
    if (m === undefined) throw Error('Missing source face ' + low.id + ' ' + f)
    const src = triangle(high, m)
    const target = face.uv.map(([u, v]): CornerUV => [(x + u * w) / size, (y + v * h) / size])
    const us = face.uv.map((p) => p[0] * w),
      vs = face.uv.map((p) => p[1] * h)
    const pixels: number[] = [],
      samples: CornerUV[] = []
    const winding = Math.sign(edge(target[0], target[1], target[2]))
    if (!winding) throw Error('Degenerate chart ' + low.id + ' ' + f)
    for (let j = Math.max(0, Math.floor(Math.min(...vs))); j < Math.min(h, Math.max(...vs)); j++)
      for (let i = Math.max(0, Math.floor(Math.min(...us))); i < Math.min(w, Math.max(...us)); i++) {
        const p: CornerUV = [(x + i + 0.5) / size, (y + j + 0.5) / size]
        if (corners.some((k) => winding * edge(target[k], target[(k + 1) % 3], p) < -1e-15)) continue
        pixels.push(i + j * w)
        samples.push(p)
      }
    if (!samples.length) continue
    const result = projectModelSurface({ ...part, faces: [{ ...face, uv: target }] }, src, {
      face: face.key,
      sources: [{ key: src.faces[0].key }],
      distance: 0.0001,
      samples,
    })
    if (!result.ok) throw Error(low.id + ' ' + f + ' ' + result.error.code)
    for (const [j, hit] of result.value.hits.entries()) {
      if (!hit) throw Error('Missing transfer sample ' + low.id + ' ' + f)
      const [u, v] = hit.sourceUV
      const sourceIndex = clamp(Math.floor(u * w), w) + clamp(Math.floor(v * h), h) * w
      const at = pixels[j]
      if (owners[at] >= 0) {
        if (owners[at] !== sourceIndex) throw Error('Ambiguous transfer ' + low.id + ' ' + at)
        continue
      }
      owners[at] = sourceIndex
      covered++
    }
  }
  if (covered !== w * h) throw Error('Incomplete transfer ' + low.id + ' ' + covered + '/' + w * h)
  // Clamp to the nearest texel in this island only, including the four corners.
  for (let j = -pad; j < h + pad; j++)
    for (let i = -pad; i < w + pad; i++) {
      const src = owners[clamp(j, h) * w + clamp(i, w)]
      atlas.set(source.pixels.subarray(src * 4, src * 4 + 4), 4 * (x + i + (y + j) * size))
    }
  return covered
}

/** Offline transfer check for the two full-size door charts. Only the original
 * single texture is bound by the viewer; the atlas is a CPU verification target. */
export function bakeDoorAtlas(car: Car, target: ModelArtifact = car.artifact()) {
  const detailed = car.artifact()
  const texture: TextureData = {
    id: 'rallyTransfer',
    width: size,
    height: size,
    encoding: 'color',
    pixels: new Uint8Array(size * size * 4),
  }
  let x = pad,
    coverage = 0
  const islands: Island[] = []
  for (const part of ['LeftDoorNumber', 'RightDoorNumber']) {
    const low = target.instances.find((i) => i.id === part)
    const high = detailed.instances.find((i) => i.id === part)
    if (!low || !high || low.part !== high.part || low.material !== high.material)
      throw Error('Missing or incompatible chart ' + part)
    const id = paint(high, car.state).textures?.baseColor
    const source = textures().find((t) => t.id === id)
    if (
      !source ||
      source.encoding !== 'color' ||
      source.width % pad ||
      source.height % pad ||
      x + source.width + pad > size ||
      source.height + pad * 2 > size
    )
      throw Error('Invalid chart texture ' + part)
    const island = { part, x, y: pad, source }
    coverage += transfer(low, high, island, texture.pixels)
    islands.push(island)
    x += source.width + pad * 2
  }
  return { texture, islands, coverage }
}

/** Compare the entire filter footprint at each level with the same padded
 * texture filtered in isolation. Different ownership labels expose leakage even
 * where the two source edges have exactly the same RGB. */
export function verifyDoorMips({ texture, islands }: ReturnType<typeof bakeDoorAtlas>) {
  if (
    texture.width !== size ||
    texture.height !== size ||
    islands.length !== 2 ||
    islands[0].x !== pad ||
    islands[1].x !== islands[0].x + islands[0].source.width + 2 * pad ||
    islands.some((island) => island.y !== pad)
  )
    throw Error('Incomplete or misaligned atlas')
  const marked = texture.pixels.slice()
  const isolated = islands.map(({ part, x, y, source }, index) => {
    const width = source.width + 2 * pad,
      height = source.height + 2 * pad
    const pixels = new Uint8Array(width * height * 4)
    for (let j = 0; j < height; j++)
      for (let i = 0; i < width; i++) {
        const from = 4 * (clamp(i - pad, source.width) + source.width * clamp(j - pad, source.height))
        const at = 4 * (i + j * width)
        const dest = 4 * (x + i - pad + size * (y + j - pad))
        pixels.set(source.pixels.subarray(from, from + 4), at)
        if (marked[dest + 3] !== pixels[at + 3]) throw Error('Opacity mismatch ' + part)
        // Opacity has already been checked. Use alpha as an independent, linear label.
        marked[dest + 3] = pixels[at + 3] = (index + 1) * 105
      }
    return {
      part,
      x: x - pad,
      y: y - pad,
      levels: textureMips({ ...source, pixels, width, height }, width, height),
    }
  })
  const atlas = textureMips({ ...texture, pixels: marked }, size, size)
  return [0, 1, 2, 3].map((level) => {
    const image = atlas[level]
    const step = 2 ** level
    let tested = 0
    for (const { part, x, y, levels } of isolated) {
      const local = levels[level]
      for (let j = 0; j < local.height; j++)
        for (let i = 0; i < local.width; i++) {
          const dest = 4 * (x / step + i + image.width * (y / step + j))
          const src = 4 * (i + j * local.width)
          for (let c = 0; c < 4; c++)
            if (image.pixels[dest + c] !== local.pixels[src + c])
              throw Error('Mip contamination ' + part + ' ' + level + ' ' + i + ',' + j)
          tested++
        }
    }
    return { level, tested }
  })
}
