import { type Brush, dry, grain, ink, line, local, milk, shape, spot } from './brush'

function ripple(c: Brush, x: number, y: number, size: number, a: number) {
  c.save()
  c.globalAlpha = a
  c.strokeStyle = '#fff0bf'
  c.lineWidth = 1.65
  c.beginPath()
  c.ellipse(x, y, size, size * 0.091, 0, 0.06, Math.PI * 1.76)
  c.stroke()
  c.restore()
}

// A single wet wing and fallen seal are all that remain on the river.
export function river(c: Brush, t: number) {
  spot(c, -4, 28, 216, 28, '#102d3396')
  for (let j = 0; j < 4; j++) {
    const phase = (t * 0.22 + j * 0.25) % 1
    ripple(c, 0, 21, 121 + 175 * phase, 0.8 * (1 - phase))
  }
  local(
    c,
    0,
    -4 + 2.5 * Math.sin(t * 1.6),
    () => {
      shape(
        c,
        'M-182 13L-210 -36L-130 -8L-58 7L-6 -35L66 -15L179 9L120 14L72 20L-34 22L-102 18Z',
        '#98ada3',
        ink,
        2.6,
      )
      shape(c, 'M-181 12L-205 -32L-122 5L-93 15Z M-59 11L-11 -33L59 -15L114 6L32 2Z', milk)
      shape(c, 'M-178 -4L-206 -31L-175 -20L-118 11L-151 9Z M64 -13L138 3L110 10L57 4Z', ink)
      shape(c, 'M-101 10L-171 -148L-75 -89L-58 -54L-27 -69L41 -31L73 7L-61 15Z', '#e5d8b7', ink, 2.4)
      shape(c, 'M-167 -144L-77 -88L-58 -54L-26 -68L27 -34L-12 -42L-31 -46L-48 -29L-84 -72Z', '#204841')
      shape(c, 'M-166 -141L-81 -66L-52 -20L-12 -42L62 2L-30 -18L-55 -9Z', '#fff3ce')
      shape(c, 'M-163 -136L-113 -45L-132 -58L-99 4L-91 6L-119 -43L-104 -33L-81 -16Z', '#182f31')
      line(c, -157, -133, -54, -15, 1.65, '#ad803a')
      shape(
        c,
        'M37 -30L58 -38Q98 -28 125 -21L152 -18L164 0L196 16L160 9L138 11L115 -3L76 -5L63 1L17 6Z',
        milk,
        ink,
        2.4,
      )
      shape(
        c,
        'M48 -20L61 -30L106 -12L130 -6L148 8L112 -3L75 -5L67 -1L21 2Z M134 -12L157 -8L146 1Z',
        ink,
      )
      shape(c, 'M136 -19L152 -19L162 -6L148 -10Z', '#b73a26')
      shape(c, 'M66 -33L85 -28L74 -3Q108 19 133 19L168 13L147 25Q109 34 61 1Z', '#bc3821')
      shape(c, 'M68 -5Q83 0 91 13Q103 27 132 34Q92 32 76 21L62 5Z', '#8b3126')
      dry(c, -165, 18, 82, 21, 4, '#314842', 97)
    },
    1,
    Math.sin(t * 1.4) * 0.009,
  )
  for (const [x, y, w] of [
    [-215, 17, 70],
    [-110, 18, 126],
    [-12, 28, 155],
    [103, 16, 38],
    [128, 38, 42],
    [-41, 44, 110],
    [-184, 34, 73],
  ])
    line(c, x, y, x + w, y - 2, 1.3, '#fbefcfb5')
  local(c, -144, 54 + 1.3 * Math.sin(t * 2), () => {
    shape(c, 'M-39 1L-16 -4L23 -3L34 1L17 4L-9 3Z', '#af2c1e')
    line(c, -34, 2, 27, 2, 1.1, '#ffd5a9')
  })
}
export function shower(c: Brush, w: number, h: number, t: number) {
  const rnd = grain(237)
  for (let j = 0; j < 180; j++) {
    const x = (rnd() * w - ((37 * t) % w) + w) % w
    const y = (rnd() * h + t * (258 + 90 * rnd())) % (h + 48)
    const size = 8 + 32 * rnd()
    line(c, x, y, x + size * 0.22, y - size, 0.5 + 1.1 * rnd(), j % 2 ? '#eff0dd65' : '#22374142')
  }
  for (let j = 0; j < 26; j++) {
    const x = rnd() * w,
      y = h * (0.65 + 0.35 * rnd()),
      phase = (t * 1.6 + rnd()) % 1
    ripple(c, x, y, phase * 17 + 5, (1 - phase) * 0.86)
  }
}
