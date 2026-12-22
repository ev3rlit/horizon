import { type Brush, dry, grain, ink, layer, line, local, paper, shape, spot } from './brush'

export function moon(c: Brush, x: number, y: number, r: number) {
  const rnd = grain(109)
  c.save()
  c.translate(x, y)
  const wash = c.createLinearGradient(0, -r, 0, r)
  wash.addColorStop(0, '#a22e20')
  wash.addColorStop(0.54, '#c5462f')
  wash.addColorStop(1, '#e7754b')
  c.beginPath()
  for (let j = 0; j < 400; j++) {
    const a = (j * Math.PI) / 200
    const u = r * (0.995 + rnd() * 0.009)
    c.lineTo(u * Math.cos(a), u * Math.sin(a))
  }
  c.closePath()
  c.fillStyle = wash
  c.fill()
  c.clip()
  paper(c, 2 * r, 2 * r, 134, 1.4)
  for (let j = 0; j < 470; j++) {
    const u = (2 * rnd() - 1) * r,
      v = (2 * rnd() - 1) * r
    line(
      c,
      u,
      v,
      u + r * rnd() * 0.26,
      v - 0.9,
      0.2 + 1.1 * rnd(),
      j % 3 === 0 ? '#f6b17a2a' : '#64121b16',
    )
  }
  c.restore()
}
export function pineTree(c: Brush, x: number, y: number, s: number, seed: number, color = ink) {
  const rnd = grain(seed)
  local(
    c,
    x,
    y,
    () => {
      c.save()
      if (seed % 2) c.scale(-1, 1)
      shape(c, 'M-6 2Q6 -26 -3 -43L4 -69L5 -98L8 -68L2 -44Q10 -18 5 2Z', color)
      for (let i = 0; i < 13; i++) {
        const k = i / 13,
          dir = i % 2 ? -1 : 1
        const X = (6 + (1 - k) * (24 + 22 * rnd())) * dir
        const Y = -28 - 66 * k - 7 * rnd()
        dry(c, 5 * k, Y + 11, X, Y, 1 + 1.7 * (1 - k), color, i + 13)
        for (let j = 0; j < 19; j++) {
          const u = (rnd() - 0.5) * (1 - 0.5 * k)
          spot(
            c,
            X + u * 39,
            Y + 4 * rnd() + Math.abs(u) * 12,
            rnd() * 6 + 1,
            1 + rnd() * 2,
            color,
            u * 0.8,
          )
          line(c, X + u * 30, Y, X + u * 41, Y - 4 - rnd() * 6, 0.4 + rnd(), color)
        }
      }
      c.restore()
    },
    s,
  )
}
export function ridge(
  c: Brush,
  w: number,
  h: number,
  base: number,
  amp: number,
  offset: number,
  shade: string,
  seed: number,
  trees = 0,
) {
  const rnd = grain(seed)
  const points: number[] = []
  let drift = 0
  c.beginPath()
  c.moveTo(-40, h + 100)
  for (let x = -36; x <= w + 40; x += 3) {
    drift = (drift + (rnd() - 0.5) * 9) * 0.96
    const t = x / w + offset
    const y =
      base -
      amp *
        (0.54 * Math.abs(Math.sin(8 * t + 1.2)) ** 3 +
          0.34 * Math.abs(Math.sin(t * 15.37)) ** 6 +
          0.29 * Math.abs(Math.sin(21 * t)) ** 9) +
      drift
    points.push(y)
    c.lineTo(x, y)
  }
  c.lineTo(w + 40, h + 100)
  c.closePath()
  const stain = c.createLinearGradient(0, base - amp, 0, base + amp * 0.55)
  stain.addColorStop(0, shade)
  stain.addColorStop(0.6, shade + 'ad')
  stain.addColorStop(1, shade + '00')
  c.fillStyle = stain
  c.fill()
  c.save()
  c.clip()
  for (let i = 0; i < points.length; i++) {
    const x = i * 3 - 36,
      y = points[i]
    if (rnd() < 0.7)
      line(c, x, y, x - 11 - rnd() * 36, y + 20 + rnd() * amp * 0.4, 0.6 + rnd() * 5, shade + '22')
    if (rnd() < 0.2) line(c, x, y + 2, x + 25, y + 15 + rnd() * 80, 2 + rnd() * 4, '#f7ead010')
    if (rnd() < 0.32) spot(c, x, y, rnd() * 11, rnd() * 9, shade + '35')
  }
  c.restore()
  for (let i = 0; i < trees; i++) {
    const j = Math.floor(rnd() * points.length)
    pineTree(c, j * 3 - 36, points[j] + 8, 0.1 + rnd() * 0.35, seed + j, shade + 'a6')
  }
}
export function reeds(c: Brush, x: number, y: number, s: number) {
  const rnd = grain(937)
  local(
    c,
    x,
    y,
    () => {
      for (let j = 0; j < 38; j++) {
        const u = rnd() * 230 - 115,
          v = -rnd() * 88 - 32
        const r = rnd() * 1.3 + 0.5
        c.beginPath()
        c.moveTo(u, 6)
        c.quadraticCurveTo(u + 3, v * 0.69, u + 25, v)
        c.quadraticCurveTo(u + 5 - r, v * 0.68, u, 6)
        c.fillStyle = j % 2 ? '#192d2b' : '#425c503d'
        c.fill()
        if (j % 4 === 1) spot(c, u + 24, v, 3, 17, '#1e3732', 0.52)
      }
    },
    s,
  )
}
// The moon sits behind the mountains. Keep the detailed, translucent ink
// wash at viewport size while changing only the sky between pages.
export function scroll(w: number, h: number, hills: HTMLCanvasElement, opening = false) {
  const c = layer(w, h)
  const color = c.createLinearGradient(0, 0, 0, h)
  color.addColorStop(0, '#e3d2ae')
  color.addColorStop(0.46, '#f2e7cd')
  color.addColorStop(1, '#decc9e')
  c.fillStyle = color
  c.fillRect(0, 0, w, h)
  const d = Math.min(w, h)
  moon(c, opening ? w * 0.68 : w * 0.1, opening ? h * 0.29 : h * 0.24, d * (opening ? 0.224 : 0.117))
  c.drawImage(hills, 0, 0)
  return c.canvas
}
export function mountains(w: number, h: number) {
  const c = layer(w, h)
  const rnd = grain(93)
  const d = Math.min(w, h)
  ridge(c, w, h, h * 0.51, h * 0.34, 0.485, '#9a9c80', 17)
  ridge(c, w, h, h * 0.64, h * 0.4, 0.631, '#54786f', 40, 28)
  ridge(c, w, h, h * 0.75, h * 0.42, 0.324, '#315854', 31, 33)
  for (let i = 0; i < 420; i++) {
    const a = rnd() * w,
      b = h * (0.67 + 0.34 * rnd())
    line(
      c,
      a,
      b,
      a + 9 + rnd() * 133,
      b - rnd() * 0.8,
      rnd() * 1.3 + 0.25,
      i % 2 ? '#fff5d46c' : '#27575321',
    )
  }
  for (let i = 0; i < 24; i++) {
    const a = rnd() * w,
      b = h * (0.35 + rnd() * 0.35)
    spot(c, a, b, rnd() * w * 0.21, rnd() * 5 + 1, '#fbf2d633', -0.025)
  }
  c.save()
  for (let flip = 0; flip < 2; flip++) {
    if (flip) (c.translate(w, 0), c.scale(-1, 1))
    local(
      c,
      0,
      h,
      () => {
        shape(c, 'M-15 -249L80 -213L91 -170L139 -144L149 -105L213 -84L241 -42L381 8L-10 12Z', '#29413b')
        shape(
          c,
          'M-9 -246L72 -208L32 -210L79 -183L17 -187L62 -158L126 -143L83 -140L155 -103L176 -83L113 -94L193 -67L162 -75L229 -29L284 -14L383 7H-7Z',
          '#152c2b',
        )
        pineTree(c, 54, -175, 1.72, 34)
        pineTree(c, 118, -105, 1.2, 37)
        pineTree(c, 181, -68, 0.8, 4)
        reeds(c, 273, 3, 0.72)
      },
      Math.min(0.95, d / 1000),
    )
  }
  c.restore()
  paper(c, w, h, 192)
  return c.canvas
}
