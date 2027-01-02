import { elevation, finishes } from './architecture'
import { key, random, type Block } from './district'
import { fade, rect, rgb, type Pen } from './paint'

// Fix the interior to the building and pane. Changes in the street or sky
// cannot move the partitions or redraw the occupancy of a floor.
export function rooms(b: Block, side: boolean) {
  const seed = key(b.id + (side ? '.return' : '.front'))
  const curtain = b.style === 'lattice',
    hotel = b.style === 'hotel',
    office = b.style === 'ivory'
  const glass = curtain || ['black', 'glass', 'ribs', 'ribbon', 'ice', 'neon', 'bands'].includes(b.style)
  const cool = ['#a6d9ff', '#a6eaff', '#e8f6ff', '#b6dffc', '#c8fff5', '#f6ffff']
  const warm = ['#ffd595', '#ffb666', '#ffe1b5', '#ffa564']
  return (story: number) => {
    const row = random(seed ^ Math.imul(story + 1, 0x9e3779b1))
    const amber =
      b.style === 'amber' || (office && story === 0) || row() < (hotel ? 0.46 : curtain ? 0.22 : 0.19)
    const fixtures = amber ? warm : cool
    const fixture = row()
    const tone =
      curtain && !amber
        ? fixture < 0.6
          ? '#e6f3f3'
          : '#cbedff'
        : fixtures[Math.floor(fixture * fixtures.length)]
    const shade = row()
    const factor = curtain
      ? 0.78 + 0.25 * row()
      : office && story > 0
        ? 0.62 + 0.36 * row()
        : 0.81 + row() * 0.32
    return (
      p: Pen,
      i: number,
      x: number,
      y: number,
      w: number,
      h: number,
      on: boolean,
      power: number,
    ) => {
      const r = random(seed ^ Math.imul(i + 1, 0x85ebca6b) ^ Math.imul(story + 1, 0xc2b2ae35))
      const shadeHeight = shade < 0.31 ? r() * 0.76 : r() ** 3 * 0.49
      const c = r() < 0.12 ? (r() < 0.5 ? '#ffe3b3' : '#a2efff') : tone
      const surround = curtain ? 0.18 : glass ? 0.11 : 0.19
      if (!on && !curtain) {
        const reflected = r() * (office ? 0.36 : glass ? 0.19 : 0.23)
        rect(p, x, y, w, h, rgb(14 + reflected * 69, 20 + reflected * 123, 28 + reflected * 150, 0.93))
        if (r() < 0.32)
          rect(
            p,
            x + w * 0.05,
            y + h * r() * 0.4,
            w * (0.16 + 0.8 * r()),
            h * 0.53,
            rgb(117, 190, 218, r() * 0.38),
          )
        if (r() < 0.064)
          rect(p, x + r() * w * 0.72, y + h * 0.64, w * 0.23, 0.72, r() < 0.8 ? '#7eb7d4' : '#f9b66e')
      } else {
        const brightness = on ? Math.min(1, power * factor * (side ? 0.85 : 1)) : 0.32 + r() * 0.24
        p.globalAlpha = brightness
        rect(p, x, y, w, h, c)
        // Ceiling strips, a desk-height band, and occasional screens, venetian
        // blinds or the dark edge of a partition break the continuous light.
        if (h > 1.8) {
          rect(
            p,
            x,
            y + h * 0.53,
            w,
            h * 0.47,
            curtain ? '#10263947' : r() < 0.5 ? '#0a294357' : '#06172587',
          )
          rect(
            p,
            x + w * 0.05,
            y + h * (0.04 + 0.19 * r()),
            w * (0.42 + 0.53 * r()),
            0.54 + h * 0.12,
            amber ? '#fff7da' : '#ffffff',
          )
          if (r() < 0.67)
            rect(
              p,
              x + w * r() * 0.62,
              y + h * (0.37 + 0.18 * r()),
              w * (0.12 + 0.23 * r()),
              h * 0.44,
              '#0a1b2eab',
            )
          if (r() < 0.26)
            rect(p, x + w * 0.53, y + h * 0.53, w * 0.24, h * 0.27, r() < 0.22 ? '#f5a89d' : '#c3f9ff')
          if (shadeHeight > 0.16) {
            rect(p, x, y, w, h * shadeHeight, rgb(32, 49, 62, 0.29 + 0.57 * r()))
            rect(p, x, y + h * shadeHeight, w, 0.5, '#0d1929c7')
          }
          if (r() < 0.24) rect(p, x + w * 0.48, y, 0.55, h, '#152231cb')
        }
        p.globalAlpha = 1
      }
      rect(p, x, y, w, 0.48, '#020e1f60')
      if (w >= 3.2) {
        rect(p, x + w - 0.48, y, 0.48, h, rgb(5, 19, 28, 0.34 + 0.51 * r()))
        rect(p, x, y + h - 0.38, w, 0.38, rgb(181, 209, 226, surround + 0.22 * r()))
      }
    }
  }
}

export function cladding(p: Pen, b: Block, w: number, h: number, stone: boolean, side: boolean) {
  const seed = random(key(b.id) + (side ? 241 : 678))
  const { finish } = elevation(b)
  const [body, highlight, recess] = finishes[finish]
  const pitch = b.step
  const pigment =
    b.style === 'lattice' ? 0.08 : b.style === 'core' ? 0.47 : b.id.startsWith('infill') ? 0.4 : 0.22
  rect(
    p,
    0,
    0,
    w,
    h,
    fade(
      p,
      [0, 0],
      [w, 0],
      recess + '42',
      body +
        Math.round(pigment * 255)
          .toString(16)
          .padStart(2, '0'),
      body + '26',
    ),
  )
  if (finish === 'terracotta' || finish === 'limestone' || finish === 'precast') {
    const scale = finish === 'terracotta' ? pitch * 0.13 : pitch * 0.52
    for (let j = 0; j * scale < h; j++) {
      const y = j * scale
      rect(p, 0, y, w, 0.46, recess + '87')
      for (let x = (j % 2) * scale * 1.14; x < w; x += scale * 2.28)
        rect(p, x, y, 0.43, scale, highlight + '4a')
    }
  }
  if (finish === 'zinc' || finish === 'bronze') {
    for (let x = 0; x < w; x += 1.55) {
      rect(p, x, 0, 0.59, h, highlight + '40')
      rect(p, x + 0.62, 0, 0.44, h, recess + '9f')
    }
  }
  if (finish === 'mirrored' || finish === 'smoke') {
    for (let j = 0; j < 4; j++) {
      const x = seed() * w,
        span = w * (0.1 + 0.25 * seed())
      rect(p, x, 0, span, h, fade(p, [x, 0], [x + span, 0], body + '00', highlight + '5b', body + '00'))
    }
  }
  const width = stone ? Math.min(pitch * 0.86, w / 4) : Math.max(w / b.bays, 3)
  if (stone) {
    for (let y = 0; y < h; y += pitch * 0.5) {
      for (let x = 0; x < w; x += width) {
        const amount = seed()
        rect(
          p,
          x,
          y,
          width,
          pitch * 0.5,
          amount < 0.5 ? rgb(194, 196, 205, amount * 0.12) : rgb(18, 22, 29, (amount - 0.5) * 0.19),
        )
        rect(p, x, y, 0.45, pitch * 0.5, '#0d172935')
        if (seed() < 0.24) rect(p, x, y, width * 0.31, pitch * (0.5 + seed()), '#0a1b2710')
      }
      rect(p, 0, y, w, 0.49, '#11172230')
    }
  } else {
    for (let x = 0; x < w; x += width) {
      const v = seed()
      rect(
        p,
        x,
        0,
        width,
        h,
        fade(p, [x, 0], [x, h], rgb(33, 82, 112, 0.16 * v), rgb(24, 100, 131, v * 0.24), '#08112185'),
      )
    }
  }
  rect(
    p,
    0,
    0,
    w,
    h,
    fade(p, [0, 0], [w, 0], side ? '#0007166b' : '#111c293a', '#101b2700', '#bec6d616', '#14172033'),
  )
}

export function roofPlant(p: Pen, x: number, y: number, w: number, h: number, seed: number) {
  const r = random(seed)
  const lit = r() < 0.35
  rect(p, x, y - h, w, h, fade(p, [x, y - h], [x, y], lit ? '#39424e' : '#1c2330', '#101825', '#090f1b'))
  rect(p, x - 0.6, y - h - 0.8, w + 1, 0.9, lit ? '#8994ab' : '#465371')
  rect(p, x + w * 0.77, y - h, w * 0.23, h, '#060e1999')
  if (w > 6 && h > 3) {
    for (let i = 1; i < w * 0.7; i += 1.7) rect(p, x + i, y - h + 1, 0.85, h * 0.6, '#070f1aad')
    rect(p, x + w * 0.78, y - h, 0.65, h, '#8195a756')
    if (r() < 0.52) rect(p, x + w * 0.07, y - h - 1.5, w * 0.34, 1.5, '#141d29')
    if (r() < 0.24) rect(p, x + w * 0.79, y - 2, 1.4, 1.1, lit ? '#ffce91' : '#7295b5')
  }
}
