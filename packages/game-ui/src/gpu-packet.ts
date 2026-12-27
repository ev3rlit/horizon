import type { UIFrame, UIItem } from './frame.js'
import { coherent, facesEye, panelPoint, clipPoint, type WorldLayer } from './spatial.js'

export type SurfaceOptions = {
  /** Textures must be supplied by the host. The GPU does not follow asset URLs. */
  image?: (key: string) => ImageData | undefined
  dir?: 'ltr' | 'rtl'
  onLoss?: (reason: string) => void
}
export type Pixels = Pick<ImageData, 'data' | 'width' | 'height'>
export type Packet = {
  vertices: Float32Array
  commands: { start: number; count: number; image: Pixels }[]
  width: number
  height: number
  depth: Float32Array
}
export const stride = 16
const white: Pixels = { data: new Uint8ClampedArray([255, 255, 255, 255]), width: 1, height: 1 }
function paint(value: string) {
  if (!/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)) throw Error('ui.gpu.color')
  const hex = value.length < 6 ? [...value.slice(1)].map((c) => c + c).join('') : value.slice(1)
  return [0, 2, 4, 6].map((i) => parseInt(hex.slice(i, i + 2) || 'ff', 16) / 255)
}
function rasterText(item: UIItem, direction: 'rtl' | 'ltr' = 'ltr') {
  const { width, height, font, text, y, baseline } = item
  const canvas = new OffscreenCanvas(Math.ceil(width), Math.ceil(height))
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw Error('ui.gpu.glyphs')
  ctx.font = font ?? '16px sans-serif'
  ctx.fillStyle = '#ffffff'
  ctx.textBaseline = 'alphabetic'
  ctx.direction = direction
  ctx.fillText(text!, direction === 'rtl' ? width : 0, baseline === undefined ? height : baseline - y)
  return ctx.getImageData(0, 0, canvas.width, canvas.height)
}
const clearDepth = new Float32Array([0])
/** Emit UI triangles in reading order. Browser rasterization supplies only transparent glyph runs. */
export function packets(options: SurfaceOptions) {
  const runs = new Map<string, ImageData>()
  let glyphs = 0
  return {
    get glyphs() {
      return glyphs
    },
    clear() {
      runs.clear()
    },
    build(frame: UIFrame, layer?: WorldLayer): Packet {
      const data: number[] = []
      const commands: Packet['commands'] = []
      const world = layer && coherent(layer.view, layer.depth) && facesEye(layer.panel, layer.view.eye)
      const depth = world ? layer!.depth : undefined
      if (![frame.width, frame.height].every((v) => Number.isFinite(v) && v > 0))
        throw Error('ui.gpu.size')

      for (const item of !layer || world ? frame.items : []) {
        const { x, y, width: w, height: h } = item
        if (![x, y, w, h].every(Number.isFinite) || w < 0 || h < 0) throw Error('ui.gpu.bounds')
        if (!w || !h) continue
        const [left, top, width, height] = item.clip ?? [0, 0, frame.width, frame.height]
        if (![left, top, width, height].every(Number.isFinite) || width < 0 || height < 0)
          throw Error('ui.gpu.clip')
        const color = paint(item.color)
        const vertex = ([u, v]: readonly [number, number], ink: number[]) => {
          const clip = layer
            ? clipPoint(layer.view.sampled, panelPoint(layer.panel, u / frame.width, v / frame.height))
            : [(2 * u) / frame.width - 1, 1 - (2 * v) / frame.height, 1, 1]
          if (!clip.every(Number.isFinite)) throw Error('ui.gpu.vertex')
          data.push(
            ...clip,
            ...ink,
            (u - x) / w,
            (v - y) / h,
            u,
            v,
            Math.max(0, left),
            Math.max(0, top),
            Math.min(frame.width, left + width),
            Math.min(frame.height, top + height),
          )
        }
        const draw = (image: Pixels, tint: number[], points: readonly (readonly [number, number])[]) => {
          const start = data.length / stride
          for (let i = 2; i < points.length; i++) {
            vertex(points[0], tint)
            vertex(points[i - 1], tint)
            vertex(points[i], tint)
          }
          const count = data.length / stride - start
          const last = commands.at(-1)
          if (last?.image === image) last.count += count
          else if (count) commands.push({ start, count, image })
        }
        const quad = [
          [x, y],
          [x + w, y],
          [x + w, y + h],
          [x, y + h],
        ] as const
        if (item.kind === 'image') {
          const image = item.src && options.image?.(item.src)
          if (!image) throw Error('ui.gpu.image')
          draw(image, [1, 1, 1, 1], quad)
        } else if (item.kind === 'icon') {
          if (!item.points || item.points.length < 3) throw Error('ui.gpu.icon')
          draw(white, color, item.points)
        } else if (item.kind !== 'text') draw(white, color, quad)
        if (item.text) {
          const id = JSON.stringify([
            item.font,
            item.text,
            w,
            h,
            item.baseline === undefined ? null : item.baseline - y,
          ])
          let image = runs.get(id)
          if (!image) {
            image = rasterText(item, options.dir)
            glyphs++
            if (runs.size >= 256) runs.delete(runs.keys().next().value!)
            runs.set(id, image)
          }
          draw(image, item.kind === 'control' ? [1, 1, 1, 1] : color, quad)
        }
      }
      return {
        vertices: new Float32Array(data),
        commands,
        width: depth?.width ?? 1,
        height: depth?.height ?? 1,
        depth: depth?.values ?? clearDepth,
      }
    },
  }
}

export type Costs = {
  cpuSubmitMs: number
  deviceMs: number | null
  deviceStatus: string
  uploadBytes: number
  draws: number
}
export type DeviceCanvas = {
  adapter: string
  submit(packet: Packet): Promise<Costs>
  close(): void
}
