import { type Brush, grain, ink, line, local, milk, paper, shape, spot, stamp } from './brush'
import { scroll, mountains, pineTree } from './land'
import { river, shower } from './endings'

const rust = '#b43922',
  jade = '#275044',
  bronze = '#c29650'
function bough(c: Brush, x: number, y: number, size: number) {
  const random = grain(456)
  local(
    c,
    x,
    y,
    () => {
      shape(
        c,
        'M-10 24L89 12L169 71L233 65L275 89L316 84L379 46L321 86L271 96L231 75L171 83L163 87L84 43L-27 76Z',
        ink,
      )
      shape(
        c,
        'M154 75L190 24L241 7L297 12L224 15L194 31L171 80Z M215 72L259 34L284 29L254 41L237 71Z M278 92L315 140L355 158L383 199L351 165L311 145L278 108Z M68 31L123 130L154 147L165 174L152 153L114 136L83 101L74 96L60 57Z',
        ink,
      )
      shape(c, 'M-4 42L87 26L145 67L87 37Z M178 78L230 71L271 93L229 73Z', '#48605a')
      for (const [X, Y] of [
        [120, 133],
        [157, 157],
        [211, 70],
        [183, 53],
        [220, 12],
        [253, 39],
        [301, 137],
        [352, 165],
        [336, 75],
        [379, 48],
        [388, 195],
        [68, 65],
        [23, 35],
      ]) {
        for (let i = 0; i < 8; i++) {
          local(
            c,
            X + (random() - 0.5) * 56,
            Y + (random() - 0.5) * 45,
            () => {
              for (let j = 0; j < 5; j++)
                local(
                  c,
                  0,
                  0,
                  () => spot(c, 0, 6, 4.7, 5.6, i % 2 ? '#b23924' : '#d75733'),
                  1,
                  (j * 2 * Math.PI) / 5,
                )
              spot(c, 0, 0, 2.4, 2.3, '#f1b763')
            },
            0.41 + random() * 0.74,
            random() * Math.PI,
          )
        }
      }
    },
    size,
  )
}
function soaring(c: Brush, t: number) {
  const flutter = Math.sin(t * 1.9)
  c.lineJoin = 'round'
  local(
    c,
    -31,
    4,
    () => {
      shape(c, 'M-27 7L-120 -185L-66 -147L-17 -118L32 -67L36 -18L29 24Z', '#b9c8b8', ink, 2.9)
      shape(c, 'M-118 -181L-67 -140L-1 -27L-52 -77Z', milk)
      shape(c, 'M-67 -140L-21 -111L6 -62L33 -20L6 -28Z', '#ebdfbe')
      shape(c, 'M-116 -177L-66 -135L-81 -157L-20 -112L-78 -149Z', jade)
      shape(c, 'M-118 -181L-72 -123L-78 -143L-48 -115L-64 -145L-21 -115L-26 -122Z', ink)
      line(c, -98, -161, 23, 4, 1.8, bronze)
    },
    1,
    flutter * 0.057,
  )
  shape(c, 'M6 46L-225 72L-119 36L-196 23L-78 10L1 -11Z', '#f5eacf', ink, 2.3)
  shape(c, 'M-113 36L-192 27L-96 24L-39 45L-217 70L-72 39L-125 50Z', '#67897f')
  shape(c, 'M-122 37L-189 26L-143 35L-207 66L-117 47Z', ink)
  shape(c, 'M-108 12L-34 -20L83 -25L65 22L-4 56Z', milk, ink, 2)
  shape(c, 'M-108 11L42 11L-4 55Z', '#97b3a9')
  shape(c, 'M11 13L79 -26L55 -31L-39 -19Z', '#ece0bc')
  shape(c, 'M25 11L84 -37L126 -104L163 -100L139 -83L99 -18L81 16L-2 56Z', milk, ink, 2.8)
  shape(c, 'M9 45L62 8L101 -38L75 12Z', '#466e61')
  shape(c, 'M55 14L116 -77L136 -93L130 -75L95 -19Z', '#1b3635')
  shape(c, 'M129 -104L145 -116L164 -111L170 -100L159 -92L147 -96L128 -87L121 -90Z', '#fff7d8', ink, 2.3)
  shape(c, 'M136 -106L144 -116L162 -111L167 -104L154 -106Z', rust)
  shape(c, 'M160 -104L219 -92L161 -96Z', '#d79136', ink, 2)
  shape(c, 'M131 -94L143 -101L159 -99L145 -93L133 -81Z', ink)
  spot(c, 151, -100, 3, 3, ink)
  spot(c, 152, -101, 1.2, 1, milk)
  local(
    c,
    -11,
    2,
    () => {
      shape(c, 'M47 6L5 60L-96 129L-155 141L-227 150L-149 80L-92 49L-51 21Z', '#f8efcf', ink, 2.8)
      shape(c, 'M43 9L-94 126L-216 147L-124 97Z', '#c2d0be')
      shape(c, 'M43 9L-111 87L-178 116L-90 50Z', milk)
      shape(c, 'M-226 149L-150 82L-76 41L-113 75L-79 67L-130 104L-110 106L-171 137L-138 138Z', '#20423e')
      shape(c, 'M-219 147L-149 117L-159 115L-109 83L-170 112Z', '#121f22')
      line(c, -212, 147, 29, 21, 2.2, bronze)
      line(c, -139, 135, -10, 47, 1.2, '#b19258')
      line(c, -92, 51, 31, 10, 1, bronze)
      stamp(c, -48, 55, 9, '#ad3528')
    },
    1,
    -flutter * 0.085,
  )
  shape(c, 'M65 -11L90 -27L97 -24L88 -11L80 -9L66 2Z', rust)
  local(
    c,
    88,
    -17,
    () => {
      shape(c, 'M0 0Q74 -21 88 8Q104 26 132 27Q91 31 80 14Q56 -4 9 5Z', rust)
      shape(c, 'M0 3Q44 8 60 34Q71 62 109 49Q79 70 58 44Q46 19 5 7Z', '#cd4c2e')
    },
    1,
    flutter * 0.08,
  )
}
export function landscape(host: HTMLElement) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const front = document.createElement('canvas')
  const c = front.getContext('2d')!
  let hills: HTMLCanvasElement | undefined
  let mode = 'home',
    w = 0,
    h = 0
  function resize(setting = mode) {
    if (setting === mode && w === innerWidth && h === innerHeight) return
    mode = setting
    w = innerWidth
    h = innerHeight
    if (!hills || hills.width !== w || hills.height !== h) hills = mountains(w, h)
    const back = scroll(
      w,
      h,
      hills,
      mode !== 'play',
      mode === 'won' ? 'gold' : mode === 'dead' ? 'eclipse' : 'vermilion',
    )
    if (mode === 'home' || mode === 'won' || mode === 'dead') {
      const brush = back.getContext('2d')!
      const d = Math.min(w, h)
      if (mode !== 'dead') bough(brush, 0, 0, d / (w > h ? 805 : mode === 'won' ? 980 : 540))
      c.canvas.width = w * 1.5
      c.canvas.height = h * 1.5
      c.setTransform(1.5, 0, 0, 1.5, 0, 0)
      pineTree(brush, w * 0.97, h * 0.91, d / 425, 11)
      paper(brush, w, h, 917, 0.4)
      host.replaceChildren(back, front)
    } else host.replaceChildren(back)
  }
  function draw(t: number) {
    if (!front.isConnected) return
    if (reduced.matches) t = 0
    c.clearRect(0, 0, w, h)
    const wide = w > h * 1.01
    const a = wide ? w * 0.707 : w * 0.53,
      b = wide ? h * 0.49 : h * 0.267
    const scale = Math.min(w * (wide ? 0.00112 : 0.00172), h * 0.00166)
    if (mode === 'dead') {
      local(c, a, h * (wide ? 0.686 : 0.365), () => river(c, t), scale)
      shower(c, w, h, t)
      return
    }
    for (let j = 0; j < 7; j++) {
      const x = ((w * 0.54 + j * 0.077 * w + 12 * t) % (w + 150)) - 10
      const y = h * (0.135 + 0.084 * Math.sin(j * 0.84))
      local(
        c,
        x,
        y,
        () => shape(c, 'M-14 -2Q-8 -5 0 1Q6 -6 16 -8Q5 -3 0 4Q-8 -1 -14 -2Z', '#2a3c37'),
        0.5 + 0.51 * (j % 3),
        Math.sin(t * 1.1 + j) * 0.09,
      )
    }
    if (mode === 'won') {
      for (const [off, dy, size] of [
        [-153, -27, 0.207],
        [-187, 18, 0.134],
        [-221, 51, 0.101],
      ]) {
        local(
          c,
          a + scale * off,
          b + scale * dy + 5 * Math.sin(t + off),
          () => soaring(c, t + off),
          scale * size,
          -0.19,
        )
      }
    }
    local(
      c,
      a,
      b + Math.sin(t * 1.46) * 6,
      () => soaring(c, t),
      scale * (mode === 'won' ? 0.77 : 1),
      mode === 'won' ? -0.26 : -0.05,
    )
    for (let j = 0; j < 20; j++) {
      const x = (j * 1657.7 + t * 18) % (w * 1.07),
        y = (31.83 * j + 13 * t + 0.15 * w * Math.sin(j) + h * 2) % (h + 20)
      spot(
        c,
        x + Math.sin(t + j) * 12,
        y,
        1.5 + (j % 3) * 0.65,
        ((0.38 * j) % 2.6) + 3.1,
        mode === 'won' ? '#fff5ae' : j % 2 ? '#a6221ba3' : '#cb532f82',
        j + t * 0.7,
      )
    }
  }
  return { resize, draw }
}
