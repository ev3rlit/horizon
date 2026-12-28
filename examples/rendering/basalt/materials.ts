import { coast, white } from './island'

// Poly Haven CC0 sources and checksums are in ../demos/sources.json and ../meadow/NOTICE.txt.
const scans = {
  stoneMap: new URL('../demos/scans/rock_face_diff_1k.jpg', import.meta.url),
  grainMap: new URL('../demos/scans/rock_face_nor_gl_1k.jpg', import.meta.url),
  soilMap: new URL('../demos/scans/rock_ground_02_diff_1k.jpg', import.meta.url),
  turfMap: new URL('../meadow/aerial_grass_rock_diff_2k.jpg', import.meta.url),
  laminaMap: new URL('../meadow/cuticle.webp', import.meta.url),
}
export const sizes = {
  stoneMap: 1024,
  grainMap: 1024,
  soilMap: 1024,
  turfMap: 2048,
  laminaMap: 2048,
  silkMap: 2048,
}
export const levels = 7
export type Materials = Record<keyof typeof sizes, Uint8Array[]>
function surface(size: number) {
  const c = document.createElement('canvas')
  c.width = c.height = size
  return c.getContext('2d', { willReadFrequently: true })!
}
function atlas() {
  // First row of the atlas is a single panicle, isolated from the stalk.
  // Lower rows are stands, sharing the palette and population of the mesh.
  const sheet = surface(sizes.silkMap)
  const cell = 512
  let seq = 0
  const random = () => white(++seq, 83, coast.seed)
  const signed = () => random() * 2 - 1
  const line = (
    x: number,
    y: number,
    cx: number,
    cy: number,
    tx: number,
    ty: number,
    width: number,
    colour: string,
  ) => {
    sheet.beginPath()
    sheet.moveTo(x, y)
    sheet.quadraticCurveTo(cx, cy, tx, ty)
    sheet.strokeStyle = colour
    sheet.lineWidth = width
    sheet.stroke()
  }
  // Compact, wind-combed, spreading and drooping heads have independent
  // branch angles and spine bends. The four atlases share the attachment.
  function plume(id: number) {
    const [spread, rake, arc, length, lift] = [
      [0.77, 0.32, 19, 1.13, 0.74],
      [0.91, 0.81, -58, 0.98, 0.85],
      [1.08, 0.48, 35, 0.94, 1.11],
      [0.93, 0.59, 66, 0.86, 1.37],
    ][id]
    const spine = (t: number) => 256 + arc * t * t
    line(256, 505, 256, 276, spine(1), 44, 3.4, '#c89656')
    for (let b = 0; b < 61; b++) {
      const t = random() ** (1.8 - rake),
        side = random() > rake ? 1 : -1
      const y = 499 - 345 * t
      const start = spine(t * 0.75)
      const tx = spine(0.19 + t * 0.78) + side * (24 + random() * 151) * spread * (1 - 0.62 * t)
      const ty = Math.max(36 + (b % 7) * 3, y - (75 + random() * 131) * length)
      const cx = start + side * random() * (24 + 41 * spread),
        cy = y - (y - ty) * lift
      const c = 133 + random() * 95
      line(start, y, cx, cy, tx, ty, 1.4, 'rgb(' + c + ',' + c * 0.72 + ',' + c * 0.43 + ')')
      for (let j = 0; j < 18; j++) {
        const u = 0.13 + 0.83 * random(),
          w = 1 - u
        const x = w * w * start + 2 * w * u * cx + u * u * tx,
          z = w * w * y + 2 * w * u * cy + u * u * ty
        const l = 9 + random() * 31
        const glow = Math.min(255, c + random() * 68)
        line(
          x,
          z,
          x + side * 4,
          z - l * 0.62,
          x + side * (l * 0.58 * spread + signed() * 19),
          z - l * length,
          1 + random() * 1.4,
          'rgb(' +
            glow +
            ',' +
            glow * (0.86 + random() * 0.12) +
            ',' +
            glow * (0.72 + random() * 0.22) +
            ')',
        )
      }
    }
  }
  for (let id = 0; id < 16; id++) {
    sheet.save()
    sheet.translate((id % 4) * cell, Math.floor(id / 4) * cell)
    sheet.beginPath()
    sheet.rect(5, 5, 502, 502)
    sheet.clip()
    if (id < 4) plume(id)
    else {
      for (let b = 0; b < 138; b++) {
        const start = 256 + signed() * 73,
          bend = signed() * 158
        const length = 115 + random() * 205
        const value = 59 + random() * 116
        sheet.beginPath()
        sheet.moveTo(start, 508)
        sheet.quadraticCurveTo(
          start + bend * 0.32,
          505 - length * 0.8,
          start + bend,
          505 - length + Math.abs(bend) * 0.53,
        )
        sheet.quadraticCurveTo(start + bend * 0.33 + 5, 505 - length * 0.8, start + 6, 508)
        sheet.fillStyle =
          'rgb(' + value + ',' + value * (0.69 + 0.21 * random()) + ',' + value * 0.34 + ')'
        sheet.fill()
      }
      for (let s = 0; s < coast.shoots; s++) {
        const root = 256 + signed() * 63,
          tip = root + signed() * 77,
          top = 115 + random() * 117
        line(root, 504, root, 315, tip, top, 1.8, '#ba864b')
        sheet.save()
        sheet.translate(tip, top + 3)
        sheet.rotate(signed() * 0.52)
        sheet.drawImage(sheet.canvas, (s % 4) * cell, 0, cell, cell, -18, -101, 36, 103)
        sheet.restore()
      }
    }
    sheet.restore()
  }
  return sheet
}
function mipmaps(sheet: CanvasRenderingContext2D, cutout = false) {
  const result: Uint8Array[] = []
  for (let m = 0; m < levels; m++) {
    const size = sheet.canvas.width
    const pixels = sheet.getImageData(0, 0, size, size).data
    if (cutout)
      for (let k = 0; k < pixels.length; k += 4) {
        const a = pixels[k + 3] / 255
        pixels[k] *= a
        pixels[k + 1] *= a
        pixels[k + 2] *= a
      }
    result.push(new Uint8Array(pixels.buffer))
    if (m + 1 < levels) {
      const next = surface(size / 2)
      next.drawImage(sheet.canvas, 0, 0, size / 2, size / 2)
      sheet = next
    }
  }
  return result
}
export async function materials(): Promise<Materials> {
  const textures = {} as Materials
  await Promise.all(
    (Object.keys(scans) as (keyof typeof scans)[]).map(async (id) => {
      const image = new Image()
      image.src = scans[id].href
      await image.decode()
      const s = surface(sizes[id])
      s.drawImage(image, 0, 0)
      textures[id] = mipmaps(s)
    }),
  )
  textures.silkMap = mipmaps(atlas(), true)
  return textures
}
