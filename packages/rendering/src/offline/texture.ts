import { fail } from '../ir/fault'
import { textureMips } from '../scene/images'
import type { TextureData } from '../scene/types'
import type { Hit, RenderWorld, Surface } from './types'

const white = Object.freeze([1, 1, 1, 1])
const srgb = Float64Array.from({ length: 256 }, (_, code) => {
  const c = code / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
})

type Mips = ReturnType<typeof textureMips>
type Role = 'baseColor' | 'metallicRoughness' | 'emissive'

// A frozen frame owns its texture bytes. Share the raster mip chain across its surfaces,
// and let all levels go with the snapshot. Magnification only needs the original bytes.
const chains = new WeakMap<TextureData, Mips>()

function bilinear(image: Mips[number], color: boolean, [u, v]: Hit['uv']) {
  const { width, height, pixels } = image
  const x = Math.max(0, Math.min(width - 1, u * width - 0.5))
  const y = Math.max(0, Math.min(height - 1, v * height - 0.5))
  const x0 = Math.floor(x),
    y0 = Math.floor(y),
    tx = x - x0,
    ty = y - y0
  const first = 4 * (y0 * width + x0)
  const right = x0 + 1 < width ? 4 : 0
  const down = y0 + 1 < height ? 4 * width : 0
  const rgba = Array<number>(4)
  for (let c = 0; c < 4; c++) {
    const at = first + c
    const a = pixels[at],
      b = pixels[at + right],
      d = pixels[at + down],
      e = pixels[at + down + right]
    if (color && c < 3) {
      rgba[c] = (srgb[a] * (1 - tx) + srgb[b] * tx) * (1 - ty) + (srgb[d] * (1 - tx) + srgb[e] * tx) * ty
    } else {
      rgba[c] = ((a * (1 - tx) + b * tx) * (1 - ty) + (d * (1 - tx) + e * tx) * ty) / 255
    }
  }
  return rgba
}

function sampler(tex: TextureData) {
  const color = tex.encoding === 'color'
  const extent = Math.max(tex.width, tex.height)
  const last = Math.floor(Math.log2(extent))
  let levels: Mips | undefined
  return (uv: Hit['uv'], widthUV: number) => {
    const lod = Number.isFinite(widthUV)
      ? Math.min(last, Math.log2(Math.max(1, widthUV * extent)))
      : last
    if (lod === 0) return bilinear(tex, color, uv)
    if (!levels) {
      levels = chains.get(tex)
      if (!levels) {
        levels = textureMips(tex, tex.width, tex.height)
        chains.set(tex, levels)
      }
    }
    const i = Math.floor(lod),
      t = lod - i
    const a = bilinear(levels[i], color, uv)
    if (t > 0) {
      const b = bilinear(levels[i + 1], color, uv)
      for (let c = 0; c < 4; c++) a[c] += (b[c] - a[c]) * t
    }
    return a
  }
}

/** Clamp to texel centres, then blend two levels in linear light. Width is a UV span. */
export function textureSampler(world: RenderWorld, s: Surface) {
  for (const key of Object.keys(s.textures ?? {})) {
    if (key !== 'baseColor' && key !== 'metallicRoughness' && key !== 'emissive')
      fail('op.unsupported', ['surfaces', s.id, 'textures', key], 'Unsupported texture role')
  }
  const read = (role: Role) => {
    const id = s.textures?.[role]
    if (id === undefined) return () => white
    const tex = world.textures.find((t) => t.id === id)
    if (
      !tex ||
      !Number.isSafeInteger(tex.width) ||
      !Number.isSafeInteger(tex.height) ||
      tex.width < 1 ||
      tex.height < 1 ||
      tex.pixels.length !== tex.width * tex.height * 4
    )
      fail('asset.missing', ['surfaces', s.id, 'textures', role], 'Expected a complete RGBA texture', {
        id,
      })
    return sampler(tex)
  }
  const base = read('baseColor'),
    params = read('metallicRoughness'),
    emission = read('emissive')
  return (uv: Hit['uv'], widthUV: number) => ({
    base: base(uv, widthUV),
    params: params(uv, widthUV),
    emission: emission(uv, widthUV),
  })
}
