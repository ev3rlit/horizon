import { bladesIn, clumpTemplate, grassyIslands, perClump } from './tillers'
import { spray, type Node } from './spray'
import { sequence } from './planting'

// Bake the silhouettes once. Each cell contains one clump, never the field.
// The shader bends the top independently and derives moisture and exposure at the root.
export function herbarium(seed: number, c = document.createElement('canvas')) {
  const patterns = new Float32Array(clumpTemplate * 12)
  const size = 512
  let brush: ReturnType<typeof spray> | undefined
  c.width = c.height = 4 * size
  const ctx = c.getContext('2d')!
  const random = sequence(seed)
  const vary = (x: number) => (random() * 2 - 1) * x
  type Ink = number[]
  const rgb = (ink: Ink, k = 1) =>
    'rgb(' + ink.map((v) => Math.max(0, Math.round(v * k))).join(',') + ')'
  const stroke = (x: number, y: number, xx: number, yy: number, thickness: number, color: string) => {
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(xx, yy)
    ctx.lineWidth = thickness
    ctx.strokeStyle = color
    ctx.stroke()
  }
  function leaf(
    x: number,
    y: number,
    a: number,
    length: number,
    width: number,
    tint: Ink,
    shine: number,
    depth?: number,
    pinna = false,
  ) {
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(a)
    const bend = vary(length * 0.2)
    if (depth !== undefined) brush!.leaf(x, y, depth, a, length, width, bend, tint, shine, pinna)
    for (const dir of [-1, 1]) {
      ctx.beginPath()
      ctx.moveTo(0, 0)
      ctx.bezierCurveTo(
        width * dir * 0.92,
        -length * 0.15,
        width * dir + bend,
        -length * 0.66,
        bend,
        -length,
      )
      ctx.quadraticCurveTo(bend * 0.5, -length * 0.4, 0, 0)
      ctx.fillStyle = rgb(tint, shine * (dir === -1 ? 1.2 : 0.83))
      ctx.fill()
    }
    stroke(0, 0, bend * 0.75, -length * 0.76, 0.81, rgb(tint, shine * 1.38))
    ctx.restore()
  }
  function shoot(x: number, y: number, height: number, dx: number, woody: boolean) {
    const color = woody ? [106, 113, 35] : [96, 116, 42]
    const bend = vary(38)
    const stem = woody ? [128, 85, 43] : [159, 142, 62]
    const rootDepth = brush!.depth(183),
      lean = brush!.depth(156)
    const path: Node[] = [[x, y, rootDepth, woody ? 5 : 2.86, 0.42]]
    let xx = x,
      yy = y
    for (let j = 1; j <= 13; j++) {
      const t = j / 13
      const px = x + t * dx + bend * t * t,
        py = y - t * height
      stroke(xx, yy, px, py, (woody ? 3.8 : 2.2) * (1.3 - t), rgb(stem, 0.42 + t * 0.62))
      const z = rootDepth + t * lean
      path.push([px, py, z, (woody ? 3.8 : 2.2) * (1.3 - t), 0.42 + t * 0.62])
      xx = px
      yy = py
      const dir = j % 2 ? 1 : -1
      const a = dir * (0.38 + random() * 1.42)
      if (woody && j % 3 === 0) {
        const wid = dir * (25 + random() * 50)
        const len = height * 0.23
        stroke(px, py, px + wid, py - len, 1.45, rgb(stem))
        const reach = brush!.depth(105)
        const offshoot: Node[] = [[px, py, z, 1.77, 0.72]]
        for (let k = 1; k <= 7; k++) {
          const zz = z + (reach * k) / 7
          offshoot.push([px + (wid * k) / 7, py - (len * k) / 7, zz, 1.77 - 0.13 * k, 0.72 + 0.033 * k])
          leaf(
            px + (wid * k) / 7,
            py - (len * k) / 7,
            a + (k % 2 ? -0.7 : 0.7),
            16 + random() * 23,
            6 + random() * 7,
            color,
            (0.36 + t * 0.74) * (0.51 + random() * 0.92),
            zz,
          )
        }
        brush!.spine(offshoot, stem, false)
      }
      leaf(
        px,
        py,
        a,
        18 + random() * (woody ? 31 : 49),
        woody ? 11 : 15,
        color,
        (0.3 + t * 0.71) * (0.4 + random() * 1.1),
        z,
      )
    }
    brush!.spine(path, stem)
    if (!woody)
      for (let i = 0; i < 18; i++) {
        const cx = xx + vary(20),
          cy = yy - 13 + vary(8)
        stroke(xx, yy, cx, cy, 0.88, '#969033')
        const shine = 0.76 + random() * 0.36
        const size = 2 + random() * 2
        brush!.floret(path.at(-1)!, cx, cy, size, shine)
        ctx.fillStyle = rgb([239, 190, 61], shine)
        ctx.beginPath()
        ctx.ellipse(cx, cy, size, 2, 0, 0, 6.29)
        ctx.fill()
      }
  }
  function bracken() {
    const color = [122, 136, 58]
    for (let j = 0; j < 11; j++) {
      const angle = 2.39996 * j
      const r = 104 + random() * 162
      const dx = Math.sin(angle) * r,
        h = (0.52 + random() * 0.48) * 366
      const x = 256 + vary(28)
      const point = (t: number) =>
        [x + dx * t, 508 - h * t * (1.6 - 0.69 * t) - 28 * t * Math.cos(angle)] as const
      const shade = 0.52 + random() * 0.62
      const dir = dx < 0 ? -1 : 1
      const path: Node[] = [[x, 508, 0, 3.2, 0.4 * shade]]
      for (let i = 1; i <= 23; i++) {
        const t = i / 23
        const [a, b] = point(t),
          [u, v] = point((i - 1) / 23)
        stroke(a, b, u, v, 3.2 - 2.4 * t, rgb([156, 155, 74], shade * (0.4 + 0.68 * t)))
        const z = t * r * Math.cos(angle)
        path.push([a, b, z, 3.2 - 2.4 * t, shade * (0.4 + 0.68 * t)])
        if (i < 5) continue
        const slope = Math.atan2(a - u, v - b)
        const len = (15 + random() * 8 + 43 * Math.sin((t - 0.16) * 3.74)) * (1 - 0.32 * t)
        for (const side of [-1, 1]) {
          const phi = slope + side * (0.83 + vary(0.13)) + dir * 0.06
          const light = (0.47 + 0.74 * t) * (0.89 + side * 0.13) * shade
          leaf(a, b, phi, len, 5 + random() * 4, color, light, z, true)
          for (let n = 1; n < 7; n++) {
            const d = n / 7
            const xx = a + Math.sin(phi) * len * d,
              yy = b - Math.cos(phi) * len * d
            for (const side2 of [-1, 1])
              leaf(
                xx,
                yy,
                phi + side2 * 0.81,
                9 + 7 * (1 - d),
                2.9,
                color,
                light * (0.82 + random() * 0.42),
              )
          }
        }
      }
      brush!.spine(path, [156, 155, 74])
    }
  }
  for (let id = 0; id < 16; id++) {
    brush = id >= grassyIslands ? spray(patterns, id, size, seed) : undefined
    ctx.save()
    ctx.translate(size * (id % 4), size * Math.floor(id / 4))
    ctx.beginPath()
    ctx.rect(1, 1, 510, 510)
    ctx.clip()
    const hay = id >= 4 && id < 8
    const wide = id >= 8 && id < 10
    const forbs = id >= 10
    const stems = bladesIn(id)
    for (let i = 0; i < stems; i++) {
      const x = 256 + vary(116),
        y = 501 + vary(13)
      const angle = (x - 256) * 0.59 + vary(126) + ((id % 4) - 1) * 13
      const ripe = hay || random() < 0.14,
        head = random() < (hay ? 0.012 : 0.004)
      const h = (head ? 368 + vary(78) : 165 + vary(99) + random() * 117) * (forbs ? 0.5 : 1)
      const bend = angle * 0.64 + vary(40)
      const tipX = x + angle,
        tipY = y - h + Math.abs(angle) * 0.27
      const midX = x + angle * 0.41 - bend * 0.57,
        midY = y - h * (head ? 0.54 : 0.78 + random() * 0.25)
      const pale = ripe ? [180, 151, 89] : wide ? [132, 145, 55] : [115, 124, 62]
      const v = (0.38 + random() * 0.84) * (0.75 + Math.min(1, h / 410) * 0.33)
      const w = head ? 2.14 + random() * 0.97 : (wide ? 5 : 1.5) + random() * (wide ? 8 : 4)
      {
        const tile = ripe ? 5 + ((i + id) % 3) : (3 * i + id) % 5
        patterns.set(
          [
            x / size,
            1 - y / size,
            midX / size,
            1 - midY / size,
            tipX / size,
            1 - tipY / size,
            w / size,
            tile,
            (pale[0] * v) / 255,
            (pale[1] * v) / 255,
            (pale[2] * v) / 255,
            0, // Normalised seed head length, filled from the painted specimen below.
          ],
          12 * (id * perClump + i),
        )
      }
      const shade = ctx.createLinearGradient(x, y, tipX, tipY)
      shade.addColorStop(0, '#221f13')
      shade.addColorStop(0.47, rgb(pale, 0.42 * v))
      shade.addColorStop(0.88, rgb(pale, 0.94 * v))
      shade.addColorStop(1, rgb(pale, v * 1.19))
      ctx.beginPath()
      ctx.moveTo(x - w * 0.5, y)
      ctx.quadraticCurveTo(midX - w * 0.48, midY, tipX, tipY)
      ctx.quadraticCurveTo(midX + w, midY, x + w * 0.5, y)
      ctx.fillStyle = shade
      ctx.fill()
      if (head) {
        const theta = Math.atan2(tipX - midX, midY - tipY)
        ctx.save()
        ctx.translate(tipX, tipY)
        ctx.rotate(theta)
        const length = 12 + random() * 33
        patterns[12 * (id * perClump + i) + 11] = length / size
        const tint = ripe ? [231, 186, 113] : [182, 164, 91]
        stroke(0, 3, 0, -length, 1.08, rgb(tint, v))
        for (let k = 0; k < 16; k++) {
          const at = k / 16,
            s = k % 2 ? 1 : -1,
            dx = s * (1 + random() * (1 - at) * (id % 2 ? 11 : 4))
          const glint = (0.61 + random() * 0.53) * v
          stroke(0, -length * at, dx, -length * at - 7, 1.62, rgb(tint, glint))
          stroke(dx, -length * at - 7, dx + s * 3, -length * at - 17, 0.52, rgb(tint, glint * 1.25))
        }
        ctx.restore()
      }
    }
    if (id >= 10 && id < 14)
      for (let j = 0; j < 10; j++) {
        const wood = id >= 12
        shoot(256 + vary(67), 503, 245 + vary(136), vary(106), wood)
      }
    if (id === 14) bracken()
    if (id === 15)
      for (let j = 0; j < 63; j++) {
        leaf(
          256 + vary(131),
          499 + vary(20),
          vary(1.66),
          54 + random() * 160,
          9 + random() * 19,
          j % 3 ? [154, 103, 47] : [106, 91, 37],
          0.32 + random() * 0.84,
          brush!.depth(273),
        )
      }
    brush?.finish()
    ctx.restore()
  }
  return { canvas: c, patterns }
}

// Premultiply *after* canvas filtering. Otherwise transparent texels introduce
// a dark fringe where the hardware interpolates between the mip levels.
export function cutout(canvas: HTMLCanvasElement, levels: number) {
  const mips: Uint8Array[] = []
  let source = canvas
  for (let mip = 0; mip < levels; mip++) {
    const { width, height } = source
    const { data } = source.getContext('2d')!.getImageData(0, 0, width, height)
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3] / 255
      data[i] *= a
      data[i + 1] *= a
      data[i + 2] *= a
    }
    mips.push(new Uint8Array(data.buffer))
    if (mip + 1 === levels) break
    const c = document.createElement('canvas')
    c.width = width / 2
    c.height = height / 2
    c.getContext('2d')!.drawImage(source, 0, 0, c.width, c.height)
    source = c
  }
  return mips
}
